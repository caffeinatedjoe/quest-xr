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
  h += smoothstep(360, 680, r) * (ridge + (fbm(x * 0.006, z * 0.006) - 0.5) * 22);
  // Castle crag: organic bump with a gentle plateau at the anchor.
  const cd = Math.hypot(x - CASTLE_ANCHOR.x, z - CASTLE_ANCHOR.z);
  const crag = Math.exp(-(cd * cd) / (2 * 52 * 52));
  h = h * (1 - crag * 0.55) + (7 + 5 * fbm(x * 0.02, z * 0.02)) * crag;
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
  const grass = new THREE.Color(0x51683c);
  const heather = new THREE.Color(0x6b4a63);
  const moss = new THREE.Color(0x3d6034);
  const rock = new THREE.Color(0x7d7060);
  const warm = new THREE.Color(0xb08a48);
  const tmp = new THREE.Color();
  const N = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    N.set(nor.getX(i), nor.getY(i), nor.getZ(i));
    const slope = 1 - Math.max(0, N.y);
    const ndl = Math.max(0, N.dot(sunDir));
    const n = fbm(x * 0.02 + 9, z * 0.02);
    const n2 = fbm(x * 0.09 - 4, z * 0.09 + 7);
    tmp.copy(grass).lerp(moss, n);
    if (n2 > 0.58) tmp.lerp(heather, Math.min(0.65, (n2 - 0.58) * 2.2) * smoothstep(95, 160, Math.hypot(x, z)));
    if (slope > 0.28) tmp.lerp(rock, Math.min(1, (slope - 0.28) / 0.5));
    if (y > 34) tmp.lerp(rock, Math.min(0.7, (y - 34) / 40));
    tmp.lerp(warm, ndl * 0.16);
    // Baked crevice AO in gullies / on the flat stadium apron ring.
    const crev = N.y < 0.55 ? 0.74 : 1;
    const ao = (0.72 + 0.28 * Math.min(1, Math.max(0, y + 0.45) / 6)) * crev;
    col[i * 3] = tmp.r * ao;
    col[i * 3 + 1] = tmp.g * ao;
    col[i * 3 + 2] = tmp.b * ao;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const detail = pbrMaps('grass', 110);
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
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
      color: 0x33514e, roughness: 0.14, metalness: 0.05,
      envMapIntensity: 1.25, transparent: true, opacity: 0.94,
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
    new THREE.MeshStandardMaterial({ color: 0x77685a, roughness: 0.96, metalness: 0, envMapIntensity: 0.15 }),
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
