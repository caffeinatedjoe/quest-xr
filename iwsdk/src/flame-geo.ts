// Shared procedural flame mesh builders (tower braziers + dragon breath).
// Merged into one draw each; attributes feed the unified flame shader.

import * as THREE from '@iwsdk/core';

export function flameRibbonGeo(height: number, wBot: number, wTop: number, curve: number, rotY: number): THREE.BufferGeometry {
  const hSeg = 4;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const yBase = 0.12;
  for (let j = 0; j <= hSeg; j++) {
    const t = j / hSeg;
    const y = yBase + t * height;
    const taper = 1.0 - t * 0.88;
    const hw = (wBot + (wTop - wBot) * t) * taper * 0.5;
    const cz = Math.sin(t * Math.PI * 0.95) * curve;
    const cx = Math.sin(t * Math.PI * 1.1 + 0.4) * curve * 0.35;
    for (const side of [-1, 1]) {
      let x = side * hw + cx;
      const z = cz;
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      const rx = x * cosR - z * sinR;
      const rz = x * sinR + z * cosR;
      positions.push(rx, y, rz);
      uvs.push(side > 0 ? 1 : 0, t);
    }
  }
  const stride = 2;
  for (let j = 0; j < hSeg; j++) {
    const row = j * stride;
    const next = (j + 1) * stride;
    indices.push(row, next, row + 1, row + 1, next, next + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo.index ? geo.toNonIndexed() : geo;
}

function emberTri(ex: number, ey: number, ez: number, s: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const h = s * 0.5;
  const positions = new Float32Array([
    ex, ey + h, ez, ex - s, ey - h * 0.3, ez, ex + s, ey - h * 0.3, ez,
  ]);
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.computeVertexNormals();
  return g;
}

export function tintFlamePart(g: THREE.BufferGeometry, cr: number, cg: number, cb: number): THREE.BufferGeometry {
  const n = (g.attributes.position as THREE.BufferAttribute).count;
  const colA = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    colA[i * 3] = cr;
    colA[i * 3 + 1] = cg;
    colA[i * 3 + 2] = cb;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colA, 3));
  return g;
}

type FlamePart = { geo: THREE.BufferGeometry; layer: number };

export function mergeFlameParts(parts: FlamePart[], mode: number): THREE.BufferGeometry {
  let total = 0;
  for (const p of parts) total += (p.geo.attributes.position as THREE.BufferAttribute).count;
  const posA = new Float32Array(total * 3);
  const colA = new Float32Array(total * 3);
  const uvA = new Float32Array(total * 2);
  const modeA = new Float32Array(total);
  const layerA = new Float32Array(total);
  let off = 0;
  for (const { geo: p, layer } of parts) {
    const n = (p.attributes.position as THREE.BufferAttribute).count;
    posA.set((p.attributes.position as THREE.BufferAttribute).array as Float32Array, off * 3);
    const ca = p.attributes.color as THREE.BufferAttribute | undefined;
    if (ca) colA.set(ca.array as Float32Array, off * 3);
    else {
      for (let i = 0; i < n; i++) {
        colA[(off + i) * 3] = 1;
        colA[(off + i) * 3 + 1] = 1;
        colA[(off + i) * 3 + 2] = 1;
      }
    }
    const uva = p.attributes.uv as THREE.BufferAttribute | undefined;
    if (uva) uvA.set(uva.array as Float32Array, off * 2);
    else {
      for (let i = 0; i < n; i++) {
        uvA[(off + i) * 2] = 0.5;
        uvA[(off + i) * 2 + 1] = 0.5;
      }
    }
    for (let i = 0; i < n; i++) {
      modeA[off + i] = mode;
      layerA[off + i] = layer;
    }
    off += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(posA, 3));
  out.setAttribute('color', new THREE.BufferAttribute(colA, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uvA, 2));
  out.setAttribute('aMode', new THREE.BufferAttribute(modeA, 1));
  out.setAttribute('aLayer', new THREE.BufferAttribute(layerA, 1));
  return out;
}

function jetShellRibbon(length: number, wBot: number, wTop: number, curve: number, rotY: number, layer: number): FlamePart {
  const g = flameRibbonGeo(length, wBot, wTop, curve, rotY);
  g.rotateX(-Math.PI / 2);
  g.translate(0, 0, 0.35);
  tintFlamePart(g, 1, layer < 0.5 ? 0.98 : 0.72, layer < 0.5 ? 0.88 : 0.32);
  return { geo: g, layer };
}

export function buildTowerFlameGeo(): THREE.BufferGeometry {
  const parts: FlamePart[] = [];
  for (let i = 0; i < 3; i++) {
    const rot = (i / 3) * Math.PI * 2 / 3;
    parts.push({ geo: tintFlamePart(flameRibbonGeo(0.95, 0.3, 0.05, 0.14, rot), 1, 1, 1), layer: 0 });
  }
  parts.push({ geo: tintFlamePart(emberTri(0, 1.02, 0, 0.05), 1, 0.62, 0.22), layer: 0 });
  parts.push({ geo: tintFlamePart(emberTri(0.06, 1.28, 0.04, 0.04), 1, 0.58, 0.2), layer: 0 });
  parts.push({ geo: tintFlamePart(emberTri(-0.05, 1.55, -0.03, 0.035), 1, 0.55, 0.18), layer: 0 });
  return mergeFlameParts(parts, 0);
}

export function buildDragonFlameGeo(): THREE.BufferGeometry {
  const parts: FlamePart[] = [];
  for (let i = 0; i < 4; i++) {
    const rot = (i / 4) * Math.PI * 0.5;
    parts.push(jetShellRibbon(6.8, 0.42, 0.04, 0.22, rot, 0));
    parts.push(jetShellRibbon(7.2, 0.62, 0.02, 0.28, rot + 0.4, 1));
  }
  for (let i = 0; i < 24; i++) {
    const seed = i * 0.173;
    const ex = Math.sin(seed * 12.7) * 0.35;
    const ey = Math.cos(seed * 9.3) * 0.28;
    const ez = 0.4 + (i / 24) * 5.5;
    const g = emberTri(ex, ey, ez, 0.045 + (i % 5) * 0.008);
    parts.push({ geo: tintFlamePart(g, 1, 0.7, 0.25), layer: 2 });
  }
  const mouthGlow = new THREE.SphereGeometry(0.38, 6, 4);
  mouthGlow.scale(1, 0.85, 1.1);
  mouthGlow.translate(0, 0, 0.15);
  parts.push({ geo: tintFlamePart(mouthGlow, 1, 0.55, 0.18), layer: 0 });
  return mergeFlameParts(parts, 2);
}