// Shared procedural flame mesh builders (tower braziers + dragon breath).
// Merged into one draw each; attributes feed the unified flame shader.

import * as THREE from '@iwsdk/core';

export function flameRibbonGeo(height: number, wBot: number, wTop: number, curve: number, rotY: number): THREE.BufferGeometry {
  return bonfireFlameSheet(height, wBot, wTop, curve, rotY, 0, 0.12, 4);
}

/** Curved flame sheet with optional radial offset and belly bulge (tower bonfires). */
export function bonfireFlameSheet(
  height: number,
  wBot: number,
  wTop: number,
  curve: number,
  rotY: number,
  radialOff: number,
  yBase: number,
  hSeg = 4,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const cosR0 = Math.cos(rotY);
  const sinR0 = Math.sin(rotY);
  const outX = sinR0;
  const outZ = cosR0;
  for (let j = 0; j <= hSeg; j++) {
    const t = j / hSeg;
    const y = yBase + t * height;
    const belly =
      1.0 +
      0.24 * Math.sin(Math.min(t / 0.4, 1.0) * Math.PI) * (t < 0.72 ? 1.0 : Math.max(0.0, 1.0 - (t - 0.72) / 0.28));
    const taper = (1.0 - t * 0.66) * belly;
    const hw = (wBot + (wTop - wBot) * t) * taper * 0.5;
    const cz = Math.sin(t * Math.PI * 0.95) * curve;
    const cx = Math.sin(t * Math.PI * 1.1 + 0.4) * curve * 0.35;
    for (const side of [-1, 1]) {
      const x = side * hw + cx;
      const z = cz;
      let rx = x * cosR0 - z * sinR0;
      let rz = x * sinR0 + z * cosR0;
      rx += outX * radialOff;
      rz += outZ * radialOff;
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

/** Mirror a non-indexed ribbon so FrontSide faces the opposite direction (paired tongue). */
function mirrorFlameSheet(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = g.attributes.position as THREE.BufferAttribute;
  const uvs = g.attributes.uv as THREE.BufferAttribute;
  const n = pos.count;
  const posA = new Float32Array(n * 3);
  const uvA = new Float32Array(n * 2);
  for (let t = 0; t < n; t += 3) {
    for (const slot of [0, 2, 1]) {
      const i = t + slot;
      posA[i * 3] = -pos.getX(i);
      posA[i * 3 + 1] = pos.getY(i);
      posA[i * 3 + 2] = -pos.getZ(i);
      uvA[i * 2] = 1.0 - uvs.getX(i);
      uvA[i * 2 + 1] = uvs.getY(i);
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(posA, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uvA, 2));
  return out;
}

function emberTri(ex: number, ey: number, ez: number, s: number, uvY: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const h = s * 0.5;
  const positions = new Float32Array([
    ex, ey + h, ez, ex - s, ey - h * 0.3, ez, ex + s, ey - h * 0.3, ez,
  ]);
  const uvs = new Float32Array([0.5, uvY, 0.0, uvY * 0.9, 1.0, uvY * 0.9]);
  g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

function emberMoundGeo(radius: number, moundH: number, radialSeg: number, hSeg: number): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(radius, radialSeg, hSeg, 0, Math.PI * 2, 0, Math.PI * 0.62);
  geo.scale(1, moundH / radius, 1);
  geo.translate(0, moundH * 0.42, 0);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const n = pos.count;
  const uvA = new Float32Array(n * 2);
  let yMin = 1e9;
  let yMax = -1e9;
  for (let i = 0; i < n; i++) {
    const y = pos.getY(i);
    if (y < yMin) yMin = y;
    if (y > yMax) yMax = y;
  }
  const ySpan = Math.max(yMax - yMin, 0.001);
  for (let i = 0; i < n; i++) {
    const y = pos.getY(i);
    uvA[i * 2] = 0.5;
    uvA[i * 2 + 1] = clamp01(((y - yMin) / ySpan) * 0.35);
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvA, 2));
  return geo.index ? geo.toNonIndexed() : geo;
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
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
  const centralSpecs: [number, number, number, number, number][] = [
    [2.85, 1.22, 0.08, 0.34, 0.0],
    [2.55, 1.08, 0.06, 0.28, 0.0],
    [3.05, 1.32, 0.1, 0.38, 0.02],
    [2.65, 1.15, 0.07, 0.31, -0.01],
    [2.95, 1.26, 0.09, 0.36, 0.015],
  ];
  for (let i = 0; i < 5; i++) {
    const rot = (i / 5) * Math.PI * 2;
    const [h, wb, wt, cur, yOff] = centralSpecs[i]!;
    const sheet = bonfireFlameSheet(h, wb, wt, cur, rot, 0.02, 0.1 + yOff, 4);
    parts.push({ geo: tintFlamePart(sheet, 1, 1, 1), layer: 0 });
    if (i < 2) {
      parts.push({ geo: tintFlamePart(mirrorFlameSheet(sheet), 1, 1, 1), layer: 0 });
    }
  }
  const outerSpecs: [number, number, number, number, number][] = [
    [1.95, 0.92, 0.12, 0.42, 0.3],
    [1.72, 0.82, 0.1, 0.36, 0.26],
    [2.08, 0.98, 0.14, 0.45, 0.34],
    [1.8, 0.86, 0.11, 0.38, 0.28],
    [2.0, 0.94, 0.13, 0.4, 0.32],
  ];
  for (let i = 0; i < 5; i++) {
    const rot = (i / 5) * Math.PI * 2 + Math.PI / 5;
    const [h, wb, wt, cur, rad] = outerSpecs[i]!;
    parts.push({
      geo: tintFlamePart(bonfireFlameSheet(h, wb, wt, cur, rot, rad, 0.14, 4), 1, 0.88, 0.34),
      layer: 1,
    });
  }
  parts.push({ geo: tintFlamePart(emberMoundGeo(0.48, 0.42, 7, 3), 1, 0.92, 0.48), layer: 0 });
  const sparkN = 11;
  for (let i = 0; i < sparkN; i++) {
    const seed = i * 0.619 + 0.11;
    const ang = seed * Math.PI * 2;
    const rad = 0.28 + (i % 4) * 0.06;
    const ex = Math.sin(ang) * rad;
    const ez = Math.cos(ang) * rad;
    const ey = 0.22 + (i % 5) * 0.05;
    const s = 0.055 + (i % 3) * 0.012;
    const uvY = 0.86 + (i % 7) * 0.018;
    parts.push({ geo: tintFlamePart(emberTri(ex, ey, ez, s, uvY), 1, 0.7, 0.28), layer: 2 });
  }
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
    const g = emberTri(ex, ey, ez, 0.045 + (i % 5) * 0.008, 0.92);
    parts.push({ geo: tintFlamePart(g, 1, 0.7, 0.25), layer: 2 });
  }
  const mouthGlow = new THREE.SphereGeometry(0.38, 6, 4);
  mouthGlow.scale(1, 0.85, 1.1);
  mouthGlow.translate(0, 0, 0.15);
  parts.push({ geo: tintFlamePart(mouthGlow, 1, 0.55, 0.18), layer: 0 });
  return mergeFlameParts(parts, 2);
}