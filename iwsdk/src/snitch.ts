// snitch.js — the golden snitch mesh: small gold sphere, two flapping
// silver wings, a faint glow sprite, a short preallocated trail, and a
// gold particle burst on catch. No bloom (Quest 2 budget). All buffers
// are preallocated; updating them allocates nothing per frame.

import * as THREE from '@iwsdk/core';
import type { Group, Points } from '@iwsdk/core';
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

// Build the snitch group. Returns refs plus update helpers; the caller
// drives position from snitch-ai.js state.
export function buildSnitch(): { group: Group; trail: Group; burst: Points; update: (pos: Vec3Like, dt: number, time: number, camPos?: Vec3Like) => void; triggerBurst: (pos: Vec3Like) => void; resetTrail: (pos: Vec3Like) => void } {
  const group = new THREE.Group();

  // Walnut-like body: squashed sphere with a fine equatorial groove
  // (a thin darker torus hugging the equator), gold with a soft glow.
  // Pass 5: body + groove merge into ONE mesh (groove tint baked as
  // vertex colour ratio vs the body gold) — one draw saved.
  const mergeParts = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
    let total = 0;
    const flat: THREE.BufferGeometry[] = [];
    for (const p of parts) {
      const g = p.index ? p.toNonIndexed() : p;
      flat.push(g);
      total += (g.attributes.position as THREE.BufferAttribute).count;
    }
    const pos = new Float32Array(total * 3);
    const nor = new Float32Array(total * 3);
    const uv = new Float32Array(total * 2);
    const col = new Float32Array(total * 3);
    let off = 0;
    for (const g of flat) {
      const n = (g.attributes.position as THREE.BufferAttribute).count;
      pos.set((g.attributes.position as THREE.BufferAttribute).array as Float32Array, off * 3);
      nor.set((g.attributes.normal as THREE.BufferAttribute).array as Float32Array, off * 3);
      const ua = g.attributes.uv as THREE.BufferAttribute | undefined;
      if (ua) uv.set(ua.array as Float32Array, off * 2);
      const ca = g.attributes.color as THREE.BufferAttribute | undefined;
      if (ca) col.set(ca.array as Float32Array, off * 3);
      else col.fill(1, off * 3, (off + n) * 3);
      off += n;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    out.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return out;
  };
  const tintConst = (geo: THREE.BufferGeometry, r: number, g: number, b: number): THREE.BufferGeometry => {
    const n = (geo.attributes.position as THREE.BufferAttribute).count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      col[i * 3] = r;
      col[i * 3 + 1] = g;
      col[i * 3 + 2] = b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return geo;
  };
  const bodyGeo = new THREE.SphereGeometry(SNITCH_RADIUS, 24, 18);
  bodyGeo.scale(1, 0.8, 1);
  const grooveGeo = new THREE.TorusGeometry(SNITCH_RADIUS * 0.99, 0.004, 6, 24);
  grooveGeo.applyMatrix4(new THREE.Matrix4().compose(
    new THREE.Vector3(0, 0, 0),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)),
    new THREE.Vector3(1, 1, 0.8),
  ));
  const body = new THREE.Mesh(
    mergeParts([
      tintConst(bodyGeo, 1, 1, 1),
      tintConst(grooveGeo, 0.62, 0.64, 0.52),
    ]),
    new THREE.MeshStandardMaterial({
      ...pbrMaps('metal', 1, true),
      color: 0xe0aa3e,
      metalness: 1.0,
      roughness: 0.34,
      vertexColors: true,
      envMapIntensity: 1.5,
      emissive: 0x8a6508,
      emissiveIntensity: 0.32,
    })
  );
  group.add(body);

  // Wings + glow + trail in ONE mesh (Pass 5): per-vertex aMode
  // selects wing flap (0, rotated about each root pivot — identical
  // to the old per-mesh rotation.z pair), trail ribbon passthrough
  // (1, CPU ribbon from the ring buffer), or view-space glow
  // billboard (2, radial falloff in the fragment shader, replacing
  // the old Sprite + canvas glow texture at equal apparent size).
  const flapUniform = { value: 0 };
  const glowScaleUniform = { value: GLOW_BASE_SCALE };
  const wingMat = new THREE.MeshBasicMaterial({
    color: 0xeef2f8,
    transparent: true,
    opacity: 0.95,
    side: THREE.DoubleSide,
    depthWrite: false,
    vertexColors: true,
  });
  wingMat.defines = { USE_UV: '' };
  wingMat.onBeforeCompile = (shader) => {
    shader.uniforms['uFlap'] = flapUniform;
    shader.uniforms['uGlowScale'] = glowScaleUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uFlap;\nuniform float uGlowScale;\nattribute float aMode;\nvarying float vMode;')
      .replace('#include <begin_vertex>', [
        '#include <begin_vertex>',
        '  vMode = aMode;',
        '  if (aMode > 1.5) {',
        '    vec3 rightV = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);',
        '    vec3 upV = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);',
        '    transformed = (rightV * position.x + upV * position.y) * uGlowScale;',
        '  } else if (aMode < 0.5) {',
        '    float sgn = sign(transformed.x);',
        '    float px = sgn * 0.03;',
        '    float ang = sgn * (0.35 + uFlap);',
        '    float ca = cos(ang); float sa = sin(ang);',
        '    vec2 rel = transformed.xy - vec2(px, 0.028);',
        '    transformed.xy = vec2(px, 0.028) + vec2(rel.x * ca - rel.y * sa, rel.x * sa + rel.y * ca);',
        '  }',
      ].join('\n'));
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vMode;')
      .replace('#include <color_fragment>', [
        '#include <color_fragment>',
        '  if (vMode > 1.5) {',
        '    vec2 gc = vUv - 0.5;',
        '    float fall = exp(-dot(gc, gc) * 12.8);',
        '    diffuseColor.a *= fall * 0.9;',
        '    diffuseColor.rgb *= 1.6;',
        '  }',
      ].join('\n'));
  };
  wingMat.customProgramCacheKey = () => 'quest-snitch-fx-v1';
  const wingGeo = new THREE.PlaneGeometry(0.34, 0.115);
  wingGeo.translate(0.17, 0, 0); // pivot at the inner edge
  const wingGeoL = wingGeo.clone();
  wingGeoL.translate(-0.03, 0.028, 0);
  const wingGeoR = wingGeo.clone();
  wingGeoR.applyMatrix4(new THREE.Matrix4().compose(
    new THREE.Vector3(0.03, 0.028, 0),
    new THREE.Quaternion(),
    new THREE.Vector3(-1, 1, 1),
  ));
  // Assemble wings (static) + glow quad (static) + trail ribbon
  // (dynamic positions, group-local) into one indexed geometry.
  const fxPos: number[] = [];
  const fxUv: number[] = [];
  const fxCol: number[] = [];
  const fxMode: number[] = [];
  const fxIdx: number[] = [];
  const pushFlat = (geo: THREE.BufferGeometry, r: number, g: number, b: number, a: number, mode: number) => {
    const flat = geo.index ? geo.toNonIndexed() : geo;
    const pa = flat.attributes.position as THREE.BufferAttribute;
    const ua = flat.attributes.uv as THREE.BufferAttribute;
    const base = fxPos.length / 3;
    for (let i = 0; i < pa.count; i++) {
      fxPos.push(pa.getX(i), pa.getY(i), pa.getZ(i));
      fxUv.push(ua.getX(i), ua.getY(i));
      fxCol.push(r, g, b, a);
      fxMode.push(mode);
    }
    for (let i = 0; i < pa.count; i++) fxIdx.push(base + i);
  };
  pushFlat(wingGeoL, 1, 1, 1, 0.95, 0);
  pushFlat(wingGeoR, 1, 1, 1, 0.95, 0);
  {
    const base = fxPos.length / 3;
    const quad: [number, number][] = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
    for (const [qx, qy] of quad) {
      fxPos.push(qx, qy, 0);
      fxUv.push(qx + 0.5, qy + 0.5);
      fxCol.push(1.15, 0.97, 0.61, 1);
      fxMode.push(2);
    }
    fxIdx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const trailBaseVert = fxPos.length / 3;
  for (let i = 0; i < TRAIL_POINTS * 2; i++) {
    fxPos.push(0, 0, 0);
    fxUv.push(0, 0);
    fxCol.push(1.15, 0.9, 0.42, 0.9);
    fxMode.push(1);
  }
  for (let i = 0; i < TRAIL_POINTS - 1; i++) {
    const a = trailBaseVert + i * 2;
    fxIdx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const fxGeo = new THREE.BufferGeometry();
  const fxPosArr = new Float32Array(fxPos);
  fxGeo.setAttribute('position', new THREE.BufferAttribute(fxPosArr, 3).setUsage(THREE.DynamicDrawUsage));
  fxGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(fxUv), 2));
  fxGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(fxCol), 4));
  fxGeo.setAttribute('aMode', new THREE.BufferAttribute(new Float32Array(fxMode), 1));
  fxGeo.setIndex(fxIdx);
  const wings = new THREE.Mesh(fxGeo, wingMat);
  wings.frustumCulled = false;
  wings.renderOrder = 8;
  group.add(wings);
  // Trail ring (world positions, sampled on a timer). The returned
  // `trail` aliases the group: game code adds it to the scene and
  // toggles its visibility together with the group.
  const trail = group;
  const trailPos = new Float32Array(TRAIL_POINTS * 3);
  const trailScratch = new THREE.Vector3();
  const trailDir = new THREE.Vector3();
  const trailView = new THREE.Vector3();
  const trailSide = new THREE.Vector3();
  function rebuildTrailRibbon(pos: Vec3Like, camPos?: Vec3Like): void {
    group.updateMatrixWorld();
    if (camPos) trailView.set(pos.x - camPos.x, pos.y - camPos.y, pos.z - camPos.z);
    else trailView.set(0, 0, 1);
    if (trailView.lengthSq() < 1e-8) trailView.set(0, 0, 1);
    trailView.normalize();
    for (let i = 0; i < TRAIL_POINTS; i++) {
      const o = i * 3;
      const op = Math.max(0, i - 1) * 3;
      const on = Math.min(TRAIL_POINTS - 1, i + 1) * 3;
      trailDir.set(trailPos[on]! - trailPos[op]!, trailPos[on + 1]! - trailPos[op + 1]!, trailPos[on + 2]! - trailPos[op + 2]!);
      trailSide.crossVectors(trailDir, trailView);
      if (trailSide.lengthSq() < 1e-10) trailSide.set(0, 1, 0);
      trailSide.normalize();
      const halfW = 0.011 * Math.pow(i / (TRAIL_POINTS - 1), 0.6);
      for (let s = 0; s < 2; s++) {
        const sgn = s === 0 ? -1 : 1;
        trailScratch.set(
          trailPos[o]! + trailSide.x * halfW * sgn,
          trailPos[o + 1]! + trailSide.y * halfW * sgn,
          trailPos[o + 2]! + trailSide.z * halfW * sgn,
        );
        group.worldToLocal(trailScratch);
        const vo = (trailBaseVert + i * 2 + s) * 3;
        fxPosArr[vo] = trailScratch.x;
        fxPosArr[vo + 1] = trailScratch.y;
        fxPosArr[vo + 2] = trailScratch.z;
      }
    }
    (fxGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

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
  burst.renderOrder = 8;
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
      glowScaleUniform.value = s;
    }
    flapUniform.value = Math.sin(time * 55) * 0.85;

    trailTimer -= dt;
    if (trailTimer <= 0) {
      trailTimer = 0.045;
      trailPos.copyWithin(0, 3);
      const o = (TRAIL_POINTS - 1) * 3;
      trailPos[o] = pos.x;
      trailPos[o + 1] = pos.y;
      trailPos[o + 2] = pos.z;
      rebuildTrailRibbon(pos, camPos);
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
    rebuildTrailRibbon(pos);
  }
  resetTrail(group.position);

  return { group, trail, burst, update, triggerBurst, resetTrail };
}
