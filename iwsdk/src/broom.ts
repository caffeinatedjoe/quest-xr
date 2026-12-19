// broom.js — the player's broom: a sculpted ash/mahogany shaft with a
// leather grip, brass ferrules, and a layered birch-twig tail. Built
// along local -Z: the front tip (nose) is at -Z, the bristles trail at
// +Z. Length about 1.5 m so both hands can grip it.
//
// PERF: wood/leather/bristles merge into one mesh; brass bands/ferrules
// are a second MeshStandardMaterial so they catch the baked env map.
// 2 draw calls, ≤4500 triangles. Pivot/grab/orientation live in
// broom-control.ts and must not change here. No external assets.

import * as THREE from '@iwsdk/core';
import type { Group } from '@iwsdk/core';
import { pbrMaps } from './textures.js';

export const BROOM_LENGTH = 1.5;
// Local offsets along the stick: front tip, rear grip end.
export const BROOM_TIP_Z = -BROOM_LENGTH / 2;
export const BROOM_REAR_Z = BROOM_LENGTH / 2;

function makeWoodTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const base = ctx.createLinearGradient(0, 0, 0, 128);
  base.addColorStop(0, '#6b3a1e');
  base.addColorStop(0.35, '#8a4e28');
  base.addColorStop(0.7, '#c4894a');
  base.addColorStop(1, '#5c3018');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 512, 128);
  // Growth-ring streaks (ash/mahogany).
  for (let i = 0; i < 70; i++) {
    const y = (i / 70) * 128 + (Math.sin(i * 1.7) * 3);
    const dark = i % 3 !== 0;
    ctx.strokeStyle = dark ? 'rgba(40,18,8,0.38)' : 'rgba(232,196,140,0.28)';
    ctx.lineWidth = dark ? 1.2 + (i % 4) * 0.4 : 0.8;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(140, y + Math.sin(i) * 5, 320, y - Math.cos(i * 0.7) * 4, 512, y + Math.sin(i * 1.3) * 3);
    ctx.stroke();
  }
  // Pores / ray flecks.
  ctx.fillStyle = 'rgba(30,14,6,0.22)';
  for (let i = 0; i < 900; i++) {
    ctx.fillRect(Math.random() * 512, Math.random() * 128, 1 + (Math.random() < 0.15 ? 2 : 0), 1);
  }
  ctx.fillStyle = 'rgba(236,210,160,0.16)';
  for (let i = 0; i < 220; i++) {
    ctx.fillRect(Math.random() * 512, Math.random() * 128, 3, 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return tex;
}

function colored(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(hex);
  const n = (g.attributes.position as THREE.BufferAttribute).count;
  const arr = new Float32Array(n * 3);
  const nor = g.attributes.normal as THREE.BufferAttribute | undefined;
  for (let i = 0; i < n; i++) {
    const ny = nor ? nor.getY(i) : 0;
    const shade = 0.68 + 0.32 * (ny * 0.5 + 0.5);
    arr[i * 3] = c.r * shade;
    arr[i * 3 + 1] = c.g * shade;
    arr[i * 3 + 2] = c.b * shade;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

// Lerp vertex colour along the geometry's Y extent (pre-transform).
// Used for bristle AO: dark at the binding, warm at the free tip.
function coloredAlongY(geo: THREE.BufferGeometry, hexBase: number, hexTip: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const pos = g.attributes.position as THREE.BufferAttribute;
  const n = pos.count;
  let ymin = Infinity;
  let ymax = -Infinity;
  for (let i = 0; i < n; i++) {
    const y = pos.getY(i);
    if (y < ymin) ymin = y;
    if (y > ymax) ymax = y;
  }
  const span = ymax - ymin || 1;
  const a = new THREE.Color(hexBase);
  const b = new THREE.Color(hexTip);
  const tmp = new THREE.Color();
  const arr = new Float32Array(n * 3);
  const nor = g.attributes.normal as THREE.BufferAttribute | undefined;
  for (let i = 0; i < n; i++) {
    const t = (pos.getY(i) - ymin) / span;
    tmp.copy(a).lerp(b, t);
    const ny = nor ? nor.getY(i) : 0;
    const shade = 0.78 + 0.22 * (ny * 0.5 + 0.5);
    arr[i * 3] = tmp.r * shade;
    arr[i * 3 + 1] = tmp.g * shade;
    arr[i * 3 + 2] = tmp.b * shade;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

function xform(
  geo: THREE.BufferGeometry,
  px: number, py: number, pz: number,
  rx: number, ry: number, rz: number,
  sx: number, sy: number, sz: number,
): THREE.BufferGeometry {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(px, py, pz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz),
  );
  geo.applyMatrix4(m);
  return geo;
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
    nor.set((p.attributes.normal as THREE.BufferAttribute).array as Float32Array, off * 3);
    const u = p.attributes.uv as THREE.BufferAttribute | undefined;
    if (u) uv.set(u.array as Float32Array, off * 2);
    col.set((p.attributes.color as THREE.BufferAttribute).array as Float32Array, off * 3);
    off += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

function makeShaftGeo(): THREE.BufferGeometry {
  // radiusTop at +Y (becomes +Z rear after rotateX), radiusBottom at tip.
  const geo = new THREE.CylinderGeometry(0.031, 0.0165, BROOM_LENGTH, 10, 3);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = (y + BROOM_LENGTH / 2) / BROOM_LENGTH;
    // After rotateX(π/2), broom Y = −oldZ; push oldZ so the tail droops.
    const sag = 0.016 * t * t;
    const belly = 1 + 0.07 * Math.sin(t * Math.PI);
    pos.setX(i, pos.getX(i) * belly);
    pos.setZ(i, pos.getZ(i) * belly + sag);
  }
  geo.computeVertexNormals();
  return xform(geo, 0, 0, 0, Math.PI / 2, 0, 0, 1, 1, 1);
}

function addTwig(
  parts: THREE.BufferGeometry[],
  a: number, spreadX: number, spreadY: number, len: number, midZ: number,
  r0: number, r1: number, hexBase: number, hexTip: number,
): void {
  const ex = Math.cos(a) * spreadX;
  const ey = Math.sin(a) * spreadY - 0.018;
  const tiltX = Math.atan2(ey, len);
  const tiltY = -Math.atan2(ex, len);
  parts.push(coloredAlongY(xform(
    new THREE.CylinderGeometry(r0, r1, len, 5, 1, true),
    ex * 0.5, ey * 0.5, midZ, tiltX + Math.PI / 2, 0, tiltY, 1, 1, 1,
  ), hexBase, hexTip));
}

export function buildBroom(): Group {
  const group = new THREE.Group();
  const wood: THREE.BufferGeometry[] = [];
  const brass: THREE.BufferGeometry[] = [];
  const ASH = 0xc48a52;
  const MAH = 0x7a3f22;
  const LEATHER = 0x4a2a18;
  const LEATHER_RIB = 0x2e180e;
  const BIRCH_DARK = 0x4a3214;
  const BIRCH_WARM = 0xe0c07a;
  const BIRCH_MID = 0xb89048;
  const BRASS = 0xd8b46a;

  wood.push(colored(makeShaftGeo(), ASH));

  // Stitched / ribbed leather wrap at the forward-hand zone, centred
  // on broom-control gripLocalZ (−0.20) so both hands land on leather.
  wood.push(colored(xform(
    new THREE.CylinderGeometry(0.038, 0.040, 0.34, 10, 2),
    0, 0, -0.20, Math.PI / 2, 0, 0, 1, 1, 1,
  ), LEATHER));
  for (let i = 0; i < 7; i++) {
    const z = -0.34 + i * 0.047;
    wood.push(colored(xform(
      new THREE.TorusGeometry(0.040, 0.0045, 5, 10),
      0, 0, z, 0, 0, 0, 1, 1, 1,
    ), LEATHER_RIB));
  }
  const helix: THREE.Vector3[] = [];
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    const z = -0.36 + t * 0.32;
    const a = t * Math.PI * 5.5;
    helix.push(new THREE.Vector3(Math.cos(a) * 0.042, Math.sin(a) * 0.042, z));
  }
  wood.push(colored(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(helix), 20, 0.0028, 4, false),
    0x1c0e08,
  ));

  // Layered birch tail: inner core, mid bundle, splayed outer twigs.
  // Vertex AO is dark at the binding and warms toward the free tips.
  wood.push(coloredAlongY(xform(
    new THREE.ConeGeometry(0.16, 0.52, 12, 1, true),
    0, -0.02, BROOM_REAR_Z + 0.22, -Math.PI / 2 + 0.1, 0, 0, 1, 0.72, 1,
  ), BIRCH_DARK, BIRCH_MID));
  wood.push(coloredAlongY(xform(
    new THREE.ConeGeometry(0.26, 0.68, 14, 1, true),
    0, -0.04, BROOM_REAR_Z + 0.30, -Math.PI / 2 + 0.14, 0, 0, 1, 0.58, 1,
  ), 0x5a3c18, BIRCH_WARM));

  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2 + 0.05;
    addTwig(wood, a, 0.23, 0.12, 0.70, BROOM_REAR_Z + 0.32, 0.0038, 0.0075, BIRCH_DARK, BIRCH_WARM);
  }
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2 + 0.18;
    addTwig(wood, a, 0.13, 0.07, 0.52, BROOM_REAR_Z + 0.24, 0.0032, 0.0065, BIRCH_DARK, BIRCH_MID);
  }
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + 0.31;
    addTwig(wood, a, 0.07, 0.04, 0.40, BROOM_REAR_Z + 0.16, 0.0028, 0.0055, MAH, BIRCH_MID);
  }

  // Rear leather binding (wood group) plus brass ferrules (metal group).
  wood.push(colored(xform(
    new THREE.CylinderGeometry(0.068, 0.078, 0.18, 10, 1),
    0, 0, BROOM_REAR_Z + 0.02, Math.PI / 2, 0, 0, 1, 1, 1,
  ), 0x6a4024));

  // Tip ferrule + cap.
  brass.push(colored(xform(
    new THREE.CylinderGeometry(0.018, 0.020, 0.055, 8, 1),
    0, 0, BROOM_TIP_Z + 0.028, Math.PI / 2, 0, 0, 1, 1, 1,
  ), BRASS));
  brass.push(colored(xform(
    new THREE.TorusGeometry(0.019, 0.0045, 5, 12),
    0, 0, BROOM_TIP_Z + 0.052, 0, 0, 0, 1, 1, 1,
  ), BRASS));
  brass.push(colored(xform(
    new THREE.SphereGeometry(0.022, 8, 6),
    0, 0, BROOM_TIP_Z, 0, 0, 0, 1, 1, 1,
  ), 0xc9a45c));

  // Grip-end brass rings (one at each leather edge).
  for (const z of [-0.38, -0.03]) {
    brass.push(colored(xform(
      new THREE.TorusGeometry(0.041, 0.006, 5, 12),
      0, 0, z, 0, 0, 0, 1, 1, 1,
    ), BRASS));
  }
  // Binding ferrules where bristles meet the stick.
  for (const z of [BROOM_REAR_Z - 0.05, BROOM_REAR_Z + 0.02, BROOM_REAR_Z + 0.09]) {
    brass.push(colored(xform(
      new THREE.TorusGeometry(0.076, 0.011, 5, 14),
      0, 0, z, 0, 0, 0, 1, 1, 1,
    ), BRASS));
  }

  const woodPbr = pbrMaps('wood', 2);
  const woodMat = new THREE.MeshStandardMaterial({
    map: makeWoodTexture(),
    // metalnessMap (green ~0.9) x metalness 0.03 is negligible on
    // wood but makes this program identical to the gold/brass one.
    metalnessMap: pbrMaps('metal', 1, true).metalnessMap,
    // Leather ships no albedo file: base colour (canvas wood map +
    // vertex colours) carries the tone; load only its normal map.
    normalMap: pbrMaps('leather', 2, false, { albedo: false, roughness: false }).normalMap,
    roughnessMap: woodPbr.roughnessMap,
    vertexColors: true,
    roughness: 1,
    metalness: 0.03,
    envMapIntensity: 0.4,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    ...pbrMaps('metal', 1, true),
    color: 0xffffff,
    vertexColors: true,
    metalness: 1.0,
    roughness: 0.38,
    envMapIntensity: 1.5,
  });
  group.add(new THREE.Mesh(mergeParts(wood), woodMat));
  group.add(new THREE.Mesh(mergeParts(brass), brassMat));
  return group;
}
