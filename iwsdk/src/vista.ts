// vista.ts — Highlands dressing on the continuous terrain: multi-tier
// pine/spruce clusters (2 instanced draws) seated on terrainHeight.

import * as THREE from '@iwsdk/core';
import type { Scene, InstancedMesh } from '@iwsdk/core';
import { buildTerrain, terrainHeight } from './terrain.js';
import type { TerrainVisual } from './terrain.js';

export const CASTLE_ANCHOR = new THREE.Vector3(48, 0, -178);
export const VISTA_APRON_RADIUS = 88;
/** @deprecated alias kept for older imports — use terrainHeight. */
export const foothillHeight = terrainHeight;

export type VistaVisual = {
  terrain: TerrainVisual;
  pines: InstancedMesh;
  spruces: InstancedMesh;
};

function hash01(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function xform(
  geo: THREE.BufferGeometry,
  px: number, py: number, pz: number,
  rx: number, ry: number, rz: number,
  sx: number, sy: number, sz: number,
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.applyMatrix4(new THREE.Matrix4().compose(
    new THREE.Vector3(px, py, pz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz),
  ));
  return g;
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0;
  for (const p of parts) total += (p.attributes.position as THREE.BufferAttribute).count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  const col = new Float32Array(total * 3);
  let off = 0;
  for (const p of parts) {
    const n = (p.attributes.position as THREE.BufferAttribute).count;
    pos.set((p.attributes.position as THREE.BufferAttribute).array as Float32Array, off * 3);
    const na = p.attributes.normal as THREE.BufferAttribute | undefined;
    if (na) nor.set(na.array as Float32Array, off * 3);
    const u = p.attributes.uv as THREE.BufferAttribute | undefined;
    if (u) uv.set(u.array as Float32Array, off * 2);
    const c = p.attributes.color as THREE.BufferAttribute | undefined;
    if (c) col.set(c.array as Float32Array, off * 3);
    off += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

const MOSS = new THREE.Color(0x49683a);

function tintGeo(geo: THREE.BufferGeometry, hex: number, shadeY = 0.22): THREE.BufferGeometry {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const n = pos.count;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const nor = geo.attributes.normal as THREE.BufferAttribute;
  const c = new THREE.Color(hex);
  const tmp = new THREE.Color();
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const ny = nor.getY(i);
    const s = 1 - shadeY + shadeY * (ny * 0.5 + 0.5);
    tmp.copy(c).multiplyScalar(s);
    // Patchy moss speckle (position-hashed so duplicated verts agree):
    // breaks the flat cone wash into natural spruce-to-moss variation.
    const hx = Math.sin(pos.getX(i) * 12.9 + pos.getY(i) * 78.2 + pos.getZ(i) * 37.7) * 43758.5453;
    const h1 = hx - Math.floor(hx);
    if (h1 > 0.8) tmp.lerp(MOSS, Math.min(0.45, (h1 - 0.8) * 2.2) * s);
    arr[i * 3] = tmp.r;
    arr[i * 3 + 1] = tmp.g;
    arr[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

// Irregular bough cone (Pass 3): radial jitter + base droop + centre
// offset + tilt, so tiers read as organic multi-bough conifers — not
// smooth stacked Monopoly cones. Same 6 tris as the old plain cone.
function boughCone(
  r: number, h: number, y: number, seed: number,
  ox: number, oz: number, tiltX: number, tiltZ: number, hex: number,
): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(r, h, 5, 1, true);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const yy = pos.getY(i);
    const z = pos.getZ(i);
    const rad = Math.hypot(x, z);
    if (rad > 0.01) {
      const ang = Math.atan2(z, x);
      const sc = 1 + 0.17 * Math.sin(ang * 3 + seed) + 0.08 * Math.sin(ang * 5 - seed * 1.7);
      const t = (yy + h / 2) / h; // 0 base → 1 apex
      pos.setX(i, x * sc);
      pos.setZ(i, z * sc);
      pos.setY(i, yy - (1 - t) * (1 - t) * r * 0.28); // drooping bough edge
    }
  }
  g.rotateX(tiltX);
  g.rotateZ(tiltZ);
  g.translate(ox, y, oz);
  g.computeVertexNormals();
  return tintGeo(g, hex, 0.34);
}

// Drooping side bough: small cone whose apex points outward-down
// from the trunk at a tier base (the skirt that breaks the cone stack).
function sideBough(r: number, h: number, ang: number, y: number, hex: number): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(r, h, 5, 1, true);
  g.translate(0, h / 2, 0); // base at origin, apex up
  g.rotateZ(-2.25); // apex now points out-down (+X, −Y)
  g.rotateY(-ang);
  g.translate(Math.cos(ang) * r * 0.35, y, Math.sin(ang) * r * 0.35);
  g.computeVertexNormals();
  return tintGeo(g, hex, 0.3);
}

// Natural Forbidden Forest conifers (Pass 3): deep spruce-to-moss
// palettes, jittered drooping bough tiers with centre offsets and
// tilts, plus drooping side-bough skirts — replacing the smooth
// bright-green stacked cones. Open-ended parts only (caps buried in
// the tier above); still exactly 2 instanced draws for all trees.
function makePineGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(tintGeo(xform(new THREE.CylinderGeometry(0.17, 0.3, 2.8, 5, 1, true), 0, 1.0, 0, 0, 0, 0, 1, 1, 1), 0x4a3218, 0.18));
  // [radius, height, centreY, colour, seed, ox, oz, tiltX, tiltZ]
  const tiers: [number, number, number, number, number, number, number, number, number][] = [
    [1.9, 2.5, 2.7, 0x16281c, 1.3, 0.10, -0.06, 0.05, -0.04],
    [1.48, 2.15, 3.85, 0x1b3624, 4.1, -0.12, 0.09, -0.06, 0.07],
    [1.02, 1.85, 4.85, 0x224430, 7.7, 0.07, 0.11, 0.08, 0.03],
    [0.56, 1.55, 5.75, 0x2b5240, 11.2, -0.04, -0.08, -0.04, -0.06],
  ];
  for (const [rad, h, y, hex, seed, ox, oz, tx, tz] of tiers) {
    parts.push(boughCone(rad, h, y, seed, ox, oz, tx, tz, hex));
  }
  // Drooping side boughs at the two lowest tiers.
  parts.push(sideBough(0.85, 1.5, 0.6, 2.1, 0x1b3624));
  parts.push(sideBough(0.8, 1.4, 2.8, 2.3, 0x16281c));
  parts.push(sideBough(0.62, 1.2, 4.4, 3.3, 0x224430));
  parts.push(sideBough(0.58, 1.1, 5.6, 3.5, 0x1b3624));
  return mergeParts(parts);
}

function makeSpruceGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(tintGeo(xform(new THREE.CylinderGeometry(0.13, 0.24, 3.2, 5, 1, true), 0, 1.1, 0, 0, 0, 0, 1, 1, 1), 0x3a2814, 0.18));
  const tiers: [number, number, number, number, number, number, number, number, number][] = [
    [1.28, 2.3, 2.9, 0x12241a, 2.2, 0.08, 0.05, 0.04, 0.05],
    [1.06, 2.05, 4.05, 0x18301f, 5.9, -0.07, -0.10, -0.05, -0.04],
    [0.84, 1.85, 5.05, 0x1f3f2a, 9.4, 0.10, -0.04, 0.06, -0.07],
    [0.56, 1.65, 6.0, 0x274c34, 13.1, -0.05, 0.07, -0.03, 0.04],
    [0.29, 1.35, 6.85, 0x2f5a3e, 17.6, 0.03, -0.03, 0.05, 0.02],
  ];
  for (const [rad, h, y, hex, seed, ox, oz, tx, tz] of tiers) {
    parts.push(boughCone(rad, h, y, seed, ox, oz, tx, tz, hex));
  }
  parts.push(sideBough(0.6, 1.2, 1.4, 2.6, 0x18301f));
  parts.push(sideBough(0.55, 1.1, 3.9, 3.2, 0x1f3f2a));
  parts.push(sideBough(0.48, 1.0, 5.9, 3.9, 0x18301f));
  return mergeParts(parts);
}

type TreeSpot = {
  x: number; z: number; s: number; yaw: number; tint: number;
  lean: number; leanDir: number;
};

function plantTrees(
  geo: THREE.BufferGeometry,
  mat: THREE.MeshStandardMaterial,
  spots: TreeSpot[],
): InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, spots.length));
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const qYaw = new THREE.Quaternion();
  const qLean = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const axis = new THREE.Vector3();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const c = new THREE.Color();
  for (let i = 0; i < spots.length; i++) {
    const sp = spots[i]!;
    // Trunk buried slightly into the sculpted ground — nothing floats.
    p.set(sp.x, terrainHeight(sp.x, sp.z) - 0.35 * sp.s, sp.z);
    qYaw.setFromAxisAngle(up, sp.yaw);
    // Subtle organic lean (≤3.5°) in a per-tree direction.
    axis.set(Math.cos(sp.leanDir), 0, Math.sin(sp.leanDir));
    qLean.setFromAxisAngle(axis, sp.lean);
    q.copy(qYaw).multiply(qLean);
    s.set(sp.s, sp.s * (0.92 + (sp.tint % 7) * 0.02), sp.s);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, c.setHex(sp.tint));
  }
  mesh.count = spots.length;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  return mesh;
}

// Dense organic groves (Pass 2): trees cluster in natural stands on
// the rolling embankments framing the stadium instead of sparse evenly
// spaced solo cones. ~230 instanced conifers in the same 2 draws,
// on the new close-in knolls where they silhouette against sky and
// heather slopes. Every spot is seated by plantTrees on terrainHeight.
function treeSpots(kind: 'pine' | 'spruce'): TreeSpot[] {
  const out: TreeSpot[] = [];
  const groves = kind === 'pine' ? 26 : 20;
  const seed = kind === 'pine' ? 17 : 91;
  // Deep natural tints (Pass 3): instance colour now darkens the
  // deep-spruce vertex colours instead of bleaching them bright.
  const tints = kind === 'pine'
    ? [0xd8e2cc, 0xc2d4b8, 0xb4c8ac, 0xe2dcc4, 0xaec4a4]
    : [0xc8d8c2, 0xb2c4b2, 0xd4e0c8, 0xb8c8b0, 0xa4bca2];
  for (let g = 0; g < groves; g++) {
    const gu = hash01(seed + g * 5.7);
    const gv = hash01(seed + g * 11.3 + 4);
    const gw = hash01(seed + g * 19.1 + 9);
    // Grove centres in three bands: near framing ring (96–145 m),
    // mid knolls (145–240 m), and the castle-valley approach.
    let gr: number;
    let ga: number;
    const band = g % 3;
    if (band === 0) {
      gr = 98 + gu * 47;
      ga = (g / groves) * Math.PI * 2 * 1.35 + gv * 0.8;
    } else if (band === 1) {
      gr = 145 + gu * 95;
      ga = (g / groves) * Math.PI * 2 * 1.9 + gv * 0.9;
    } else {
      ga = Math.atan2(CASTLE_ANCHOR.z, CASTLE_ANCHOR.x) + (gu - 0.5) * 1.5;
      gr = Math.hypot(CASTLE_ANCHOR.x, CASTLE_ANCHOR.z) - 40 - gv * 70;
    }
    const gcx = Math.cos(ga) * gr;
    const gcz = Math.sin(ga) * gr;
    const members = 4 + Math.floor(gw * 4); // 4–7 trees per grove
    for (let k = 0; k < members; k++) {
      const i = g * 9 + k;
      const u = hash01(seed + i * 3.1);
      const v = hash01(seed + i * 7.7 + 4);
      const w = hash01(seed + i * 13.3 + 9);
      // Clustered offset: tight core with a few outliers.
      const spread = k === 0 ? 2.5 : 5 + v * 11;
      const ang2 = u * Math.PI * 2;
      const x = gcx + Math.cos(ang2) * spread;
      const z = gcz + Math.sin(ang2) * spread;
      if (Math.hypot(x - CASTLE_ANCHOR.x, z - CASTLE_ANCHOR.z) < 32) continue;
      if (Math.hypot(x, z) < 94) continue;
      const ld = Math.hypot((x - 205) / 1.25, z + 262);
      if (ld < 86) continue;
      // Keep trees off the approach road corridor (x≈18–44, z −38…−122).
      if (x > 8 && x < 58 && z < -30 && z > -135 && Math.abs(x - (30 + z * 0.12)) < 9) continue;
      const s = kind === 'pine' ? 0.85 + w * 1.05 : 0.95 + w * 1.15;
      out.push({
        x, z, s,
        yaw: w * Math.PI * 2,
        tint: tints[i % tints.length]!,
        lean: (hash01(i * 2.9) - 0.5) * 0.12,
        leanDir: hash01(i * 4.3) * Math.PI * 2,
      });
    }
  }
  return out;
}

export function buildVista(scene: Scene, sunDir: THREE.Vector3): VistaVisual {
  const terrain = buildTerrain(scene, sunDir);
  const treeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.95,
    metalness: 0,
    vertexColors: true,
    envMapIntensity: 0.1,
  });
  const pines = plantTrees(makePineGeo(), treeMat, treeSpots('pine'));
  const spruces = plantTrees(makeSpruceGeo(), treeMat, treeSpots('spruce'));
  scene.add(pines);
  scene.add(spruces);
  return { terrain, pines, spruces };
}
