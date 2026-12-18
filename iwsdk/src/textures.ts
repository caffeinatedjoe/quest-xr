// textures.ts — CC0 PBR image textures (Poly Haven, downscaled to 512px
// WebP) + golden-hour HDRI (kloppenheim_06, 2048x1024 WebP). Every URL
// resolves through BASE_URL so the build works locally and under the
// GitHub Pages subpath (/quest-xr/next/) with no 404s.

import * as THREE from '@iwsdk/core';
import type { Texture } from '@iwsdk/core';

export function assetUrl(rel: string): string {
  const base = import.meta.env.BASE_URL || './';
  return new URL(rel, new URL(base, window.location.href)).href;
}

const loader = new THREE.TextureLoader();
const cache = new Map<string, Texture>();

function tex(file: string, srgb: boolean, repeat: number): Texture {
  const key = `${file}|${srgb ? 1 : 0}|${repeat}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const t = loader.load(assetUrl(file));
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  cache.set(key, t);
  return t;
}

export type PbrMaps = {
  map?: Texture;
  normalMap?: Texture;
  roughnessMap?: Texture;
  metalnessMap?: Texture;
};

// name: 'grass' | 'wood' | 'stone' | 'slate' | 'metal' | 'leather'
// The shipped leather set has only normal + roughness files (no albedo
// in public/assets/), so its albedo is never requested — callers use the
// material base colour with the normal/roughness maps. `opts` lets a
// caller skip maps it does not consume instead of uploading them.
export function pbrMaps(
  name: string,
  repeat = 1,
  withMetal = false,
  opts: { albedo?: boolean; roughness?: boolean } = {},
): PbrMaps {
  const out: PbrMaps = {
    normalMap: tex(`assets/${name}_normal_512.webp`, false, repeat),
  };
  if (opts.albedo !== false && name !== 'leather') {
    out.map = tex(`assets/${name}_albedo_512.webp`, true, repeat);
  }
  if (opts.roughness !== false) {
    out.roughnessMap = tex(`assets/${name}_rough_512.webp`, false, repeat);
  }
  if (withMetal) {
    out.metalnessMap = tex(`assets/${name}_metal_512.webp`, false, repeat);
  }
  return out;
}

// Heraldic house-banner atlas: one 512×512 canvas holding the four
// Hogwarts House cloths in a 2×2 grid (256px cells). Cloth meshes pick
// their cell per instance with an `aHouse` instanced attribute (see
// makeClothMaterial in pitch.ts), so all four houses cost ONE texture
// upload and zero extra draws. Layout matches the shader offset
// `uv*0.5 + (mod(h,2)*0.5, floor(h/2)*0.5)` with flipY: houses 0,1 in
// the canvas bottom row, 2,3 in the top row.
let atlasCache: Texture | null = null;

export function houseAtlasTexture(): Texture {
  if (atlasCache) return atlasCache;
  const S = 512;
  const C = 256;
  const cv = document.createElement('canvas');
  cv.width = S;
  cv.height = S;
  const ctx = cv.getContext('2d')!;
  // [primary, secondary, pattern]
  const cells: [string, string, string][] = [
    ['#8B1A1A', '#D4A017', 'gryffindor'],
    ['#1A5C38', '#C8D0D8', 'slytherin'],
    ['#1B3A6B', '#B87333', 'ravenclaw'],
    ['#E0B020', '#1C1C1E', 'hufflepuff'],
  ];
  cells.forEach(([pri, sec, pat], h) => {
    const ox = (h % 2) * C;
    const oy = (1 - (Math.floor(h / 2) + 1) * 0.5) * S; // canvas row for v-offset
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox, oy, C, C);
    ctx.clip();
    ctx.fillStyle = pri;
    ctx.fillRect(ox, oy, C, C);
    if (pat === 'gryffindor') {
      // Bold gold centre stripe + pinstripes, gold chevron low.
      ctx.fillStyle = sec;
      ctx.fillRect(ox + C / 2 - 26, oy, 52, C);
      ctx.fillRect(ox + 30, oy, 7, C);
      ctx.fillRect(ox + C - 37, oy, 7, C);
      ctx.beginPath();
      ctx.moveTo(ox + 18, oy + C - 44);
      ctx.lineTo(ox + C / 2, oy + C - 86);
      ctx.lineTo(ox + C - 18, oy + C - 44);
      ctx.lineTo(ox + C - 18, oy + C - 24);
      ctx.lineTo(ox + C / 2, oy + C - 66);
      ctx.lineTo(ox + 18, oy + C - 24);
      ctx.closePath();
      ctx.fill();
    } else if (pat === 'slytherin') {
      // Silver diagonal bend stripes.
      ctx.strokeStyle = sec;
      ctx.lineWidth = 22;
      for (let k = -C; k < C * 2; k += 72) {
        ctx.beginPath();
        ctx.moveTo(ox + k, oy + C + 10);
        ctx.lineTo(ox + k + C, oy - 10);
        ctx.stroke();
      }
      ctx.fillStyle = sec;
      ctx.fillRect(ox, oy, C, 10);
    } else if (pat === 'ravenclaw') {
      // Bronze chevron bands (pointing up) + silver pinstripe.
      ctx.fillStyle = sec;
      for (const cy of [oy + 66, oy + 132, oy + 198]) {
        ctx.beginPath();
        ctx.moveTo(ox + 16, cy + 20);
        ctx.lineTo(ox + C / 2, cy - 20);
        ctx.lineTo(ox + C - 16, cy + 20);
        ctx.lineTo(ox + C - 16, cy + 38);
        ctx.lineTo(ox + C / 2, cy - 2);
        ctx.lineTo(ox + 16, cy + 38);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = '#C8D0D8';
      ctx.fillRect(ox, oy + C - 14, C, 5);
    } else {
      // Hufflepuff: charcoal centre band + quarter stripes.
      ctx.fillStyle = sec;
      ctx.fillRect(ox + C / 2 - 32, oy, 64, C);
      ctx.fillRect(ox + 28, oy, 12, C);
      ctx.fillRect(ox + C - 40, oy, 12, C);
    }
    // Heraldic trim border (gold/silver for light secondaries, pale
    // version of the secondary on the dark Hufflepuff stripe house).
    ctx.strokeStyle = h === 3 ? '#3a3a3e' : sec;
    ctx.lineWidth = 7;
    ctx.strokeRect(ox + 5, oy + 5, C - 10, C - 10);
    ctx.lineWidth = 2;
    ctx.strokeRect(ox + 14, oy + 14, C - 28, C - 28);
    // Woven cloth grain: fine warp/weft lines + fibre speckle.
    ctx.globalAlpha = 0.06;
    ctx.fillStyle = '#000000';
    for (let y = oy; y < oy + C; y += 3) ctx.fillRect(ox, y, C, 1);
    ctx.globalAlpha = 0.05;
    ctx.fillStyle = '#ffffff';
    for (let x = ox; x < ox + C; x += 3) ctx.fillRect(x, oy, 1, C);
    ctx.globalAlpha = 1;
    for (let i = 0; i < 700; i++) {
      ctx.fillStyle = Math.random() < 0.5 ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.08)';
      ctx.fillRect(ox + Math.random() * C, oy + Math.random() * C, 2, 1);
    }
    // Hem shading: dark pinned top band + free-edge falloff.
    const gTop = ctx.createLinearGradient(0, oy, 0, oy + 30);
    gTop.addColorStop(0, 'rgba(0,0,0,0.30)');
    gTop.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gTop;
    ctx.fillRect(ox, oy, C, 30);
    const gBot = ctx.createLinearGradient(0, oy + C - 44, 0, oy + C);
    gBot.addColorStop(0, 'rgba(0,0,0,0)');
    gBot.addColorStop(1, 'rgba(0,0,0,0.28)');
    ctx.fillStyle = gBot;
    ctx.fillRect(ox, oy + C - 44, C, 44);
    ctx.restore();
  });
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  atlasCache = t;
  return t;
}

export function skyTexture(): Texture {
  const key = 'sky-hdri';
  const hit = cache.get(key);
  if (hit) return hit;
  const t = loader.load(assetUrl('assets/sky-golden-hour_2048x1024.webp'));
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  cache.set(key, t);
  return t;
}
