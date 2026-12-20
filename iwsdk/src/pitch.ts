// pitch.ts — the Quidditch pitch, film look (procedural, no film assets):
// striped grass oval, tiered wooden stands with timber framing, eaves,
// house trim bands, grand entry arches, railings, support posts and
// hanging house-colour banners, GPU-swaying house-colour crowd on the
// bench rows, a distant Highlands dragon circling the castle cliffs,
// a ring of sixteen TALL spectator towers with corbels,
// stepped roofs, gold spires, GPU pennants and long drapes, golden
// hoops on very tall poles, a golden-hour sky dome (warm horizon, sun
// disc, drifting procedural clouds) and a layered Highland vista
// (sculpted mountain ring, foothills, instanced pine belts).
// Everything repeated is InstancedMesh. Quest 2: no post process, no
// shadow maps, no extra per-frame passes.

import * as THREE from '@iwsdk/core';
import type { Scene, Group, Mesh, InstancedMesh } from '@iwsdk/core';
import { buildVista } from './vista.js';
import { terrainHeight } from './terrain.js';
import { HOUSES, houseIndexForPosition } from './houses.js';
import { pbrMaps, assetUrl, houseAtlasTexture, flameNoiseTexture, initTextureLoader, skyTextureKtx2 } from './textures.js';
import type { PbrMaps } from './textures.js';
import type { VistaVisual } from './vista.js';
import { buildCastle } from './castle.js';
import type { CastleVisual } from './castle.js';
import { buildCrowd } from './crowd.js';
import type { CrowdVisual } from './crowd.js';
import { buildDragon } from './dragon.js';
import type { DragonVisual } from './dragon.js';
import { buildTowerFlameGeo } from './flame-geo.js';

export const PITCH_LENGTH = 120; // long axis (x), metres
export const PITCH_WIDTH = 45; // short axis (z), metres
export const HOOP_HEIGHTS = [12, 16, 20];
export const HOOP_DIAMETER = 3.4;
export const HOOP_X = 52; // hoops sit just inside each end of the oval
export const HOOP_Z = [-4.5, 0, 4.5];
export const STAND_SEGMENTS = 44;
export const STAND_TIERS = 4;
// Canonical House colours live in houses.ts (single source of truth
// shared with crowd.ts / ai-players.ts). Quadrant of a world position
// decides towers, drapes, banners, trim, crowd robes and flags alike.
export const HOUSE_PAIRS: [number, number][] = HOUSES.map((h) => [h.primary, h.secondary]);

// Golden-hour sun: ~13° elevation (Pass 4: lowered from 16° to
// meet the qwantani_sunset photo glow at ~7-10°), front-right of
// the default -Z view so the disc and Mie glow are visible on
// spawn. Shared with the DirectionalLight and the baked PMREM.
export const SUN_DIR = new THREE.Vector3(0.63, 0.225, -0.742).normalize();

// Shader time uniforms (sky + GPU cloth). One write per frame, no CPU cloth.
const timeUniforms: { value: number }[] = [];

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function toTexture(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  return t;
}

// Compact 256×128 equirect matching the golden-hour sky: twilight
// zenith, amber horizon, green pitch bounce, warm sun hotspot.
// Used once to bake a PMREM; the canvas is disposed immediately.
function makeEnvEquirectCanvas(): HTMLCanvasElement {
  const w = 256;
  const h = 128;
  const [cv, ctx] = canvas(w, h);
  for (let y = 0; y < h; y++) {
    const ny = y / (h - 1);
    let r: number;
    let g: number;
    let b: number;
    if (ny < 0.48) {
      const t = ny / 0.48;
      r = 0x1a + (0xf0 - 0x1a) * t;
      g = 0x27 + (0xb0 - 0x27) * t;
      b = 0x48 + (0x60 - 0x48) * t;
    } else if (ny < 0.56) {
      const t = (ny - 0.48) / 0.08;
      r = 0xf0 + (0x5a - 0xf0) * t;
      g = 0xb0 + (0x7a - 0xb0) * t;
      b = 0x60 + (0x32 - 0x60) * t;
    } else {
      const t = (ny - 0.56) / 0.44;
      r = 0x5a + (0x2c - 0x5a) * t;
      g = 0x7a + (0x6e - 0x7a) * t;
      b = 0x32 + (0x2a - 0x32) * t;
    }
    ctx.fillStyle = `rgb(${r | 0},${g | 0},${b | 0})`;
    ctx.fillRect(0, y, w, 1);
  }
  const u = Math.atan2(SUN_DIR.z, SUN_DIR.x) / (Math.PI * 2) + 0.5;
  const v = Math.asin(SUN_DIR.y) / Math.PI + 0.5;
  const sx = u * w;
  const sy = (1 - v) * h;
  const grd = ctx.createRadialGradient(sx, sy, 0, sx, sy, 36);
  grd.addColorStop(0, 'rgba(255,240,200,1)');
  grd.addColorStop(0.12, 'rgba(255,200,110,0.95)');
  grd.addColorStop(0.4, 'rgba(255,150,60,0.4)');
  grd.addColorStop(1, 'rgba(255,130,40,0)');
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';
  return cv;
}

// Real CC0 HDRI (Poly Haven qwantani_sunset) as a KTX2 sky sphere
// (Pass 5). The equirect scene.background / fromEquirectangular
// CubeUV conversion samples BC7-compressed textures as black in
// the emulator, while ordinary map sampling (the sphere) renders
// correctly — verified in perf. Sphere yaw +0.157 rad puts the
// photo sun glow (image az ~+40.7deg in equirect convention) onto
// SUN_DIR (az ~-49.6deg) for the sphere UV convention. Falls back
// to the canvas bake if KTX2 fails; the canvas PMREM environment
// (baked above) stays in either case.
async function applyHdriSky(scene: Scene, renderer: THREE.WebGLRenderer): Promise<void> {
  void renderer;
  try {
    const tex = await skyTextureKtx2();
    tex.mapping = THREE.UVMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const skyMat = new THREE.MeshBasicMaterial({
      map: tex,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    });
    const skyGeo = new THREE.SphereGeometry(420, 20, 10);
    const sky = new THREE.Mesh(skyGeo, skyMat);
    sky.rotation.y = 0.157;
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    sky.name = 'HdriSky';
    scene.add(sky);
    freezeStaticTree(sky);
    // Environment stays the canvas-baked PMREM from Pass 4: baking
    // the photo via PMREM.fromScene recompiles every lit material
    // under a second envmap height (+1 sky RT program) for a
    // reflection difference the small metal parts don't show.
  } catch { /* keep canvas-baked gradient env + solid background */ }
}

function bakeGoldenHourEnvironment(scene: Scene, renderer: THREE.WebGLRenderer): void {
  const tex = toTexture(makeEnvEquirectCanvas());
  tex.mapping = THREE.EquirectangularReflectionMapping;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromEquirectangular(tex);
  scene.environment = rt.texture;
  scene.environmentIntensity = 1.0;
  tex.dispose();
  pmrem.dispose();
}

function makeGrassTexture() {
  const [cv, ctx] = canvas(2048, 768);
  const stripes = 24;
  const sw = cv.width / stripes;
  for (let i = 0; i < stripes; i++) {
    const even = i % 2 === 0;
    ctx.fillStyle = even ? '#2e7c2c' : '#236626';
    ctx.fillRect(i * sw, 0, sw, cv.height);
    ctx.fillStyle = even ? 'rgba(200,230,110,0.14)' : 'rgba(0,0,0,0.14)';
    ctx.fillRect(i * sw, 0, 5, cv.height);
  }
  for (let i = 0; i < 22000; i++) {
    const x = Math.random() * cv.width;
    const y = Math.random() * cv.height;
    ctx.fillStyle = Math.random() < 0.55 ? 'rgba(18,48,14,0.22)' : 'rgba(170,210,90,0.14)';
    ctx.fillRect(x, y, 1, 2 + (Math.random() * 3) | 0);
  }
  const wear = (cx: number, cy: number, rx: number, ry: number, a: number) => {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rx);
    g.addColorStop(0, `rgba(96,74,38,${a})`);
    g.addColorStop(0.45, `rgba(70,88,36,${a * 0.45})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  // World→canvas mapping for the scaled circle field (radii 63×24.5 m):
  // px ≈ 16.25 px/m in x, py ≈ 15.67 px/m in z — near-square, so
  // circular markings stay circular in world space.
  const px = (x: number) => (0.5 + x / 126) * cv.width;
  const py = (z: number) => (0.5 + z / 49) * cv.height;
  // Worn mud at the six hoop bases + centre circle (Pass 3: authentic
  // Quidditch wear, replacing the old penalty-box-end blobs).
  for (const ex of [-HOOP_X, HOOP_X]) {
    for (const hz of HOOP_Z) wear(px(ex), py(hz), 62, 52, 0.34);
    wear(px(ex), py(0), 120, 90, 0.20);
  }
  wear(px(0), py(0), 86, 52, 0.20);
  // Baked grounding: stadium-rim AO ring + soft long shadows from the
  // sunward (west/north-west) stands and corner towers (no shadow maps).
  const rimGrad = ctx.createRadialGradient(cv.width/2, cv.height/2, cv.height*0.30, cv.width/2, cv.height/2, cv.width*0.52);
  rimGrad.addColorStop(0, 'rgba(20,26,10,0)');
  rimGrad.addColorStop(0.78, 'rgba(20,26,10,0.10)');
  rimGrad.addColorStop(1, 'rgba(16,22,8,0.42)');
  ctx.fillStyle = rimGrad;
  ctx.fillRect(0, 0, cv.width, cv.height);
  const shadowBlob = (cx:number, cy:number, rx:number, ry:number, rot:number, a:number) => {
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(rot);
    const g = ctx.createRadialGradient(0,0,0,0,0,rx);
    g.addColorStop(0, `rgba(24,30,12,${a})`); g.addColorStop(1, 'rgba(24,30,12,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0,0,rx,ry,0,0,Math.PI*2); ctx.fill(); ctx.restore();
  };
  shadowBlob(cv.width*0.06, cv.height*0.32, 260, 90, 0.5, 0.30);
  shadowBlob(cv.width*0.06, cv.height*0.68, 260, 90, -0.5, 0.30);
  shadowBlob(cv.width*0.94, cv.height*0.32, 260, 90, -0.5, 0.26);
  shadowBlob(cv.width*0.94, cv.height*0.68, 260, 90, 0.5, 0.26);
  shadowBlob(cv.width*0.5, cv.height*0.03, 700, 70, 0, 0.22);
  // Authentic Quidditch markings (Pass 3): chalked centre circle +
  // halfway line, semicircular scoring-area arcs around each hoop
  // cluster, and a soft worn chalk boundary oval. The old soccer
  // penalty boxes / outer rectangle are gone.
  const chalk = (a: number) => `rgba(255,255,248,${a})`;
  ctx.lineCap = 'round';
  // Centre circle (r 6 m).
  ctx.strokeStyle = chalk(0.92);
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.ellipse(px(0), py(0), 6 * 16.25, 6 * 15.67, 0, 0, Math.PI * 2);
  ctx.stroke();
  // Halfway line between the boundary points at x=0.
  ctx.beginPath();
  ctx.moveTo(px(0), py(-20.5));
  ctx.lineTo(px(0), py(20.5));
  ctx.stroke();
  // Scoring-area semicircles (r 11 m) opening toward midfield,
  // centred on each hoop cluster at (±HOOP_X, 0).
  for (const sgn of [-1, 1] as const) {
    ctx.strokeStyle = chalk(0.85);
    ctx.lineWidth = 7;
    ctx.beginPath();
    // Canvas angle 0 = +x (world +X); arc faces pitch centre.
    const a0 = sgn > 0 ? Math.PI / 2 : -Math.PI / 2;
    const a1 = sgn > 0 ? Math.PI * 1.5 : Math.PI / 2;
    ctx.ellipse(px(sgn * HOOP_X), py(0), 11 * 16.25, 11 * 15.67, 0, a0, a1, sgn < 0);
    ctx.stroke();
    // Chord closing the scoring area through the outer hoops.
    ctx.beginPath();
    ctx.moveTo(px(sgn * HOOP_X), py(-11));
    ctx.lineTo(px(sgn * HOOP_X), py(11));
    ctx.stroke();
  }
  // Boundary oval (58 × 20.5 m half-axes) in worn chalk segments.
  ctx.lineWidth = 6;
  for (let sIdx = 0; sIdx < 44; sIdx++) {
    const t0 = (sIdx / 44) * Math.PI * 2;
    const t1 = ((sIdx + 0.82) / 44) * Math.PI * 2;
    ctx.strokeStyle = chalk(0.45 + ((sIdx * 37) % 10) * 0.045);
    ctx.beginPath();
    ctx.ellipse(px(0), py(0), 58 * 16.25, 20.5 * 15.67, 0, t0, t1);
    ctx.stroke();
  }
  return toTexture(cv);
}

function makeWoodPlankTexture() {
  const [cv, ctx] = canvas(512, 256);
  const rows = 8;
  const rh = cv.height / rows;
  for (let r = 0; r < rows; r++) {
    const l = 38 + ((r * 37) % 13);
    ctx.fillStyle = `hsl(27, 38%, ${l}%)`;
    ctx.fillRect(0, r * rh, cv.width, rh);
    for (let i = 0; i < 26; i++) {
      const y = r * rh + Math.random() * rh;
      ctx.strokeStyle = Math.random() < 0.6 ? 'rgba(60,38,18,0.35)' : 'rgba(220,180,120,0.30)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(cv.width, y + (Math.random() * 3 - 1.5));
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(30,18,8,0.85)';
    ctx.fillRect(0, r * rh + rh - 2, cv.width, 2);
    ctx.fillRect((r % 2) * 170 + 90, r * rh, 2, rh);
  }
  return toTexture(cv);
}

function makeStoneTexture() {
  const [cv, ctx] = canvas(512, 512);
  ctx.fillStyle = '#6e675c';
  ctx.fillRect(0, 0, cv.width, cv.height);
  const bh = 64;
  const bw = 128;
  for (let row = 0; row < cv.height / bh; row++) {
    const off = row % 2 ? -bw / 2 : 0;
    for (let col = -1; col < cv.width / bw + 1; col++) {
      const l = 46 + ((row * 31 + col * 17) % 11);
      ctx.fillStyle = `hsl(38, 12%, ${l}%)`;
      ctx.fillRect(off + col * bw + 3, row * bh + 3, bw - 6, bh - 6);
    }
  }
  ctx.fillStyle = 'rgba(0,0,0,0.07)';
  for (let i = 0; i < 2600; i++) ctx.fillRect(Math.random() * cv.width, Math.random() * cv.height, 2, 2);
  return toTexture(cv);
}

// Attach the per-instance house selector consumed by makeClothMaterial.
// One InstancedBufferAttribute per cloth geometry; values are house
// indices 0..3 (see houses.ts), filled alongside the instance matrices.
function addHouseAttribute(geo: THREE.BufferGeometry, capacity: number): Float32Array {
  const arr = new Float32Array(capacity);
  geo.setAttribute('aHouse', new THREE.InstancedBufferAttribute(arr, 1));
  return arr;
}

function insideFlag(u: number, v: number, kind: 'notch' | 'point'): boolean {
  if (kind === 'notch') {
    if (v < 0.20) return false;
    if (v < 0.38) {
      const t = (0.38 - v) / 0.18;
      return Math.abs(u - 0.5) >= 0.13 * t;
    }
    return true;
  }
  if (v >= 0.16) return true;
  return Math.abs(u - 0.5) <= 0.5 * (v / 0.16);
}

// Tapered flag grid: swallowtail notch or pointed hem. uv.y = 1 at the
// pinned top, 0 at the free edge. Interior verts so the GPU wave has
// something to bend; tris outside the silhouette are omitted.
function makeFlagGeometry(
  width: number,
  height: number,
  segsW: number,
  segsH: number,
  kind: 'notch' | 'point',
): THREE.BufferGeometry {
  const cols = segsW + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= segsH; j++) {
    const v = j / segsH;
    const y = -height * 0.5 + v * height;
    const taper = 0.78 + 0.22 * v;
    for (let i = 0; i <= segsW; i++) {
      const u = i / segsW;
      positions.push((u - 0.5) * width * taper, y, 0);
      uvs.push(u, v);
      const ao = 0.64 + 0.36 * v;
      colors.push(ao, ao, ao);
    }
  }
  for (let j = 0; j < segsH; j++) {
    for (let i = 0; i < segsW; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      const u0 = (i + 0.5) / segsW;
      if (insideFlag(u0, (j + 0.33) / segsH, kind)) indices.push(a, b, c);
      if (insideFlag(u0, (j + 0.66) / segsH, kind)) indices.push(b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Pass 5 shared collectors: stands + towers bake their static parts
// into these lists; buildPitch merges them into single draws.
type TrimEntry = { matrix: THREE.Matrix4; r: number; g: number; b: number; ao: boolean };
type ClothEntry = { geo: THREE.BufferGeometry; matrix: THREE.Matrix4; house: number; amp: number };

function lambertMaps(p: PbrMaps): { map?: THREE.Texture; normalMap?: THREE.Texture } {
  const out: { map?: THREE.Texture; normalMap?: THREE.Texture } = {};
  if (p.map) out.map = p.map;
  if (p.normalMap) out.normalMap = p.normalMap;
  return out;
}

function scaledColor(hex: number, scale: number): THREE.Color {
  return new THREE.Color(hex).multiplyScalar(scale);
}

// Merge non-indexed parts (position/normal/uv/color; missing color
// fills white). Parts are world-baked clones, never mutated after.
function mergeGeometries(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0;
  const expanded: THREE.BufferGeometry[] = [];
  for (const p of parts) {
    const g = p.index ? p.toNonIndexed() : p;
    expanded.push(g);
    total += (g.attributes.position as THREE.BufferAttribute).count;
  }
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  const col = new Float32Array(total * 3);
  let off = 0;
  for (const g of expanded) {
    const n = (g.attributes.position as THREE.BufferAttribute).count;
    pos.set((g.attributes.position as THREE.BufferAttribute).array as Float32Array, off * 3);
    const na = g.attributes.normal as THREE.BufferAttribute | undefined;
    if (na) nor.set(na.array as Float32Array, off * 3);
    const ua = g.attributes.uv as THREE.BufferAttribute | undefined;
    if (ua) uv.set(ua.array as Float32Array, off * 2);
    const ca = g.attributes.color as THREE.BufferAttribute | undefined;
    if (ca) col.set(ca.array as Float32Array, off * 3);
    else col.fill(1, off * 3, (off + n) * 3);
    off += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

function setConstantColor(geo: THREE.BufferGeometry, c: THREE.Color): void {
  const n = (geo.attributes.position as THREE.BufferAttribute).count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

function multiplyColors(geo: THREE.BufferGeometry, c: THREE.Color): void {
  const ca = geo.attributes.color as THREE.BufferAttribute | undefined;
  if (!ca) {
    setConstantColor(geo, c);
    return;
  }
  const arr = ca.array as Float32Array;
  for (let i = 0; i < arr.length; i += 3) {
    arr[i] = arr[i]! * c.r;
    arr[i + 1] = arr[i + 1]! * c.g;
    arr[i + 2] = arr[i + 2]! * c.b;
  }
}

function ratioColor(numHex: number, denHex: number): THREE.Color {
  const a = new THREE.Color(numHex);
  const b = new THREE.Color(denHex);
  return new THREE.Color(
    b.r > 1e-6 ? a.r / b.r : 1,
    b.g > 1e-6 ? a.g / b.g : 1,
    b.b > 1e-6 ? a.b / b.b : 1,
  );
}

// One Lambert material for banners + drapes + pennants AND the
// baked crowd (Pass 5): aMode selects cloth wave (1, per-vertex
// aData/aDirW from the old per-material amps) or crowd sway (0,
// per-vertex aCrowd = phase/localY/localX/ang baked from the
// instanced crowd). Crowd fragments skip the atlas map sample.
function makeClothMaterial(map: THREE.Texture, uExcitement: { value: number }): THREE.MeshLambertMaterial {
  const uTime = { value: 0 };
  timeUniforms.push(uTime);
  const mat = new THREE.MeshLambertMaterial({
    map,
    side: THREE.DoubleSide,
    vertexColors: true,
  });
  mat.color = new THREE.Color(1.12, 1.12, 1.12);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms['uTime'] = uTime;
    shader.uniforms['uExcitement'] = uExcitement;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uTime;\nuniform float uExcitement;\nattribute vec3 aData;\nattribute vec3 aDirW;\nattribute vec4 aCrowd;\nattribute float aMode;\nvarying float vClothMode;',
      )
      .replace(
        '#include <uv_vertex>',
        '#include <uv_vertex>\n#ifdef USE_MAP\n  if (aMode > 0.5) vMapUv = vMapUv * 0.5 + vec2(mod(aData.x, 2.0) * 0.5, floor(aData.x * 0.5) * 0.5);\n#endif',
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          '  vClothMode = aMode;',
          '  if (aMode > 0.5) {',
          '    float flap = 1.0 - uv.y;',
          '    float phase = position.x * 0.11 + position.z * 0.07;',
          '    float w1 = sin(uTime * 1.35 + phase + flap * 3.6 + uv.x * 1.7);',
          '    float w2 = sin(uTime * 0.82 + phase * 1.37 + uv.x * 4.0);',
          '    transformed += aDirW * (aData.y * flap * (w1 * 0.85 + w2 * 0.35));',
          '    transformed += objectNormal * (aData.z * flap * sin(uTime * 1.05 + phase + flap * 2.4) * 0.55);',
          '  } else {',
          '    float phase = aCrowd.x;',
          '    float ly = aCrowd.y;',
          '    float idle = sin(uTime * 1.18 + phase);',
          '    float bob = sin(uTime * 2.15 + phase * 1.37);',
          '    transformed.x += idle * 0.028 * ly;',
          '    transformed.z += cos(uTime * 0.92 + phase) * 0.016 * ly;',
          '    transformed.y += bob * 0.018;',
          '    float wave = sin(uTime * 5.2 - aCrowd.w * 6.0 + phase);',
          '    transformed.y += uExcitement * max(0.0, wave) * 0.22;',
          '    if (ly > 0.52) {',
          '      float arm = sin(uTime * 3.55 + phase * 1.7);',
          '      transformed.y += arm * (0.022 + uExcitement * 0.10);',
          '      transformed.x += arm * sign(aCrowd.z + 1e-4) * (0.012 + uExcitement * 0.07);',
          '    }',
          '  }',
        ].join('\n'),
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vClothMode;')
      .replace(
        '#include <map_fragment>',
        [
          '#ifdef USE_MAP',
          '  if (vClothMode > 0.5) {',
          '    diffuseColor *= texture2D( map, vMapUv );',
          '  }',
          '#endif',
        ].join('\n'),
      );
  };
  mat.customProgramCacheKey = () => 'quest-cloth-crowd-v1';
  return mat;
}

function bakeClothGeometry(entries: ClothEntry[]): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const widthDir = new THREE.Vector3();
  const normDir = new THREE.Vector3();
  const m3 = new THREE.Matrix3();
  for (const e of entries) {
    const g = e.geo.index ? e.geo.toNonIndexed() : e.geo.clone();
    m3.setFromMatrix4(e.matrix);
    widthDir.set(1, 0, 0).applyMatrix3(m3);
    const ampW = e.amp * widthDir.length();
    widthDir.normalize();
    normDir.set(0, 0, 1).applyMatrix3(m3);
    const ampN = e.amp * normDir.length();
    g.applyMatrix4(e.matrix);
    const n = (g.attributes.position as THREE.BufferAttribute).count;
    const data = new Float32Array(n * 3);
    const dir = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      data[i * 3] = e.house;
      data[i * 3 + 1] = ampW;
      data[i * 3 + 2] = ampN;
      dir[i * 3] = widthDir.x;
      dir[i * 3 + 1] = widthDir.y;
      dir[i * 3 + 2] = widthDir.z;
    }
    g.setAttribute('aData', new THREE.BufferAttribute(data, 3));
    g.setAttribute('aDirW', new THREE.BufferAttribute(dir, 3));
    g.setAttribute('aMode', new THREE.BufferAttribute(new Float32Array(n).fill(1), 1));
    g.setAttribute('aCrowd', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
    parts.push(g);
  }
  let total = 0;
  for (const p of parts) total += (p.attributes.position as THREE.BufferAttribute).count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  const col = new Float32Array(total * 3);
  const data = new Float32Array(total * 3);
  const dir = new Float32Array(total * 3);
  const mode = new Float32Array(total);
  const crowdA = new Float32Array(total * 4);
  let off = 0;
  for (const g of parts) {
    const n = (g.attributes.position as THREE.BufferAttribute).count;
    pos.set((g.attributes.position as THREE.BufferAttribute).array as Float32Array, off * 3);
    nor.set((g.attributes.normal as THREE.BufferAttribute).array as Float32Array, off * 3);
    uv.set((g.attributes.uv as THREE.BufferAttribute).array as Float32Array, off * 2);
    const ca = g.attributes.color as THREE.BufferAttribute | undefined;
    if (ca) col.set(ca.array as Float32Array, off * 3);
    else col.fill(1, off * 3, (off + n) * 3);
    data.set((g.attributes.aData as THREE.BufferAttribute).array as Float32Array, off * 3);
    dir.set((g.attributes.aDirW as THREE.BufferAttribute).array as Float32Array, off * 3);
    mode.set((g.attributes.aMode as THREE.BufferAttribute).array as Float32Array, off);
    crowdA.set((g.attributes.aCrowd as THREE.BufferAttribute).array as Float32Array, off * 4);
    off += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setAttribute('aData', new THREE.BufferAttribute(data, 3));
  out.setAttribute('aDirW', new THREE.BufferAttribute(dir, 3));
  out.setAttribute('aMode', new THREE.BufferAttribute(mode, 1));
  out.setAttribute('aCrowd', new THREE.BufferAttribute(crowdA, 4));
  return out;
}

// Bake the instanced crowd into static parts for the cloth mesh:
// instance matrices/colours fold into the buffer; per-vertex
// aCrowd carries (phase, localY, localX, ang) for the sway shader.
function bakeCrowdParts(crowdMesh: InstancedMesh, count: number): THREE.BufferGeometry[] {
  const geo = crowdMesh.geometry as THREE.BufferGeometry;
  const parts: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4();
  const inst = crowdMesh.instanceColor;
  for (let i = 0; i < count; i++) {
    crowdMesh.getMatrixAt(i, m);
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    const pa = g.attributes.position as THREE.BufferAttribute;
    const n = pa.count;
    const crowdA = new Float32Array(n * 4);
    const ox = m.elements[12]!;
    const oz = m.elements[14]!;
    const raw = Math.sin(ox * 12.9898 + oz * 78.233) * 43758.5453;
    const phase = (raw - Math.floor(raw)) * 6.28318;
    const ang = Math.atan2(oz, ox);
    for (let v = 0; v < n; v++) {
      crowdA[v * 4] = phase;
      crowdA[v * 4 + 1] = pa.getY(v);
      crowdA[v * 4 + 2] = pa.getX(v);
      crowdA[v * 4 + 3] = ang;
    }
    if (inst) {
      const ca = g.attributes.color as THREE.BufferAttribute;
      const arr = ca.array as Float32Array;
      const cr = inst.getX(i);
      const cg = inst.getY(i);
      const cb = inst.getZ(i);
      for (let v = 0; v < arr.length; v += 3) {
        arr[v] = arr[v]! * cr;
        arr[v + 1] = arr[v + 1]! * cg;
        arr[v + 2] = arr[v + 2]! * cb;
      }
    }
    g.applyMatrix4(m);
    g.setAttribute('aCrowd', new THREE.BufferAttribute(crowdA, 4));
    parts.push(g);
  }
  return parts;
}

function mergeClothCrowd(clothGeo: THREE.BufferGeometry, crowdParts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const all: THREE.BufferGeometry[] = [clothGeo, ...crowdParts];
  let total = 0;
  const flat: THREE.BufferGeometry[] = [];
  for (const p of all) {
    const g = p.index ? p.toNonIndexed() : p;
    flat.push(g);
    total += (g.attributes.position as THREE.BufferAttribute).count;
  }
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  const col = new Float32Array(total * 3);
  const data = new Float32Array(total * 3);
  const dir = new Float32Array(total * 3);
  const modeA = new Float32Array(total);
  const crowdA = new Float32Array(total * 4);
  let off = 0;
  for (const g of flat) {
    const n = (g.attributes.position as THREE.BufferAttribute).count;
    pos.set((g.attributes.position as THREE.BufferAttribute).array as Float32Array, off * 3);
    const na = g.attributes.normal as THREE.BufferAttribute | undefined;
    if (na) nor.set(na.array as Float32Array, off * 3);
    const ua = g.attributes.uv as THREE.BufferAttribute | undefined;
    if (ua) uv.set(ua.array as Float32Array, off * 2);
    const ca = g.attributes.color as THREE.BufferAttribute | undefined;
    if (ca) col.set(ca.array as Float32Array, off * 3);
    else col.fill(1, off * 3, (off + n) * 3);
    const da = g.attributes.aData as THREE.BufferAttribute | undefined;
    if (da) data.set(da.array as Float32Array, off * 3);
    const di = g.attributes.aDirW as THREE.BufferAttribute | undefined;
    if (di) dir.set(di.array as Float32Array, off * 3);
    const mo = g.attributes.aMode as THREE.BufferAttribute | undefined;
    if (mo) modeA.set(mo.array as Float32Array, off);
    const cr = g.attributes.aCrowd as THREE.BufferAttribute | undefined;
    if (cr) crowdA.set(cr.array as Float32Array, off * 4);
    off += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setAttribute('aData', new THREE.BufferAttribute(data, 3));
  out.setAttribute('aDirW', new THREE.BufferAttribute(dir, 3));
  out.setAttribute('aMode', new THREE.BufferAttribute(modeA, 1));
  out.setAttribute('aCrowd', new THREE.BufferAttribute(crowdA, 4));
  return out;
}

function bakeTrimGeometry(entries: TrimEntry[]): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const base = new THREE.BoxGeometry(1, 1, 1);
  for (const e of entries) {
    const g = base.clone();
    if (e.ao) bakeVertexAO(g, 'box');
    const c = new THREE.Color(e.r, e.g, e.b);
    if (e.ao) multiplyColors(g, c);
    else setConstantColor(g, c);
    g.applyMatrix4(e.matrix);
    parts.push(g);
  }
  return mergeGeometries(parts);
}

function bakeVertexAO(geo: THREE.BufferGeometry, mode: 'box' | 'apron'): void {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const n = pos.count;
  const col = new Float32Array(n * 3);
  if (mode === 'box') {
    let ymin = Infinity;
    let ymax = -Infinity;
    let zmin = Infinity;
    let zmax = -Infinity;
    for (let i = 0; i < n; i++) {
      const y = pos.getY(i);
      const z = pos.getZ(i);
      if (y < ymin) ymin = y;
      if (y > ymax) ymax = y;
      if (z < zmin) zmin = z;
      if (z > zmax) zmax = z;
    }
    const ys = ymax - ymin || 1;
    const zs = zmax - zmin || 1;
    for (let i = 0; i < n; i++) {
      const ty = (pos.getY(i) - ymin) / ys;
      const tz = (pos.getZ(i) - zmin) / zs;
      // Pass 2: deeper baked contact shadow between tiers so the
      // bleachers read as warm architectural timber, not pale steps
      // (tuned against the emulator capture: 0.50 read muddy-black).
      let ao = 0.56 + 0.44 * ty;
      ao *= 0.82 + 0.18 * tz;
      if (ty < 0.08) ao *= 0.62;
      col[i * 3] = ao;
      col[i * 3 + 1] = ao;
      col[i * 3 + 2] = ao;
    }
  } else {
    let rmax = 0;
    for (let i = 0; i < n; i++) {
      const r = Math.hypot(pos.getX(i), pos.getY(i));
      if (r > rmax) rmax = r;
    }
    for (let i = 0; i < n; i++) {
      const r = Math.hypot(pos.getX(i), pos.getY(i)) / (rmax || 1);
      let ao = 0.94;
      const ring = Math.abs(r - 0.155);
      if (ring < 0.06) ao *= 0.72 + ring * 4.5;
      if (r > 0.82) ao *= 0.86;
      col[i * 3] = ao;
      col[i * 3 + 1] = ao;
      col[i * 3 + 2] = ao;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

// Golden-hour sky: warm gold/amber horizon into deep twilight zenith, a
// visible sun disc with cheap Mie + Rayleigh glow aligned to SUN_DIR,
// and two layers of slowly drifting fbm clouds. One draw, no extra
// targets; uTime is the only per-frame write. Outputs linear-ish HDR
// so ACESFilmicToneMapping can compress the disc without a bloom pass.
function makeSkyDome() {
  const uTime = { value: 0 };
  timeUniforms.push(uTime);
  const geo = new THREE.SphereGeometry(420, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: true,
    uniforms: {
      uTime,
      uSunDir: { value: SUN_DIR.clone() },
      zenith: { value: new THREE.Color(0x1a2748) },
      horizon: { value: new THREE.Color(0xf0b060) },
      ground: { value: new THREE.Color(0xc9a070) },
      sunColor: { value: new THREE.Color(0xffd090) },
      cloudLight: { value: new THREE.Color(0xffe8c8) },
      cloudDark: { value: new THREE.Color(0x6a5a68) },
    },
    vertexShader: [
      'varying vec3 vPos;',
      'void main() {',
      '  vPos = position;',
      '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
      '}',
    ].join('\n'),
    fragmentShader: [
      'uniform float uTime;',
      'uniform vec3 uSunDir;',
      'uniform vec3 zenith; uniform vec3 horizon; uniform vec3 ground;',
      'uniform vec3 sunColor; uniform vec3 cloudLight; uniform vec3 cloudDark;',
      'varying vec3 vPos;',
      'float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
      'float noise(vec2 p){',
      '  vec2 i = floor(p); vec2 f = fract(p);',
      '  vec2 u = f * f * (3.0 - 2.0 * f);',
      '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),',
      '             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);',
      '}',
      'float fbm(vec2 p){',
      '  float v = 0.0; float a = 0.5;',
      '  v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5;',
      '  v += a * noise(p); p = p * 2.01 - 9.4; a *= 0.5;',
      '  v += a * noise(p);',
      '  return v;',
      '}',
      'void main() {',
      '  vec3 d = normalize(vPos);',
      '  float h = d.y;',
      '  vec3 c = mix(horizon, zenith, smoothstep(-0.02, 0.72, h));',
      '  c = mix(ground, c, smoothstep(-0.18, 0.05, h));',
      '  float mu = max(dot(d, normalize(uSunDir)), 0.0);',
      '  float mie = pow(mu, 8.0) * 0.35 + pow(mu, 32.0) * 0.55 + pow(mu, 128.0) * 0.8;',
      '  float rayleigh = exp(-abs(h) * 5.0) * pow(mu, 3.0) * 0.65;',
      '  float disc = smoothstep(0.9975, 0.9994, mu);',
      '  c += sunColor * (mie + rayleigh);',
      '  c += sunColor * disc * 3.5;',
      '  vec2 p = d.xz / max(h + 0.16, 0.06);',
      '  float c1 = fbm(p * 2.2 + vec2(uTime * 0.011, uTime * 0.006));',
      '  float c2 = fbm(p * 4.6 - vec2(uTime * 0.017, -uTime * 0.008) + 13.0);',
      '  float cloud = smoothstep(0.40, 0.74, c1 * 0.62 + c2 * 0.38);',
      '  float cmask = smoothstep(0.02, 0.18, h) * smoothstep(0.82, 0.32, h);',
      '  vec3 cloudCol = mix(cloudDark, cloudLight, c2);',
      '  cloudCol += sunColor * 0.22 * pow(mu, 4.0);',
      '  c = mix(c, cloudCol, cloud * cmask * 0.78);',
      '  gl_FragColor = vec4(c, 1.0);',
      '}',
    ].join('\n'),
  });
  const dome = new THREE.Mesh(geo, mat);
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  return dome;
}

// Fluted pedestal: radial sine displacement turns a plain cylinder
// into an ornate sculpted base (8 flutes, swelling foot) — baked once
// into the shared instanced geometry, zero extra draws.
function makeFlutedBaseGeo(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.38, 0.68, 1.15, 24, 3);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ang = Math.atan2(z, x);
    const t = (y + 0.575) / 1.15; // 0 foot → 1 top
    const flute = 1 + 0.09 * Math.sin(ang * 8) * (1 - t * 0.55);
    const waist = 1 - 0.16 * Math.sin(Math.min(1, Math.max(0, t)) * Math.PI);
    const s = flute * waist;
    pos.setX(i, x * s);
    pos.setZ(i, z * s);
  }
  g.computeVertexNormals();
  return g;
}

// Pass 5: hoops + tower finials share ONE merged gold mesh/material.
// Bronze poles/bases bake a bronze vertex tint into the same draw
// (gold map × bronze ratio ≈ the old bronzeMat look at pole scale).
function buildHoops(scene: Scene, goldParts: THREE.BufferGeometry[]): Group {
  const group = new THREE.Group();
  const groupName = 'Hoops';
  group.name = groupName;
  // Torus segments trimmed for Pass 5 (rings are seen at 15 m+ in VR):
  // ring 18×6, collars 9×5, foot rings 10×5, poles 10-sided.
  const ringGeo = new THREE.TorusGeometry(HOOP_DIAMETER / 2, 0.24, 6, 18);
  const poleGeo = new THREE.CylinderGeometry(0.15, 0.26, 1, 10);
  const collarGeo = new THREE.TorusGeometry(0.3, 0.09, 5, 9);
  const baseGeo = makeFlutedBaseGeo();
  const beadGeo = new THREE.IcosahedronGeometry(0.11, 0);
  const footRingGeo = new THREE.TorusGeometry(0.62, 0.1, 5, 10);
  const GOLD_TINT = new THREE.Color(1, 1, 1);
  const BRONZE_TINT = ratioColor(0xc9a24e, 0xf2cf6e);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const place = (
    tint: THREE.Color, geo: THREE.BufferGeometry,
    px: number, py: number, pz: number,
    rx: number, ry: number, rz: number,
    sx = 1, sy = 1, sz = 1,
  ) => {
    e.set(rx, ry, rz);
    q.setFromEuler(e);
    m.compose(new THREE.Vector3(px, py, pz), q, new THREE.Vector3(sx, sy, sz));
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(m);
    setConstantColor(g, tint);
    goldParts.push(g);
  };
  for (const endX of [-HOOP_X, HOOP_X]) {
    for (let i = 0; i < 3; i++) {
      const h = HOOP_HEIGHTS[i]!;
      const z = HOOP_Z[i]!;
      place(GOLD_TINT, ringGeo, endX, h, z, 0, Math.PI / 2, 0);
      const poleHeight = h - HOOP_DIAMETER / 2 + 0.3;
      const px = endX + (endX > 0 ? 0.45 : -0.45);
      place(BRONZE_TINT, poleGeo, px, poleHeight / 2, z, 0, 0, 0, 1, poleHeight, 1);
      place(GOLD_TINT, collarGeo, px, poleHeight - 0.4, z, Math.PI / 2, 0, 0);
      place(GOLD_TINT, collarGeo, px, 1.04, z, Math.PI / 2, 0, 0, 1.5, 1.5, 1.5);
      place(GOLD_TINT, footRingGeo, px, 0.14, z, Math.PI / 2, 0, 0);
      const rr = HOOP_DIAMETER / 2;
      for (const ba of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        place(GOLD_TINT, beadGeo, endX, h + Math.sin(ba) * rr, z + Math.cos(ba) * rr, 0, 0, 0);
      }
      place(BRONZE_TINT, baseGeo, px, 0.55, z, 0, 0, 0);
    }
  }
  scene.add(group);
  return group;
}

function makeGoldMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    ...pbrMaps('metal', 1, true),
    color: 0xf2cf6e, metalness: 1.0, roughness: 0.3,
    vertexColors: true,
    envMapIntensity: 1.7, emissive: 0x6b4d08, emissiveIntensity: 0.3,
  });
}
function buildFacadeGeometry(): THREE.BufferGeometry {
  const samples = 72;
  const fTop = 1.16 + 3 * 0.055;
  // Skirt buried to −2.4 m: extends the foundation below the sculpted
  // apron edge so the wall can never float where terrain rises to it.
  const yBot = -2.4;
  const yTop = 7.2;
  const offIn = 1.75;
  const offOut = 2.75;
  const uvScale = 3 * 3.4; // repeat-3 stone texture, ~3.4 m tile
  type Pt = { x: number; z: number; ox: number; oz: number; u: number };
  const pts: Pt[] = [];
  let arc = 0;
  let prevX = 0;
  let prevZ = 0;
  for (let i = 0; i <= samples; i++) {
    const a = (i / samples) * Math.PI * 2;
    const x = Math.cos(a) * (PITCH_LENGTH / 2) * fTop;
    const z = Math.sin(a) * ((PITCH_WIDTH / 2) * fTop + 3 * 1.1);
    if (i > 0) arc += Math.hypot(x - prevX, z - prevZ);
    prevX = x;
    prevZ = z;
    const hl = Math.hypot(x, z) || 1;
    pts.push({ x, z, ox: x / hl, oz: z / hl, u: arc / uvScale });
  }
  const positions: number[] = [];
  const uvs: number[] = [];
  const cols: number[] = [];
  const P = (p: Pt, off: number, y: number): [number, number, number] => [
    p.x + p.ox * off, y, p.z + p.oz * off,
  ];
  const quad = (
    a: [number, number, number], ua: [number, number], aoA: number,
    b: [number, number, number], ub: [number, number], aoB: number,
    c: [number, number, number], uc: [number, number], aoC: number,
    d: [number, number, number], ud: [number, number], aoD: number,
  ) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    positions.push(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]);
    uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1], ua[0], ua[1], uc[0], uc[1], ud[0], ud[1]);
    cols.push(aoA, aoA, aoA, aoB, aoB, aoB, aoC, aoC, aoC, aoA, aoA, aoA, aoC, aoC, aoC, aoD, aoD, aoD);
  };
  const vBot = yBot / uvScale;
  const vTop = yTop / uvScale;
  for (let i = 0; i < samples; i++) {
    const p = pts[i]!;
    const q = pts[i + 1]!;
    const oB0 = P(p, offOut, yBot);
    const oB1 = P(q, offOut, yBot);
    const oT0 = P(p, offOut, yTop);
    const oT1 = P(q, offOut, yTop);
    const iT0 = P(p, offIn, yTop);
    const iT1 = P(q, offIn, yTop);
    const iB0 = P(p, offIn, yBot);
    const iB1 = P(q, offIn, yBot);
    // Outer face (normals outward), top coping, inner face (to pitch).
    quad(oB0, [p.u, vBot], 0.52, oT0, [p.u, vTop], 1.0, oT1, [q.u, vTop], 1.0, oB1, [q.u, vBot], 0.52);
    quad(oT0, [p.u, offOut / uvScale], 1.0, iT0, [p.u, offIn / uvScale], 0.9, iT1, [q.u, offIn / uvScale], 0.9, oT1, [q.u, offOut / uvScale], 1.0);
    quad(iT0, [p.u, vTop], 0.88, iB0, [p.u, vBot], 0.5, iB1, [q.u, vBot], 0.5, iT1, [q.u, vTop], 0.88);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cols), 3));
  geo.computeVertexNormals();
  return geo;
}

// Tiered wooden stands: plank-textured tier blocks with baked vertex AO,
// bench seats/backs, support posts, railings, timber framing, eaves and
// entry arches (all trim in ONE unit-box InstancedMesh with per-instance
// colour), plus large hanging house banners as real notched geometry,
// GPU-waved, no alphaTest.
function buildStands(
  scene: Scene,
  stoneParts: THREE.BufferGeometry[],
  trimEntries: TrimEntry[],
  clothEntries: ClothEntry[],
): { blocks: Mesh } {
  const segments = STAND_SEGMENTS;
  const tiers = STAND_TIERS;
  const blockGeo = new THREE.BoxGeometry(10.4, 1.5, 2.3);
  bakeVertexAO(blockGeo, 'box');
  const blockMat = new THREE.MeshLambertMaterial({
    // Warm oak tint deepens the wood albedo (Pass 1 read pale grey);
    // combined with the stronger baked tier AO this keeps contrast.
    // Pass 5: Lambert (was Standard); 1.12x tint offsets IBL loss.
    ...lambertMaps(pbrMaps('wood', 2)), vertexColors: true,
  });
  blockMat.color = scaledColor(0xd3af83, 1.12);
  // Pass 5: tier blocks bake into ONE merged mesh (non-instanced) so
  // the wood Lambert shares the terrain/stone shader program.
  const blockMatrices: THREE.Matrix4[] = [];
  // Heraldic banners + crowd flags bake into the shared cloth mesh.
  // Trim count reclaimed: benches/posts/rails + timber/braces/eaves/
  // bands + arches + lanterns (see putTrim / lantern pushes below).
  const bannerGeo = makeFlagGeometry(2.7, 4.3, 3, 3, 'notch');
  const plinthGeo = new THREE.BoxGeometry(10.6, 1.7, 3.4);
  const WHITE = new THREE.Color(1, 1, 1);
  // Solid stone facade bakes into the shared stone mesh (tint folded
  // into its baked AO vertex colours; merged material colour is white).
  const facadeGeo = buildFacadeGeometry();
  multiplyColors(facadeGeo, new THREE.Color(0xb2a695));
  stoneParts.push(facadeGeo);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const col = new THREE.Color();
  const qLocal = new THREE.Quaternion();
  const putTrim = (
    x: number, y: number, z: number, yaw: number,
    sx: number, sy: number, sz: number, hex: number,
    rx = 0, rz = 0,
  ) => {
    e.set(0, yaw, 0);
    q.setFromEuler(e);
    if (rx !== 0) {
      qLocal.setFromAxisAngle(new THREE.Vector3(1, 0, 0), rx);
      q.multiply(qLocal);
    }
    if (rz !== 0) {
      qLocal.setFromAxisAngle(new THREE.Vector3(0, 0, 1), rz);
      q.multiply(qLocal);
    }
    p.set(x, y, z);
    s.set(sx, sy, sz);
    m.compose(p, q, s);
    col.setHex(hex);
    trimEntries.push({ matrix: m.clone(), r: col.r, g: col.g, b: col.b, ao: true });
  };
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const yaw = Math.atan2(-(PITCH_WIDTH / 2) * ca, -(PITCH_LENGTH / 2) * sa);
    const tx = -sa;
    const tz = ca;
    for (let t = 0; t < tiers; t++) {
      const f = 1.16 + t * 0.055;
      const cx = ca * (PITCH_LENGTH / 2) * f;
      const cz = sa * ((PITCH_WIDTH / 2) * f + t * 1.1);
      const cy = 0.8 + t * 1.5;
      e.set(0, yaw, 0);
      q.setFromEuler(e);
      p.set(cx, cy, cz);
      s.set(1, 1, 1);
      m.compose(p, q, s);
      blockMatrices.push(m.clone());
      if (t === 0) {
        q.setFromEuler(new THREE.Euler(0, yaw, 0));
        p.set(ca * (PITCH_LENGTH / 2) * 1.13, 0.32, sa * ((PITCH_WIDTH / 2) * 1.13 + 0.4));
        s.set(1, 1, 1);
        m.compose(p, q, s);
        const pg = plinthGeo.index ? plinthGeo.toNonIndexed() : plinthGeo.clone();
        pg.applyMatrix4(m);
        setConstantColor(pg, WHITE);
        stoneParts.push(pg);
      }
      const hl = Math.hypot(cx, cz) || 1;
      const ix = -cx / hl;
      const iz = -cz / hl;
      const topY = cy + 0.75;
      // Bench seat + backrest on the pitch-facing top edge of the tier.
      putTrim(cx + ix * 0.85, topY + 0.08, cz + iz * 0.85, yaw, 7.7, 0.14, 0.55, 0x8a683f);
      putTrim(cx + ix * 1.18, topY + 0.38, cz + iz * 1.18, yaw, 7.7, 0.55, 0.1, 0x75552f);
      // Support posts at both ends of the tier front.
      for (const sideSign of [-1, 1]) {
        putTrim(
          cx + ix * 1.05 + tx * 3.3 * sideSign, cy - 0.72, cz + iz * 1.05 + tz * 3.3 * sideSign,
          yaw, 0.24, 1.5, 0.24, 0x54381f,
        );
      }
    }
    // Top-tier railing: two rails + five balusters on the front edge.
    const fTop = 1.16 + 3 * 0.055;
    const cxTop = ca * (PITCH_LENGTH / 2) * fTop;
    const czTop = sa * ((PITCH_WIDTH / 2) * fTop + 3 * 1.1);
    const hlTop = Math.hypot(cxTop, czTop) || 1;
    const ixTop = -cxTop / hlTop;
    const izTop = -czTop / hlTop;
    const railY = 0.8 + 3 * 1.5 + 0.75;
    putTrim(cxTop + ixTop * 1.25, railY + 0.62, czTop + izTop * 1.25, yaw, 7.7, 0.1, 0.1, 0x2f2a24);
    putTrim(cxTop + ixTop * 1.25, railY + 0.32, czTop + izTop * 1.25, yaw, 7.7, 0.07, 0.07, 0x2f2a24);
    // Pass 5 hidden-trim reclaim (balusters removed below).
    // Pass 5 hidden-trim reclaim: rear posts in the stands/facade
    // gap were fully occluded (facade + tier blocks + eave cover
    // them from every reachable viewpoint) - removed.
    putTrim(cxTop - ixTop * 0.12, railY + 1.08, czTop - izTop * 0.12, yaw, 8.05, 0.16, 2.35, 0x5c3e24);
    putTrim(cxTop - ixTop * 1.22, railY + 0.92, czTop - izTop * 1.22, yaw, 8.05, 0.36, 0.2, 0x4a3018);
    const fBand = 1.16 + 2 * 0.055;
    const cxBand = ca * (PITCH_LENGTH / 2) * fBand;
    const czBand = sa * ((PITCH_WIDTH / 2) * fBand + 2 * 1.1);
    const hlBand = Math.hypot(cxBand, czBand) || 1;
    const ixBand = -cxBand / hlBand;
    const izBand = -czBand / hlBand;
    putTrim(
      cxBand - ixBand * 1.22, 3.82, czBand - izBand * 1.22,
      yaw, 7.5, 0.26, 0.18, HOUSES[houseIndexForPosition(cxBand, czBand)]!.primary,
    );
    // Heavy exterior buttresses on the stone facade (outer face at
    // +2.75 from the top-tier centre), with a timber coping rail along
    // its top and a stone base strip grounding it. These replace the
    // flimsy see-through stilt ring seen from outside.
    for (const sideSign of [-1, 1] as const) {
      putTrim(
        cxTop - ixTop * 2.98 + tx * 3.2 * sideSign, 3.0, czTop - izTop * 2.98 + tz * 3.2 * sideSign,
        yaw, 0.62, 8.2, 0.55, 0x4a3018,
      );
    }
    putTrim(cxTop - ixTop * 2.25, 7.28, czTop - izTop * 2.25, yaw, 10.4, 0.34, 1.3, 0x3d2c19);
    putTrim(cxTop - ixTop * 2.8, 0.25, czTop - izTop * 2.8, yaw, 10.4, 0.95, 0.16, 0x6e5a44);
    // Grand entry arches at eight bowl gates (pitch-facing, low flight),
    // seated back against the lowest tier: tier-0 front face is 1.15 m
    // inward of its centre, so the arch centreline sits 1.5 m inward —
    // pier backs (0.45 m) embed into the tier/plinth face, wide feet
    // ground the piers on the track, and a dark recess panel flush
    // with the tier face backs the opening. The centre voussoir is a
    // flush vertical stone keystone (no floating tilted wedge).
    if (i % 6 === 0) {
      const f0 = 1.16;
      const cx0 = ca * (PITCH_LENGTH / 2) * f0;
      const cz0 = sa * ((PITCH_WIDTH / 2) * f0);
      const hl0 = Math.hypot(cx0, cz0) || 1;
      const ix0 = -cx0 / hl0;
      const iz0 = -cz0 / hl0;
      const axp = cx0 + ix0 * 1.5;
      const azp = cz0 + iz0 * 1.5;
      const stone = 0x6e5a44;
      const stoneLight = 0x8a7358;
      putTrim(axp - ix0 * 0.42, 2.5, azp - iz0 * 0.42, yaw, 3.5, 5.0, 0.16, 0x2a2118);
      for (const sideSign of [-1, 1] as const) {
        putTrim(axp + tx * 2.05 * sideSign, 2.3, azp + tz * 2.05 * sideSign, yaw, 1.05, 5.4, 0.9, stone);
        putTrim(axp + tx * 2.05 * sideSign, 0.22, azp + tz * 2.05 * sideSign, yaw, 1.35, 0.5, 1.15, 0x5c4a36);
        putTrim(axp + tx * 2.05 * sideSign, 4.85, azp + tz * 2.05 * sideSign, yaw, 1.2, 0.35, 1.02, stoneLight);
      }
      // Segmented round arch (4 voussoirs + flush keystone).
      for (let k = 0; k < 5; k++) {
        const ang = (k / 4) * Math.PI;
        const along = Math.cos(ang) * 2.05;
        const upArch = 5.1 + Math.sin(ang) * 1.68;
        if (k === 2) {
          putTrim(axp, 6.3, azp, yaw, 0.78, 1.6, 1.06, stoneLight);
        } else {
          putTrim(axp + tx * along, upArch, azp + tz * along, yaw, 1.5, 0.55, 0.98, stone, 0, ang - Math.PI / 2);
        }
      }
    }
    // Vertical house banners hanging from the eaves rail in FRONT of
    // the top tier (pitch-side), with >=0.55 m clearance from every
    // tier face — they never slice through bleachers or crowd.
    const bannerTopY = railY + 1.02;
    const bannerH = 3.4;
    for (let b = 0; b < 2; b++) {
      const off = b === 0 ? -2.1 : 2.1;
      const mx = cxTop + ixTop * 1.95 + tx * off;
      const mz = czTop + izTop * 1.95 + tz * off;
      const my = bannerTopY - bannerH / 2;
      const byaw = Math.atan2(-mx, -mz);
      // Quadrant house of this banner's world position (Pass 3) —
      // heraldic atlas cell + matching secondary trim band.
      const houseIdx = houseIndexForPosition(mx, mz);
      const pair = HOUSES[houseIdx]!;
      q.setFromEuler(new THREE.Euler(0, byaw, 0));
      p.set(mx, my, mz);
      s.set(1.0, bannerH / 4.3, 1);
      m.compose(p, q, s);
      clothEntries.push({ geo: bannerGeo, matrix: m.clone(), house: houseIdx, amp: 0.14 });
      // Secondary-colour band near the top of the banner - a thin
      // box in the shared trim pass (visible both sides).
      putTrim(mx, bannerTopY - 0.55, mz, byaw, 2.7, 0.75, 0.06, pair.secondary);
    }
    // Crowd flags: four per segment between/behind the tall banners,
    // hanging in a plane 0.35 m closer to the pitch so layered cloth
    // never clips. Quadrant house of each flag's position (Pass 3).
    // Instances share the banners mesh (scaled banner geometry).
    for (const off of [-3.3, 0, 3.3]) {
      const mx = cxTop + ixTop * 2.3 + tx * off;
      const mz = czTop + izTop * 2.3 + tz * off;
      const byaw = Math.atan2(-mx, -mz);
      q.setFromEuler(new THREE.Euler(0, byaw, 0));
      p.set(mx, bannerTopY - 0.8, mz);
      s.set(1.5 / 2.7, 1.5 / 4.3, 1);
      m.compose(p, q, s);
      clothEntries.push({ geo: bannerGeo, matrix: m.clone(), house: houseIndexForPosition(mx, mz), amp: 0.14 });
    }
    for (const sideSign of [-1, 1] as const) {
      p.set(cxTop + ixTop * 1.55 + tx * 3.4 * sideSign, railY + 0.72, czTop + izTop * 1.55 + tz * 3.4 * sideSign);
      q.setFromEuler(new THREE.Euler(0, yaw, 0));
      s.set(1, 1, 1);
      m.compose(p, q, s);
      col.setHex(0xffd9a0).multiplyScalar(2.2);
      trimEntries.push({ matrix: m.clone(), r: col.r, g: col.g, b: col.b, ao: false });
    }
  }
  const blockParts = blockMatrices.map((mm) => {
    const g = blockGeo.index ? blockGeo.toNonIndexed() : blockGeo.clone();
    g.applyMatrix4(mm);
    return g;
  });
  const blocks = new THREE.Mesh(mergeGeometries(blockParts), blockMat);
  blocks.frustumCulled = false;
  scene.add(blocks);
  return { blocks };
}

// SIXTEEN tall spectator towers ringing the oval (Pass 3) — the iconic
// movie Quidditch stadium skyline: slender staggered timber-framed
// shafts (19–32 m) with open gallery platforms, stepped dark-slate
// pavilion roofs, gold finials, heraldic house drapes on the
// pitch-facing sides, long swallowtail pennants, and flickering
// brazier flames with rising embers. Slot 12 (north midfield, facing
// the castle) is the grand wider Faculty/Commentary Box with a gold
// crest. Same 7 instanced draws as Pass 2's four corner towers
// (stone, roofs, trim, finials, drapes, pennants, flames —
// embers are baked into the flame geometry); per-tower trim was slimmed (segmented battens, pitch-face
// balconies only) to fund the 4× tower count within budget. Every
// tower's cloth, trim and pennants use its quadrant House (houses.ts).

// Pass 5 unified flame material: ONE ShaderMaterial program for the
// tower brazier flames (aMode 0, instanced flicker), the sunbeam
// shafts (aMode 1, uv-fade soft light) and the dragon fire cone
// (aMode 2, instanced, uPuff radius scale). Procedural blackbody +
// dual-scroll tileable noise for modes 0/2; sunbeams (mode 1) unchanged.
function makeUnifiedFlameMaterial(
  flameTime: { value: number },
  flamePuff: { value: number },
  noiseTex: THREE.Texture,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    fog: false,
    vertexColors: true,
    uniforms: { uTime: flameTime, uPuff: flamePuff, uNoise: { value: noiseTex } },
    vertexShader: [
      'uniform float uTime;',
      'uniform float uPuff;',
      'attribute float aMode;',
      'attribute float aLayer;',
      'varying vec3 vColor;',
      'varying vec2 vUv;',
      'varying float vMode;',
      'varying float vDist;',
      'varying float vZ;',
      'varying float vPhase;',
      'varying float vLayer;',
      'void main() {',
      '  vColor = color;',
      '  vUv = uv;',
      '  vMode = aMode;',
      '  vZ = position.z;',
      '  vLayer = aLayer;',
      '  vec3 transformed = position;',
      '  if (aMode < 0.5) {',
      '    vec3 ipos = instanceMatrix[3].xyz;',
      '    float ph = fract(sin(dot(ipos.xz, vec2(12.9898, 78.233))) * 43758.5453);',
      '    vPhase = ph;',
      '    if (aLayer > 1.5) {',
      '      float speed = 0.42 + ph * 0.78;',
      '      float stream = fract(uTime * speed + ph * 1.71);',
      '      float lift = 0.85 + ph * 3.55;',
      '      float baseY = transformed.y;',
      '      transformed.y = baseY * (0.12 + stream * 0.22) + lift * stream;',
      '      float swirl = stream * 6.28318;',
      '      transformed.x += sin(uTime * (8.5 + ph * 10.0) + swirl) * 0.16 * stream;',
      '      transformed.z += cos(uTime * (7.2 + ph * 8.5) + swirl * 1.12) * 0.16 * stream;',
      '    } else {',
      '      float fl = sin(uTime * 11.0 + ph * 6.28318) * 0.5 + sin(uTime * 23.0 + ph * 10.7) * 0.3;',
      '      float tipK = clamp(vUv.y, 0.0, 1.0);',
      '      float emberK = smoothstep(0.88, 0.98, vUv.y);',
      '      float rise = fract(uTime * 0.28 + ph * 0.37);',
      '      transformed.y *= 1.0 + fl * 0.36 * tipK + emberK * rise * 0.26;',
      '      float sway = (1.0 + emberK * 1.4) * tipK;',
      '      transformed.x += (sin(uTime * 9.0 + ph * 6.28) * 0.14 + sin(uTime * 17.0 + ph * 4.1) * 0.055) * sway;',
      '      transformed.z += cos(uTime * 7.3 + ph * 5.2) * 0.13 * sway;',
      '      float curl = sin(vUv.y * 9.0 + uTime * 6.5 + ph * 6.28318) * tipK * 0.15;',
      '      transformed.x += curl;',
      '      transformed.z += sin(vUv.y * 7.5 + uTime * 5.1 + ph * 4.0) * tipK * 0.11;',
      '    }',
      '    vec4 mv0 = modelViewMatrix * instanceMatrix * vec4(transformed, 1.0);',
      '    vDist = -mv0.z;',
      '    gl_Position = projectionMatrix * mv0;',
      '  } else if (aMode < 1.5) {',
      '    vPhase = 0.0;',
      '    vec4 wp = modelMatrix * vec4(transformed, 1.0);',
      '    vDist = distance(wp.xyz, cameraPosition);',
      '    gl_Position = projectionMatrix * viewMatrix * wp;',
      '  } else {',
      '    float seed = fract(sin(dot(position.xyz, vec3(12.9898, 78.233, 37.719))) * 43758.5453);',
      '    vPhase = seed;',
      '    if (aLayer > 1.5) {',
      '      float stream = fract(uTime * (2.2 + seed * 2.8) + seed * 1.7);',
      '      transformed.z += stream * max(uPuff, 0.0) * 5.8;',
      '      transformed.y += stream * 0.35 * uPuff;',
      '      transformed.x += sin(uTime * (11.0 + seed * 7.0) + seed * 6.28318) * 0.18 * uPuff;',
      '      transformed *= 0.35 + stream * 0.25;',
      '    } else {',
      '      float along = clamp((transformed.z + 0.2) / 7.2, 0.0, 1.0);',
      '      float bulge = sin(along * 3.14159) * 0.12 * uPuff;',
      '      transformed.x *= uPuff + bulge;',
      '      transformed.y *= uPuff * (1.0 - aLayer * 0.12) + bulge * 0.6;',
      '      transformed.x += sin(along * 8.0 + uTime * 9.5 + seed * 6.28) * along * 0.14 * uPuff;',
      '      transformed.y += cos(along * 6.0 + uTime * 7.0) * along * 0.1 * uPuff;',
      '    }',
      '    vec4 mv2 = modelViewMatrix * instanceMatrix * vec4(transformed, 1.0);',
      '    vDist = -mv2.z;',
      '    gl_Position = projectionMatrix * mv2;',
      '  }',
      '}',
    ].join('\n'),
    fragmentShader: [
      'uniform float uTime;',
      'uniform float uPuff;',
      'uniform sampler2D uNoise;',
      'varying vec3 vColor;',
      'varying vec2 vUv;',
      'varying float vMode;',
      'varying float vDist;',
      'varying float vZ;',
      'varying float vPhase;',
      'varying float vLayer;',
      'vec3 blackbodyHeat(float t) {',
      '  t = clamp(t, 0.0, 1.0);',
      '  vec3 smoke = vec3(0.10, 0.035, 0.028);',
      '  vec3 deep = vec3(0.72, 0.10, 0.025);',
      '  vec3 rich = vec3(1.0, 0.38, 0.06);',
      '  vec3 core = vec3(1.0, 0.94, 0.78);',
      '  if (t < 0.22) return mix(smoke, deep, t / 0.22);',
      '  if (t < 0.52) return mix(deep, rich, (t - 0.22) / 0.30);',
      '  if (t < 0.82) return mix(rich, core, (t - 0.52) / 0.30);',
      '  return core;',
      '}',
      'void main() {',
      '  if (vMode < 0.5) {',
      '  if (vLayer > 1.5) {',
      '    float speed = 0.42 + vPhase * 0.78;',
      '    float stream = fract(uTime * speed + vPhase * 1.71);',
      '    float fade = smoothstep(0.95, 0.42, stream);',
      '    float spark = 0.68 + 0.32 * sin(uTime * 36.0 + vPhase * 12.56636);',
      '    vec3 sc = vec3(1.0, 0.74, 0.34) * spark;',
      '    gl_FragColor = vec4(sc * vColor, fade * 0.86);',
      '    return;',
      '  }',
      '    vec2 uvSlow = vUv * vec2(1.6, 2.4) + vec2(vPhase * 0.41, -uTime * 0.17 - vPhase * 1.9);',
      '    float nSlow = texture2D(uNoise, uvSlow).r;',
      '    vec2 uvFast = vUv * vec2(3.1, 4.6) + vec2(nSlow * 0.26 + vPhase * 0.27, -uTime * 0.58 - vPhase * 0.83);',
      '    float nFast = texture2D(uNoise, uvFast).g;',
      '    float n = clamp(nSlow * 0.42 + nFast * 0.58, 0.0, 1.0);',
      '    float rib = smoothstep(0.02, 0.20, vUv.x) * smoothstep(0.98, 0.76, vUv.x);',
      '    float h = vUv.y;',
      '    float coreHot = 1.0 - h;',
      '    float tongue = smoothstep(0.38, 0.88, h) * max(n - 0.28, 0.0) * 2.35;',
      '    float heat = clamp(coreHot * (0.8 + n * 0.42) + tongue * rib, 0.0, 1.0);',
      '    if (vLayer < 0.5) {',
      '      heat = clamp(heat * 1.14 + smoothstep(0.35, 0.0, h) * 0.18, 0.0, 1.0);',
      '    } else {',
      '      heat *= 0.76;',
      '      heat = mix(heat, heat * 0.62, smoothstep(0.45, 0.96, h));',
      '      heat = clamp(heat + tongue * 0.12, 0.0, 1.0);',
      '    }',
      '    vec3 fire = blackbodyHeat(heat);',
      '    float mantle = vLayer < 0.5 ? 1.0 : 0.88;',
      '    float a = rib * smoothstep(0.0, 0.06, h) * (0.46 + heat * 0.54) * mantle;',
      '    a *= smoothstep(1.04, 0.58, h + n * 0.16);',
      '  if (vLayer >= 0.5 && vLayer < 1.5) a *= 0.82 + n * 0.14;',
      '    gl_FragColor = vec4(fire * vColor, a * 0.95);',
      '    return;',
      '  }',
      '  if (vMode < 1.5) {',
      '    float edge = pow(sin(vUv.x * 3.14159), 2.0);',
      '    float len = smoothstep(0.0, 0.30, vUv.y) * (0.35 + 0.65 * vUv.y);',
      '    float drift = 0.82 + 0.18 * sin(uTime * 0.27 + vUv.x * 9.0 + vUv.y * 5.0);',
      '    float nearFade = smoothstep(10.0, 42.0, vDist);',
      '    float a = edge * len * drift * nearFade * 0.075;',
      '    gl_FragColor = vec4(vColor, a);',
      '    return;',
      '  }',
      '  if (vLayer > 1.5) {',
      '    float spark = 0.72 + 0.28 * sin(uTime * 38.0 + vPhase * 12.56636);',
      '    vec3 sc = vec3(1.0, 0.68, 0.28) * spark;',
      '    gl_FragColor = vec4(sc * vColor, uPuff * 0.82);',
      '    return;',
      '  }',
      '  float along = clamp((vZ + 0.15) / 7.5, 0.0, 1.0);',
      '  vec2 jetUv = vec2(vUv.x + sin(along * 6.28318 + uTime * 1.8) * 0.04, along);',
      '  vec2 uvSlow2 = jetUv * vec2(1.2, 3.8) + vec2(vPhase * 0.33, -uTime * 0.72 - vPhase);',
      '  float nW = texture2D(uNoise, uvSlow2).r;',
      '  vec2 uvFast2 = jetUv * vec2(2.8, 6.2) + vec2(nW * 0.31, -uTime * 1.35 - vPhase * 0.6);',
      '  float nF = texture2D(uNoise, uvFast2).g;',
      '  float nJet = clamp(nW * 0.4 + nF * 0.6, 0.0, 1.0);',
      '  float shell = clamp(1.0 - vLayer, 0.0, 1.0);',
      '  float heat2 = clamp((1.0 - along * 0.92) * (0.88 + nJet * 0.28) - vLayer * 0.22, 0.0, 1.0);',
      '  vec3 fire2 = blackbodyHeat(heat2);',
      '  float tipSmoke = smoothstep(0.48, 0.96, along) * (0.7 - nJet * 0.35);',
      '  fire2 = mix(fire2, vec3(0.06, 0.02, 0.018), tipSmoke);',
      '  float rim = smoothstep(0.02, 0.18, vUv.x) * smoothstep(0.98, 0.74, vUv.x);',
      '  float a2 = rim * (0.38 + heat2 * 0.55) * uPuff;',
      '  a2 *= smoothstep(1.05, 0.55, along + nJet * 0.1);',
      '  a2 *= 0.92 + shell * 0.12;',
      '  gl_FragColor = vec4(fire2 * vColor, a2);',
      '}',
    ].join('\n'),
  });
}

function buildTowers(
  scene: Scene,
  stoneParts: THREE.BufferGeometry[],
  trimEntries: TrimEntry[],
  clothEntries: ClothEntry[],
  goldParts: THREE.BufferGeometry[],
): { flames: InstancedMesh; flameMat: THREE.ShaderMaterial; flamePuff: { value: number }; roofsParts: THREE.BufferGeometry[] } {
  const COUNT = 16;
  const RING_RX = 88;
  const RING_RZ = 43;
  const BOX_SLOT = 12; // 270° → (0, −43) north midfield
  const SHAFT_H = [26, 21, 29, 23, 31, 20, 27, 24, 30, 22, 28, 19, 32, 25, 21, 27];
  const TIMBER = 0x45301b;
  const TIMBER_DARK = 0x332412;
  const STONE_DRESS = 0x8a7358;
  const IRON = 0x2b251f;
  const GOLD = 0xd4a017;
  const lvlH = 2.4;

  const geo = new THREE.BoxGeometry(4.6, 1, 4.6);
  // Pass 5: tower boxes bake into the shared stone mesh, slate cones
  // into roofsParts (merged with castle roofs in buildPitch), gold
  // spires into the shared gold mesh. Cone bases are buried in the
  // tier below, so openEnded caps are invisible (tri saving).
  const roofGeo = new THREE.ConeGeometry(3.9, 2.6, 6, 1, true);
  const roofsParts: THREE.BufferGeometry[] = [];
  const ROOF_TINT = new THREE.Color(0x8fa0b4).multiplyScalar(1.12);
  const STONE_TINT = new THREE.Color(0xcbb693);
  const finialGeo = new THREE.ConeGeometry(0.28, 4.8, 6, 1, true);
  const GOLD_TINT_F = new THREE.Color(1, 1, 1);
  const drapeGeo = makeFlagGeometry(1.9, 15, 3, 5, 'point');
  const pennantGeo = makeFlagGeometry(1.3, 3.2, 3, 4, 'notch');

  // Brazier flames: three crossed curved ribbons + ember tris (true 3D
  // stereo parallax), explicit aMode 0, blackbody+noise fragment path.
  const flameTime = { value: 0 };
  timeUniforms.push(flameTime);
  const flameGeo = buildTowerFlameGeo();
  const flamePuff = { value: 1 };
  const flameMat = makeUnifiedFlameMaterial(flameTime, flamePuff, flameNoiseTexture());
  const flames = new THREE.InstancedMesh(flameGeo, flameMat, COUNT * 4);
  flames.renderOrder = 6;

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const col = new THREE.Color();
  let fli = 0;
  const bakeBox = () => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(m);
    setConstantColor(g, STONE_TINT);
    stoneParts.push(g);
  };
  const qLocal = new THREE.Quaternion();
  const putTrim = (
    x: number, y: number, z: number, yaw: number,
    sx: number, sy: number, sz: number, hex: number,
    rx = 0, rz = 0,
  ) => {
    e.set(0, yaw, 0);
    q.setFromEuler(e);
    if (rx !== 0) {
      qLocal.setFromAxisAngle(new THREE.Vector3(1, 0, 0), rx);
      q.multiply(qLocal);
    }
    if (rz !== 0) {
      qLocal.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rz);
      q.multiply(qLocal);
    }
    m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz));
    col.setHex(hex);
    if (hex === GOLD) col.multiplyScalar(2.2);
    trimEntries.push({ matrix: m.clone(), r: col.r, g: col.g, b: col.b, ao: true });
  };

  for (let ci = 0; ci < COUNT; ci++) {
    const a = (ci / COUNT) * Math.PI * 2;
    const cx = Math.cos(a) * RING_RX;
    const cz = Math.sin(a) * RING_RZ;
    const isBox = ci === BOX_SLOT;
    const ws = isBox ? 1.5 : 1; // Faculty Box is a grand wider tower
    const rs = ws; // roof scale follows width
    const gy = terrainHeight(cx, cz);
    const levels = Math.max(7, Math.round(SHAFT_H[ci]! / lvlH));
    const topY = gy + levels * lvlH; // platform base (world Y)
    const houseIdx = houseIndexForPosition(cx, cz);
    const hl = Math.hypot(cx, cz) || 1;
    const inX = -cx / hl;
    const inZ = -cz / hl;
    // Pitch-facing faces (dot with inward > 0.2): 1 on axis towers,
    // 2 on diagonal towers. Drapes + balcony openings live here.
    const faces: [number, number][] = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][])
      .filter(([fx, fz]) => fx * inX + fz * inZ > 0.2);
    if (faces.length === 1) {
      // Axis tower: add the tangent side face so it still carries a
      // second drape + balcony visible from along the pitch.
      const tx2 = -inZ;
      const tz2 = inX;
      for (const [fx, fz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]) {
        if (fx * tx2 + fz * tz2 > 0.5) faces.push([fx, fz]);
      }
    }

    // Corbelled flared base buried below terrain (never floats).
    m.makeScale(1.4 * ws, 3.2, 1.4 * ws);
    m.setPosition(cx, gy + 0.2, cz);
    bakeBox();
    for (let lvl = 0; lvl < levels; lvl++) {
      const w = (lvl < 3 ? 1.24 - lvl * 0.09 : 1.06 - (lvl - 2) * 0.045) * ws;
      m.makeScale(w, lvlH + 0.05, w);
      m.setPosition(cx, gy + lvlH / 2 + lvl * lvlH, cz);
      bakeBox();
      // Horizontal timber band capping each level (framed floor slab).
      putTrim(cx, gy + (lvl + 1) * lvlH - 0.16, cz, 0, 4.6 * w + 0.24 * ws, 0.3, 4.6 * w + 0.24 * ws, lvl % 2 ? TIMBER : TIMBER_DARK);
    }
    // Timber corner battens: two tapered segments (lower flared,
    // upper straight) replace Pass 2's per-level battens (4× fewer).
    const battenSeg = (y0: number, y1: number, halfW: number) => {
      for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as [number, number][]) {
        putTrim(cx + ox * halfW, (y0 + y1) / 2, cz + oz * halfW, 0, 0.34 * ws, y1 - y0, 0.34 * ws, TIMBER);
      }
    };
    battenSeg(gy - 0.2, gy + Math.min(3, levels) * lvlH, 2.62 * ws);
    battenSeg(gy + Math.min(3, levels) * lvlH, topY - 0.1, 2.34 * ws);
    // Stepped buttress feet at the four base corners.
    for (const [ox, oz] of [[-3.0, -3.0], [3.0, -3.0], [-3.0, 3.0], [3.0, 3.0]] as [number, number][]) {
      putTrim(cx + ox * ws, gy + 1.2, cz + oz * ws, 0, 1.15 * ws, 3.4, 1.15 * ws, STONE_DRESS);
    }
    // Gallery platform + parapets + corner posts to the roof.
    m.makeScale(1.45 * ws, 1.0, 1.45 * ws);
    m.setPosition(cx, topY + 0.5, cz);
    bakeBox();
    const half = 3.2 * ws;
    const plen = 6.7 * ws;
    const par: [number, number, number, number][] = [
      [0, -half, plen, 0.3 * ws], [0, half, plen, 0.3 * ws], [-half, 0, 0.3 * ws, plen], [half, 0, 0.3 * ws, plen],
    ];
    for (const [ox, oz, sx, sz] of par) {
      m.makeScale(sx / 4.6, 0.9, sz / 4.6);
      m.setPosition(cx + ox, topY + 1.45, cz + oz);
      bakeBox();
    }
    for (const [ox, oz] of [[-2.7, -2.7], [2.7, -2.7], [-2.7, 2.7], [2.7, 2.7]] as [number, number][]) {
      m.makeScale((0.35 * ws) / 4.6, 2.8, (0.35 * ws) / 4.6);
      m.setPosition(cx + ox * ws, topY + 2.4, cz + oz * ws);
      bakeBox();
    }
    // Angled stone corbels under the platform.
    for (const [ox, oz] of [[-2.3, -2.3], [2.3, -2.3], [-2.3, 2.3], [2.3, 2.3]] as [number, number][]) {
      const yawC = Math.atan2(ox, oz);
      putTrim(cx + ox * ws, topY - 0.75, cz + oz * ws, yawC, 0.55 * ws, 1.9, 0.55 * ws, STONE_DRESS, 0.55);
    }
    // Arched balcony openings on the pitch-facing platform faces:
    // dark recess panel + stone lintel/jamb dressings (trim, 1 draw).
    for (const [fx, fz] of faces) {
      const yawF = Math.atan2(fx, fz);
      const txF = fz;
      const tzF = -fx;
      const dist = 3.42 * ws;
      putTrim(cx + fx * dist, topY + 0.5, cz + fz * dist, yawF, 3.6 * ws, 0.85, 0.16, 0x201912);
      putTrim(cx + fx * (dist + 0.02), topY + 1.08, cz + fz * (dist + 0.02), yawF, 4.0 * ws, 0.35, 0.26, STONE_DRESS);
      for (const sgn of [-1, 1] as const) {
        putTrim(
          cx + fx * (dist + 0.02) + txF * 1.9 * ws * sgn, topY + 0.5, cz + fz * (dist + 0.02) + tzF * 1.9 * ws * sgn,
          yawF, 0.35 * ws, 0.95, 0.26, STONE_DRESS,
        );
      }
    }
    // Faculty Box only: gold crest band + shield on the pitch face,
    // elevated balcony rail — the midfield commentary perch.
    if (isBox) {
      const yawIn = Math.atan2(inX, inZ);
      putTrim(cx + inX * 3.52 * ws, topY + 1.62, cz + inZ * 3.52 * ws, yawIn, 5.4 * ws, 0.42, 0.2, GOLD);
      putTrim(cx + inX * 3.56 * ws, topY + 0.45, cz + inZ * 3.56 * ws, yawIn, 1.7 * ws, 2.0, 0.18, GOLD);
      putTrim(cx + inX * 3.62 * ws, topY + 0.45, cz + inZ * 3.62 * ws, yawIn, 0.42 * ws, 1.4, 0.2, IRON);
      putTrim(cx + inX * 3.62 * ws, topY + 0.55, cz + inZ * 3.62 * ws, yawIn, 1.15 * ws, 0.36, 0.2, IRON);
      const railYaw = yawIn;
      putTrim(cx + inX * 4.1 * ws, topY + 2.1, cz + inZ * 4.1 * ws, railYaw, 7.4 * ws, 0.12, 0.12, TIMBER_DARK);
    }
    // Fire braziers on the parapet corners: iron bowl + two-cone
    // flickering flame with baked dancing embers (GPU-animated).
    for (const [ox, oz] of [[-3.2, -3.2], [3.2, -3.2], [-3.2, 3.2], [3.2, 3.2]] as [number, number][]) {
      const bx = cx + ox * ws;
      const bz = cz + oz * ws;
      // Warm fire-bounce vertex tint on the iron bowl (no dynamic lights).
      putTrim(bx, topY + 2.1, bz, 0, 1.05 * ws, 0.48, 1.05 * ws, 0x4c3828);
      m.makeScale(1, 1, 1);
      m.setPosition(bx, topY + 2.22, bz);
      flames.setMatrixAt(fli++, m);
    }
    // Finial crossbars (pennants hang from their ends below).
    putTrim(cx, topY + 7.2 * rs, cz, 0, 3.6 * rs, 0.14, 0.14, IRON);
    putTrim(cx, topY + 7.2 * rs, cz, 0, 0.14, 0.14, 3.6 * rs, IRON);
    // Stepped slate pavilion roofs + dormer spirelets + gold spire.
    m.makeScale(rs, rs, rs);
    m.setPosition(cx, topY + 2.9 * rs, cz);
    { const rg = roofGeo.index ? roofGeo.toNonIndexed() : roofGeo.clone();
    rg.applyMatrix4(m);
    setConstantColor(rg, ROOF_TINT);
    roofsParts.push(rg); }
    m.makeScale(0.72 * rs, 0.88 * rs, 0.72 * rs);
    m.setPosition(cx, topY + 4.55 * rs, cz);
    { const rg = roofGeo.index ? roofGeo.toNonIndexed() : roofGeo.clone();
    rg.applyMatrix4(m);
    setConstantColor(rg, ROOF_TINT);
    roofsParts.push(rg); }
    m.makeScale(0.48 * rs, 0.72 * rs, 0.48 * rs);
    m.setPosition(cx, topY + 5.95 * rs, cz);
    { const rg = roofGeo.index ? roofGeo.toNonIndexed() : roofGeo.clone();
    rg.applyMatrix4(m);
    setConstantColor(rg, ROOF_TINT);
    roofsParts.push(rg); }
    for (const [ox, oz] of [[-2.7, -2.7], [2.7, 2.7]] as [number, number][]) {
      m.makeScale(0.3 * rs, 0.55 * rs, 0.3 * rs);
      m.setPosition(cx + ox * ws, topY + 4.0 * rs, cz + oz * ws);
      { const rg = roofGeo.index ? roofGeo.toNonIndexed() : roofGeo.clone();
    rg.applyMatrix4(m);
    setConstantColor(rg, ROOF_TINT);
    roofsParts.push(rg); }
    }
    m.makeScale(rs, rs, rs);
    m.setPosition(cx, topY + 9.1 * rs, cz);
    const fg = finialGeo.index ? finialGeo.toNonIndexed() : finialGeo.clone();
    fg.applyMatrix4(m);
    setConstantColor(fg, GOLD_TINT_F);
    goldParts.push(fg);
    // Heraldic drapes on the pitch-facing sides, hanging clear of
    // the shaft (standoff 2.65·ws beats band protrusion + cloth sway).
    const drapeLen = levels * lvlH - 3;
    const drapeCY = gy + (levels * lvlH) / 2 + 0.6;
    for (const [fx, fz] of faces) {
      e.set(0, Math.atan2(fx, fz), 0);
      q.setFromEuler(e);
      m.compose(
        new THREE.Vector3(cx + fx * 2.68 * ws, drapeCY, cz + fz * 2.68 * ws),
        q, new THREE.Vector3(ws, drapeLen / 15, 1),
      );
      clothEntries.push({ geo: drapeGeo, matrix: m.clone(), house: houseIdx, amp: 0.26 });
    }
    // Long swallowtail pennants from the finial crossbar ends,
    // both in the tower's quadrant House.
    const penY = topY + 7.2 * rs - 1.65;
    for (const px2 of [-1.65, 1.65]) {
      e.set(0, 0, 0);
      q.setFromEuler(e);
      m.compose(new THREE.Vector3(cx + px2 * rs, penY, cz), q, new THREE.Vector3(rs, rs, rs));
      clothEntries.push({ geo: pennantGeo, matrix: m.clone(), house: houseIdx, amp: 0.26 });
    }
  }
  flames.count = fli;
  flames.instanceMatrix.needsUpdate = true;
  scene.add(flames);
  return { flames, flameMat, flamePuff, roofsParts };
}

export type PitchVisual = {
  field: Mesh;
  hoops: Group;
  stands: { blocks: Mesh };
  towers: { flames: InstancedMesh };
  vista: VistaVisual;
  castle: CastleVisual;
  crowd: CrowdVisual;
  dragon: DragonVisual;
  update: (time: number) => void;
};

// Carmack hygiene (Pass 5): freeze static subtrees so the per-frame
// matrix compose/updateMatrix()/normalMatrix work is skipped.
export function freezeStaticTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    obj.updateMatrix();
    obj.matrixAutoUpdate = false;
  });
}

// True when the segment prev→curr passes through a hoop disc (YZ plane at ±HOOP_X).
export function hoopPass(
  prev: { x: number; y: number; z: number },
  curr: { x: number; y: number; z: number },
): boolean {
  const r = HOOP_DIAMETER / 2;
  for (const endX of [-HOOP_X, HOOP_X]) {
    if ((prev.x - endX) * (curr.x - endX) > 0) continue;
    const dx = curr.x - prev.x;
    if (Math.abs(dx) < 1e-6) continue;
    const t = (endX - prev.x) / dx;
    if (t < 0 || t > 1) continue;
    const y = prev.y + (curr.y - prev.y) * t;
    const z = prev.z + (curr.z - prev.z) * t;
    for (let i = 0; i < 3; i++) {
      const dy = y - HOOP_HEIGHTS[i]!;
      const dz = z - HOOP_Z[i]!;
      if (dy * dy + dz * dz < r * r) return true;
    }
  }
  return false;
}

function buildSunbeams(scene: Scene, flameMat: THREE.ShaderMaterial): THREE.InstancedMesh {
  const sunDir = SUN_DIR.clone().normalize();
  const w0 = new THREE.Vector3().crossVectors(sunDir, new THREE.Vector3(0, 1, 0)).normalize();
  const v0 = new THREE.Vector3().crossVectors(sunDir, w0).normalize();
  type Shaft = { cx: number; cy: number; cz: number; len: number; w: number; roll: number };
  // Lengths capped so shaft feet stay ≥28 m up (above flight height):
  // a shaft ending in the player's face slices into hard streaks.
  const shafts: Shaft[] = [
    { cx: 34, cy: 58, cz: -44, len: 110, w: 14, roll: 0.15 },
    { cx: -24, cy: 64, cz: -74, len: 125, w: 18, roll: -0.2 },
    { cx: 52, cy: 92, cz: -196, len: 200, w: 20, roll: 0.3 },
    { cx: 8, cy: 74, cz: -164, len: 160, w: 12, roll: -0.45 },
    { cx: -64, cy: 52, cz: -18, len: 85, w: 10, roll: 0.55 },
    { cx: 74, cy: 68, cz: 14, len: 130, w: 15, roll: -0.1 },
    { cx: -12, cy: 50, cz: 34, len: 80, w: 9, roll: 0.85 },
  ];
  const positions: number[] = [];
  const uvs: number[] = [];
  for (const s of shafts) {
    const wdt = w0.clone().multiplyScalar(Math.cos(s.roll)).addScaledVector(v0, Math.sin(s.roll));
    const top = new THREE.Vector3(s.cx, s.cy, s.cz);
    const bot = top.clone().addScaledVector(sunDir, -s.len);
    const hw = s.w / 2;
    const a = top.clone().addScaledVector(wdt, -hw);
    const b = top.clone().addScaledVector(wdt, hw);
    const c = bot.clone().addScaledVector(wdt, hw);
    const d = bot.clone().addScaledVector(wdt, -hw);
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    positions.push(a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z);
    uvs.push(0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0);
  }
  // FrontSide flame material: duplicate each tri with reversed winding.
  const dupPos = [...positions];
  const dupUv = [...uvs];
  for (let i = 0; i < positions.length; i += 9) {
    dupPos.push(
      positions[i]!, positions[i + 1]!, positions[i + 2]!,
      positions[i + 6]!, positions[i + 7]!, positions[i + 8]!,
      positions[i + 3]!, positions[i + 4]!, positions[i + 5]!,
    );
  }
  for (let i = 0; i < uvs.length; i += 6) {
    dupUv.push(uvs[i]!, uvs[i + 1]!, uvs[i + 4]!, uvs[i + 5]!, uvs[i + 2]!, uvs[i + 3]!);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(dupPos), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(dupUv), 2));
  const vertCount2 = dupPos.length / 3;
  geo.setAttribute('aMode', new THREE.BufferAttribute(new Float32Array(vertCount2).fill(1), 1));
  geo.setAttribute('aLayer', new THREE.BufferAttribute(new Float32Array(vertCount2), 1));
  const beamCol = new Float32Array(vertCount2 * 3);
  for (let i = 0; i < vertCount2; i++) {
    beamCol[i * 3] = 1.0;
    beamCol[i * 3 + 1] = 0.85;
    beamCol[i * 3 + 2] = 0.63;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(beamCol, 3));
  const mesh = new THREE.InstancedMesh(geo, flameMat, 1);
  mesh.setMatrixAt(0, new THREE.Matrix4());

  mesh.renderOrder = 7;
  mesh.frustumCulled = false;
  mesh.name = 'Sunbeams';
  scene.add(mesh);
  freezeStaticTree(mesh);
  return mesh;
}

export function buildPitch(scene: Scene, renderer: THREE.WebGLRenderer): PitchVisual {
  initTextureLoader(renderer);
  // Golden-lavender valley mist (Pass 3): distant hills layer into
  // soft aerial perspective instead of flat blue-grey/beige wash.
  // Near/far keep the castle (~180 m) and ridge ring readable; the
  // horizon skirt at ~720 m is still fully fogged before showing.
  scene.fog = new THREE.Fog(0xa898a0, 165, 690);
  scene.background = new THREE.Color(0x35425c);

  // Boosted cool-sky / mossy-ground hemisphere bounce (Pass 3):
  // shaded Highland slopes stay rich readable heather & slate-green
  // instead of pitch-black charcoal; sun eased 1.45 → 1.3 so sunlit
  // slopes glow mossy emerald/olive, never blown-out beige.
  const hemi = new THREE.HemisphereLight(0xa9bedd, 0x5c6e43, 1.05);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffc878, 1.3);
  sun.position.copy(SUN_DIR).multiplyScalar(120);
  sun.castShadow = false;
  scene.add(sun);

  bakeGoldenHourEnvironment(scene, renderer);
  void applyHdriSky(scene, renderer);

  const grassDetail = pbrMaps('grass', 18, false, { albedo: false });
  const fieldMat = new THREE.MeshLambertMaterial({
    map: makeGrassTexture(),
    normalMap: grassDetail.normalMap,
    vertexColors: true,
  });
  fieldMat.color = new THREE.Color(1.1, 1.1, 1.1);
  const fieldGeo = new THREE.CircleGeometry(1, 48);
  setConstantColor(fieldGeo, new THREE.Color(1, 1, 1));
  const field = new THREE.Mesh(fieldGeo, fieldMat);
  field.scale.set(PITCH_LENGTH / 2 + 3, PITCH_WIDTH / 2 + 2, 1);
  field.rotation.x = -Math.PI / 2;
  scene.add(field);

  const stoneParts: THREE.BufferGeometry[] = [];
  const trimEntries: TrimEntry[] = [];
  const clothEntries: ClothEntry[] = [];
  const goldParts: THREE.BufferGeometry[] = [];
  const hoops = buildHoops(scene, goldParts);
  const stands = buildStands(scene, stoneParts, trimEntries, clothEntries);
  const towers = buildTowers(scene, stoneParts, trimEntries, clothEntries, goldParts);
  const vista = buildVista(scene, SUN_DIR);
  const castle = buildCastle(scene, SUN_DIR);
  const crowd = buildCrowd();
  crowd.mesh.castShadow = false;
  crowd.mesh.receiveShadow = false;
  // Pass 5: crowd instances bake into the cloth mesh below (not
  // added to the scene); crowd.update still drives excitement.
  const dragon = buildDragon(scene, SUN_DIR, towers.flameMat, towers.flamePuff);
  buildSunbeams(scene, towers.flameMat);

  // Pass 5 merged static draws: stone (plinth+facade+tower boxes),
  // trim (stands+towers+lanterns), cloth (banners+drapes+pennants),
  // gold (hoops+bronze+finials) — 4 draws replacing 11.
  const stoneMat = new THREE.MeshLambertMaterial({
    ...lambertMaps(pbrMaps('stone', 3)),
    vertexColors: true,
  });
  stoneMat.color = new THREE.Color(1.12, 1.12, 1.12);
  const stoneMesh = new THREE.Mesh(mergeGeometries(stoneParts), stoneMat);
  stoneMesh.frustumCulled = false;
  stoneMesh.name = 'StadiumStone';
  scene.add(stoneMesh);
  // Castle stone shares this Lambert program/texture: bake its
  // geometry in too (2.6% tint-scale diff vs castle's 1.15 is nil).
  stoneMesh.geometry = mergeGeometries([
    stoneMesh.geometry as THREE.BufferGeometry,
    castle.stone.geometry as THREE.BufferGeometry,
  ]);
  castle.group.remove(castle.stone);
  castle.stone = stoneMesh;

  const trimMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  trimMat.color = new THREE.Color(1.18, 1.18, 1.18);
  const trimMesh = new THREE.Mesh(bakeTrimGeometry(trimEntries), trimMat);
  trimMesh.frustumCulled = false;
  trimMesh.name = 'StadiumTrim';
  scene.add(trimMesh);

  // Castle lit windows bake into the same trim draw with a boosted
  // vertex colour (Lambert-lit ≈ the old unlit amber at 180 m).
  {
    const winGeo = castle.windows.geometry as THREE.BufferGeometry;
    setConstantColor(winGeo, new THREE.Color(0xffbe62).multiplyScalar(2.2));
    trimMesh.geometry = mergeGeometries([trimMesh.geometry, winGeo]);
    castle.group.remove(castle.windows);
    castle.windows = trimMesh;
  }

  const clothMesh = new THREE.Mesh(
    mergeClothCrowd(
      bakeClothGeometry(clothEntries),
      bakeCrowdParts(crowd.mesh, crowd.count),
    ),
    makeClothMaterial(houseAtlasTexture(), crowd.excitementUniform),
  );
  clothMesh.frustumCulled = false;
  clothMesh.name = 'HouseCloth';
  scene.add(clothMesh);

  const goldMesh = new THREE.Mesh(mergeGeometries(goldParts), makeGoldMaterial());
  goldMesh.frustumCulled = false;
  goldMesh.name = 'HoopsGold';
  hoops.add(goldMesh);

  // Tower slate roofs bake into the castle roof mesh (shared slate
  // Lambert; tower tint folded into vertex colours via ROOF_TINT).
  if (towers.roofsParts.length > 0) {
    const mergedRoofs = new THREE.Mesh(
      mergeGeometries([castle.roofs.geometry as THREE.BufferGeometry, ...towers.roofsParts]),
      castle.roofs.material as THREE.Material,
    );
    mergedRoofs.frustumCulled = false;
    castle.group.remove(castle.roofs);
    castle.group.add(mergedRoofs);
    castle.roofs = mergedRoofs;
  }

  // Carmack hygiene: freeze every static subtree's matrix updates.
  freezeStaticTree(field);
  freezeStaticTree(hoops);
  freezeStaticTree(stands.blocks);
  freezeStaticTree(stoneMesh);
  freezeStaticTree(trimMesh);
  freezeStaticTree(clothMesh);
  freezeStaticTree(towers.flames);
  freezeStaticTree(vista.terrain.mesh);
  freezeStaticTree(vista.terrain.water);
  freezeStaticTree(vista.cyclorama);
  freezeStaticTree(vista.canopy);
  freezeStaticTree(vista.trees);
  freezeStaticTree(castle.group);
  return {
    field, hoops, stands, towers: { flames: towers.flames }, vista, castle, crowd, dragon,
    update(time: number) {
      for (let i = 0; i < timeUniforms.length; i++) timeUniforms[i]!.value = time;
      crowd.update(time);
      dragon.update(time);
      vista.update(time);
    },
  };
}
