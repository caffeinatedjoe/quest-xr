// castle.ts — Hogwarts-style Gothic keep on a craggy Highland cliff.
// Silhouette-first, 3 draw calls (stone, slate roofs, emissive windows),
// ≤25k triangles. Baked vertex-color AO + sunward gold rim; no shadow maps.

import * as THREE from '@iwsdk/core';
import type { Scene, Group, Mesh } from '@iwsdk/core';
import { CASTLE_ANCHOR } from './vista.js';
import { terrainHeight } from './terrain.js';
import { pbrMaps } from './textures.js';

const STONE = 0x8a8174;
const ROCK = 0x5c5348;
const SLATE = 0x3a4450;
const SLATE_LIT = 0x6a7380;
const WINDOW = 0xffc078;

export type CastleVisual = {
  group: Group;
  stone: Mesh;
  roofs: Mesh;
  windows: Mesh;
};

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

function hash01(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function bakeLit(
  geo: THREE.BufferGeometry,
  hex: number,
  sunDir: THREE.Vector3,
  opts: { yRef?: number; yRange?: number; rim?: number; crevice?: number } = {},
): THREE.BufferGeometry {
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const nor = geo.attributes.normal as THREE.BufferAttribute;
  const n = pos.count;
  const base = new THREE.Color(hex);
  const warm = new THREE.Color(0xffd090);
  const tmp = new THREE.Color();
  const N = new THREE.Vector3();
  const arr = new Float32Array(n * 3);
  const yRef = opts.yRef ?? CASTLE_ANCHOR.y;
  const yRange = opts.yRange ?? 40;
  const rim = opts.rim ?? 0.28;
  const creviceK = opts.crevice ?? 0.55;
  for (let i = 0; i < n; i++) {
    N.set(nor.getX(i), nor.getY(i), nor.getZ(i)).normalize();
    const ndl = Math.max(0, N.dot(sunDir));
    const y = pos.getY(i);
    const h = Math.max(0, Math.min(1, (y - yRef) / yRange));
    const down = Math.max(0, -N.y);
    const ao = (0.52 + 0.48 * h) * (1 - down * creviceK);
    tmp.copy(base);
    tmp.lerp(warm, ndl * rim);
    const s = ao * (0.62 + 0.38 * ndl);
    arr[i * 3] = tmp.r * s;
    arr[i * 3 + 1] = tmp.g * s;
    arr[i * 3 + 2] = tmp.b * s;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function box(
  w: number, h: number, d: number,
  x: number, y: number, z: number,
  rx = 0, ry = 0, rz = 0,
): THREE.BufferGeometry {
  return xform(new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz, 1, 1, 1);
}

function cyl(
  rTop: number, rBot: number, h: number, segs: number,
  x: number, y: number, z: number, ry = 0,
): THREE.BufferGeometry {
  return xform(new THREE.CylinderGeometry(rTop, rBot, h, segs, 1), x, y, z, 0, ry, 0, 1, 1, 1);
}

function cone(
  r: number, h: number, segs: number,
  x: number, y: number, z: number,
): THREE.BufferGeometry {
  return xform(new THREE.ConeGeometry(r, h, segs, 1), x, y, z, 0, 0, 0, 1, 1, 1);
}

function makeStoneTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = 512;
  cv.height = 512;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#6e675c';
  ctx.fillRect(0, 0, 512, 512);
  const bh = 42;
  const bw = 96;
  for (let row = 0; row < 512 / bh; row++) {
    const off = row % 2 ? -bw / 2 : 0;
    for (let col = -1; col < 512 / bw + 1; col++) {
      const l = 42 + ((row * 31 + col * 17) % 14);
      ctx.fillStyle = `hsl(32, 10%, ${l}%)`;
      ctx.fillRect(off + col * bw + 2, row * bh + 2, bw - 4, bh - 4);
    }
  }
  ctx.fillStyle = 'rgba(0,0,0,0.08)';
  for (let i = 0; i < 1800; i++) ctx.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  return t;
}

function craggyCliff(ax: number, az: number): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(1, 1, 1, 14, 9, 16);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = hash01(i * 1.7 + 3.3);
    const n2 = hash01(i * 4.1 + 8);
    // Taper toward a prow facing the pitch (+Z) and flare the base.
    const prow = 1 + Math.max(0, z) * 0.22;
    const base = 1.08 - y * 0.16;
    let px = x * base * (0.92 + n * 0.14);
    let py = y;
    let pz = z * prow * (0.9 + n2 * 0.12);
    if (y > 0.28) {
      px += (n - 0.5) * 0.08;
      pz += (n2 - 0.5) * 0.07;
    }
    pos.setXYZ(i, px, py, pz);
  }
  geo.computeVertexNormals();
  // Base buried well below terrainHeight() so the crag grows out of
  // the sculpted hill — never a floating box.
  return xform(geo, ax + 4, 2, az + 6, 0, 0.12, 0, 52, 66, 64);
}

function battlements(
  cx: number, y: number, cz: number,
  len: number, alongX: boolean, count: number,
): THREE.BufferGeometry[] {
  const parts: THREE.BufferGeometry[] = [];
  const wallH = 3.2;
  const wallT = 1.35;
  if (alongX) {
    parts.push(box(len, wallH, wallT, cx, y + wallH / 2, cz));
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : (i / (count - 1) - 0.5);
      parts.push(box(1.15, 1.35, 1.55, cx + t * (len - 1.4), y + wallH + 0.65, cz));
    }
  } else {
    parts.push(box(wallT, wallH, len, cx, y + wallH / 2, cz));
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0 : (i / (count - 1) - 0.5);
      parts.push(box(1.55, 1.35, 1.15, cx, y + wallH + 0.65, cz + t * (len - 1.4)));
    }
  }
  return parts;
}

function turret(
  stone: THREE.BufferGeometry[],
  roofs: THREE.BufferGeometry[],
  windows: THREE.BufferGeometry[],
  x: number, z: number, baseY: number, h: number, r: number, sunDir: THREE.Vector3,
): void {
  stone.push(bakeLit(cyl(r * 0.92, r, h, 8, x, baseY + h / 2, z), STONE, sunDir, { yRef: baseY, yRange: h + 8, rim: 0.3 }));
  stone.push(bakeLit(cyl(r * 1.12, r * 1.12, 1.1, 8, x, baseY + h + 0.4, z), STONE, sunDir, { yRef: baseY, yRange: h + 8 }));
  // Merlons around the crown.
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    stone.push(bakeLit(
      box(0.7, 1.15, 0.55, x + Math.cos(a) * r * 0.95, baseY + h + 1.15, z + Math.sin(a) * r * 0.95, 0, a, 0),
      STONE, sunDir, { yRef: baseY, yRange: h + 8 },
    ));
  }
  roofs.push(bakeLit(
    cone(r * 1.22, h * 0.42, 8, x, baseY + h + 1.2 + h * 0.21, z),
    SLATE, sunDir, { yRef: baseY + h, yRange: 12, rim: 0.22 },
  ));
  // Two glowing lancets on the pitch-facing side (+Z).
  windows.push(box(0.55, 1.7, 0.18, x, baseY + h * 0.55, z + r * 0.92));
  windows.push(box(0.45, 1.35, 0.18, x + r * 0.55, baseY + h * 0.72, z + r * 0.7, 0, 0.6, 0));
}

export function buildCastle(scene: Scene, sunDir: THREE.Vector3): CastleVisual {
  const ax = CASTLE_ANCHOR.x;
  const az = CASTLE_ANCHOR.z;
  const top = 33;
  const stone: THREE.BufferGeometry[] = [];
  const roofs: THREE.BufferGeometry[] = [];
  const windows: THREE.BufferGeometry[] = [];

  // Craggy promontory + extra outcrops.
  stone.push(bakeLit(craggyCliff(ax, az), ROCK, sunDir, { yRef: 0, yRange: 36, rim: 0.2, crevice: 0.62 }));
  stone.push(bakeLit(xform(new THREE.ConeGeometry(14, 22, 7, 3), ax - 18, 10, az + 22, 0.15, 0.4, 0.05, 1.1, 1, 0.8), ROCK, sunDir, { yRef: 0, yRange: 28, crevice: 0.7 }));
  stone.push(bakeLit(xform(new THREE.ConeGeometry(11, 18, 6, 2), ax + 22, 8, az + 8, -0.1, -0.3, 0.1, 1, 1, 0.85), ROCK, sunDir, { yRef: 0, yRange: 24, crevice: 0.7 }));
  stone.push(bakeLit(box(18, 8, 16, ax + 6, 4, az + 28, 0.08, 0.2, -0.04), ROCK, sunDir, { yRef: 0, yRange: 20 }));

  // Arched viaduct from the valley up to the gate (pitch side, −X).
  const vx0 = ax - 36;
  const vz0 = az + 52;
  const vx1 = ax - 10;
  const vz1 = az + 14;
  const spans = 4;
  for (let i = 0; i < spans; i++) {
    const t = i / (spans - 1);
    const x = vx0 + (vx1 - vx0) * t;
    const z = vz0 + (vz1 - vz0) * t;
    const yTop = 8 + t * (top - 10);
    const pierH = yTop - 1;
    // Piers extend below local terrainHeight() — grounded, never floating.
    const pierBase = Math.min(-2, terrainHeight(x, z) - 3);
    stone.push(bakeLit(box(3.2, pierH - pierBase, 4.2, x, (pierH + pierBase) / 2, z, 0, 0.32, 0), STONE, sunDir, { yRef: 0, yRange: top, rim: 0.24 }));
    const archR = 4.4;
    stone.push(bakeLit(
      xform(new THREE.TorusGeometry(archR, 0.85, 6, 10, Math.PI), x + 4.2, 2.2 + t * 8, z - 3.4, Math.PI / 2, 0.32, 0, 1, 1, 1),
      STONE, sunDir, { yRef: 0, yRange: top },
    ));
  }
  const deckLen = Math.hypot(vx1 - vx0, vz1 - vz0) + 8;
  const deckYaw = Math.atan2(vx1 - vx0, vz1 - vz0);
  stone.push(bakeLit(
    box(5.4, 1.2, deckLen, (vx0 + vx1) / 2, 14, (vz0 + vz1) / 2, 0.18, deckYaw, 0),
    STONE, sunDir, { yRef: 0, yRange: top },
  ));
  // Parapet along the deck.
  stone.push(bakeLit(
    box(0.7, 1.6, deckLen * 0.92, (vx0 + vx1) / 2 - 2.2, 16, (vz0 + vz1) / 2, 0.18, deckYaw, 0),
    STONE, sunDir, { yRef: 0, yRange: top },
  ));

  // Curtain walls + battlements on the plateau.
  stone.push(...battlements(ax + 2, top, az + 16, 38, true, 11).map((g) => bakeLit(g, STONE, sunDir, { yRef: top, yRange: 10 })));
  stone.push(...battlements(ax + 20, top, az - 2, 28, false, 8).map((g) => bakeLit(g, STONE, sunDir, { yRef: top, yRange: 10 })));
  stone.push(...battlements(ax - 16, top, az - 6, 22, false, 6).map((g) => bakeLit(g, STONE, sunDir, { yRef: top, yRange: 10 })));
  stone.push(...battlements(ax - 4, top, az - 22, 30, true, 8).map((g) => bakeLit(g, STONE, sunDir, { yRef: top, yRange: 10 })));

  // Gatehouse on the viaduct landing.
  stone.push(bakeLit(box(10, 12, 8, ax - 8, top + 6, az + 12), STONE, sunDir, { yRef: top, yRange: 20 }));
  stone.push(bakeLit(box(4.2, 7.5, 1.2, ax - 8, top + 3.6, az + 16.4), 0x2a2420, sunDir, { yRef: top, yRange: 12, rim: 0.05 }));
  roofs.push(bakeLit(box(11.2, 1.1, 4.6, ax - 8, top + 13.2, az + 12, 0, 0, 0.42), SLATE, sunDir, { yRef: top, yRange: 16 }));
  roofs.push(bakeLit(box(11.2, 1.1, 4.6, ax - 8, top + 13.2, az + 12, 0, 0, -0.42), SLATE, sunDir, { yRef: top, yRange: 16 }));
  windows.push(box(1.3, 2.4, 0.2, ax - 11, top + 6.5, az + 16.1));
  windows.push(box(1.3, 2.4, 0.2, ax - 5, top + 6.5, az + 16.1));

  // Great Hall: pitched gable facing the pitch.
  const hx = ax + 2;
  const hz = az - 2;
  stone.push(bakeLit(box(22, 14, 12, hx, top + 7, hz), STONE, sunDir, { yRef: top, yRange: 22 }));
  // Gable prism (two slanted slabs + end triangles via boxes).
  roofs.push(bakeLit(box(23.4, 1.15, 8.2, hx, top + 16.6, hz + 2.2, 0.58, 0, 0), SLATE, sunDir, { yRef: top + 12, yRange: 12, rim: 0.2 }));
  roofs.push(bakeLit(box(23.4, 1.15, 8.2, hx, top + 16.6, hz - 2.2, -0.58, 0, 0), SLATE, sunDir, { yRef: top + 12, yRange: 12, rim: 0.2 }));
  stone.push(bakeLit(box(0.8, 8, 12.4, hx - 11, top + 15.2, hz, 0, 0, 0.55), STONE, sunDir, { yRef: top, yRange: 22 }));
  stone.push(bakeLit(box(0.8, 8, 12.4, hx + 11, top + 15.2, hz, 0, 0, -0.55), STONE, sunDir, { yRef: top, yRange: 22 }));
  // Ridge + finial.
  roofs.push(bakeLit(box(23.6, 0.45, 0.55, hx, top + 19.4, hz), SLATE_LIT, sunDir, { yRef: top + 12, yRange: 10 }));
  // Tall lancet row on the pitch facade (+Z).
  for (let i = -3; i <= 3; i++) {
    windows.push(box(1.15, 3.4, 0.22, hx + i * 2.6, top + 6.2, hz + 6.12));
    windows.push(box(0.85, 1.7, 0.18, hx + i * 2.6, top + 10.6, hz + 6.12));
  }
  // Rose / great window.
  windows.push(cyl(1.8, 1.8, 0.3, 10, hx, top + 13.4, hz + 6.15, 0));

  // Astronomy tower (tallest round keep, +X).
  const atx = ax + 16;
  const atz = az - 10;
  const atH = 46;
  stone.push(bakeLit(cyl(4.6, 5.2, atH, 10, atx, top + atH / 2, atz), STONE, sunDir, { yRef: top, yRange: atH, rim: 0.32 }));
  stone.push(bakeLit(cyl(5.6, 5.6, 2.2, 10, atx, top + atH + 0.6, atz), STONE, sunDir, { yRef: top, yRange: atH + 6 }));
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    stone.push(bakeLit(
      box(1.0, 1.8, 0.7, atx + Math.cos(a) * 5.2, top + atH + 2.2, atz + Math.sin(a) * 5.2, 0, a, 0),
      STONE, sunDir, { yRef: top, yRange: atH + 8 },
    ));
  }
  roofs.push(bakeLit(cone(6.2, 11, 10, atx, top + atH + 2.4 + 5.5, atz), SLATE, sunDir, { yRef: top + atH, yRange: 14, rim: 0.24 }));
  stone.push(bakeLit(cyl(0.35, 0.22, 6.5, 5, atx, top + atH + 16.2, atz), 0xc9a24a, sunDir, { yRef: top + atH, yRange: 16, rim: 0.5 }));
  for (let lvl = 0; lvl < 5; lvl++) {
    const y = top + 8 + lvl * 7.4;
    windows.push(box(0.9, 2.1, 0.2, atx, y, atz + 4.7));
    windows.push(box(0.7, 1.6, 0.2, atx + 3.4, y + 2.2, atz + 3.2, 0, 0.7, 0));
    windows.push(box(0.7, 1.6, 0.2, atx - 3.4, y + 1.1, atz + 3.2, 0, -0.7, 0));
  }

  // Bell tower (square, slightly shorter, −X).
  const btx = ax - 14;
  const btz = az - 12;
  const btH = 34;
  stone.push(bakeLit(box(7.4, btH, 7.4, btx, top + btH / 2, btz), STONE, sunDir, { yRef: top, yRange: btH, rim: 0.3 }));
  stone.push(bakeLit(box(9.2, 2.4, 9.2, btx, top + btH + 0.8, btz), STONE, sunDir, { yRef: top, yRange: btH + 6 }));
  // Belfry openings (dark recesses, not holes).
  stone.push(bakeLit(box(3.4, 4.2, 0.6, btx, top + btH - 3.2, btz + 3.85), 0x1a1612, sunDir, { yRef: top, yRange: btH, rim: 0.05 }));
  stone.push(bakeLit(box(0.6, 4.2, 3.4, btx + 3.85, top + btH - 3.2, btz), 0x1a1612, sunDir, { yRef: top, yRange: btH, rim: 0.05 }));
  roofs.push(bakeLit(cone(6.4, 9.2, 8, btx, top + btH + 2.4 + 4.6, btz), SLATE, sunDir, { yRef: top + btH, yRange: 12 }));
  for (let lvl = 0; lvl < 4; lvl++) {
    windows.push(box(1.0, 2.0, 0.2, btx - 1.6, top + 7 + lvl * 6.4, btz + 3.75));
    windows.push(box(1.0, 2.0, 0.2, btx + 1.6, top + 7 + lvl * 6.4, btz + 3.75));
  }

  // Clustered conical turrets at varied heights.
  const cluster: [number, number, number, number][] = [
    [ax + 8, az + 8, 18, 3.1],
    [ax - 4, az + 8, 14, 2.6],
    [ax + 22, az + 2, 22, 2.8],
    [ax + 10, az - 20, 16, 2.4],
    [ax - 20, az - 4, 20, 2.7],
    [ax + 1, az - 16, 12, 2.2],
    [ax + 26, az - 14, 15, 2.3],
  ];
  for (const [tx, tz, h, r] of cluster) {
    turret(stone, roofs, windows, tx, tz, top, h, r, sunDir);
  }

  // Keep / connecting wing.
  stone.push(bakeLit(box(12, 16, 10, ax + 8, top + 8, az - 8), STONE, sunDir, { yRef: top, yRange: 20 }));
  roofs.push(bakeLit(box(13.2, 1.0, 6.4, ax + 8, top + 17.4, az - 8 + 1.6, 0.5, 0, 0), SLATE, sunDir, { yRef: top + 10, yRange: 12 }));
  roofs.push(bakeLit(box(13.2, 1.0, 6.4, ax + 8, top + 17.4, az - 8 - 1.6, -0.5, 0, 0), SLATE, sunDir, { yRef: top + 10, yRange: 12 }));

  // Flying buttresses along the Great Hall pitch facade.
  for (const ox of [-8, -4, 4, 8]) {
    stone.push(bakeLit(box(1.3, 11, 2.4, hx + ox, top + 5.5, hz + 8.2, 0.38, 0, 0), STONE, sunDir, { yRef: top, yRange: 18 }));
    stone.push(bakeLit(box(1.6, 3.2, 3.8, hx + ox, top + 1.4, hz + 9.4), STONE, sunDir, { yRef: top, yRange: 10 }));
  }

  // Chapel wing off the bell tower.
  stone.push(bakeLit(box(8, 10, 14, btx - 8, top + 5, btz + 4), STONE, sunDir, { yRef: top, yRange: 16 }));
  roofs.push(bakeLit(box(9.2, 0.9, 8.4, btx - 8, top + 11.6, btz + 4 + 2.0, 0.52, 0, 0), SLATE, sunDir, { yRef: top + 8, yRange: 10 }));
  roofs.push(bakeLit(box(9.2, 0.9, 8.4, btx - 8, top + 11.6, btz + 4 - 2.0, -0.52, 0, 0), SLATE, sunDir, { yRef: top + 8, yRange: 10 }));
  for (const oz of [-4, 0, 4]) {
    windows.push(box(0.2, 2.6, 1.1, btx - 12.05, top + 5.4, btz + 4 + oz));
  }

  // Dormers on the Great Hall roof.
  for (const ox of [-7, -2.5, 2.5, 7]) {
    roofs.push(bakeLit(box(2.4, 1.6, 2.2, hx + ox, top + 16.8, hz + 3.4, 0.35, 0, 0), SLATE, sunDir, { yRef: top + 12, yRange: 8 }));
    windows.push(box(1.1, 1.1, 0.18, hx + ox, top + 16.5, hz + 4.3));
  }

  // Corner bartizans on the curtain.
  for (const [bx, bz] of [[ax + 20, az + 16], [ax - 16, az + 16], [ax + 20, az - 22]] as [number, number][]) {
    turret(stone, roofs, windows, bx, bz, top, 9, 1.7, sunDir);
  }

  const stoneGeo = mergeParts(stone);
  const roofGeo = mergeParts(roofs);
  const windowGeo = mergeParts(windows);

  const group = new THREE.Group();
  group.name = 'HogwartsCastle';
  const stonePbr = pbrMaps('stone', 3);
  const stoneMesh = new THREE.Mesh(
    stoneGeo,
    new THREE.MeshStandardMaterial({
      ...stonePbr,
      roughness: 1,
      metalness: 0.02,
      vertexColors: true,
      envMapIntensity: 0.25,
    }),
  );
  const slatePbr = pbrMaps('slate', 3);
  const roofMesh = new THREE.Mesh(
    roofGeo,
    new THREE.MeshStandardMaterial({
      ...slatePbr,
      color: 0xb8c0cc,
      roughness: 1,
      metalness: 0.04,
      vertexColors: true,
      envMapIntensity: 0.35,
    }),
  );
  const windowMesh = new THREE.Mesh(
    windowGeo,
    new THREE.MeshBasicMaterial({
      color: WINDOW,
      fog: true,
    }),
  );
  stoneMesh.castShadow = false;
  roofMesh.castShadow = false;
  group.add(stoneMesh, roofMesh, windowMesh);
  scene.add(group);
  return { group, stone: stoneMesh, roofs: roofMesh, windows: windowMesh };
}

export function castleTriangleCount(visual: CastleVisual): number {
  const count = (m: Mesh) => {
    const g = m.geometry;
    return g.index ? g.index.count / 3 : (g.attributes.position as THREE.BufferAttribute).count / 3;
  };
  return count(visual.stone) + count(visual.roofs) + count(visual.windows);
}
