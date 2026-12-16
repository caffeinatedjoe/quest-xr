// broom.js — the player's broom: a wooden stick with a bundled twig
// bristle tail at the rear. Built along local -Z: the front tip (nose)
// is at -Z, the bristles trail at +Z. Length about 1.5 m so both hands
// can grip it.
//
// PERF: every part (handle, grips, binding, bristle core, 18 twigs,
// knob) is merged into ONE mesh with vertex colours under a single
// wood-grain canvas texture — 1 draw call instead of 5+, and the twigs
// cost no extra calls. No external assets.

import * as THREE from '@iwsdk/core';
import type { Group } from '@iwsdk/core';

export const BROOM_LENGTH = 1.5;
// Local offsets along the stick: front tip, rear grip end.
export const BROOM_TIP_Z = -BROOM_LENGTH / 2;
export const BROOM_REAR_Z = BROOM_LENGTH / 2;

function makeWoodTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#c9a06a';
  ctx.fillRect(0, 0, 256, 64);
  // Long grain streaks.
  for (let i = 0; i < 90; i++) {
    const y = Math.random() * 64;
    const dark = Math.random() < 0.6;
    ctx.strokeStyle = dark ? 'rgba(90,55,25,0.35)' : 'rgba(230,195,140,0.35)';
    ctx.lineWidth = 1 + Math.random() * 1.5;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(80, y + (Math.random() * 4 - 2), 170, y + (Math.random() * 4 - 2), 256, y);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function colored(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(hex);
  const n = (g.attributes.position as THREE.BufferAttribute).count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

function xform(geo: THREE.BufferGeometry, px: number, py: number, pz: number, rx: number, ry: number, rz: number, sx: number, sy: number, sz: number): THREE.BufferGeometry {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(px, py, pz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz),
  );
  geo.applyMatrix4(m);
  return geo;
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
    nor.set((p.attributes.normal as THREE.BufferAttribute).array as Float32Array, off * 3);
    const u = p.attributes.uv as THREE.BufferAttribute | undefined;
    if (u) uv.set(u.array as Float32Array, off * 2);
    col.set((p.attributes.color as THREE.BufferAttribute).array as Float32Array, off * 3);
    off += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

export function buildBroom(): Group {
  const group = new THREE.Group();
  const parts: THREE.BufferGeometry[] = [];
  const WOOD = 0xe8d0a0;
  const DARK = 0x4a3220;
  const TAN = [0xd8b978, 0xb8914a, 0xe8cc8f, 0x9a7a38];

  // Stick: cylinder along Z (rotate the default Y axis to Z).
  parts.push(colored(xform(
    new THREE.CylinderGeometry(0.026, 0.034, BROOM_LENGTH, 12),
    0, 0, 0, Math.PI / 2, 0, 0, 1, 1, 1,
  ), WOOD));

  // Grip wraps: two darker bands where the hands hold, centred on
  // the broom-control grip point (local Z -0.20, see broom-control.ts
  // gripLocalZ) so the pivot->grip line puts hands on the wraps.
  for (const z of [-0.32, -0.08]) {
    parts.push(colored(xform(
      new THREE.CylinderGeometry(0.04, 0.04, 0.1, 12),
      0, 0, z, Math.PI / 2, 0, 0, 1, 1, 1,
    ), DARK));
  }

  // Bristle core: a wide flattened fan at the rear (+Z end), drooping
  // slightly so its edges reach into the rider's lower view.
  parts.push(colored(xform(
    new THREE.ConeGeometry(0.23, 0.62, 14),
    0, -0.035, BROOM_REAR_Z + 0.27, -Math.PI / 2 + 0.12, 0, 0, 1, 0.62, 1,
  ), TAN[0]!));

  // Individual twigs fanning from the binding to a wide tail edge:
  // an outer bright ring and a shorter darker inner ring.
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2;
    const ex = Math.cos(a) * 0.205;
    const ey = Math.sin(a) * 0.105 - 0.02;
    const len = 0.62;
    const midZ = BROOM_REAR_Z + 0.3;
    const tiltX = Math.atan2(ey, len);
    const tiltY = -Math.atan2(ex, len);
    parts.push(colored(xform(
      new THREE.CylinderGeometry(0.0045, 0.008, len, 5),
      ex * 0.55, ey * 0.55, midZ, tiltX + Math.PI / 2, 0, tiltY, 1, 1, 1,
    ), TAN[i % TAN.length]!));
  }
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + 0.2;
    const ex = Math.cos(a) * 0.11;
    const ey = Math.sin(a) * 0.055 - 0.01;
    const len = 0.48;
    parts.push(colored(xform(
      new THREE.CylinderGeometry(0.004, 0.007, len, 5),
      ex * 0.55, ey * 0.55, BROOM_REAR_Z + 0.22,
      Math.atan2(ey, len) + Math.PI / 2, 0, -Math.atan2(ex, len), 1, 1, 1,
    ), 0x8f6f35));
  }

  // Binding where bristles meet the stick: a wrapped band plus two cord rings.
  parts.push(colored(xform(
    new THREE.CylinderGeometry(0.07, 0.078, 0.17, 12),
    0, 0, BROOM_REAR_Z + 0.02, Math.PI / 2, 0, 0, 1, 1, 1,
  ), 0x7a5636));
  for (const z of [BROOM_REAR_Z - 0.04, BROOM_REAR_Z + 0.02, BROOM_REAR_Z + 0.08]) {
    parts.push(colored(xform(
      new THREE.TorusGeometry(0.074, 0.012, 6, 16),
      0, 0, z, 0, 0, 0, 1, 1, 1,
    ), DARK));
  }

  // Small knob at the front tip.
  parts.push(colored(xform(
    new THREE.SphereGeometry(0.042, 12, 10),
    0, 0, BROOM_TIP_Z, 0, 0, 0, 1, 1, 1,
  ), DARK));

  const mat = new THREE.MeshStandardMaterial({
    map: makeWoodTexture(),
    vertexColors: true,
    roughness: 0.85,
  });
  const mesh = new THREE.Mesh(mergeParts(parts), mat);
  group.add(mesh);
  return group;
}
