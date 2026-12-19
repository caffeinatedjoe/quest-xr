// crowd.ts — instanced low-poly spectators on the stand benches.
// One InstancedMesh (1 draw), GPU vertex sway/cheer driven by uTime +
// uExcitement. instanceColor carries mixed house robes. No CPU
// per-spectator updates, no alphaTest, no shadow maps.

import * as THREE from '@iwsdk/core';
import type { InstancedMesh } from '@iwsdk/core';
import { HOUSES, houseIndexForPosition } from './houses.js';

// Must match `buildStands` in pitch.ts (oval bowl, 4-tier benches).
// House colours/quadrants come from houses.ts (single source of truth).
const PITCH_LENGTH = 120;
const PITCH_WIDTH = 45;
const STAND_SEGMENTS = 44;
const STAND_TIERS = 4;

// Packed sold-out density (Pass 3): 10 shoulder-to-shoulder figures
// per 7.7 m bench (was 7 sparse pins). Funded by the cheaper 9-tri
// hooded-cone figure below — total crowd tris stay near Pass 2.
export const SPECTATORS_PER_BENCH = 8;
export const EXCITEMENT_DECAY_SEC = 3;

export type CrowdVisual = {
  mesh: InstancedMesh;
  count: number;
  excitementUniform: { value: number };
  setExcitement: (v: number) => void;
  update: (time: number) => void;
};

function hash01(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0;
  for (const p of parts) total += (p.attributes.position as THREE.BufferAttribute).count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let off = 0;
  for (const p of parts) {
    const n = (p.attributes.position as THREE.BufferAttribute).count;
    pos.set((p.attributes.position as THREE.BufferAttribute).array as Float32Array, off * 3);
    const na = p.attributes.normal as THREE.BufferAttribute | undefined;
    if (na) nor.set(na.array as Float32Array, off * 3);
    const c = p.attributes.color as THREE.BufferAttribute | undefined;
    if (c) col.set(c.array as Float32Array, off * 3);
    off += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

function tintGeo(geo: THREE.BufferGeometry, shade: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (!g.attributes.normal) g.computeVertexNormals();
  const pos = g.attributes.position as THREE.BufferAttribute;
  const n = pos.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const y = pos.getY(i);
    const ao = (0.72 + 0.28 * Math.max(0, Math.min(1, y / 0.85))) * shade;
    col[i * 3] = ao;
    col[i * 3 + 1] = ao;
    col[i * 3 + 2] = ao;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// Seated hooded spectator (Pass 3): open 5-sided cone robe (5 tris —
// the apex reads as the hood point) + small tetra head at the apex
// front. 9 triangles total vs Pass 2's 16, funding the denser pack.
// tintGeo shades hem→apex; the GPU shader bobs upper verts (hood).
function spectatorGeometry(): THREE.BufferGeometry {
  // Pass 5: hand-built 4-sided apex fan (4 tris) replaces the
  // 5-sided ConeGeometry (10 tris incl. 5 apex degenerates counted
  // by renderer.info) — the 0.78 m hood reads identically at the
  // 30-90 m crowd distance. ~40% fewer crowd triangles.
  const fanPos: number[] = [0, 0.78, 0];
  const fanIdx: number[] = [];
  for (let k = 0; k < 4; k++) {
    const a2 = (k / 4) * Math.PI * 2 + Math.PI / 4;
    fanPos.push(Math.cos(a2) * 0.24, 0, Math.sin(a2) * 0.24);
  }
  for (let k = 0; k < 4; k++) fanIdx.push(0, 1 + ((k + 1) % 4), 1 + k);
  const robe = new THREE.BufferGeometry();
  robe.setAttribute('position', new THREE.BufferAttribute(new Float32Array(fanPos), 3));
  robe.setIndex(fanIdx);
  robe.computeVertexNormals();
  const head = new THREE.TetrahedronGeometry(0.12);
  head.rotateX(0.5);
  head.translate(0, 0.72, 0.055);
  return mergeParts([
    tintGeo(robe, 0.95),
    tintGeo(head, 1.18),
  ]);
}

function lerpHex(a: number, b: number, t: number, out: THREE.Color): THREE.Color {
  out.setHex(a);
  const br = ((b >> 16) & 255) / 255;
  const bg = ((b >> 8) & 255) / 255;
  const bb = (b & 255) / 255;
  out.r += (br - out.r) * t;
  out.g += (bg - out.g) * t;
  out.b += (bb - out.b) * t;
  return out;
}

function makeCrowdMaterial(
  uTime: { value: number },
  uExcitement: { value: number },
): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({
    vertexColors: true,
  });
  mat.color = new THREE.Color(1.1, 1.1, 1.1);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms['uTime'] = uTime;
    shader.uniforms['uExcitement'] = uExcitement;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uTime;\nuniform float uExcitement;',
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          '{',
          '  vec3 ipos = instanceMatrix[3].xyz;',
          '  float phase = fract(sin(dot(ipos.xz, vec2(12.9898, 78.233))) * 43758.5453) * 6.28318;',
          '  float idle = sin(uTime * 1.18 + phase);',
          '  float bob = sin(uTime * 2.15 + phase * 1.37);',
          '  transformed.x += idle * 0.028 * transformed.y;',
          '  transformed.z += cos(uTime * 0.92 + phase) * 0.016 * transformed.y;',
          '  transformed.y += bob * 0.018;',
          '  float ang = atan(ipos.z, ipos.x);',
          '  float wave = sin(uTime * 5.2 - ang * 6.0 + phase);',
          '  float cheer = uExcitement * max(0.0, wave) * 0.22;',
          '  transformed.y += cheer;',
          '  if (transformed.y > 0.52) {',
          '    float arm = sin(uTime * 3.55 + phase * 1.7);',
          '    transformed.y += arm * (0.022 + uExcitement * 0.10);',
          '    transformed.x += arm * sign(transformed.x + 1e-4) * (0.012 + uExcitement * 0.07);',
          '  }',
          '}',
        ].join('\n'),
      );
  };
  mat.customProgramCacheKey = () => 'quest-crowd-v2';
  return mat;
}

export function buildCrowd(): CrowdVisual {
  const geo = spectatorGeometry();
  const uTime = { value: 0 };
  const uExcitement = { value: 0 };
  const mat = makeCrowdMaterial(uTime, uExcitement);
  const maxCount = STAND_SEGMENTS * STAND_TIERS * SPECTATORS_PER_BENCH;
  const mesh = new THREE.InstancedMesh(geo, mat, maxCount);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.name = 'Crowd';

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const e = new THREE.Euler();
  const col = new THREE.Color();
  const dark = 0x16110e;
  let n = 0;

  for (let i = 0; i < STAND_SEGMENTS; i++) {
    const a = (i / STAND_SEGMENTS) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const yaw = Math.atan2(-(PITCH_WIDTH / 2) * ca, -(PITCH_LENGTH / 2) * sa);
    const tx = -sa;
    const tz = ca;
    // Quadrant house of this segment's bench centre (Pass 3) — the
    // whole segment's crowd wears one House, matching its banners,
    // trim band and towers.
    const pair = HOUSES[houseIndexForPosition(ca * (PITCH_LENGTH / 2), sa * (PITCH_WIDTH / 2))]!;
    for (let t = 0; t < STAND_TIERS; t++) {
      const f = 1.16 + t * 0.055;
      const cx = ca * (PITCH_LENGTH / 2) * f;
      const cz = sa * ((PITCH_WIDTH / 2) * f + t * 1.1);
      const cy = 0.8 + t * 1.5;
      const hl = Math.hypot(cx, cz) || 1;
      const ix = -cx / hl;
      const iz = -cz / hl;
      const seatX = cx + ix * 0.85;
      const seatY = cy + 0.75 + 0.08;
      const seatZ = cz + iz * 0.85;
      const gate = i % 6 === 0 && t === 0;
      for (let sIdx = 0; sIdx < SPECTATORS_PER_BENCH; sIdx++) {
        if (gate && sIdx >= 2 && sIdx <= 4) continue;
        const k = i * 64 + t * 8 + sIdx;
        const along = (sIdx - (SPECTATORS_PER_BENCH - 1) * 0.5) * (7.7 / SPECTATORS_PER_BENCH);
        const jx = (hash01(k) - 0.5) * 0.22;
        const jz = (hash01(k + 19) - 0.5) * 0.08;
        p.set(
          seatX + tx * (along + jx) + ix * jz,
          seatY,
          seatZ + tz * (along + jx) + iz * jz,
        );
        const face = Math.atan2(ix, iz) + (hash01(k + 3) - 0.5) * 0.18;
        e.set(0, face, 0);
        q.setFromEuler(e);
        const sc = 0.90 + hash01(k + 7) * 0.22;
        s.set(sc, sc, sc);
        m.compose(p, q, s);
        mesh.setMatrixAt(n, m);
        // Strong quadrant colour (Pass 3): only a whisper of shade
        // variation toward dark, so packed tiers read as solid House
        // blocks; ~14% wear the secondary (scarf/robe accent).
        const robeMix = 0.08 + hash01(k + 11) * 0.30;
        const accent = hash01(k + 23);
        if (accent > 0.86) lerpHex(pair.secondary, dark, 0.15, col);
        else lerpHex(pair.primary, dark, robeMix, col);
        mesh.setColorAt(n, col);
        n++;
      }
    }
  }

  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

  return {
    mesh,
    count: n,
    excitementUniform: uExcitement,
    setExcitement(v: number) {
      uExcitement.value = v < 0 ? 0 : v > 1 ? 1 : v;
    },
    update(time: number) {
      uTime.value = time;
    },
  };
}
