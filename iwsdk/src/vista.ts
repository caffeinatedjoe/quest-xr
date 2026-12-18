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

function tintGeo(geo: THREE.BufferGeometry, hex: number, shadeY = 0.22): THREE.BufferGeometry {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const n = pos.count;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const nor = geo.attributes.normal as THREE.BufferAttribute;
  const c = new THREE.Color(hex);
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const ny = nor.getY(i);
    const s = 1 - shadeY + shadeY * (ny * 0.5 + 0.5);
    arr[i * 3] = c.r * s;
    arr[i * 3 + 1] = c.g * s;
    arr[i * 3 + 2] = c.b * s;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

// Open-ended trunks/cones (Pass 2 reclaim): caps are buried inside
// the tier above, so dropping them halves tree cost with zero visual
// change at distance — the saving funds ~60 more trees.
function makePineGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(tintGeo(xform(new THREE.CylinderGeometry(0.17, 0.3, 2.8, 6, 1, true), 0, 1.0, 0, 0, 0, 0, 1, 1, 1), 0x4a3218, 0.18));
  const tiers: [number, number, number, number][] = [
    [1.9, 2.4, 2.7, 0x1c4a28],
    [1.45, 2.1, 3.8, 0x245830],
    [1.0, 1.8, 4.8, 0x2c6640],
    [0.55, 1.5, 5.7, 0x387048],
  ];
  for (const [rad, h, y, hex] of tiers) {
    parts.push(tintGeo(xform(new THREE.ConeGeometry(rad, h, 6, 1, true), 0, y, 0, 0, 0, 0, 1, 1, 1), hex, 0.3));
  }
  return mergeParts(parts);
}

function makeSpruceGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(tintGeo(xform(new THREE.CylinderGeometry(0.13, 0.24, 3.2, 6, 1, true), 0, 1.1, 0, 0, 0, 0, 1, 1, 1), 0x3a2814, 0.18));
  const tiers: [number, number, number][] = [
    [1.25, 2.2, 2.9], [1.05, 2.0, 4.0], [0.82, 1.8, 5.0], [0.55, 1.6, 5.95], [0.28, 1.3, 6.8],
  ];
  const greens = [0x163820, 0x1c4a28, 0x215430, 0x2a6040, 0x33704a];
  for (let i = 0; i < tiers.length; i++) {
    const [rad, h, y] = tiers[i]!;
    parts.push(tintGeo(xform(new THREE.ConeGeometry(rad, h, 6, 1, true), 0, y, 0, 0, 0, 0, 1, 1, 1), greens[i]!, 0.3));
  }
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
  const tints = kind === 'pine'
    ? [0xe8f0e4, 0xd4e8d0, 0xc8dcc4, 0xf0e8d8, 0xbdd4b4]
    : [0xd8e8d4, 0xc4dcc8, 0xe4f0dc, 0xc8d4c0, 0xaec8ae];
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
    roughness: 0.92,
    metalness: 0,
    vertexColors: true,
    envMapIntensity: 0.18,
  });
  const pines = plantTrees(makePineGeo(), treeMat, treeSpots('pine'));
  const spruces = plantTrees(makeSpruceGeo(), treeMat, treeSpots('spruce'));
  scene.add(pines);
  scene.add(spruces);
  return { terrain, pines, spruces };
}
