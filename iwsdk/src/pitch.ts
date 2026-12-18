// pitch.ts — the Quidditch pitch, film look (procedural, no film assets):
// striped grass oval, tiered wooden stands with timber framing, eaves,
// house trim bands, grand entry arches, railings, support posts and
// hanging house-colour banners, GPU-swaying house-colour crowd on the
// bench rows, a distant Highlands dragon circling the castle cliffs,
// four TALL corner towers with corbels,
// stepped roofs, gold spires, GPU pennants and long drapes, golden
// hoops on very tall poles, a golden-hour sky dome (warm horizon, sun
// disc, drifting procedural clouds) and a layered Highland vista
// (sculpted mountain ring, foothills, instanced pine belts).
// Everything repeated is InstancedMesh. Quest 2: no post process, no
// shadow maps, no extra per-frame passes.

import * as THREE from '@iwsdk/core';
import type { Scene, Group, Mesh, InstancedMesh } from '@iwsdk/core';
import { buildVista } from './vista.js';
import { pbrMaps, assetUrl } from './textures.js';
import type { VistaVisual } from './vista.js';
import { buildCastle } from './castle.js';
import type { CastleVisual } from './castle.js';
import { buildCrowd } from './crowd.js';
import type { CrowdVisual } from './crowd.js';
import { buildDragon } from './dragon.js';
import type { DragonVisual } from './dragon.js';

export const PITCH_LENGTH = 120; // long axis (x), metres
export const PITCH_WIDTH = 45; // short axis (z), metres
export const HOOP_HEIGHTS = [12, 16, 20];
export const HOOP_DIAMETER = 3.4;
export const HOOP_X = 52; // hoops sit just inside each end of the oval
export const HOOP_Z = [-4.5, 0, 4.5];
export const STAND_SEGMENTS = 44;
export const STAND_TIERS = 4;
export const HOUSE_PAIRS: [number, number][] = [
  [0xa31621, 0xd9a514], // scarlet / gold
  [0x1e6b3a, 0xc0c6cc], // green / silver
  [0x1f4e9e, 0xb08d57], // blue / bronze
  [0xe3b505, 0x222222], // yellow / black
];

// Golden-hour sun: ~16° elevation, front-right of the default -Z view
// so the disc and Mie glow are visible on spawn. Shared with the
// DirectionalLight and (later) the baked PMREM hotspot.
export const SUN_DIR = new THREE.Vector3(0.62, 0.28, -0.73).normalize();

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

// Real CC0 HDRI (Poly Haven kloppenheim_06): background + PMREM env.
// Rotated so the photo's sun sits toward SUN_DIR. Falls back silently
// to the canvas bake above if the file cannot load.
async function applyHdriSky(scene: Scene, renderer: THREE.WebGLRenderer): Promise<void> {
  try {
    const tex = await new THREE.TextureLoader().loadAsync(assetUrl('assets/sky-golden-hour_2048x1024.webp'));
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const rot = new THREE.Euler(0, -1.69, 0);
    scene.background = tex;
    scene.backgroundRotation = rot;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const rt = pmrem.fromEquirectangular(tex);
    scene.environment = rt.texture;
    scene.environmentRotation = rot;
    scene.environmentIntensity = 0.85;
    pmrem.dispose();
  } catch { /* keep canvas-baked gradient env */ }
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
  wear(96, cv.height / 2, 170, 120, 0.32);
  wear(cv.width - 96, cv.height / 2, 170, 120, 0.32);
  wear(cv.width / 2, cv.height / 2, 86, 52, 0.16);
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
  ctx.strokeStyle = 'rgba(255,255,248,0.94)';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(cv.width / 2, cv.height / 2, 96, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(cv.width / 2, 16);
  ctx.lineTo(cv.width / 2, cv.height - 16);
  ctx.stroke();
  ctx.strokeRect(22, 22, cv.width - 44, cv.height - 44);
  ctx.strokeRect(22, cv.height * 0.28, 150, cv.height * 0.44);
  ctx.strokeRect(cv.width - 172, cv.height * 0.28, 150, cv.height * 0.44);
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

// Opaque grayscale folds (near-white so instance colour shows). Silhouette
// is real geometry — no alphaTest/discard, so MSAA edges and early-Z stay clean.
function makeFabricTexture(w: number, h: number): THREE.CanvasTexture {
  const [cv, ctx] = canvas(w, h);
  ctx.fillStyle = '#f2f2f2';
  ctx.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 28) {
    const g = ctx.createLinearGradient(x, 0, x + 28, 0);
    g.addColorStop(0, 'rgba(0,0,0,0.32)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.24)');
    g.addColorStop(1, 'rgba(0,0,0,0.32)');
    ctx.fillStyle = g;
    ctx.fillRect(x, 0, 28, h);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(0, 0, w, 12);
  ctx.fillRect(0, h - 18, w, 18);
  return toTexture(cv);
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

function makeClothMaterial(map: THREE.CanvasTexture, waveAmp: number): THREE.MeshStandardMaterial {
  const uTime = { value: 0 };
  const uWaveAmp = { value: waveAmp };
  timeUniforms.push(uTime);
  const mat = new THREE.MeshStandardMaterial({
    map,
    roughness: 0.88,
    metalness: 0.04,
    side: THREE.DoubleSide,
    vertexColors: true,
    envMapIntensity: 0.25,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms['uTime'] = uTime;
    shader.uniforms['uWaveAmp'] = uWaveAmp;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uTime;\nuniform float uWaveAmp;',
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          '{',
          '  float flap = 1.0 - uv.y;',
          '  vec3 ipos = instanceMatrix[3].xyz;',
          '  float phase = ipos.x * 0.11 + ipos.z * 0.07;',
          '  float w1 = sin(uTime * 1.35 + phase + flap * 3.6 + uv.x * 1.7);',
          '  float w2 = sin(uTime * 0.82 + phase * 1.37 + uv.x * 4.0);',
          '  transformed.x += uWaveAmp * flap * (w1 * 0.85 + w2 * 0.35);',
          '  transformed.z += uWaveAmp * flap * sin(uTime * 1.05 + phase + flap * 2.4) * 0.55;',
          '}',
        ].join('\n'),
      );
  };
  mat.customProgramCacheKey = () => 'quest-cloth-v1-' + String(waveAmp);
  return mat;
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

function buildHoops(scene: Scene): Group {
  const group = new THREE.Group();
  const goldMat = new THREE.MeshStandardMaterial({
    ...pbrMaps('metal', 1, true),
    color: 0xf2cf6e, metalness: 1.0, roughness: 0.3,
    envMapIntensity: 1.7, emissive: 0x6b4d08, emissiveIntensity: 0.3,
  });
  const bronzeMat = new THREE.MeshStandardMaterial({
    color: 0xc9a24e, metalness: 0.9, roughness: 0.32,
    envMapIntensity: 1.3, emissive: 0x3a2800, emissiveIntensity: 0.22,
  });
  // Torus segments trimmed 32×10 → 24×8 (Pass 2 reclaim, still smooth
  // at XOR distances) to fund the fluted pedestals + base bands.
  const ringGeo = new THREE.TorusGeometry(HOOP_DIAMETER / 2, 0.24, 8, 24);
  const poleGeo = new THREE.CylinderGeometry(0.15, 0.26, 1, 12);
  const collarGeo = new THREE.TorusGeometry(0.3, 0.09, 6, 12);
  const baseGeo = makeFlutedBaseGeo();
  // Pass 2 draw-call trim: parts are baked into TWO merged meshes
  // (gold: rings + collars; bronze: poles + fluted bases) instead of
  // four InstancedMeshes. Identical triangles, −2 draw calls.
  const goldParts: THREE.BufferGeometry[] = [];
  const bronzeParts: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const place = (
    parts: THREE.BufferGeometry[], geo: THREE.BufferGeometry,
    px: number, py: number, pz: number,
    rx: number, ry: number, rz: number,
    sx = 1, sy = 1, sz = 1,
  ) => {
    e.set(rx, ry, rz);
    q.setFromEuler(e);
    m.compose(new THREE.Vector3(px, py, pz), q, new THREE.Vector3(sx, sy, sz));
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.applyMatrix4(m);
    parts.push(g);
  };
  for (const endX of [-HOOP_X, HOOP_X]) {
    for (let i = 0; i < 3; i++) {
      const h = HOOP_HEIGHTS[i]!;
      const z = HOOP_Z[i]!;
      place(goldParts, ringGeo, endX, h, z, 0, Math.PI / 2, 0);
      const poleHeight = h - HOOP_DIAMETER / 2 + 0.3;
      const px = endX + (endX > 0 ? 0.45 : -0.45);
      place(bronzeParts, poleGeo, px, poleHeight / 2, z, 0, 0, 0, 1, poleHeight, 1);
      place(goldParts, collarGeo, px, poleHeight - 0.4, z, Math.PI / 2, 0, 0);
      // Ornate band crowning the fluted pedestal.
      place(goldParts, collarGeo, px, 1.04, z, Math.PI / 2, 0, 0, 1.5, 1.5, 1.5);
      place(bronzeParts, baseGeo, px, 0.55, z, 0, 0, 0);
    }
  }
  const mergeGeo = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
    let total = 0;
    for (const p of parts) total += (p.attributes.position as THREE.BufferAttribute).count;
    const posA = new Float32Array(total * 3);
    const norA = new Float32Array(total * 3);
    const uvA = new Float32Array(total * 2);
    let off = 0;
    for (const p of parts) {
      const n = (p.attributes.position as THREE.BufferAttribute).count;
      posA.set((p.attributes.position as THREE.BufferAttribute).array as Float32Array, off * 3);
      norA.set((p.attributes.normal as THREE.BufferAttribute).array as Float32Array, off * 3);
      uvA.set((p.attributes.uv as THREE.BufferAttribute).array as Float32Array, off * 2);
      off += n;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(posA, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(norA, 3));
    out.setAttribute('uv', new THREE.BufferAttribute(uvA, 2));
    return out;
  };
  group.add(new THREE.Mesh(mergeGeo(goldParts), goldMat));
  group.add(new THREE.Mesh(mergeGeo(bronzeParts), bronzeMat));
  scene.add(group);
  return group;
}

// Continuous exterior facade: a smooth stone ribbon wall following the
// top-tier ellipse behind the stands (outer face 2.75 m out from the
// top-tier centre curve, buried skirt to y=-1.2, coping line at the
// eaves). One draw call replaces the see-through ring of rear posts
// and diagonal braces, so the bowl reads as a solid monumental wall
// from outside. UVs are pre-scaled for the shared repeat-3 stone maps.
function buildFacadeGeometry(): THREE.BufferGeometry {
  const samples = 96;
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
function buildStands(scene: Scene): { blocks: InstancedMesh; banners: InstancedMesh } {
  const segments = STAND_SEGMENTS;
  const tiers = STAND_TIERS;
  const blockGeo = new THREE.BoxGeometry(10.4, 1.5, 2.3);
  bakeVertexAO(blockGeo, 'box');
  const blockMat = new THREE.MeshStandardMaterial({
    // Warm oak tint deepens the wood albedo (Pass 1 read pale grey);
    // combined with the stronger baked tier AO this keeps contrast.
    ...pbrMaps('wood', 2), color: 0xd3af83, roughness: 1, vertexColors: true, envMapIntensity: 0.2,
  });
  const blocks = new THREE.InstancedMesh(blockGeo, blockMat, segments * tiers);
  // benches/posts/rails + rear timber/braces/eaves/bands + 8 entry arches.
  const trimCount = segments * tiers * 4 + segments * 20 + 320;
  const trimGeo = new THREE.BoxGeometry(1, 1, 1);
  bakeVertexAO(trimGeo, 'box');
  const trim = new THREE.InstancedMesh(
    trimGeo,
    new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 0.85, metalness: 0.15, vertexColors: true,
    }),
    trimCount,
  );
  const bannerCount = segments * 2;
  // Flag segments trimmed 8×10 → 6×8 (Pass 2 reclaim): the GPU wave
  // still has interior verts to bend, far cheaper per banner.
  // Pass 2 draw-call trim: the small waving crowd flags share THIS
  // instanced mesh (same cloth material/geometry, scaled 0.55×0.35
  // per instance) instead of owning a second draw — instances live
  // at [bannerCount, bannerCount + segments*2).
  const bannerFabric = makeFabricTexture(256, 384);
  const banners = new THREE.InstancedMesh(
    makeFlagGeometry(2.7, 4.3, 6, 8, 'notch'),
    makeClothMaterial(bannerFabric, 0.14),
    bannerCount + segments * 2,
  );
  // Continuous heavy stone foundation plinth under the whole bowl.
  const plinth = new THREE.InstancedMesh(
    new THREE.BoxGeometry(10.6, 1.7, 3.4),
    new THREE.MeshStandardMaterial({ ...pbrMaps('stone', 3), roughness: 1, envMapIntensity: 0.18 }),
    segments,
  );
  // Warm hanging lanterns along the eaves walkway (basic material,
  // instanced — no extra lights, no shadow cost). Enlarged + brighter
  // in Pass 2 so the rim glows warm against the dusk stands.
  const lanterns = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.3, 0.44, 0.3),
    new THREE.MeshBasicMaterial({ color: 0xffd9a0, fog: true }),
    segments * 2,
  );
  // (House trim bands ride the shared trim instanced mesh as thin
  // boxes — see banner loop. Pass 2 draw-call trim.)
  // Solid stone exterior wall behind the stands (see builder above).
  const facade = new THREE.Mesh(
    buildFacadeGeometry(),
    new THREE.MeshStandardMaterial({
      ...pbrMaps('stone', 3), color: 0xb2a695, roughness: 1, vertexColors: true, envMapIntensity: 0.18,
    }),
  );
  facade.castShadow = false;
  facade.receiveShadow = false;
  facade.frustumCulled = false;
  scene.add(facade);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const col = new THREE.Color();
  let bi = 0;
  let ti = 0;
  let ni = 0;
  let fi = 0;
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
    trim.setMatrixAt(ti, m);
    trim.setColorAt(ti, col.setHex(hex));
    ti++;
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
      blocks.setMatrixAt(bi++, m);
      if (t === 0) {
        q.setFromEuler(new THREE.Euler(0, yaw, 0));
        p.set(ca * (PITCH_LENGTH / 2) * 1.13, 0.32, sa * ((PITCH_WIDTH / 2) * 1.13 + 0.4));
        s.set(1, 1, 1);
        m.compose(p, q, s);
        plinth.setMatrixAt(i, m);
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
    for (const off of [-3.2, 0, 3.2]) {
      putTrim(cxTop + ixTop * 1.25 + tx * off, railY + 0.31, czTop + izTop * 1.25 + tz * off, yaw, 0.09, 0.64, 0.09, 0x3a3227);
    }
    // Rear timber posts, diagonal cross-bracing, overhanging eaves, and
    // a house-colour trim band around the outer bowl.
    const pairBand = HOUSE_PAIRS[i % 4]!;
    // Rear posts only (Pass 2 reclaim): the diagonal braces sat in
    // the hidden gap between the stands and the solid facade — never
    // visible from pitch or outside — so they were pure cost.
    for (const sideSign of [-1, 1] as const) {
      putTrim(
        cxTop - ixTop * 1.42 + tx * 3.15 * sideSign, 3.55, czTop - izTop * 1.42 + tz * 3.15 * sideSign,
        yaw, 0.28, 7.1, 0.28, 0x4a3018,
      );
    }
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
      yaw, 7.5, 0.26, 0.18, pairBand[0],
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
      const mainIdx = (i + (b === 0 ? 0 : 2)) % 4;
      const pair = HOUSE_PAIRS[mainIdx]!;
      q.setFromEuler(new THREE.Euler(0, byaw, 0));
      p.set(mx, my, mz);
      s.set(1.0, bannerH / 4.3, 1);
      m.compose(p, q, s);
      banners.setMatrixAt(ni, m);
      banners.setColorAt(ni, col.setHex(pair[0]));
      // Secondary-colour band near the top of the banner — a thin
      // box in the shared trim instanced mesh (visible both sides).
      putTrim(mx, bannerTopY - 0.55, mz, byaw, 2.7, 0.75, 0.06, pair[1]);
      ni++;
    }
    // Crowd flags: between the tall banners, hanging in a plane
    // 0.35 m closer to the pitch so layered cloth never clips.
    // Instances share the banners mesh (scaled banner geometry).
    for (let b = 0; b < 2; b++) {
      const off = b === 0 ? -3.3 : 3.3;
      const mx = cxTop + ixTop * 2.3 + tx * off;
      const mz = czTop + izTop * 2.3 + tz * off;
      const byaw = Math.atan2(-mx, -mz);
      q.setFromEuler(new THREE.Euler(0, byaw, 0));
      p.set(mx, bannerTopY - 0.8, mz);
      s.set(1.5 / 2.7, 1.5 / 4.3, 1);
      m.compose(p, q, s);
      banners.setMatrixAt(bannerCount + fi, m);
      const pair = HOUSE_PAIRS[(i + b) % 4]!;
      banners.setColorAt(bannerCount + fi, col.setHex(b === 0 ? pair[0] : pair[1]));
      fi++;
    }
    for (const sideSign of [-1, 1] as const) {
      p.set(cxTop + ixTop * 1.55 + tx * 3.4 * sideSign, railY + 0.72, czTop + izTop * 1.55 + tz * 3.4 * sideSign);
      q.setFromEuler(new THREE.Euler(0, yaw, 0));
      s.set(1, 1, 1);
      m.compose(p, q, s);
      lanterns.setMatrixAt(i * 2 + (sideSign > 0 ? 1 : 0), m);
    }
  }
  blocks.count = bi;
  trim.count = ti;
  banners.count = ni + fi;
  for (const im of [blocks, trim, banners, plinth, lanterns]) {
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    scene.add(im);
  }
  return { blocks, banners };
}

// Four TALL corner towers (~40 m to the spire, stands top out ~7 m),
// Pass 2 medieval rework: corbelled flared stone bases buried below
// terrain, dark timber-framed shafts (bands + corner battens in one
// instanced trim draw), arched balcony openings with stone dressings
// and flickering fire braziers, dormer spirelets, stepped slate roofs,
// gold finials with crossbars flying long swallowtail pennants, and
// NARROW house drapes so the masonry shows (Pass 1 drapes wrapped the
// whole shaft like fabric). No new draws beyond trim + flames.
function buildTowers(scene: Scene): { boxes: InstancedMesh; drapes: InstancedMesh } {
  const geo = new THREE.BoxGeometry(4.6, 1, 4.6);
  const mat = new THREE.MeshStandardMaterial({ ...pbrMaps('stone', 3), color: 0xcbb693, roughness: 1, envMapIntensity: 0.35 });
  const corners: [number, number][] = [
    [66, 28], [-66, 28], [66, -28], [-66, -28],
  ];
  const levels = 11;
  const levelH = 2.4;
  // Stone boxes per tower: buried base flare + levels + platform +
  // 4 parapets + 4 corner posts (corbels/buttresses/cornice moved to
  // the timber trim instanced mesh below).
  const perTower = 1 + levels + 1 + 4 + 4;
  const boxes = new THREE.InstancedMesh(geo, mat, corners.length * perTower);
  const roofGeo = new THREE.ConeGeometry(3.9, 2.6, 16);
  const roofMat = new THREE.MeshStandardMaterial({ ...pbrMaps('slate', 3), color: 0xaab4c2, roughness: 1, envMapIntensity: 0.4 });
  const roofs = new THREE.InstancedMesh(roofGeo, roofMat, corners.length * 7);
  // Timber/stone trim: unit box + per-instance colour (1 draw).
  const trim = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0.08, envMapIntensity: 0.2 }),
    corners.length * 96,
  );
  const finialMat = new THREE.MeshStandardMaterial({
    ...pbrMaps('metal', 1, true),
    color: 0xecc25e, metalness: 1.0, roughness: 0.32,
    envMapIntensity: 1.6, emissive: 0x2a1d00, emissiveIntensity: 0.25,
  });
  const finials = new THREE.InstancedMesh(new THREE.ConeGeometry(0.28, 4.8, 10), finialMat, corners.length);
  const towerFabric = makeFabricTexture(256, 512);
  const towerCloth = makeClothMaterial(towerFabric, 0.26);
  // Narrow drapes (1.7 m wide vs 4.9 m before): a house banner stripe
  // down the shaft, masonry visible on both sides.
  const drapes = new THREE.InstancedMesh(
    makeFlagGeometry(1.7, 15, 5, 10, 'point'),
    towerCloth,
    corners.length * 2,
  );
  // Long swallowtail pennants hanging from the finial crossbars.
  const pennants = new THREE.InstancedMesh(
    makeFlagGeometry(1.3, 3.2, 5, 8, 'notch'),
    towerCloth,
    corners.length * 4,
  );
  // Brazier flames: additive flickering cones (1 draw, GPU flicker
  // from instance position hash — no CPU loop, no alphaTest).
  const flameTime = { value: 0 };
  timeUniforms.push(flameTime);
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0xffa845, transparent: true, opacity: 0.9,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: true,
  });
  flameMat.onBeforeCompile = (shader) => {
    shader.uniforms['uTime'] = flameTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace('#include <begin_vertex>', [
        '#include <begin_vertex>',
        '{',
        '  vec3 ipos = instanceMatrix[3].xyz;',
        '  float ph = fract(sin(dot(ipos.xz, vec2(12.9898, 78.233))) * 43758.5453) * 6.28318;',
        '  float fl = sin(uTime * 11.0 + ph) * 0.5 + sin(uTime * 23.0 + ph * 1.7) * 0.3;',
        '  transformed.y *= 1.0 + fl * 0.22;',
        '  transformed.x += sin(uTime * 9.0 + ph) * 0.035;',
        '  transformed.z += cos(uTime * 7.3 + ph) * 0.035;',
        '}',
      ].join('\n'));
  };
  flameMat.customProgramCacheKey = () => 'quest-flame-v1';
  const flames = new THREE.InstancedMesh(
    new THREE.ConeGeometry(0.24, 0.78, 8, 1, true),
    flameMat,
    corners.length * 4,
  );
  flames.renderOrder = 6;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const col = new THREE.Color();
  const topY = levels * levelH; // 26.4
  let idx = 0;
  let di = 0;
  let pi = 0;
  let ri = 0;
  let ti = 0;
  let fli = 0;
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
    trim.setMatrixAt(ti, m);
    trim.setColorAt(ti, col.setHex(hex));
    ti++;
  };
  const TIMBER = 0x45301b;
  const TIMBER_DARK = 0x332412;
  const STONE_DRESS = 0x8a7358;
  const IRON = 0x2b251f;
  corners.forEach(([cx, cz], ci) => {
    // Corbelled flared base: wide stone foot buried 1.1 m below
    // terrain (apron −0.45) so the tower can never float.
    m.makeScale(1.4, 2.8, 1.4);
    m.setPosition(cx, 0.3, cz);
    boxes.setMatrixAt(idx++, m);
    for (let lvl = 0; lvl < levels; lvl++) {
      // Flared tapered stone base over the first levels.
      const w = lvl < 3 ? 1.24 - lvl * 0.09 : 1.06 - (lvl - 2) * 0.045;
      m.makeScale(w, levelH, w);
      m.setPosition(cx, levelH / 2 + lvl * levelH, cz);
      boxes.setMatrixAt(idx++, m);
      // Timber corner battens following the level taper (the
      // half-timbered medieval frame against the stone shaft).
      const halfW = 2.3 * w;
      const cyL = levelH / 2 + lvl * levelH;
      for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as [number, number][]) {
        putTrim(cx + ox * (halfW + 0.02), cyL, cz + oz * (halfW + 0.02), 0, 0.34, levelH + 0.06, 0.34, TIMBER);
      }
      // Horizontal timber band slab capping the level (protrudes
      // 0.12 m all round — reads as a framed floor band).
      putTrim(cx, cyL + levelH / 2 - 0.16, cz, 0, 4.6 * w + 0.24, 0.3, 4.6 * w + 0.24, lvl % 2 ? TIMBER : TIMBER_DARK);
    }
    // Spectator platform.
    m.makeScale(1.45, 1.0, 1.45);
    m.setPosition(cx, topY + 0.5, cz);
    boxes.setMatrixAt(idx++, m);
    // Parapets (4 thin boxes around the platform edge).
    const half = 3.2;
    const py = topY + 1.45;
    const par: [number, number, number, number][] = [
      [0, -half, 6.7, 0.3], [0, half, 6.7, 0.3], [-half, 0, 0.3, 6.7], [half, 0, 0.3, 6.7],
    ];
    for (const [ox, oz, sx, sz] of par) {
      m.makeScale(sx / 4.6, 0.9, sz / 4.6);
      m.setPosition(cx + ox, py, cz + oz);
      boxes.setMatrixAt(idx++, m);
    }
    // Corner posts up to the roof.
    for (const [ox, oz] of [[-2.7, -2.7], [2.7, -2.7], [-2.7, 2.7], [2.7, 2.7]] as [number, number][]) {
      m.makeScale(0.35 / 4.6, 2.8, 0.35 / 4.6);
      m.setPosition(cx + ox, topY + 1.0 + 1.4, cz + oz);
      boxes.setMatrixAt(idx++, m);
    }
    // Angled stone corbels under the platform (corners + edge mids):
    // box tilted 0.55 rad so its top leans out to carry the gallery.
    for (const [ox, oz] of [[-2.3, -2.3], [2.3, -2.3], [-2.3, 2.3], [2.3, 2.3], [0, -2.5], [0, 2.5], [-2.5, 0], [2.5, 0]] as [number, number][]) {
      const yawC = Math.atan2(ox, oz);
      putTrim(cx + ox, topY - 0.75, cz + oz, yawC, 0.55, 1.9, 0.55, STONE_DRESS, 0.55);
    }
    // Stepped buttress feet at the four base corners.
    for (const [ox, oz] of [[-3.0, -3.0], [3.0, -3.0], [-3.0, 3.0], [3.0, 3.0]] as [number, number][]) {
      putTrim(cx + ox, 0.9, cz + oz, 0, 1.15, 3.4, 1.15, STONE_DRESS);
    }
    // Arched balcony openings on all four platform faces: dark
    // recess panel + stone lintel/jamb dressings (trim, 1 draw).
    const faces: [number, number][] = [[0, 1], [0, -1], [1, 0], [-1, 0]];
    for (const [fx, fz] of faces) {
      const yawF = Math.atan2(fx, fz);
      const txF = fz;
      const tzF = -fx;
      putTrim(cx + fx * 3.4, topY + 0.5, cz + fz * 3.4, yawF, 3.6, 0.85, 0.16, 0x201912);
      putTrim(cx + fx * 3.42, topY + 1.08, cz + fz * 3.42, yawF, 4.0, 0.35, 0.26, STONE_DRESS);
      for (const sgn of [-1, 1] as const) {
        putTrim(
          cx + fx * 3.42 + txF * 1.9 * sgn, topY + 0.5, cz + fz * 3.42 + tzF * 1.9 * sgn,
          yawF, 0.35, 0.95, 0.26, STONE_DRESS,
        );
      }
    }
    // Fire braziers on the parapet corners: iron bowl + flickering
    // additive flame cone (flames instanced mesh below).
    for (const [ox, oz] of [[-3.2, -3.2], [3.2, -3.2], [-3.2, 3.2], [3.2, 3.2]] as [number, number][]) {
      putTrim(cx + ox, topY + 2.12, cz + oz, 0, 0.58, 0.34, 0.58, IRON);
      m.makeScale(1, 1, 1);
      m.setPosition(cx + ox, topY + 2.62, cz + oz);
      flames.setMatrixAt(fli++, m);
    }
    // Finial crossbars (pennants hang from their ends below).
    putTrim(cx, topY + 7.2, cz, 0, 3.6, 0.14, 0.14, IRON);
    putTrim(cx, topY + 7.2, cz, 0, 0.14, 0.14, 3.6, IRON);
    // Stepped conical roofs + taller gold spire.
    const ident = new THREE.Vector3(1, 1, 1);
    m.makeScale(1, 1, 1);
    m.setPosition(cx, topY + 2.9, cz);
    roofs.setMatrixAt(ri++, m);
    m.makeScale(0.72, 0.88, 0.72);
    m.setPosition(cx, topY + 4.55, cz);
    roofs.setMatrixAt(ri++, m);
    m.makeScale(0.48, 0.72, 0.48);
    m.setPosition(cx, topY + 5.95, cz);
    roofs.setMatrixAt(ri++, m);
    // Dormer spirelets at the platform corners (scaled roof cones):
    // bases wrap the corner posts, tips crowd the main roof slopes.
    for (const [ox, oz] of [[-2.7, -2.7], [2.7, -2.7], [-2.7, 2.7], [2.7, 2.7]] as [number, number][]) {
      m.makeScale(0.3, 0.55, 0.3);
      m.setPosition(cx + ox, topY + 4.0, cz + oz);
      roofs.setMatrixAt(ri++, m);
    }
    m.makeScale(1, 1, 1);
    m.setPosition(cx, topY + 9.1, cz);
    finials.setMatrixAt(ci, m);
    // Narrow house drapes on the two sides facing the pitch — a
    // banner stripe over stone (was a full fabric wrap in Pass 1).
    const sx = cx > 0 ? -1 : 1;
    const sz = cz > 0 ? -1 : 1;
    const drapeY = 17.5;
    e.set(0, Math.atan2(sx, 0), 0);
    q.setFromEuler(e);
    m.compose(new THREE.Vector3(cx + sx * 2.72, drapeY, cz), q, ident);
    drapes.setMatrixAt(di, m);
    drapes.setColorAt(di, col.setHex(HOUSE_PAIRS[ci % 4]![0]));
    di++;
    e.set(0, Math.atan2(0, sz), 0);
    q.setFromEuler(e);
    m.compose(new THREE.Vector3(cx, drapeY, cz + sz * 2.72), q, ident);
    drapes.setMatrixAt(di, m);
    drapes.setColorAt(di, col.setHex(HOUSE_PAIRS[ci % 4]![0]));
    di++;
    // Long swallowtail pennants hanging from the finial crossbar
    // ends (real tapered geometry, GPU cloth wave, no alphaTest).
    const penY = topY + 5.55;
    const penEnds: [number, number, number, number][] = [
      [1.6, 0, 0, 0], [-1.6, 0, 0, 1], [0, 1.6, Math.PI / 2, 0], [0, -1.6, Math.PI / 2, 1],
    ];
    for (const [px2, pz2, yawP, alt] of penEnds) {
      e.set(0, yawP, 0);
      q.setFromEuler(e);
      m.compose(new THREE.Vector3(cx + px2, penY, cz + pz2), q, ident);
      pennants.setMatrixAt(pi, m);
      pennants.setColorAt(pi, col.setHex(HOUSE_PAIRS[ci % 4]![alt]!));
      pi++;
    }
  });
  boxes.count = idx;
  roofs.count = ri;
  drapes.count = di;
  pennants.count = pi;
  trim.count = ti;
  flames.count = fli;
  for (const im of [boxes, roofs, finials, drapes, pennants, trim, flames] as InstancedMesh[]) {
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    scene.add(im);
  }
  return { boxes, drapes };
}

export type PitchVisual = {
  field: Mesh;
  hoops: Group;
  stands: { blocks: InstancedMesh; banners: InstancedMesh };
  towers: { boxes: InstancedMesh; drapes: InstancedMesh };
  vista: VistaVisual;
  castle: CastleVisual;
  crowd: CrowdVisual;
  dragon: DragonVisual;
  update: (time: number) => void;
};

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

// Soft additive god-ray shafts slanting along the sun direction
// across the pitch and past the castle (1 draw). Each shaft is a
// quad aligned with −SUN_DIR; fragment fades soften both edges and
// both ends (uv-based, no alphaTest, depthWrite off) with a slow
// drift so the light feels alive. Rolls vary per shaft so some
// shafts always face the camera from any seat.
function buildSunbeams(scene: Scene): Mesh {
  const uTime = { value: 0 };
  timeUniforms.push(uTime);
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
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: {
      uTime,
      uColor: { value: new THREE.Color(0xffd9a0) },
    },
    vertexShader: [
      'varying vec2 vUv;',
      'varying float vDist;',
      'void main() {',
      '  vUv = uv;',
      '  vec4 wp = modelMatrix * vec4(position, 1.0);',
      '  vDist = distance(wp.xyz, cameraPosition);',
      '  gl_Position = projectionMatrix * viewMatrix * wp;',
      '}',
    ].join('\n'),
    fragmentShader: [
      'uniform float uTime;',
      'uniform vec3 uColor;',
      'varying vec2 vUv;',
      'varying float vDist;',
      'void main() {',
      '  float edge = pow(sin(vUv.x * 3.14159), 1.3);',
      '  float len = smoothstep(0.0, 0.30, vUv.y) * (0.35 + 0.65 * vUv.y);',
      '  float drift = 0.82 + 0.18 * sin(uTime * 0.27 + vUv.x * 9.0 + vUv.y * 5.0);',
      // Near fade: a shaft crossing the camera dissolves instead of
      // slicing the screen. Overall alpha kept whisper-soft (0.05):
      // Pass 1 at 0.16 read as white contrails in the emulator shot.
      '  float nearFade = smoothstep(7.0, 32.0, vDist);',
      '  float a = edge * len * drift * nearFade * 0.05;',
      '  gl_FragColor = vec4(uColor, a);',
      '}',
    ].join('\n'),
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 7;
  mesh.frustumCulled = false;
  mesh.name = 'Sunbeams';
  scene.add(mesh);
  return mesh;
}

export function buildPitch(scene: Scene, renderer: THREE.WebGLRenderer): PitchVisual {
  // Blue-slate dusk fog with a warm undertone: distant hills recede
  // into cool aerial perspective (heather/slate tones survive) instead
  // of washing out to flat beige. Near/far pushed out so the castle
  // and ridge ring keep their colour depth; the horizon skirt at
  // ~720 m is still fully fogged before its edge can show.
  scene.fog = new THREE.Fog(0x8d8fa0, 150, 720);
  scene.background = new THREE.Color(0x35425c);

  const hemi = new THREE.HemisphereLight(0x93a7cc, 0x4c5a3c, 0.72);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffc878, 1.45);
  sun.position.copy(SUN_DIR).multiplyScalar(120);
  sun.castShadow = false;
  scene.add(sun);

  bakeGoldenHourEnvironment(scene, renderer);
  void applyHdriSky(scene, renderer);

  const grassDetail = pbrMaps('grass', 18);
  const field = new THREE.Mesh(
    new THREE.CircleGeometry(1, 48),
    new THREE.MeshStandardMaterial({
      map: makeGrassTexture(),
      normalMap: grassDetail.normalMap,
      roughnessMap: grassDetail.roughnessMap,
      roughness: 1,
      envMapIntensity: 0.15,
    })
  );
  field.scale.set(PITCH_LENGTH / 2 + 3, PITCH_WIDTH / 2 + 2, 1);
  field.rotation.x = -Math.PI / 2;
  scene.add(field);

  const hoops = buildHoops(scene);
  const stands = buildStands(scene);
  const towers = buildTowers(scene);
  const vista = buildVista(scene, SUN_DIR);
  const castle = buildCastle(scene, SUN_DIR);
  const crowd = buildCrowd();
  crowd.mesh.castShadow = false;
  crowd.mesh.receiveShadow = false;
  scene.add(crowd.mesh);
  const dragon = buildDragon(scene, SUN_DIR);
  buildSunbeams(scene);
  return {
    field, hoops, stands, towers, vista, castle, crowd, dragon,
    update(time: number) {
      for (let i = 0; i < timeUniforms.length; i++) timeUniforms[i]!.value = time;
      crowd.update(time);
      dragon.update(time);
    },
  };
}
