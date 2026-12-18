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
