// terrain.ts — ONE continuous sculpted Scottish Highlands terrain:
// flat/sunk under the stadium bowl, rising to heather hills, craggy
// ridges, a castle crag and a distant loch, out to a fog-blended horizon
// skirt. Every tree, rock and the castle seat on terrainHeight(x,z).

import * as THREE from '@iwsdk/core';
import type { Scene, Mesh, InstancedMesh } from '@iwsdk/core';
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

export type TerrainVisual = { mesh: Mesh; water: Mesh; rocks: InstancedMesh; road: Mesh };

// Non-uniform radial tessellation (Pass 2 budget reclaim): rings are
// ~7–9 m apart beside the stadium where the new close-in relief needs
// crisp silhouettes, stretching to ~50 m at the fogged horizon where
// nobody can resolve them. 144 angular segments keep the near-field
// arc spacing ≈4 m. ≈7.9k tris vs 14.1k for the old uniform 84×84
// plane — and denser exactly where the eye lands.
const TERRAIN_ANGULAR = 144;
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

export function buildTerrain(scene: Scene, sunDir: THREE.Vector3): TerrainVisual {
  const geo = buildTerrainGeometry();
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const nor = geo.attributes.normal as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  // Scottish Highlands palette (richly zoned — no pale sand tones):
  // vibrant emerald meadow hugging the stadium, dark mossy valleys,
  // deep heather-purple and golden-bracken moor on the mid-slopes,
  // cool charcoal-slate rock on steep/high ground. `warm` is only a
  // subtle golden-hour rim on sun-facing ridges, never a wash.
  const grass = new THREE.Color(0x4d7a3c);
  const meadow = new THREE.Color(0x66984e);
  const valley = new THREE.Color(0x39543c);
  const heather = new THREE.Color(0x74466a);
  const heatherBrown = new THREE.Color(0x6a5138);
  const bracken = new THREE.Color(0xa88448);
  const moss = new THREE.Color(0x46683c);
  const rock = new THREE.Color(0x59616b);
  const rockLight = new THREE.Color(0x7a848e);
  const warm = new THREE.Color(0xb08a52);
  const tmp = new THREE.Color();
  const tmp2 = new THREE.Color();
  const N = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    N.set(nor.getX(i), nor.getY(i), nor.getZ(i));
    const slope = 1 - Math.max(0, N.y);
    const ndl = Math.max(0, N.dot(sunDir));
    const n = fbm(x * 0.02 + 9, z * 0.02);
    const n2 = fbm(x * 0.09 - 4, z * 0.09 + 7);
    const n3 = fbm(x * 0.035 - 11, z * 0.035 + 3);
    tmp.copy(grass).lerp(moss, n);
    // Vibrant mossy emerald meadow on the embankments hugging the
    // stadium apron — the lush foreground the bowl sits in.
    tmp.lerp(meadow, (1 - smoothstep(95, 175, r)) * smoothstep(84, 100, r) * 0.55);
    // Dark emerald valley floors (the shadowed glens between hills).
    const valleyK = (1 - smoothstep(0, 11, y)) * smoothstep(95, 170, r);
    if (valleyK > 0) tmp.lerp(valley, valleyK * 0.6);
    // Heather moor patches on the mid-slopes (deep purple-brown,
    // with golden bracken and browner dry-grass patches breaking the
    // pattern up so no slope reads as one flat wash).
    const moor = smoothstep(95, 165, r) * smoothstep(-2, 6, y) * (1 - smoothstep(26, 42, y));
    if (n2 > 0.52) tmp.lerp(heather, Math.min(0.8, (n2 - 0.52) * 2.8) * moor);
    if (n3 > 0.60) tmp.lerp(bracken, Math.min(0.55, (n3 - 0.60) * 3.0) * moor * (1 - slope * 2));
    if (n3 > 0.72) tmp.lerp(heatherBrown, Math.min(0.3, (n3 - 0.72) * 2.4) * moor);
    // Cool charcoal-slate rock wherever the ground steepens or rises
    // to the ridges — replaces the old warm-brown rock colour.
    if (slope > 0.1) tmp.lerp(rock, Math.min(0.88, (slope - 0.1) / 0.5));
    if (y > 24) tmp.lerp(tmp2.copy(rock).lerp(rockLight, n), Math.min(0.85, (y - 24) / 38));
    // Golden-hour rim: only sun-facing, sloping ridge faces catch it.
    tmp.lerp(warm, ndl * Math.min(1, slope * 2.2) * smoothstep(22, 40, y) * 0.1);
    // Baked crevice AO in gullies / on the flat stadium apron ring,
    // plus low-frequency patch darkening so slopes never read smooth.
    const crev = N.y < 0.6 ? 0.55 : 1;
    const patch = 0.82 + 0.36 * n2;
    const ao = (0.72 + 0.28 * Math.min(1, Math.max(0, y + 0.45) / 6)) * crev * patch;
    col[i * 3] = tmp.r * ao;
    col[i * 3 + 1] = tmp.g * ao;
    col[i * 3 + 2] = tmp.b * ao;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  // Vertex-colour-only terrain (Pass 3 QA fix): the old chain
  // map × tint × vertex multiplied three dark factors — shaded
  // slopes fell to charcoal and the warm grass albedo blew sunlit
  // slopes out to beige sand (plus rough-map specular sparkle).
  // Baked zone colours + matte roughness 0.96 + low env now read
  // as lush mossy emerald/olive in sun and readable heather/
  // slate-green in shade, at every distance.
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.96,
    metalness: 0,
    vertexColors: true,
    envMapIntensity: 0.07,
  }));
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  scene.add(mesh);

  // Loch water: reflective disc seated in the sunken basin, catching
  // the golden sky (strong env reflection, low roughness).
  const water = new THREE.Mesh(
    new THREE.CircleGeometry(72, 40),
    new THREE.MeshStandardMaterial({
      color: 0x2e4448, roughness: 0.14, metalness: 0.05,
      envMapIntensity: 1.15, transparent: true, opacity: 0.96,
    }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(LOCH_CENTER.x, LOCH_WATER_Y, LOCH_CENTER.y);
  water.scale.set(1.25, 1, 1);
  water.castShadow = false;
  scene.add(water);

  // Scattered rock outcrops seated on the terrain (1 instanced draw):
  // grey-slate boulders and knoll crags, denser on the new close-in
  // embankments so the near ground gains rocky texture, not just grass.
  const rockGeo = new THREE.DodecahedronGeometry(1, 0);
  const rockMesh = new THREE.InstancedMesh(
    rockGeo,
    new THREE.MeshStandardMaterial({ color: 0x5d666f, roughness: 0.96, metalness: 0, envMapIntensity: 0.18 }),
    72,
  );
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  let placed = 0;
  for (let i = 0; i < 72; i++) {
    const az = hash01(i * 3.7 + 1) * Math.PI * 2;
    // First half hug the near embankments (r 100–190), rest scatter mid-range.
    const rr = i < 36 ? 100 + hash01(i * 9.1 + 5) * 95 : 150 + hash01(i * 9.1 + 5) * 240;
    const x = Math.cos(az) * rr;
    const z = Math.sin(az) * rr;
    if (Math.hypot(x - CASTLE_ANCHOR.x, z - CASTLE_ANCHOR.z) < 34) continue;
    if (Math.hypot((x - LOCH_CENTER.x) / 1.25, z - LOCH_CENTER.y) < 80) continue;
    const sc = 0.8 + hash01(i * 5.3) * (i < 36 ? 2.0 : 2.8);
    e.set(hash01(i) * 3, hash01(i * 2) * 6.28, hash01(i * 3) * 3);
    q.setFromEuler(e);
    p.set(x, terrainHeight(x, z) + sc * 0.18, z);
    s.set(sc, sc * (0.55 + hash01(i * 7) * 0.5), sc);
    m.compose(p, q, s);
    rockMesh.setMatrixAt(placed++, m);
  }
  rockMesh.count = placed;
  rockMesh.instanceMatrix.needsUpdate = true;
  rockMesh.castShadow = false;
  scene.add(rockMesh);

  const road = buildApproachRoad(scene);
  return { mesh, water, rocks: rockMesh, road };
}

// Winding stone/gravel approach road from the stadium's north apron
// up the castle valley to the crag foot. Every vertex is draped on
// terrainHeight(x,z) (+0.28 m lift, edges sampled individually so the
// ribbon hugs cross-slopes without floating or clipping). Gravel
// tint + darker wheel tracks are baked into vertex colours; the
// shared repeat-3 stone PBR (already uploaded) does the rest.
function buildApproachRoad(scene: Scene): Mesh {
  const ctrl: [number, number][] = [
    [18, -38], [27, -62], [24, -88], [34, -108], [44, -122],
  ];
  const curve = new THREE.CatmullRomCurve3(
    ctrl.map(([x, z]) => new THREE.Vector3(x, 0, z)),
  );
  const samples = 44;
  const halfW = 2.3;
  const positions: number[] = [];
  const uvs: number[] = [];
  const cols: number[] = [];
  const indices: number[] = [];
  const pt = new THREE.Vector3();
  const tan = new THREE.Vector3();
  let dist = 0;
  let prevX = ctrl[0]![0];
  let prevZ = ctrl[0]![1];
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    curve.getPoint(t, pt);
    curve.getTangent(t, tan);
    dist += Math.hypot(pt.x - prevX, pt.z - prevZ);
    prevX = pt.x;
    prevZ = pt.z;
    // Horizontal perpendicular (road runs roughly north, −Z).
    const tl = Math.hypot(tan.x, tan.z) || 1;
    const px = -tan.z / tl;
    const pz = tan.x / tl;
    for (const side of [-1, 0, 1] as const) {
      const ex = pt.x + px * halfW * side;
      const ez = pt.z + pz * halfW * side;
      positions.push(ex, terrainHeight(ex, ez) + 0.28, ez);
      uvs.push(side * 0.22 + 0.22, dist / 10.2);
      // Gravel variation + darker wheel tracks at ±0.55 of half-width.
      const grain = 0.86 + 0.24 * hash01(i * 3.3 + side * 7.1);
      const track = side === 0 ? 1.0 : 0.78;
      const s = grain * track;
      cols.push(s * 0.98, s * 0.94, s * 0.88);
    }
    if (i > 0) {
      const a = (i - 1) * 3;
      const b = a + 3;
      indices.push(a, a + 1, b, b, a + 1, b + 1);
      indices.push(a + 1, a + 2, b + 1, b + 1, a + 2, b + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cols), 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    ...pbrMaps('stone', 3), color: 0x9a8d78, roughness: 1,
    vertexColors: true, envMapIntensity: 0.15,
  }));
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  scene.add(mesh);
  return mesh;
}
