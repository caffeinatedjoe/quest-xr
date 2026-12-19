// ai-players.ts — atmosphere flyers: three Chasers looping the pitch
// and a Keeper hovering at one hoop, plus the Quaffle passed between
// chasers. Pass 3 replaces the old stick-figure proxy with recognisable
// hooded/cloaked Quidditch players: billowing house-coloured robe +
// cape + sleeves leaning over a real tapered broomstick with bristle
// tail (body mesh, per-instance House colour), head/hands/broom in
// absolute vertex colours (second mesh), and a soft additive air
// ribbon trailing each broom (third mesh). One flyer per Hogwarts
// House. Pure position math, no allocation per frame.

import * as THREE from '@iwsdk/core';
import type { Group, InstancedMesh, Mesh } from '@iwsdk/core';
import type { Vec3Like } from './flight.js';
import { HOUSES } from './houses.js';

export const PLAYER_COUNT = 4; // 3 chasers + 1 keeper, one per House

type Part = { geo: THREE.BufferGeometry; hex: number; shade?: number; abs?: boolean };

function mergeParts(parts: Part[]): THREE.BufferGeometry {
  const geos: THREE.BufferGeometry[] = parts.map(({ geo, hex, shade = 1, abs = false }) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (!g.attributes.normal) g.computeVertexNormals();
    const pos = g.attributes.position as THREE.BufferAttribute;
    const n = pos.count;
    let ymin = Infinity;
    let ymax = -Infinity;
    for (let i = 0; i < n; i++) {
      const y = pos.getY(i);
      if (y < ymin) ymin = y;
      if (y > ymax) ymax = y;
    }
    const c = new THREE.Color(hex);
    // 4-component colour: rgb = tint, a = 1 marks "absolute colour"
    // parts (broom/head) whose rgb must bypass the House instance
    // tint in the rider shader — one merged mesh, one draw.
    const col = new Float32Array(n * 4);
    const yr = ymax - ymin || 1;
    for (let i = 0; i < n; i++) {
      const s = shade * (0.78 + 0.3 * ((pos.getY(i) - ymin) / yr));
      col[i * 4] = c.r * s;
      col[i * 4 + 1] = c.g * s;
      col[i * 4 + 2] = c.b * s;
      col[i * 4 + 3] = abs ? 1 : 0;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 4));
    return g;
  });
  let total = 0;
  for (const g of geos) total += (g.attributes.position as THREE.BufferAttribute).count;
  const posA = new Float32Array(total * 3);
  const norA = new Float32Array(total * 3);
  const colA = new Float32Array(total * 4);
  let off = 0;
  for (const g of geos) {
    const n = (g.attributes.position as THREE.BufferAttribute).count;
    posA.set((g.attributes.position as THREE.BufferAttribute).array as Float32Array, off * 3);
    norA.set((g.attributes.normal as THREE.BufferAttribute).array as Float32Array, off * 3);
    colA.set((g.attributes.color as THREE.BufferAttribute).array as Float32Array, off * 4);
    off += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(posA, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(norA, 3));
  out.setAttribute('color', new THREE.BufferAttribute(colA, 4));
  return out;
}

// Billowing cape: a tapered cloth grid streaming back (−Z) and down
// from the shoulders, wavy free edge. Origin at the shoulder line.
function capeGeometry(): THREE.BufferGeometry {
  const rows = 5;
  const cols = 4;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    const z = -0.05 - t * 1.15;
    const y = 0.58 - t * 0.3 - Math.sin(t * Math.PI) * 0.05;
    const w = 0.20 * (1 - t * 0.3);
    for (let i = 0; i <= cols; i++) {
      const u = (i / cols - 0.5) * 2;
      const wave = Math.sin(u * 2.4 + t * 5.0) * 0.035 * t;
      positions.push(u * w, y + wave - Math.abs(u) * 0.05 * t, z);
    }
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * (cols + 1) + i;
      const b = a + 1;
      const c2 = a + cols + 1;
      const d = c2 + 1;
      indices.push(a, c2, b, b, c2, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

// Cloaked body (instance colour = House primary; vertex shades are
// grayscale multipliers so the House hue stays pure). Local +Z is
// the flight direction (Object3D.lookAt faces +Z at the target).
function bodyParts(): Part[] {
  const G = 0xf2f2f2; // near-white: instance colour carries the hue
  const parts: Part[] = [];
  // Seated robe/cloak cone, leaning forward over the broom.
  const robe = new THREE.ConeGeometry(0.3, 0.66, 7, 1, true);
  robe.translate(0, 0.33, 0);
  robe.rotateX(0.42);
  robe.translate(0, 0.02, -0.05);
  parts.push({ geo: robe, hex: G, shade: 0.92 });
  // Torso leaned into speed.
  const torso = new THREE.CapsuleGeometry(0.115, 0.3, 2, 7);
  torso.rotateX(0.85);
  torso.translate(0, 0.42, 0.16);
  parts.push({ geo: torso, hex: G, shade: 1.0 });
  // Hood over the head.
  const hood = new THREE.ConeGeometry(0.15, 0.3, 7, 1, true);
  hood.rotateX(0.7);
  hood.translate(0, 0.68, 0.3);
  parts.push({ geo: hood, hex: G, shade: 0.85 });
  // Billowing cape streaming behind.
  parts.push({ geo: capeGeometry(), hex: G, shade: 0.8 });
  // Sleeves reaching forward-down to the broom handle.
  for (const sgn of [-1, 1] as const) {
    const arm = new THREE.CylinderGeometry(0.038, 0.055, 0.46, 6);
    arm.rotateZ(sgn * -0.35);
    arm.rotateX(1.15);
    arm.translate(sgn * 0.17, 0.38, 0.28);
    parts.push({ geo: arm, hex: G, shade: 0.95 });
  }
  return parts;
}

// Broom + head + hands in absolute colours (wood, straw, skin,
// leather) — `abs` parts bypass the House instance tint in-shader.
function broomParts(): Part[] {
  const parts: Part[] = [];
  const stick = new THREE.CylinderGeometry(0.028, 0.04, 1.75, 6);
  stick.rotateX(Math.PI / 2);
  stick.translate(0, 0, 0.02);
  parts.push({ geo: stick, hex: 0x7c5636, shade: 1.0, abs: true });
  // Bristle tail: cone apex streaming backward (−Z).
  const tail = new THREE.ConeGeometry(0.14, 0.52, 7, 1, true);
  tail.rotateX(-Math.PI / 2);
  tail.translate(0, 0, -1.02);
  parts.push({ geo: tail, hex: 0xa8894e, shade: 0.95, abs: true });
  // Leather binding where bristles meet the shaft.
  const bind = new THREE.TorusGeometry(0.055, 0.022, 4, 8);
  bind.translate(0, 0, -0.78);
  parts.push({ geo: bind, hex: 0x4a2f1c, shade: 1.0, abs: true });
  // Head (mostly hood-shadowed face under the hood cone).
  const head = new THREE.SphereGeometry(0.095, 7, 5);
  head.translate(0, 0.68, 0.36);
  parts.push({ geo: head, hex: 0xc99b78, shade: 1.0, abs: true });
  // Gloved hands gripping the shaft.
  for (const sgn of [-1, 1] as const) {
    const hand = new THREE.SphereGeometry(0.048, 6, 4);
    hand.translate(sgn * 0.1, 0.06, 0.5);
    parts.push({ geo: hand, hex: 0x3a2a1c, shade: 1.0, abs: true });
  }
  return parts;
}

function riderGeometry(): THREE.BufferGeometry {
  return mergeParts([...bodyParts(), ...broomParts()]);
}

// Air ribbon: tapered strip from the bristle tail streaming back,
// vertex-colour alpha fade (additive black = invisible at the tail).
function trailGeometry(): THREE.BufferGeometry {
  const rows = 5;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    const z = -t * 2.3;
    const y = -0.04 - t * 0.22;
    const w = 0.13 * (1 - t * 0.82);
    positions.push(-w, y, z, w, y, z);
    const f = (1 - t) * (1 - t);
    colors.push(f, f, f, f, f, f);
  }
  for (let j = 0; j < rows; j++) {
    const a = j * 2;
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
  g.setIndex(indices);
  return g;
}

// Position of flyer i at time t (seconds). Keeper (last) hovers by a hoop.
export function flyerPosition(i: number, t: number, out: Vec3Like): Vec3Like {
  if (i >= 3) {
    out.x = 52 + Math.sin(t * 0.35) * 2.5;
    out.y = 13.5 + Math.sin(t * 0.8) * 1.2;
    out.z = Math.sin(t * 0.23) * 5;
    return out;
  }
  const phase = i * 2.1 + t * 0.055;
  out.x = Math.cos(phase) * 40;
  out.z = Math.sin(phase) * 13;
  out.y = 9 + i * 2 + Math.sin(t * 0.5 + i * 1.7) * 1.8;
  return out;
}

// Quaffle: handed between chasers — it sits at chaser (floor(t/2.5) % 3)
// with a small arc toward the next one near the switch.
const scratchA = { x: 0, y: 0, z: 0 };
const scratchB = { x: 0, y: 0, z: 0 };
export function quafflePosition(t: number, out: Vec3Like): Vec3Like {
  const holder = Math.floor(t / 2.5) % 3;
  const frac = (t % 2.5) / 2.5;
  const a = scratchA;
  const b = scratchB;
  flyerPosition(holder, t, a);
  flyerPosition((holder + 1) % 3, t, b);
  if (frac < 0.75) {
    out.x = a.x + 0.3; out.y = a.y + 0.45; out.z = a.z;
  } else {
    const k = (frac - 0.75) / 0.25;
    out.x = a.x + (b.x - a.x) * k + 0.3;
    out.y = a.y + (b.y - a.y) * k + 0.45 + Math.sin(k * Math.PI) * 1.2;
    out.z = a.z + (b.z - a.z) * k;
  }
  return out;
}

export function buildAiPlayers(): { group: Group; update: (t: number) => void } {
  const group = new THREE.Group();
  // ONE rider mesh (perf gate): robe/cape parts take the House
  // instance tint; broom/head parts (colour alpha = 1) override with
  // their absolute vertex colour in the fragment shader.
  const riderMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  riderMat.color = new THREE.Color(1.15, 1.15, 1.15);
  riderMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying float vPart;\nvarying vec3 vAbs;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n  vPart = color.a;\n  vAbs = color.rgb;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying float vPart;\nvarying vec3 vAbs;',
      )
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\n  diffuseColor.rgb = mix(diffuseColor.rgb, vAbs, step(0.5, vPart));\n  diffuseColor.a = 1.0;',
      );
  };
  riderMat.customProgramCacheKey = () => 'quest-rider-v1';
  const riders = new THREE.InstancedMesh(riderGeometry(), riderMat, PLAYER_COUNT);
  riders.frustumCulled = false;
  const trailMat = new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, opacity: 0.27,
    blending: THREE.AdditiveBlending, depthWrite: false,
    side: THREE.DoubleSide, fog: true,
  });
  const trails = new THREE.InstancedMesh(trailGeometry(), trailMat, PLAYER_COUNT);
  trails.frustumCulled = false;
  trails.renderOrder = 6;
  // One flyer per House: chasers Gryffindor/Slytherin/Ravenclaw,
  // Keeper Hufflepuff — body/robe/cape + trail wear the House colour.
  const col = new THREE.Color();
  const white = new THREE.Color(0xffffff);
  for (let i = 0; i < PLAYER_COUNT; i++) {
    const hex = HOUSES[i]!.primary;
    riders.setColorAt(i, col.setHex(hex));
    trails.setColorAt(i, col.setHex(hex).lerp(white, 0.25));
  }
  if (riders.instanceColor) riders.instanceColor.needsUpdate = true;
  if (trails.instanceColor) trails.instanceColor.needsUpdate = true;
  group.add(riders, trails);

  const quaffleMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  quaffleMat.color = new THREE.Color(0x8c2f22).multiplyScalar(1.2);
  const quaffleGeo = new THREE.SphereGeometry(0.14, 12, 9);
  {
    const n = (quaffleGeo.attributes.position as THREE.BufferAttribute).count;
    quaffleGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  }
  const quaffle = new THREE.Mesh(quaffleGeo, quaffleMat);
  group.add(quaffle);

  const dummy = new THREE.Object3D();
  const trailDummy = new THREE.Object3D();
  const pos = { x: 0, y: 0, z: 0 };
  const next = { x: 0, y: 0, z: 0 };
  const vPos = new THREE.Vector3();
  const vNext = new THREE.Vector3();
  function update(t: number): void {
    for (let i = 0; i < PLAYER_COUNT; i++) {
      flyerPosition(i, t, pos);
      flyerPosition(i, t + 0.4, next);
      dummy.position.set(pos.x, pos.y, pos.z);
      vNext.set(next.x, next.y, next.z);
      dummy.up.set(0, 1, 0);
      dummy.lookAt(vNext);
      // Gentle banking into the turn (chasers sweep the ellipse,
      // the Keeper sways on hover).
      dummy.rotateZ(i >= 3 ? Math.sin(t * 0.8) * 0.1 : Math.sin(t * 0.35 + i * 2.1) * 0.18);
      dummy.updateMatrix();
      riders.setMatrixAt(i, dummy.matrix);
      // Air ribbon anchored at the bristle tail, length by role:
      // chasers stream at pace, the hovering Keeper barely trails.
      trailDummy.position.copy(dummy.position);
      trailDummy.quaternion.copy(dummy.quaternion);
      trailDummy.translateZ(-1.0);
      trailDummy.scale.set(1, 1, i >= 3 ? 0.35 : 1.15);
      trailDummy.updateMatrix();
      trails.setMatrixAt(i, trailDummy.matrix);
    }
    riders.instanceMatrix.needsUpdate = true;
    trails.instanceMatrix.needsUpdate = true;
    quafflePosition(t, pos);
    vPos.set(pos.x, pos.y, pos.z);
    quaffle.position.copy(vPos);
  }
  update(0);
  return { group, update };
}
