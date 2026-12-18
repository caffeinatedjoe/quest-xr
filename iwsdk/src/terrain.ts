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

export function terrainHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const a = Math.atan2(z, x);
  // Sunk flat beneath pitch + stadium bowl (never pokes through).
  if (r < 80) return -0.45;
  const rise = smoothstep(80, 150, r);
  // Rolling Highlands hills, amplitude growing with distance.
  const amp = 3 + 30 * smoothstep(120, 520, r);
  let h = -0.45 + rise * ((fbm(x * 0.008 + 3.1, z * 0.008) - 0.42) * amp + 2.2 * rise);
  h += rise * (fbm(x * 0.03 - 7.0, z * 0.03) - 0.5) * 3.2;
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

export type TerrainVisual = { mesh: Mesh; water: Mesh; rocks: InstancedMesh };

export function buildTerrain(scene: Scene, sunDir: THREE.Vector3): TerrainVisual {
  const size = TERRAIN_RADIUS * 2;
  const segs = 84; // 14k tris; 17 m grid — hills read fine at distance
  const geo = new THREE.PlaneGeometry(size, size, segs, segs);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, terrainHeight(pos.getX(i), pos.getZ(i)));
  }
  geo.computeVertexNormals();
  const nor = geo.attributes.normal as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  // Scottish Highlands palette (deepened — no pale sand tones):
  // dark emerald/mossy valleys, deep heather purple-brown mid-slopes,
  // cool charcoal-slate rock on steep/high ground. `warm` is only a
  // subtle golden-hour rim on sun-facing ridges, never a wash.
  const grass = new THREE.Color(0x2f4d26);
  const valley = new THREE.Color(0x1e3a22);
  const heather = new THREE.Color(0x4e3045);
  const heatherBrown = new THREE.Color(0x4a3423);
  const moss = new THREE.Color(0x223d20);
  const rock = new THREE.Color(0x454e57);
  const rockLight = new THREE.Color(0x5d666f);
  const warm = new THREE.Color(0xa87c44);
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
    // Dark emerald valley floors (the shadowed glens between hills).
    const valleyK = (1 - smoothstep(0, 11, y)) * smoothstep(95, 170, r);
    if (valleyK > 0) tmp.lerp(valley, valleyK * 0.6);
    // Heather moor patches on the mid-slopes (deep purple-brown,
    // with browner dry-grass patches breaking the pattern up).
    const moor = smoothstep(95, 165, r) * smoothstep(-2, 6, y) * (1 - smoothstep(26, 42, y));
    if (n2 > 0.52) tmp.lerp(heather, Math.min(0.78, (n2 - 0.52) * 2.6) * moor);
    if (n3 > 0.62) tmp.lerp(heatherBrown, Math.min(0.35, (n3 - 0.62) * 2.4) * moor);
    // Cool charcoal-slate rock wherever the ground steepens or rises
    // to the ridges — replaces the old warm-brown rock colour.
    if (slope > 0.1) tmp.lerp(rock, Math.min(0.88, (slope - 0.1) / 0.5));
    if (y > 24) tmp.lerp(tmp2.copy(rock).lerp(rockLight, n), Math.min(0.85, (y - 24) / 38));
    // Golden-hour rim: only sun-facing, sloping ridge faces catch it.
    tmp.lerp(warm, ndl * Math.min(1, slope * 2.2) * smoothstep(22, 40, y) * 0.1);
    // Baked crevice AO in gullies / on the flat stadium apron ring,
    // plus low-frequency patch darkening so slopes never read smooth.
    const crev = N.y < 0.55 ? 0.62 : 1;
    const patch = 0.82 + 0.36 * n2;
    const ao = (0.72 + 0.28 * Math.min(1, Math.max(0, y + 0.45) / 6)) * crev * patch;
    col[i * 3] = tmp.r * ao;
    col[i * 3 + 1] = tmp.g * ao;
    col[i * 3 + 2] = tmp.b * ao;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const detail = pbrMaps('grass', 110);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    // Sage-cool tint counteracts the dry tan cast of the grass albedo
    // at distance, so mipped detail stays moss-green, not beige.
    color: 0x86a874,
    map: detail.map,
    normalMap: detail.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: detail.roughnessMap,
    roughness: 1,
    metalness: 0,
    vertexColors: true,
    envMapIntensity: 0.18,
  }));
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  scene.add(mesh);

  // Loch water: reflective disc seated in the basin (env reflections).
  const water = new THREE.Mesh(
    new THREE.CircleGeometry(72, 40),
    new THREE.MeshStandardMaterial({
      color: 0x24383c, roughness: 0.22, metalness: 0.05,
      envMapIntensity: 0.8, transparent: true, opacity: 0.94,
    }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.set(LOCH_CENTER.x, LOCH_WATER_Y, LOCH_CENTER.y);
  water.scale.set(1.25, 1, 1);
  water.castShadow = false;
  scene.add(water);

  // Scattered rock outcrops seated on the terrain (1 instanced draw).
  const rockGeo = new THREE.DodecahedronGeometry(1, 0);
  const rockMesh = new THREE.InstancedMesh(
    rockGeo,
    new THREE.MeshStandardMaterial({ color: 0x59616a, roughness: 0.96, metalness: 0, envMapIntensity: 0.15 }),
    44,
  );
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  let placed = 0;
  for (let i = 0; i < 44; i++) {
    const az = hash01(i * 3.7 + 1) * Math.PI * 2;
    const rr = 105 + hash01(i * 9.1 + 5) * 260;
    const x = Math.cos(az) * rr;
    const z = Math.sin(az) * rr;
    if (Math.hypot(x - CASTLE_ANCHOR.x, z - CASTLE_ANCHOR.z) < 34) continue;
    if (Math.hypot((x - LOCH_CENTER.x) / 1.25, z - LOCH_CENTER.y) < 80) continue;
    const sc = 0.8 + hash01(i * 5.3) * 2.4;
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

  return { mesh, water, rocks: rockMesh };
}
