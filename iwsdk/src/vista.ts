// vista.ts — layered Scottish Highlands around the Quidditch pitch.
// Far 360° mountain/loch ring (1 draw), mid-ground foothills (1 merged
// mesh), instanced pine + spruce belts (2 draws). Real ridge geometry
// (no alphaTest). Vertex-colored AO, zero shadow maps.

import * as THREE from '@iwsdk/core';
import type { Scene, Mesh, InstancedMesh } from '@iwsdk/core';

// Cliff/castle sit on this promontory: ahead-right of spawn (−Z view)
// so the keep is a backlit golden-hour silhouette with a warm rim.
export const CASTLE_ANCHOR = new THREE.Vector3(48, 0, -178);

export const VISTA_APRON_RADIUS = 112;

export type VistaVisual = {
  backdrop: Mesh;
  foothills: Mesh;
  pines: InstancedMesh;
  spruces: InstancedMesh;
};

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

// Seamless-in-U cylindrical noise (u in [0,1)).
function seamFbm(u: number, v: number, freq: number): number {
  const a = u * Math.PI * 2;
  return fbm(Math.cos(a) * freq, Math.sin(a) * freq + v * freq * 0.85);
}

function toTexture(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  return t;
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

// Ridge height (metres) vs azimuth. A glen in the sunward sector holds
// the painted loch; peaks elsewhere give a real sculpted skyline.
function ridgeHeight(a: number): number {
  const glen = Math.pow(Math.max(0, Math.cos(a + 0.35)), 6);
  const peaks =
    46
    + 32 * Math.pow(0.5 + 0.5 * Math.sin(a * 5.0 + 0.55), 1.55)
    + 18 * Math.pow(0.5 + 0.5 * Math.sin(a * 9.0 + 1.8), 2.1)
    + 10 * Math.sin(a * 3.0 + 0.4)
    + 6 * Math.sin(a * 17.0 + 2.2);
  return Math.max(18, peaks - glen * 38);
}

function makeHighlandTexture(): THREE.CanvasTexture {
  const w = 2048;
  const h = 512;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const d = img.data;
  // Loch sits in the sunward glen (matches ridgeHeight dip).
  const lochU0 = 0.38;
  const lochU1 = 0.58;
  for (let y = 0; y < h; y++) {
    const v = 1 - y / (h - 1);
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const n = seamFbm(u, v, 3.2);
      const n2 = seamFbm(u + 0.17, v * 1.4, 7.0);
      const n3 = seamFbm(u * 1.3, v, 14.0);
      let r: number;
      let g: number;
      let b: number;
      if (v < 0.16) {
        r = 72 + n * 28;
        g = 86 + n * 22;
        b = 58 + n * 16;
      } else if (v < 0.42) {
        const t = (v - 0.16) / 0.26;
        r = 62 + t * 36 + n * 24;
        g = 78 + t * 10 + n2 * 18;
        b = 52 + t * 8 + n * 10;
        // Heather bloom
        r += n2 * 22;
        b += n3 * 16;
      } else if (v < 0.72) {
        const t = (v - 0.42) / 0.30;
        r = 98 + t * 42 + n * 18;
        g = 92 + t * 20 + n2 * 12;
        b = 78 + t * 16;
      } else {
        const t = (v - 0.72) / 0.28;
        r = 168 + t * 40 + n * 10;
        g = 150 + t * 28;
        b = 132 + t * 24;
        // Snow patches on the highest, brightest noise.
        if (n2 > 0.62 && v > 0.84) {
          r = 232 - n3 * 12;
          g = 228 - n3 * 10;
          b = 220;
        }
      }
      // Distant mist: lift toward golden-hour fog (0xc4a070).
      const mist = Math.pow(v, 1.6) * 0.42 + n3 * 0.06;
      r = r * (1 - mist) + 196 * mist;
      g = g * (1 - mist) + 160 * mist;
      b = b * (1 - mist) + 112 * mist;
      // Sunlit loch glint in the glen, low on the ring.
      const inLochU = u > lochU0 && u < lochU1;
      const lochBand = 1 - Math.abs(v - 0.13) / 0.13;
      if (inLochU && lochBand > 0) {
        const shore = Math.min((u - lochU0) / 0.03, (lochU1 - u) / 0.03, 1);
        const k = Math.max(0, lochBand) * shore * (0.55 + n2 * 0.35);
        const glint = Math.pow(Math.max(0, n3 - 0.45), 2) * 0.8;
        r = r * (1 - k) + (70 + glint * 180) * k;
        g = g * (1 - k) + (110 + glint * 110) * k;
        b = b * (1 - k) + (128 + glint * 80) * k;
      }
      // Pine stipple on mid slopes.
      if (v > 0.18 && v < 0.48 && n3 > 0.72) {
        r *= 0.62;
        g *= 0.78;
        b *= 0.55;
      }
      const i = (y * w + x) * 4;
      d[i] = r < 0 ? 0 : r > 255 ? 255 : r;
      d[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
      d[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(cv);
}

function makeMountainRing(): THREE.BufferGeometry {
  const radial = 160;
  const profile = [
    { r: 348, yk: -0.12 },
    { r: 356, yk: 0.10 },
    { r: 368, yk: 0.42 },
    { r: 380, yk: 1.00 },
    { r: 394, yk: 0.52 },
    { r: 408, yk: -0.10 },
  ];
  const rows = profile.length;
  const cols = radial + 1;
  const pos = new Float32Array(cols * rows * 3);
  const uv = new Float32Array(cols * rows * 2);
  const col = new Float32Array(cols * rows * 3);
  for (let i = 0; i <= radial; i++) {
    const t = i / radial;
    const a = t * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const h = ridgeHeight(a);
    const n = seamFbm(t, 0.5, 8);
    for (let j = 0; j < rows; j++) {
      const pr = profile[j]!;
      const y = pr.yk < 0 ? pr.yk * 16 : pr.yk * h;
      const r = pr.r + (n - 0.5) * 6;
      const idx = (j * cols + i) * 3;
      pos[idx] = ca * r;
      pos[idx + 1] = y;
      pos[idx + 2] = sa * r;
      const uvi = (j * cols + i) * 2;
      uv[uvi] = t;
      uv[uvi + 1] = Math.max(0, Math.min(1, (y + 8) / 110));
      const ao = 0.62 + 0.38 * Math.max(0, pr.yk);
      col[idx] = ao;
      col[idx + 1] = ao;
      col[idx + 2] = ao;
    }
  }
  const indices: number[] = [];
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < radial; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function foothillHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const a = Math.atan2(z, x);
  const inner = 100;
  const outer = 332;
  if (r < inner || r > outer) return 0;
  const t = (r - inner) / (outer - inner);
  const envelope = Math.sin(Math.min(1, t / 0.72) * Math.PI) * 16 + t * 6;
  const ridges =
    6.5 * Math.sin(a * 6.0 + r * 0.035)
    + 3.8 * Math.sin(a * 11.0 + 1.4)
    + 2.4 * (fbm(x * 0.045, z * 0.045) - 0.5) * 8;
  const dx = x - CASTLE_ANCHOR.x;
  const dz = z - CASTLE_ANCHOR.z;
  const cr = Math.hypot(dx, dz);
  const glen = cr < 62 ? (1 - cr / 62) * (1 - cr / 62) * 14 : 0;
  return Math.max(0.05, envelope + ridges * (0.35 + 0.65 * t) - glen);
}

function makeFoothills(sunDir: THREE.Vector3): THREE.BufferGeometry {
  const radial = 128;
  const rings = 22;
  const r0 = 100;
  const r1 = 332;
  const cols = radial + 1;
  const pos = new Float32Array(cols * rings * 3);
  const col = new Float32Array(cols * rings * 3);
  const uv = new Float32Array(cols * rings * 2);
  const tmpN = new THREE.Vector3();
  for (let j = 0; j < rings; j++) {
    const tr = j / (rings - 1);
    const r = r0 + (r1 - r0) * tr;
    for (let i = 0; i <= radial; i++) {
      const t = i / radial;
      const a = t * Math.PI * 2;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const y = foothillHeight(x, z);
      const idx = (j * cols + i) * 3;
      pos[idx] = x;
      pos[idx + 1] = y;
      pos[idx + 2] = z;
      uv[(j * cols + i) * 2] = t * 8;
      uv[(j * cols + i) * 2 + 1] = tr * 3;
    }
  }
  const indices: number[] = [];
  for (let j = 0; j < rings - 1; j++) {
    for (let i = 0; i < radial; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const nor = geo.attributes.normal as THREE.BufferAttribute;
  const heather = new THREE.Color(0x4a5c38);
  const grass = new THREE.Color(0x2f6a32);
  const rock = new THREE.Color(0x6a5e50);
  const warm = new THREE.Color(0xb08a48);
  const tmpC = new THREE.Color();
  for (let i = 0; i < nor.count; i++) {
    tmpN.set(nor.getX(i), nor.getY(i), nor.getZ(i));
    const y = pos[i * 3 + 1]!;
    const ndl = Math.max(0, tmpN.dot(sunDir));
    const slope = 1 - Math.max(0, tmpN.y);
    tmpC.copy(grass).lerp(heather, Math.min(1, y / 14));
    if (slope > 0.45) tmpC.lerp(rock, (slope - 0.45) / 0.55);
    tmpC.lerp(warm, ndl * 0.22);
    const ao = 0.62 + 0.38 * Math.min(1, y / 10) * (0.75 + 0.25 * ndl);
    const crevice = tmpN.y < 0.15 ? 0.72 : 1;
    const s = ao * crevice;
    col[i * 3] = tmpC.r * s;
    col[i * 3 + 1] = tmpC.g * s;
    col[i * 3 + 2] = tmpC.b * s;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return geo;
}

function makePineGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(tintGeo(xform(new THREE.CylinderGeometry(0.16, 0.28, 2.4, 5, 1), 0, 1.2, 0, 0, 0, 0, 1, 1, 1), 0x4a3218, 0.18));
  parts.push(tintGeo(xform(new THREE.ConeGeometry(1.55, 2.2, 6, 1), 0, 2.55, 0, 0, 0, 0, 1, 1, 1), 0x1c4a28, 0.28));
  parts.push(tintGeo(xform(new THREE.ConeGeometry(1.15, 1.9, 6, 1), 0, 3.55, 0, 0, 0, 0, 1, 1, 1), 0x245830, 0.28));
  parts.push(tintGeo(xform(new THREE.ConeGeometry(0.68, 1.55, 6, 1), 0, 4.45, 0, 0, 0, 0, 1, 1, 1), 0x2c6640, 0.28));
  return mergeParts(parts);
}

function makeSpruceGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(tintGeo(xform(new THREE.CylinderGeometry(0.12, 0.22, 2.8, 5, 1), 0, 1.4, 0, 0, 0, 0, 1, 1, 1), 0x3a2814, 0.18));
  const tiers: [number, number, number][] = [
    [1.05, 2.0, 2.7],
    [0.88, 1.8, 3.7],
    [0.68, 1.65, 4.6],
    [0.42, 1.45, 5.45],
  ];
  const greens = [0x163820, 0x1c4a28, 0x215430, 0x2a6040];
  for (let i = 0; i < tiers.length; i++) {
    const [rad, h, y] = tiers[i]!;
    parts.push(tintGeo(xform(new THREE.ConeGeometry(rad, h, 6, 1), 0, y, 0, 0, 0, 0, 1, 1, 1), greens[i]!, 0.3));
  }
  return mergeParts(parts);
}

function plantTrees(
  geo: THREE.BufferGeometry,
  mat: THREE.MeshStandardMaterial,
  spots: { x: number; z: number; s: number; yaw: number; tint: number }[],
): InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const c = new THREE.Color();
  for (let i = 0; i < spots.length; i++) {
    const sp = spots[i]!;
    const y = foothillHeight(sp.x, sp.z);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), sp.yaw);
    p.set(sp.x, y, sp.z);
    s.set(sp.s, sp.s, sp.s);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, c.setHex(sp.tint));
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

function treeSpots(kind: 'pine' | 'spruce'): { x: number; z: number; s: number; yaw: number; tint: number }[] {
  const out: { x: number; z: number; s: number; yaw: number; tint: number }[] = [];
  const count = kind === 'pine' ? 96 : 72;
  const seed = kind === 'pine' ? 17 : 91;
  const tints = kind === 'pine'
    ? [0xe8f0e4, 0xd4e8d0, 0xc8dcc4, 0xf0e8d8]
    : [0xd8e8d4, 0xc4dcc8, 0xe4f0dc, 0xc8d4c0];
  for (let i = 0; i < count; i++) {
    const u = hash01(seed + i * 3.1);
    const v = hash01(seed + i * 7.7 + 4);
    const w = hash01(seed + i * 13.3 + 9);
    let r: number;
    let a: number;
    const belt = i % 5;
    if (belt === 0) {
      // Inner valley floor around the apron.
      r = 108 + u * 18;
      a = (i / count) * Math.PI * 2 + v * 0.12;
    } else if (belt === 1) {
      // Stadium approaches (denser on the four axes).
      const axis = (i % 4) * (Math.PI / 2) + (v - 0.5) * 0.55;
      r = 118 + u * 22;
      a = axis;
    } else if (belt === 2) {
      // Cliff-base grove (leave the keep pad empty).
      a = Math.atan2(CASTLE_ANCHOR.z, CASTLE_ANCHOR.x) + (u - 0.5) * 1.1;
      r = Math.hypot(CASTLE_ANCHOR.x, CASTLE_ANCHOR.z) - 28 - v * 18;
    } else {
      // Outer rolling-belt forest.
      r = 188 + u * 42;
      a = (i / count) * Math.PI * 2 * 1.7 + v * 0.4;
    }
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const cr = Math.hypot(x - CASTLE_ANCHOR.x, z - CASTLE_ANCHOR.z);
    if (cr < 24) continue;
    if (Math.hypot(x, z) < 104) continue;
    const s = kind === 'pine' ? 0.85 + w * 0.7 : 0.95 + w * 0.85;
    out.push({
      x, z, s,
      yaw: w * Math.PI * 2,
      tint: tints[i % tints.length]!,
    });
  }
  return out;
}

export function buildVista(scene: Scene, sunDir: THREE.Vector3): VistaVisual {
  const backdrop = new THREE.Mesh(
    makeMountainRing(),
    new THREE.MeshStandardMaterial({
      map: makeHighlandTexture(),
      roughness: 1,
      metalness: 0,
      vertexColors: true,
      envMapIntensity: 0.15,
      fog: true,
    }),
  );
  backdrop.frustumCulled = false;
  backdrop.castShadow = false;
  scene.add(backdrop);

  const foothills = new THREE.Mesh(
    makeFoothills(sunDir),
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.98,
      metalness: 0,
      vertexColors: true,
      envMapIntensity: 0.12,
    }),
  );
  foothills.castShadow = false;
  scene.add(foothills);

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

  return { backdrop, foothills, pines, spruces };
}
