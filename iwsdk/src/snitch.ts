// snitch.js — the golden snitch mesh: small gold sphere, two flapping
// silver wings, a faint glow sprite, a short preallocated trail, and a
// gold particle burst on catch. No bloom (Quest 2 budget). All buffers
// are preallocated; updating them allocates nothing per frame.

import * as THREE from '@iwsdk/core';
import type { Group, Line, Points } from '@iwsdk/core';
import type { Vec3Like } from './flight.js';
import { pbrMaps } from './textures.js';

export const SNITCH_RADIUS = 0.052; // ~10 cm across, enlarged slightly so it reads at chase distance
// Glow sprite sizing: base size up close, then growing with distance to
// the camera so the snitch keeps a minimum apparent size (~1 degree) at
// range instead of shrinking to a sub-pixel dot. Clamped so it never
// balloons. Pure and exported for testing.
export const GLOW_BASE_SCALE = 0.55;
export const GLOW_SCALE_PER_METER = 0.022;
export const GLOW_MAX_SCALE = 2.4;
export function glowScaleForDistance(distanceM: number): number {
  const d = distanceM > 0 ? distanceM : 0;
  const scaled = d * GLOW_SCALE_PER_METER;
  return scaled < GLOW_BASE_SCALE ? GLOW_BASE_SCALE
    : scaled > GLOW_MAX_SCALE ? GLOW_MAX_SCALE : scaled;
}
const TRAIL_POINTS = 26;
const BURST_COUNT = 70;
const BURST_LIFE = 0.9;

function makeGlowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255, 240, 200, 0.9)');
  gradient.addColorStop(0.3, 'rgba(255, 215, 120, 0.4)');
  gradient.addColorStop(1, 'rgba(255, 200, 90, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  return texture;
}

// Build the snitch group. Returns refs plus update helpers; the caller
// drives position from snitch-ai.js state.
export function buildSnitch(): { group: Group; trail: Line; burst: Points; update: (pos: Vec3Like, dt: number, time: number, camPos?: Vec3Like) => void; triggerBurst: (pos: Vec3Like) => void; resetTrail: (pos: Vec3Like) => void } {
  const group = new THREE.Group();

  // Walnut-like body: squashed sphere with a fine equatorial groove
  // (a thin darker torus hugging the equator), gold with a soft glow.
  const bodyGeo = new THREE.SphereGeometry(SNITCH_RADIUS, 24, 18);
  bodyGeo.scale(1, 0.8, 1);
  const body = new THREE.Mesh(
    bodyGeo,
    new THREE.MeshStandardMaterial({
      ...pbrMaps('metal', 1, true),
      color: 0xe0aa3e,
      metalness: 1.0,
      roughness: 0.34,
      envMapIntensity: 1.5,
      emissive: 0x8a6508,
      emissiveIntensity: 0.32,
    })
  );
  group.add(body);
  const groove = new THREE.Mesh(
    new THREE.TorusGeometry(SNITCH_RADIUS * 0.99, 0.004, 6, 24),
    new THREE.MeshStandardMaterial({
      color: 0x8a6d1f, metalness: 1, roughness: 0.28, envMapIntensity: 1.2,
    })
  );
  groove.rotation.x = Math.PI / 2;
  groove.scale.set(1, 1, 0.8);
  group.add(groove);

  // Wings: planes pivoted at the body so rotation.z flaps them.
  const wingMat = new THREE.MeshBasicMaterial({
    color: 0xeef2f8,
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const wingGeo = new THREE.PlaneGeometry(0.34, 0.115);
  wingGeo.scale(1, 1, 1);
  wingGeo.translate(0.17, 0, 0); // pivot at the inner edge
  const wingL = new THREE.Mesh(wingGeo, wingMat);
  wingL.position.set(-0.03, 0.028, 0);
  const wingR = new THREE.Mesh(wingGeo, wingMat);
  wingR.position.set(0.03, 0.028, 0);
  wingR.scale.x = -1;
  group.add(wingL);
  group.add(wingR);

  const glow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: makeGlowTexture(),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      opacity: 0.8,
    })
  );
  glow.scale.set(GLOW_BASE_SCALE, GLOW_BASE_SCALE, 1);
  group.add(glow);

  // Trail: a line strip over a preallocated ring of recent positions.
  // Sampled every TRAIL_INTERVAL seconds by the caller via pushTrail.
  const trailPos = new Float32Array(TRAIL_POINTS * 3);
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
  const trail = new THREE.Line(
    trailGeo,
    new THREE.LineBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0.9 })
  );
  trail.frustumCulled = false;

  // Burst particles: preallocated points, hidden until triggered.
  const burstPos = new Float32Array(BURST_COUNT * 3);
  const burstVel = new Float32Array(BURST_COUNT * 3);
  const burstGeo = new THREE.BufferGeometry();
  burstGeo.setAttribute('position', new THREE.BufferAttribute(burstPos, 3));
  const burst = new THREE.Points(
    burstGeo,
    new THREE.PointsMaterial({
      color: 0xffd777,
      size: 0.07,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  burst.frustumCulled = false;
  burst.visible = false;

  let trailTimer = 0;
  let burstAge = Infinity;

  // Call every frame with the snitch world position and elapsed time.
  // `pos` is a plain {x,y,z} or THREE.Vector3-like. dt drives wing flap,
  // trail sampling and the burst animation. Optional `camPos` (same
  // shape, world space) scales the glow to keep a minimum apparent size
  // at distance; without it the glow stays at its base size.
  function update(pos: Vec3Like, dt: number, time: number, camPos?: Vec3Like): void {
    group.position.set(pos.x, pos.y, pos.z);
    if (camPos) {
      const dx = pos.x - camPos.x;
      const dy = pos.y - camPos.y;
      const dz = pos.z - camPos.z;
      const s = glowScaleForDistance(Math.hypot(dx, dy, dz));
      glow.scale.set(s, s, 1);
    }
    const flap = Math.sin(time * 55) * 0.85;
    wingL.rotation.z = 0.35 + flap;
    wingR.rotation.z = -0.35 - flap;

    trailTimer -= dt;
    if (trailTimer <= 0) {
      trailTimer = 0.045;
      trailPos.copyWithin(0, 3);
      const o = (TRAIL_POINTS - 1) * 3;
      trailPos[o] = pos.x;
      trailPos[o + 1] = pos.y;
      trailPos[o + 2] = pos.z;
      (trailGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    if (burstAge < BURST_LIFE) {
      burstAge += dt;
      const drag = Math.max(0, 1 - dt * 1.5);
      for (let i = 0; i < BURST_COUNT; i++) {
        const o = i * 3;
        burstVel[o] *= drag;
        burstVel[o + 1] = burstVel[o + 1] * drag - 2.2 * dt;
        burstVel[o + 2] *= drag;
        burstPos[o] += burstVel[o] * dt;
        burstPos[o + 1] += burstVel[o + 1] * dt;
        burstPos[o + 2] += burstVel[o + 2] * dt;
      }
      (burstGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (burst.material as THREE.PointsMaterial).opacity = Math.max(0, 1 - burstAge / BURST_LIFE);
      if (burstAge >= BURST_LIFE) burst.visible = false;
    }
  }

  // Fire the gold burst at pos. Uses Math.random only on the (rare) catch.
  function triggerBurst(pos: Vec3Like): void {
    for (let i = 0; i < BURST_COUNT; i++) {
      const o = i * 3;
      burstPos[o] = pos.x;
      burstPos[o + 1] = pos.y;
      burstPos[o + 2] = pos.z;
      const theta = Math.random() * Math.PI * 2;
      const speed = 0.8 + Math.random() * 2.6;
      burstVel[o] = Math.cos(theta) * speed;
      burstVel[o + 1] = (Math.random() - 0.3) * speed * 1.4;
      burstVel[o + 2] = Math.sin(theta) * speed;
    }
    (burstGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (burst.material as THREE.PointsMaterial).opacity = 1;
    burst.visible = true;
    burstAge = 0;
  }

  // Seed the trail at a fresh spawn so no streak crosses the pitch.
  function resetTrail(pos: Vec3Like): void {
    for (let i = 0; i < TRAIL_POINTS; i++) {
      const o = i * 3;
      trailPos[o] = pos.x;
      trailPos[o + 1] = pos.y;
      trailPos[o + 2] = pos.z;
    }
    (trailGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }
  resetTrail(group.position);

  return { group, trail, burst, update, triggerBurst, resetTrail };
}
