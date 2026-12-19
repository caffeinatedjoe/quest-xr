// terrain.ts — ONE continuous sculpted Scottish Highlands terrain:
// flat/sunk under the stadium bowl, rising to heather hills, craggy
// ridges, a castle crag and a distant loch, out to a fog-blended horizon
// skirt. Every tree, rock and the castle seat on terrainHeight(x,z).
// Pass 4: the surface is a baked 1024x1024 world-space macro map
// (biomes + analytical hillshade + contact AO + gravel road baked
// in, road mesh deleted) over a tiled grass detail normal; static
// rocks merge into the terrain draw; a vertex-alpha valley mist
// ribbon hovers over the loch basin. Net exterior draws:
// terrain+rocks, water, mist = 3 mono (road/rock draws reclaimed).

import * as THREE from '@iwsdk/core';
import type { Scene, Mesh } from '@iwsdk/core';
import { CASTLE_ANCHOR } from './vista.js';
import { pbrMaps } from './textures.js';

export const LOCH_CENTER = new THREE.Vector2(205, -262);
export const LOCH_WATER_Y = 0.9;
export const TERRAIN_RADIUS = 720;

function hash01(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function noise2(x: number, z: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = zf * zf * (3 - 2 * zf);
  const n00 = hash01(xi * 19.19 + zi * 47.11);
  const n10 = hash01((xi + 1) * 19.19 + zi * 47.11);
  const n01 = hash01(xi * 19.19 + (zi + 1) * 47.11);
  const n11 = hash01((xi + 1) * 19.19 + (zi + 1) * 47.11);
  return n00 * (1 - u) * (1 - v) + n10 * u * (1 - v) + n01 * (1 - u) * v + n11 * u * v;
}

function fbm(x: number, z: number): number {
  let v = 0;
  let a = 0.5;
  let fx = x;
  let fz = z;
  for (let i = 0; i < 4; i++) {
    v += a * noise2(fx, fz);
    fx = fx * 2.03 + 11.2;
    fz = fz * 1.97 - 7.4;
    a *= 0.5;
  }
  return v;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// Sculpted Highland knolls [x, z, height, sigma]: explicit grassy
// embankments and rocky shoulders ringing the stadium so the bowl sits
// in a dramatic amphitheatre of rolling ground from the first metre
// out — 8–16 m relief just outside the apron, 24–34 m framing ridges
// at mid-range. Every knoll is gated by the apron `rise` below, so no
// part of it can reach the facade (outer face r≈83) or poke through
// the stands: at the wall the rise factor is still ~0.
const KNOLLS: [number, number, number, number][] = [
  [-120, -90, 14, 46], [-175, -45, 18, 58], [150, -115, 16, 52],
  [195, -55, 12, 42], [145, 35, 12, 46], [195, 85, 20, 62],
  [115, 125, 14, 52], [0, 155, 10, 56], [-65, 145, 15, 52],
  [-145, 95, 13, 48], [-195, 30, 19, 62], [-155, -25, 12, 46],
  [-265, -145, 30, 82], [60, -325, 28, 82], [305, -145, 30, 82],
  [-305, 125, 34, 92], [265, 225, 30, 87], [-245, 265, 28, 82],
  [45, 305, 24, 82], [-45, -345, 26, 87],
];

export function terrainHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const a = Math.atan2(z, x);
  // Sunk flat beneath pitch + stadium bowl (never pokes through).
  // The facade outer face sits at r≈83 along ±X, so the flat core
  // extends to 84 and relief only begins beyond the foundation skirt.
  if (r < 84) return -0.45;
  const rise = smoothstep(84, 128, r);
  // Rolling Highlands hills: amplitude now grows FAST — metres of
  // relief within sight of the stands (was ±1.5 m at r=150, the flat
  // pancake), reaching full 30 m+ swells by mid-range.
  const amp = 5 + 27 * smoothstep(130, 480, r);
  let h = -0.45 + rise * ((fbm(x * 0.008 + 3.1, z * 0.008) - 0.42) * amp * 1.6 + 2.0 * rise);
  h += rise * (fbm(x * 0.03 - 7.0, z * 0.03) - 0.5) * 3.4;
  // Explicit knolls/embankments framing the stadium on every side.
  let knoll = 0;
  for (const [kx, kz, kh, ks] of KNOLLS) {
    const dx = x - kx;
    const dz = z - kz;
    const d2 = dx * dx + dz * dz;
    const reach = ks * 2.6;
    if (d2 < reach * reach) knoll += kh * Math.exp(-d2 / (2 * ks * ks));
  }
  // Soft cap: overlapping knoll tails stack — tanh keeps the summed
  // embankment inside the 12–45 m brief envelope instead of piling
  // into one giant blob where three gaussians coincide.
  knoll = 26 * Math.tanh(knoll / 26);
  h += rise * knoll;
  // Far craggy ridge ring.
  const ridge =
    30 * Math.pow(0.5 + 0.5 * Math.sin(a * 5.0 + 0.55), 1.5)
    + 16 * Math.pow(0.5 + 0.5 * Math.sin(a * 9.0 + 1.8), 2.0)
    + 8 * Math.sin(a * 17.0 + 2.2);
  // Base lift keeps the ring above eye level in every azimuth, so the
  // terrain silhouette always occludes the HDRI photo ground beyond it.
  h += smoothstep(360, 680, r) * (16 + ridge + (fbm(x * 0.006, z * 0.006) - 0.5) * 16);
  // Castle crag: broad organic bump the faceted rock pedestal grows
  // out of — the terrain itself rises to meet the crag mid-slope.
  const cd = Math.hypot(x - CASTLE_ANCHOR.x, z - CASTLE_ANCHOR.z);
  const crag = Math.exp(-(cd * cd) / (2 * 64 * 64));
  h = h * (1 - crag * 0.62) + (10 + 6 * fbm(x * 0.02, z * 0.02)) * crag;
  // Loch basin (sunward glen): depress below water level inside.
  const ld = Math.hypot((x - LOCH_CENTER.x) / 1.25, z - LOCH_CENTER.y);
  const lochK = smoothstep(88, 38, ld);
  h = h * (1 - lochK) + (-3.2) * lochK;
  // Horizon skirt: fall away beyond the ridge so the plane edge is
  // never visible (fog + HDRI horizon take over).
  h -= smoothstep(660, 920, r) * 55;
  return h;
}

export type TerrainVisual = {
  mesh: Mesh;
  water: Mesh;
  mist: Mesh;
  update: (time: number) => void;
};

// ---------------------------------------------------------------------------
// Shared exterior layout (single source of truth for the terrain bake,
// the canopy mounds in vista.ts and hero-tree placement): castle
// approach road control points, viaduct pier ground positions, and
// the Forbidden Forest canopy mound centres blanketing the flanking
// hillsides north/east/west of the stadium (clear of the castle
// valley corridor, the loch basin and the road itself).
export const ROAD_CTRL: [number, number][] = [
  [18, -38], [27, -62], [24, -88], [34, -108], [44, -122],
];

export type ForestMound = { x: number; z: number; r: number; h: number; seed: number };

export const FOREST_MOUNDS: ForestMound[] = [
  { x: -128, z: -98, r: 40, h: 8, seed: 1.7 },
  { x: -178, z: -52, r: 44, h: 9, seed: 4.2 },
  { x: 158, z: -108, r: 42, h: 8, seed: 2.9 },
  { x: 200, z: 80, r: 46, h: 9, seed: 6.1 },
  { x: -200, z: 36, r: 44, h: 9, seed: 3.3 },
  { x: -300, z: 118, r: 55, h: 11, seed: 8.4 },
  { x: 258, z: 218, r: 52, h: 10, seed: 5.5 },
  { x: -60, z: -300, r: 58, h: 12, seed: 9.2 },
  { x: 95, z: -315, r: 55, h: 11, seed: 7.7 },
  { x: -258, z: -138, r: 50, h: 10, seed: 2.3 },
  { x: 122, z: 118, r: 40, h: 8, seed: 4.8 },
  { x: -72, z: 140, r: 42, h: 8, seed: 6.9 },
  { x: 298, z: -150, r: 52, h: 10, seed: 1.1 },
];

// Viaduct pier ground positions (same quadratic bezier as castle.ts):
// contact AO in the bake grounds every footing into the hillside.
// Lazy: terrain.ts and vista.ts import each other (CASTLE_ANCHOR),
// so this must not read the anchor during module evaluation (TDZ).
let viaductPiersCache: { x: number; z: number }[] | null = null;
export function viaductPiers(): { x: number; z: number }[] {
  if (viaductPiersCache) return viaductPiersCache;
  const ax = CASTLE_ANCHOR.x;
  const az = CASTLE_ANCHOR.z;
  const p0: [number, number] = [ax - 56, az + 68];
  const p1: [number, number] = [ax - 42, az + 36];
  const p2: [number, number] = [ax - 10, az + 13];
  const out: { x: number; z: number }[] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const u = 1 - t;
    out.push({
      x: u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
      z: u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
    });
  }
  viaductPiersCache = out;
  return out;
}

// Non-uniform radial tessellation (Pass 2 budget reclaim): rings are
// ~7–9 m apart beside the stadium where the new close-in relief needs
// crisp silhouettes, stretching to ~50 m at the fogged horizon where
// nobody can resolve them. 144 angular segments keep the near-field
// arc spacing ≈4 m. ≈7.9k tris vs 14.1k for the old uniform 84×84
// plane — and denser exactly where the eye lands.
const TERRAIN_ANGULAR = 112;
const TERRAIN_RADII = [
  30, 55, 78, 86, 93, 101, 110, 121, 133, 147, 163, 181, 201, 223, 247,
  273, 301, 331, 363, 397, 433, 471, 511, 553, 597, 643, 691, 741,
];

function buildTerrainGeometry(): THREE.BufferGeometry {
  const ang = TERRAIN_ANGULAR;
  const rings = TERRAIN_RADII.length;
  const vertCount = 1 + rings * ang;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const toUv = (x: number, z: number): [number, number] => [
    (x + 780) / 1560, (z + 780) / 1560,
  ];
  // Centre vertex (flat stadium apron).
  positions[0] = 0;
  positions[1] = terrainHeight(0, 0);
  positions[2] = 0;
  const [cu, cv] = toUv(0, 0);
  uvs[0] = cu;
  uvs[1] = cv;
  for (let ri = 0; ri < rings; ri++) {
    const rad = TERRAIN_RADII[ri]!;
    for (let j = 0; j < ang; j++) {
      const a = (j / ang) * Math.PI * 2;
      const x = Math.cos(a) * rad;
      const z = Math.sin(a) * rad;
      const vi = 1 + ri * ang + j;
      positions[vi * 3] = x;
      positions[vi * 3 + 1] = terrainHeight(x, z);
      positions[vi * 3 + 2] = z;
      const [u, v] = toUv(x, z);
      uvs[vi * 2] = u;
      uvs[vi * 2 + 1] = v;
    }
  }
  const indices: number[] = [];
  // Centre fan.
  for (let j = 0; j < ang; j++) {
    const a = 1 + j;
    const b = 1 + ((j + 1) % ang);
    indices.push(0, b, a);
  }
  // Ring quads (wound so normals face up/outward).
  for (let ri = 0; ri < rings - 1; ri++) {
    const inner = 1 + ri * ang;
    const outer = 1 + (ri + 1) * ang;
    for (let j = 0; j < ang; j++) {
      const jn = (j + 1) % ang;
      const a = inner + j;
      const b = inner + jn;
      const c = outer + jn;
      const d = outer + j;
      indices.push(a, b, d, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const WORLD_SPAN = 1560; // matches buildTerrainGeometry UV mapping

// Baked 1024x1024 macro Highlands map (Pass 4 Layer 2): biome albedo
// + analytical directional hillshade + contact AO + the winding
// gravel approach road, all computed from terrainHeight at startup.
// A coarse 256x256 world grid (heights, gradient, hillshade, biome
// noise fields, AO) is bilinearly sampled per pixel; the road is
// stamped per-pixel from the exact curve for a crisp ~3px ribbon.
function buildTerrainMacroTexture(sunDir: THREE.Vector3): THREE.Texture {
  const RES = 1024;
  const GN = 256;
  const cell = WORLD_SPAN / GN;
  const gh = new Float32Array(GN * GN);
  const ggrad = new Float32Array(GN * GN);
  const gndl = new Float32Array(GN * GN);
  const gmoss = new Float32Array(GN * GN);
  const gheath = new Float32Array(GN * GN);
  const gbrack = new Float32Array(GN * GN);
  const gao = new Float32Array(GN * GN);
  const cellAt = (i: number) => -WORLD_SPAN / 2 + (i + 0.5) * cell;
  for (let j = 0; j < GN; j++) {
    for (let i = 0; i < GN; i++) {
      const x = cellAt(i);
      const z = cellAt(j);
      gh[j * GN + i] = terrainHeight(x, z);
      gmoss[j * GN + i] = fbm(x * 0.02 + 9, z * 0.02);
      gheath[j * GN + i] = fbm(x * 0.09 - 4, z * 0.09 + 7);
      gbrack[j * GN + i] = fbm(x * 0.035 - 11, z * 0.035 + 3);
    }
  }
  const at = (f: Float32Array, i: number, j: number) =>
    f[Math.max(0, Math.min(GN - 1, j)) * GN + Math.max(0, Math.min(GN - 1, i))];
  for (let j = 0; j < GN; j++) {
    for (let i = 0; i < GN; i++) {
      const x = cellAt(i);
      const z = cellAt(j);
      const dhdx = (at(gh, i + 1, j) - at(gh, i - 1, j)) / (2 * cell);
      const dhdz = (at(gh, i, j + 1) - at(gh, i, j - 1)) / (2 * cell);
      const grad = Math.hypot(dhdx, dhdz);
      const idx = j * GN + i;
      ggrad[idx] = grad;
      const inv = 1 / Math.hypot(dhdx, 1, dhdz);
      gndl[idx] = Math.max(0, (-dhdx * sunDir.x + sunDir.y - dhdz * sunDir.z) * inv);
      // Contact AO: stadium wall ring, castle crag, viaduct piers,
      // canopy mounds, steep-face crevices.
      const r = Math.hypot(x, z);
      let ao = 1;
      ao *= 1 - 0.42 * Math.exp(-((r - 87) * (r - 87)) / 128);
      const dc = Math.hypot(x - CASTLE_ANCHOR.x, z - CASTLE_ANCHOR.z);
      ao *= 1 - 0.36 * (1 - smoothstep(34, 80, dc));
      for (const p of viaductPiers()) {
        const d = Math.hypot(x - p.x, z - p.z);
        if (d < 11) ao *= 1 - 0.42 * (1 - smoothstep(2.5, 11, d));
      }
      for (const mnd of FOREST_MOUNDS) {
        const d = Math.hypot(x - mnd.x, z - mnd.z);
        if (d < mnd.r) ao *= 1 - 0.34 * (1 - smoothstep(mnd.r * 0.35, mnd.r * 0.95, d));
      }
      ao *= 1 - 0.22 * smoothstep(0.45, 0.9, grad);
      gao[idx] = ao;
    }
  }
  const sample = (f: Float32Array, x: number, z: number): number => {
    const gx = Math.max(0, Math.min(GN - 1.001, (x + WORLD_SPAN / 2) / cell - 0.5));
    const gz = Math.max(0, Math.min(GN - 1.001, (z + WORLD_SPAN / 2) / cell - 0.5));
    const i0 = Math.floor(gx);
    const j0 = Math.floor(gz);
    const fx = gx - i0;
    const fz = gz - j0;
    const a = f[j0 * GN + i0]!;
    const b = f[j0 * GN + i0 + 1]!;
    const c = f[(j0 + 1) * GN + i0]!;
    const d = f[(j0 + 1) * GN + i0 + 1]!;
    return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz;
  };
  // Road centreline samples with horizontal perpendiculars.
  const roadCurve = new THREE.CatmullRomCurve3(
    ROAD_CTRL.map(([x, z]) => new THREE.Vector3(x, 0, z)),
  );
  const roadPts: { x: number; z: number; px: number; pz: number }[] = [];
  for (let i = 0; i <= 48; i++) {
    const pt = roadCurve.getPoint(i / 48);
    const tan = roadCurve.getTangent(i / 48);
    const tl = Math.hypot(tan.x, tan.z) || 1;
    roadPts.push({ x: pt.x, z: pt.z, px: -tan.z / tl, pz: tan.x / tl });
  }
  const cv = document.createElement('canvas');
  cv.width = RES;
  cv.height = RES;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(RES, RES);
  const data = img.data;
  const rgb: [number, number, number] = [0, 0, 0];
  const mix3 = (src: readonly [number, number, number], k: number) => {
    rgb[0] += (src[0] - rgb[0]) * k;
    rgb[1] += (src[1] - rgb[1]) * k;
    rgb[2] += (src[2] - rgb[2]) * k;
  };
  // Rich multi-biome sRGB palette (carried over from the Pass 3
  // vertex zones, now painted at macro resolution).
  const PAL = {
    grass: [77, 122, 60], meadow: [104, 154, 79], valley: [55, 82, 58],
    heather: [118, 71, 107], heatherBrown: [107, 82, 57], bracken: [170, 134, 73],
    moss: [69, 103, 59], rock: [90, 98, 108], rockLight: [124, 134, 144],
    warm: [178, 140, 83], pebble: [130, 120, 104], wet: [76, 74, 61],
    road: [170, 156, 128], track: [118, 104, 84], apron: [88, 82, 64],
  } as const;
  for (let py = 0; py < RES; py++) {
    const v = 1 - (py + 0.5) / RES;
    const z = v * WORLD_SPAN - WORLD_SPAN / 2;
    for (let px = 0; px < RES; px++) {
      const x = ((px + 0.5) / RES) * WORLD_SPAN - WORLD_SPAN / 2;
      const h = sample(gh, x, z);
      const grad = sample(ggrad, x, z);
      const ndl = sample(gndl, x, z);
      const nM = sample(gmoss, x, z);
      const nH = sample(gheath, x, z);
      const nB = sample(gbrack, x, z);
      const ao = sample(gao, x, z);
      const r = Math.hypot(x, z);
      rgb[0] = PAL.grass[0];
      rgb[1] = PAL.grass[1];
      rgb[2] = PAL.grass[2];
      mix3(PAL.moss, nM);
      // Vibrant mossy emerald meadow hugging the stadium apron.
      mix3(PAL.meadow, (1 - smoothstep(95, 175, r)) * smoothstep(84, 100, r) * 0.55);
      // Dark earth under the bowl (mostly occluded by the stands).
      mix3(PAL.apron, (1 - smoothstep(58, 86, r)) * 0.85);
      // Dark emerald valley floors between the hills.
      const valleyK = (1 - smoothstep(0, 11, h)) * smoothstep(95, 170, r);
      if (valleyK > 0) mix3(PAL.valley, valleyK * 0.6);
      // Heather moor + golden bracken patches on the mid-slopes.
      const moor = smoothstep(95, 165, r) * smoothstep(-2, 6, h) * (1 - smoothstep(26, 42, h));
      if (moor > 0) {
        if (nH > 0.52) mix3(PAL.heather, Math.min(0.88, (nH - 0.52) * 2.8) * moor);
        if (nB > 0.6) mix3(PAL.bracken, Math.min(0.58, (nB - 0.6) * 3.0) * moor * (1 - Math.min(1, grad * 1.4)));
        if (nB > 0.72) mix3(PAL.heatherBrown, Math.min(0.3, (nB - 0.72) * 2.4) * moor);
      }
      // Exposed grey rocky scree on steep slopes (gradient > ~0.35)
      // and high ridge ground; paler scree on the steepest faces.
      const rockK = Math.max(smoothstep(0.38, 0.9, grad) * 0.92, smoothstep(24, 44, h) * 0.75);
      if (rockK > 0) mix3(PAL.rock, rockK);
      const screeK = smoothstep(0.75, 1.15, grad) * 0.45;
      if (screeK > 0) mix3(PAL.rockLight, screeK);
      // Loch shoreline: mossy pebble band + dark wet margin.
      const ld = Math.hypot((x - LOCH_CENTER.x) / 1.25, z - LOCH_CENTER.y);
      if (ld < 110) {
        const pebK = (1 - smoothstep(62, 88, ld)) * (1 - smoothstep(1.6, 4.6, h)) * 0.85;
        if (pebK > 0) mix3(PAL.pebble, pebK);
        const wetK = (1 - smoothstep(44, 66, ld)) * (1 - smoothstep(0.1, 1.5, h)) * 0.55;
        if (wetK > 0) mix3(PAL.wet, wetK);
      }
      // Winding gravel approach road, baked in (wheel tracks darker).
      if (x > 4 && x < 62 && z < -24 && z > -142) {
        let best = 1e9;
        let bPerp = 0;
        for (const s of roadPts) {
          const dx = x - s.x;
          const dz = z - s.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < best) {
            best = d2;
            bPerp = dx * s.px + dz * s.pz;
          }
        }
        const d = Math.sqrt(best);
        const roadK = 1 - smoothstep(2.1, 3.3, d);
        if (roadK > 0) {
          mix3(PAL.road, roadK * 0.92);
          const trackBand = 1 - smoothstep(0.45, 1.15, Math.abs(Math.abs(bPerp) - 1.15));
          mix3(PAL.track, roadK * trackBand * 0.5);
        }
      }
      // Golden-hour rim on high sun-facing slopes.
      const rimK = ndl * Math.min(1, grad * 1.6) * smoothstep(22, 40, h) * 0.1;
      if (rimK > 0) mix3(PAL.warm, rimK);
      // Analytical hillshade x baked contact AO.
      const shade = (0.8 + 0.34 * ndl) * ao;
      const o = (py * RES + px) * 4;
      data[o] = Math.min(255, rgb[0] * shade);
      data[o + 1] = Math.min(255, rgb[1] * shade);
      data[o + 2] = Math.min(255, rgb[2] * shade);
      data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  return t;
}

// Scattered rock outcrops merged INTO the terrain draw (Pass 4
// draw reclaim: the old InstancedMesh cost a full stereo draw).
// Same hash placement as Pass 3; every rock keeps its seated
// transform, gets world-space macro UVs (so it samples the local
// ground biome) and a cool grey vertex tint over the terrain verts.
function mergeRocksIntoTerrain(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const base = geo.index ? geo.toNonIndexed() : geo;
  const bPos = base.attributes.position as THREE.BufferAttribute;
  const bNor = base.attributes.normal as THREE.BufferAttribute;
  const bUv = base.attributes.uv as THREE.BufferAttribute;

  const rockSrc = new THREE.DodecahedronGeometry(1, 0);
  type Part = { pos: Float32Array; nor: Float32Array; shade: number };
  const parts: Part[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  for (let i = 0; i < 40; i++) {
    const az = hash01(i * 3.7 + 1) * Math.PI * 2;
    // First half hug the near embankments (r 100–190), rest scatter mid-range.
    const rr = i < 23 ? 100 + hash01(i * 9.1 + 5) * 95 : 150 + hash01(i * 9.1 + 5) * 240;
    const x = Math.cos(az) * rr;
    const z = Math.sin(az) * rr;
    if (Math.hypot(x - CASTLE_ANCHOR.x, z - CASTLE_ANCHOR.z) < 34) continue;
    if (Math.hypot((x - LOCH_CENTER.x) / 1.25, z - LOCH_CENTER.y) < 80) continue;
    const sc = 0.8 + hash01(i * 5.3) * (i < 23 ? 2.0 : 2.8);
    e.set(hash01(i) * 3, hash01(i * 2) * 6.28, hash01(i * 3) * 3);
    q.setFromEuler(e);
    p.set(x, terrainHeight(x, z) + sc * 0.18, z);
    s.set(sc, sc * (0.55 + hash01(i * 7) * 0.5), sc);
    m.compose(p, q, s);
    const g = rockSrc.clone();
    g.applyMatrix4(m);
    parts.push({
      pos: (g.attributes.position as THREE.BufferAttribute).array as Float32Array,
      nor: (g.attributes.normal as THREE.BufferAttribute).array as Float32Array,
      shade: 0.52 + hash01(i * 6.7) * 0.24,
    });
  }

  let rockVerts = 0;
  for (const part of parts) rockVerts += part.pos.length / 3;
  const total = bPos.count + rockVerts;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  const col = new Float32Array(total * 3);
  pos.set(bPos.array as Float32Array, 0);
  nor.set(bNor.array as Float32Array, 0);
  uv.set(bUv.array as Float32Array, 0);
  // Terrain vertices: white tint (macro map carries all colour/AO).
  for (let i = 0; i < bPos.count; i++) {
    col[i * 3] = 1;
    col[i * 3 + 1] = 1;
    col[i * 3 + 2] = 1;
  }
  let off = bPos.count;
  for (const part of parts) {
    const n = part.pos.length / 3;
    pos.set(part.pos, off * 3);
    nor.set(part.nor, off * 3);
    for (let i = 0; i < n; i++) {
      const vi = off + i;
      const wx = part.pos[i * 3]!;
      const wz = part.pos[i * 3 + 2]!;
      uv[vi * 2] = (wx + 780) / WORLD_SPAN;
      uv[vi * 2 + 1] = (wz + 780) / WORLD_SPAN;
      col[vi * 3] = part.shade * 0.92;
      col[vi * 3 + 1] = part.shade * 0.97;
      col[vi * 3 + 2] = part.shade * 1.06;
    }
    off += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

// Soft alpha-blended valley mist (Pass 4 Layer 2): two draped ribbon
// strips (loch basin + castle approach valley) in ONE draw. Per-
// vertex RGBA alpha (feathered radial falloff x slow streaks),
// transparent + depthWrite false, ZERO alphaTest. Hovers ~2.6 m
// above the local ground, never below the loch waterline.
function buildMist(scene: Scene): Mesh {
  const strips = [
    { cx: LOCH_CENTER.x, cz: LOCH_CENTER.y, w: 215, d: 125, peak: 0.34, minY: 3.2 },
    { cx: 26, cz: -118, w: 98, d: 145, peak: 0.25, minY: 2.4 },
  ];
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let vOff = 0;
  for (const st of strips) {
    const plane = new THREE.PlaneGeometry(st.w, st.d, 14, 8);
    plane.rotateX(-Math.PI / 2);
    const pa = plane.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pa.count; i++) {
      const wx = st.cx + pa.getX(i);
      const wz = st.cz + pa.getZ(i);
      const y = Math.max(terrainHeight(wx, wz) + 2.6, st.minY);
      positions.push(wx, y, wz);
      const du = pa.getX(i) / (st.w / 2);
      const dv = pa.getZ(i) / (st.d / 2);
      const fall = 1 - smoothstep(0.5, 1.0, Math.hypot(du, dv));
      const streak = 0.72 + 0.28 * Math.sin(wx * 0.09 + wz * 0.045);
      colors.push(1, 1, 1, st.peak * fall * streak);
    }
    const ia = plane.index!;
    for (let i = 0; i < ia.count; i++) indices.push(ia.getX(i) + vOff);
    vOff += pa.count;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 4));
  geo.setIndex(indices);
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    color: 0xe9e0d0,
    vertexColors: true,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
  }));
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.name = 'ValleyMist';
  scene.add(mesh);
  return mesh;
}

export function buildTerrain(scene: Scene, sunDir: THREE.Vector3): TerrainVisual {
  const geo = buildTerrainGeometry();
  const macroTex = buildTerrainMacroTexture(sunDir);
  const merged = mergeRocksIntoTerrain(geo);
  // Tiled grass detail normal so close-up ground has real texture
  // under the macro map (matte, low env: no shiny beige blowout).
  const detailNormal = pbrMaps('grass', 110, false, { albedo: false, roughness: false }).normalMap;
  const terrainMat = new THREE.MeshLambertMaterial({
    map: macroTex,
    normalMap: detailNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    vertexColors: true,
  });
  // Pass 5: Lambert (was Standard); 1.12x offsets the lost IBL term.
  terrainMat.color = new THREE.Color(1.12, 1.12, 1.12);
  const mesh = new THREE.Mesh(merged, terrainMat);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.name = 'HighlandsTerrain';
  scene.add(mesh);

  // Loch water: sky-reflection sheen (envMapIntensity 0.9) over a
  // slowly drifting ripple normal, framed by the baked shoreline.
  const waterNormal = pbrMaps('grass', 7, false, { albedo: false, roughness: false }).normalMap;
  const water = new THREE.Mesh(
    new THREE.CircleGeometry(72, 40),
    new THREE.MeshStandardMaterial({
      color: 0x2e4448,
      roughness: 0.13,
      metalness: 0.05,
      normalMap: waterNormal,
      normalScale: new THREE.Vector2(0.3, 0.3),
      envMapIntensity: 0.9,
      transparent: true,
      opacity: 0.96,
    }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(LOCH_CENTER.x, LOCH_WATER_Y, LOCH_CENTER.y);
  water.scale.set(1.25, 1, 1);
  water.castShadow = false;
  water.renderOrder = 2;
  scene.add(water);

  const mist = buildMist(scene);
  return {
    mesh,
    water,
    mist,
    update(time: number) {
      // Slow ripple drift on the loch + gentle mist breathing.
      if (waterNormal) {
        waterNormal.offset.set((time * 0.008) % 1, (time * 0.005) % 1);
      }
      mist.position.set(
        Math.sin(time * 0.021) * 4,
        Math.sin(time * 0.037) * 0.35,
        Math.cos(time * 0.017) * 3,
      );
    },
  };
}
