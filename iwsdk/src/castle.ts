// castle.ts — Hogwarts-style Gothic keep on a craggy Highland cliff.
// Silhouette-first, 3 draw calls (stone, slate roofs, emissive windows),
// ≤25k triangles. Baked vertex-color AO + sunward gold rim; no shadow maps.

import * as THREE from '@iwsdk/core';
import type { Scene, Group, Mesh } from '@iwsdk/core';
import { CASTLE_ANCHOR } from './vista.js';
import { terrainHeight } from './terrain.js';
import { pbrMaps } from './textures.js';

// Pass 3 material separation (fixing the monochrome chocolate
// "sandcastle" of Pass 2 shot 01): warm pale limestone walls vs
// dark blue-grey slate roofs vs dark grey basalt crag vs paler
// weathered-grey viaduct stone — four clearly distinct values
// before the PBR map / material tints multiply through.
const STONE = 0xe8dcc0; // baked limestone base (map × tint darken it)
const ROCK = 0x7d838a; // basalt/granite crag (AO brings it to ~#4B4F54)
const SLATE = 0x3d4c5e; // dark blue-grey slate
const SLATE_LIT = 0x5b6b7a;
const VIADUCT = 0xa9aeb4; // pale weathered grey, reads against dark valley
const WINDOW = 0xffbe62; // rich amber glass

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
  const warm = new THREE.Color(0xffe0b0);
  const tmp = new THREE.Color();
  const N = new THREE.Vector3();
  const arr = new Float32Array(n * 3);
  const yRef = opts.yRef ?? CASTLE_ANCHOR.y;
  const yRange = opts.yRange ?? 40;
  const rim = opts.rim ?? 0.42;
  const creviceK = opts.crevice ?? 0.5;
  for (let i = 0; i < n; i++) {
    N.set(nor.getX(i), nor.getY(i), nor.getZ(i)).normalize();
    const ndl = Math.max(0, N.dot(sunDir));
    const y = pos.getY(i);
    const h = Math.max(0, Math.min(1, (y - yRef) / yRange));
    const down = Math.max(0, -N.y);
    // Brighter AO floor (0.66) + stronger warm key: the pitch-facing
    // facades must glow sunlit while shadow sides stay cool twilight
    // blue-grey (the hemisphere light supplies the cool fill).
    const ao = (0.66 + 0.34 * h) * (1 - down * creviceK);
    tmp.copy(base);
    tmp.lerp(warm, ndl * rim);
    const s = ao * (0.72 + 0.28 * ndl);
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

// Faceted crag pedestal: stacked elliptical rings tapering smoothly
// from a broad buried base to the castle plateau — monotonic slope,
// no vertical box sides, no flat overhang shelf. Trig-noise radial
// displacement (slow with height, so facets stay planar, not ledgy)
// plus flat-shaded normals give multi-faceted Highland rock. The
// broad base is buried well below terrainHeight() so the crag grows
// out of the sculpted hill and meets it along a natural slope line.
function cragPedestal(
  cx: number, cz: number, baseY: number, topY: number,
  rx: number, rz: number, seed: number, radial: number,
  baseK: number, topK: number,
): THREE.BufferGeometry {
  const ringTs = [0, 0.16, 0.32, 0.47, 0.61, 0.73, 0.83, 0.91, 0.97, 1];
  const uScale = (2 * Math.PI * rx) / 9; // stone tile every ~9 m
  const positions: number[] = [];
  const uvs: number[] = [];
  const ringPoint = (t: number, j: number): [number, number, number] => {
    const th = (j / radial) * Math.PI * 2;
    const y = baseY + (topY - baseY) * t;
    const taper = baseK + (topK - baseK) * Math.pow(t, 0.78);
    const jag = 0.6 + 0.4 * (1 - t);
    const nse = 1 + jag * (
      0.13 * Math.sin(3 * th + seed + t * 1.4)
      + 0.08 * Math.sin(6 * th - seed * 1.7 - t * 2.0)
      + 0.045 * Math.sin(11 * th + seed * 2.3 + t * 3.1)
    );
    return [
      cx + Math.cos(th) * rx * taper * nse,
      y,
      cz + Math.sin(th) * rz * taper * nse,
    ];
  };
  const ringUv = (t: number, j: number): [number, number] => {
    const y = baseY + (topY - baseY) * t;
    return [(j / radial) * uScale, y / 9];
  };
  const tri = (
    a: [number, number, number], ua: [number, number],
    b: [number, number, number], ub: [number, number],
    c: [number, number, number], uc: [number, number],
  ) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
  };
  for (let ri = 0; ri < ringTs.length - 1; ri++) {
    const t0 = ringTs[ri]!;
    const t1 = ringTs[ri + 1]!;
    for (let j = 0; j < radial; j++) {
      const a = ringPoint(t0, j);
      const b = ringPoint(t0, j + 1);
      const c = ringPoint(t1, j + 1);
      const d = ringPoint(t1, j);
      const ua = ringUv(t0, j);
      const ub = ringUv(t0, j + 1);
      const uc = ringUv(t1, j + 1);
      const ud = ringUv(t1, j);
      tri(a, ua, d, ud, b, ub);
      tri(b, ub, d, ud, c, uc);
    }
  }
  // Slightly domed plateau cap (buildings at top=33 sit into it).
  const center: [number, number, number] = [cx, topY + 0.8, cz];
  const centerUv: [number, number] = [uScale / 2, (topY + 0.8) / 9];
  const tTop = ringTs[ringTs.length - 1]!;
  for (let j = 0; j < radial; j++) {
    tri(ringPoint(tTop, j), ringUv(tTop, j), center, centerUv, ringPoint(tTop, j + 1), ringUv(tTop, j + 1));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  geo.computeVertexNormals();
  return geo;
}

// Per-vertex rocky variation on already-baked colours: patchy light/
// dark facets, cool slate toward the top, mossy green toward the
// buried base so the crag blends into the Highland hillside.
function varyRock(geo: THREE.BufferGeometry, seed: number): THREE.BufferGeometry {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const col = geo.attributes.color as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = 0.5 + 0.5 * Math.sin(x * 0.31 + seed * 3.1) * Math.sin(z * 0.27 - seed * 1.3)
      + 0.25 * Math.sin((x + z) * 0.11 + seed);
    const scalar = 0.72 + 0.55 * Math.min(1, Math.max(0, n));
    const highK = Math.max(0, Math.min(1, (y - 16) / 18));
    const lowK = Math.max(0, Math.min(0.6, (10 - y) / 20));
    const mr = (1 - 0.12 * highK - 0.18 * lowK) * scalar;
    const mg = (1 - 0.03 * highK + 0.06 * lowK) * scalar;
    const mb = (1 + 0.14 * highK - 0.28 * lowK) * scalar;
    col.setXYZ(i, col.getX(i) * mr, col.getY(i) * mg, col.getZ(i) * mb);
    // Mossy ledges (Pass 3): patchy green settling low on the crag
    // and in mid-height noise pockets, so basalt reads alive.
    const mossK = Math.max(0, Math.min(0.55,
      ((12 - y) / 22) * 0.8 + (n > 0.62 ? (n - 0.62) * 1.1 : 0) - highK * 0.5));
    if (mossK > 0.02) {
      col.setXYZ(
        i,
        col.getX(i) * (1 - mossK) + 0.24 * mossK,
        col.getY(i) * (1 - mossK) + 0.34 * mossK,
        col.getZ(i) * (1 - mossK) + 0.16 * mossK,
      );
    }
  }
  col.needsUpdate = true;
  return geo;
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
  // Facade key light for the baked vertex colours: the real sun sits
  // behind the castle from the stadium's view (Pass 1 silhouette), so
  // the bake keys warm light onto the pitch-facing south-west facades
  // (the faces the player actually sees) while the live directional +
  // hemisphere still give cool twilight fill on the shadow sides.
  sunDir = new THREE.Vector3(-0.48, 0.42, 0.77).normalize();
  const ax = CASTLE_ANCHOR.x;
  const az = CASTLE_ANCHOR.z;
  const top = 33;
  const stone: THREE.BufferGeometry[] = [];
  const roofs: THREE.BufferGeometry[] = [];
  const windows: THREE.BufferGeometry[] = [];

  // Craggy promontory: main tapered pedestal + lower faceted spurs
  // shouldering out of its slopes (all merged into the stone draw).
  const rockOpts = { yRef: 0, yRange: 36, rim: 0.2, crevice: 0.62 };
  stone.push(varyRock(bakeLit(cragPedestal(ax + 2, az - 2, -18, 33.2, 44, 37, 1.7, 22, 1.52, 0.78), ROCK, sunDir, rockOpts), 1.7));
  stone.push(varyRock(bakeLit(cragPedestal(ax - 26, az + 26, -14, 15, 17, 14, 4.2, 14, 1.4, 0.22), ROCK, sunDir, rockOpts), 4.2));
  stone.push(varyRock(bakeLit(cragPedestal(ax + 32, az + 24, -14, 12, 15, 12, 8.9, 14, 1.4, 0.22), ROCK, sunDir, rockOpts), 8.9));
  stone.push(varyRock(bakeLit(cragPedestal(ax + 36, az - 14, -16, 18, 18, 15, 2.6, 14, 1.4, 0.22), ROCK, sunDir, rockOpts), 2.6));
  stone.push(varyRock(bakeLit(cragPedestal(ax - 6, az + 58, -12, 14, 20, 13, 6.1, 14, 1.35, 0.25), ROCK, sunDir, rockOpts), 6.1));

  // Sweeping multi-arch viaduct (Pass 2): a curved stone crossing
  // sweeping down from the gate across the valley on a quadratic
  // bezier — segmented deck following the curve, 8 piers each
  // extending below local terrainHeight() with footing skirts, and
  // 7 true arch rings whose feet embed in the pier bodies. All merged
  // into the single stone draw.
  const vP0 = new THREE.Vector3(ax - 56, 7, az + 68);
  const vP1 = new THREE.Vector3(ax - 42, 15, az + 36);
  const vP2 = new THREE.Vector3(ax - 10, top - 1.2, az + 13);
  const vPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const u = 1 - t;
    vPts.push(new THREE.Vector3(
      u * u * vP0.x + 2 * u * t * vP1.x + t * t * vP2.x,
      u * u * vP0.y + 2 * u * t * vP1.y + t * t * vP2.y,
      u * u * vP0.z + 2 * u * t * vP1.z + t * t * vP2.z,
    ));
  }
  const segBox = (
    a: THREE.Vector3, b: THREE.Vector3, w: number, h: number,
  ): THREE.BufferGeometry => {
    const len = a.distanceTo(b) + 0.9;
    const g = new THREE.BoxGeometry(w, h, len);
    const dummy = new THREE.Object3D();
    dummy.position.copy(a).lerp(b, 0.5);
    dummy.lookAt(b);
    g.applyMatrix4(dummy.matrix);
    return bakeLit(g, VIADUCT, sunDir, { yRef: 0, yRange: top, rim: 0.34 });
  };
  for (let i = 0; i < 8; i++) {
    const p = vPts[i]!;
    const pn = vPts[i + 1]!;
    const yaw = Math.atan2(pn.x - p.x, pn.z - p.z);
    const pierTop = p.y - 0.65;
    // Piers extend below local terrainHeight() — grounded, never floating.
    const pierBase = Math.min(-2, terrainHeight(p.x, p.z) - 4);
    // Bolder piers (Pass 3) in pale weathered grey — the arches must
    // read instantly against the dark valley in the castle shot.
    stone.push(bakeLit(box(4.2, pierTop - pierBase, 5.4, p.x, (pierTop + pierBase) / 2, p.z, 0, yaw, 0), VIADUCT, sunDir, { yRef: 0, yRange: top, rim: 0.3 }));
    stone.push(bakeLit(box(6.0, 1.9, 7.2, p.x, pierBase + 0.95, p.z, 0, yaw, 0), VIADUCT, sunDir, { yRef: 0, yRange: 14, rim: 0.18 }));
    // Deck segment + both parapets following the curve/rise.
    stone.push(segBox(p, pn, 6.4, 1.35));
    const dx = pn.x - p.x;
    const dz = pn.z - p.z;
    const dl = Math.hypot(dx, dz) || 1;
    const perpX = -dz / dl;
    const perpZ = dx / dl;
    for (const sgn of [-1, 1] as const) {
      stone.push(segBox(
        new THREE.Vector3(p.x + perpX * 2.85 * sgn, p.y + 1.4, p.z + perpZ * 2.85 * sgn),
        new THREE.Vector3(pn.x + perpX * 2.85 * sgn, pn.y + 1.4, pn.z + perpZ * 2.85 * sgn),
        0.75, 1.55,
      ));
    }
    // Arch ring between this pier and the next.
    if (i < 7) {
      const span = p.distanceTo(pn);
      const archR = span / 2 - 0.4;
      const midY = (p.y + pn.y) / 2;
      const theta = Math.atan2(dx, dz);
      stone.push(bakeLit(
        xform(new THREE.TorusGeometry(archR, 1.05, 6, 12, Math.PI), (p.x + pn.x) / 2, midY - 0.65 - archR + 0.5, (p.z + pn.z) / 2, 0, theta - Math.PI / 2, 0, 1, 1, 1),
        VIADUCT, sunDir, { yRef: 0, yRange: top, rim: 0.3 },
      ));
    }
  }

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
  // Tall lancet row on the pitch facade (+Z) — enlarged in Pass 2 so
  // the amber glass reads from the stadium 180 m away.
  for (let i = -3; i <= 3; i++) {
    windows.push(box(1.3, 3.9, 0.22, hx + i * 2.6, top + 6.2, hz + 6.12));
    windows.push(box(0.95, 1.9, 0.18, hx + i * 2.6, top + 10.8, hz + 6.12));
  }
  // Rose / great window.
  windows.push(cyl(2.1, 2.1, 0.3, 10, hx, top + 13.4, hz + 6.15, 0));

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

  // Pass 2 masonry enrichment (merged into the same 3 draws):
  // stepped side buttresses on the Great Hall gable ends, stone
  // chimneys with caps on the hall/keep/chapel roofs, extra lit
  // windows on the keep west face and bell-tower west face, and
  // slate spirelets + gold balls crowning the gatehouse corners.
  for (const sgn of [-1, 1] as const) {
    for (const oz of [-3.4, 0, 3.4]) {
      stone.push(bakeLit(box(2.2, 10.5, 1.5, hx + sgn * 11.6, top + 5.2, hz + oz), STONE, sunDir, { yRef: top, yRange: 18, rim: 0.34 }));
      stone.push(bakeLit(box(2.8, 2.6, 2.0, hx + sgn * 11.8, top + 1.2, hz + oz), STONE, sunDir, { yRef: top, yRange: 10 }));
      stone.push(bakeLit(box(1.6, 3.4, 1.5, hx + sgn * 11.4, top + 12.2, hz + oz, 0, 0, sgn * 0.42), STONE, sunDir, { yRef: top, yRange: 18 }));
    }
  }
  const chimney = (cx: number, cy: number, cz: number) => {
    stone.push(bakeLit(box(1.5, 3.6, 1.5, cx, cy, cz), STONE, sunDir, { yRef: top, yRange: 22 }));
    roofs.push(bakeLit(box(1.9, 0.5, 1.9, cx, cy + 2.0, cz), SLATE, sunDir, { yRef: top, yRange: 22 }));
  };
  chimney(hx - 7.5, top + 19.6, hz);
  chimney(hx + 8, top + 19.6, hz);
  chimney(ax + 8, top + 18.6, az - 8);
  chimney(btx - 8, top + 13.2, btz + 4);
  for (let lvl = 0; lvl < 3; lvl++) {
    windows.push(box(0.2, 1.9, 1.0, ax + 1.9, top + 5 + lvl * 4.4, az - 8 - 2.5 + lvl * 0.1));
    windows.push(box(0.2, 1.9, 1.0, ax + 1.9, top + 6.2 + lvl * 4.4, az - 8 + 2.5));
    windows.push(box(0.2, 1.9, 1.0, btx - 3.75, top + 7 + lvl * 6.4, btz - 1.6));
    windows.push(box(0.2, 1.9, 1.0, btx - 3.75, top + 7 + lvl * 6.4, btz + 1.6));
  }
  for (const [gx, gz] of [[ax - 12.6, az + 15.8], [ax - 3.4, az + 15.8], [ax - 12.6, az + 8.2], [ax - 3.4, az + 8.2]] as [number, number][]) {
    roofs.push(bakeLit(cone(1.15, 3.4, 6, gx, top + 13.8, gz), SLATE, sunDir, { yRef: top + 12, yRange: 10, rim: 0.3 }));
    stone.push(bakeLit(cyl(0.16, 0.16, 1.1, 5, gx, top + 15.9, gz), 0xc9a24a, sunDir, { yRef: top + 12, yRange: 10, rim: 0.5 }));
  }

  // Pass 3 window enrichment: amber clusters on the Great Hall west
  // gable, bell-tower east face, keep east face and gatehouse sides —
  // the lit windows must sparkle across the valley at dusk.
  for (const oz of [-3.2, 0, 3.2]) {
    windows.push(box(0.2, 3.1, 1.25, hx - 11.15, top + 6.0, hz + oz));
    windows.push(box(0.18, 1.7, 0.95, hx - 11.15, top + 10.6, hz + oz));
  }
  for (let lvl = 0; lvl < 4; lvl++) {
    windows.push(box(0.2, 2.0, 1.0, btx + 3.75, top + 7 + lvl * 6.4, btz - 1.6));
    windows.push(box(0.2, 2.0, 1.0, btx + 3.75, top + 7 + lvl * 6.4, btz + 1.6));
    windows.push(box(0.2, 1.9, 1.0, ax + 14.05, top + 5 + lvl * 4.2, az - 8 - 2.2));
    windows.push(box(0.2, 1.9, 1.0, ax + 14.05, top + 6.2 + lvl * 4.2, az - 8 + 2.2));
  }
  for (const gy2 of [top + 4.5, top + 8.5]) {
    windows.push(box(0.2, 2.2, 1.1, ax - 13.05, gy2, az + 12));
    windows.push(box(1.1, 2.2, 0.2, ax - 8, gy2, az + 8.05));
  }

  const stoneGeo = mergeParts(stone);
  const roofGeo = mergeParts(roofs);
  const windowGeo = mergeParts(windows);

  const group = new THREE.Group();
  group.name = 'HogwartsCastle';
  const stonePbr = pbrMaps('stone', 3);
  const stoneMat = new THREE.MeshLambertMaterial({
    map: stonePbr.map,
    normalMap: stonePbr.normalMap,
    // Pale warm limestone tint (Pass 3): with the lighter baked
    // STONE vertex colours the product lands on sunlit #B8A890
    // sandstone — clearly lighter/warmer than slate and crag.
    // Pass 5: Lambert (was Standard); 1.15x offsets the lost IBL.
    vertexColors: true,
    emissive: 0x1c1206,
    emissiveIntensity: 0.7,
  });
  stoneMat.color = new THREE.Color(1.15, 1.15, 1.15);
  const stoneMesh = new THREE.Mesh(stoneGeo, stoneMat);
  const slatePbr = pbrMaps('slate', 3);
  const roofMat = new THREE.MeshLambertMaterial({
    map: slatePbr.map,
    normalMap: slatePbr.normalMap,
    // Blue-grey slate tint: product with the dark SLATE bake sits
    // near #364352, contrasting crisply with the pale walls.
    vertexColors: true,
  });
  roofMat.color = new THREE.Color(0xc2d2e2).multiplyScalar(1.15);
  const roofMesh = new THREE.Mesh(roofGeo, roofMat);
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
