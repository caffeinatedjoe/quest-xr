// dragon.ts — Hungarian Horntail overhaul: sculpted wyvern built from
// lofted cross-sections (body/neck/tail, skull, jaw), tapered-tube horns,
// articulated bat wings with scalloped membrane, clawed legs and a
// bronze-spiked tail mace. ONE merged mesh / ONE draw call (+ flame).
// Animation is GPU vertex-shader only (aWing/aFlex attributes, zero CPU
// per-frame allocation): shoulder pitch, elbow + wrist lag, membrane
// ripple, body heave, sinuous tail/neck wave, hinged jaw synced to flame.
// Surface detail is procedural in the fragment shader (triplanar-projected
// overlapping scales with derivative bump, mottling, membrane veins and
// amber backlit translucency) — no textures, no alphaTest, no shadows.
// Local axes: +Z nose, +X dragon's left, +Y up. Length ~20 m, span ~28 m.

import * as THREE from '@iwsdk/core';
import type { Group, Mesh, Scene } from '@iwsdk/core';
import { CASTLE_ANCHOR } from './vista.js';
import { buildDragonFlameGeo } from './flame-geo.js';

export type DragonVisual = {
  group: Group;
  mesh: Mesh;
  update: (time: number) => void;
};

// Material zones (aZone attribute, branched on in the fragment shader).
const Z_SKIN = 0; // scaled hide (body, neck, head, legs, wing arms/fingers)
const Z_MEMBRANE = 1; // leathery wing membrane, backlit amber
const Z_BONE = 2; // horn / brow / spike bone shading, ivory gradient by vColor
const Z_TEETH = 3; // fangs, bright ivory, glossy
const Z_EYE = 4; // emissive amber eye (slit painted in vertex color)
const Z_CLAW = 5; // dark glossy claw / thumb hook
const Z_MAW = 6; // inner mouth, ember glow
const Z_SPIKE = 7; // bronze-ivory dorsal spikes + tail mace (gradient by vColor)
const Z_LEG = 9; // leg skin: finer armoured plates than the body (see fragment)

const V3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const lerpN = (a: number, b: number, t: number) => a + (b - a) * t;

function lin(hex: number): [number, number, number] {
  const c = new THREE.Color().setHex(hex);
  return [c.r, c.g, c.b];
}

function nonIndexed(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  return geo.index ? geo.toNonIndexed() : geo;
}

type PaintFn = (
  x: number, y: number, z: number,
  nx: number, ny: number, nz: number,
  u: number, v: number, i: number,
) => [number, number, number];

function paint(
  geo: THREE.BufferGeometry,
  fn: PaintFn | number | [number, number, number],
): THREE.BufferGeometry {
  geo.computeVertexNormals();
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const nor = geo.attributes.normal as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute | undefined;
  const n = pos.count;
  const arr = new Float32Array(n * 3);
  const fixed: [number, number, number] | null =
    typeof fn === 'number' ? lin(fn) : Array.isArray(fn) ? fn : null;
  const paintFn = typeof fn === 'function' ? fn : null;
  for (let i = 0; i < n; i++) {
    const c = fixed ?? paintFn!(
      pos.getX(i), pos.getY(i), pos.getZ(i),
      nor.getX(i), nor.getY(i), nor.getZ(i),
      uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0, i,
    );
    arr[i * 3] = c[0];
    arr[i * 3 + 1] = c[1];
    arr[i * 3 + 2] = c[2];
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

type TagOpts = {
  wing?: boolean;
  chord?: (x: number, y: number, z: number, u: number, v: number) => number;
  jaw?: number; // hinged-jaw weight (0..1)
  flexScale?: number; // scales the z-derived tail/neck flex
  tailFlex?: number; // constant tail-flex override
  neckFlex?: number; // constant neck-flex override
  leg?: number; // leg-sway weight, stored in the (unused) aWing.z chord slot
};

// Per-vertex animation tags: aZone (material), aWing (span, side, chord,
// section), aFlex (tail, neck, jaw, chest-breath).
function tag(geo: THREE.BufferGeometry, zone: number, opts: TagOpts = {}): THREE.BufferGeometry {
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute | undefined;
  const n = pos.count;
  const zoneA = new Float32Array(n).fill(zone);
  const wingA = new Float32Array(n * 4);
  const flexA = new Float32Array(n * 4);
  const flexScale = opts.flexScale ?? 1;
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (opts.wing) {
      const ax = Math.abs(x);
      wingA[i * 4] = clamp01((ax - 0.55) / 13.6);
      wingA[i * 4 + 1] = x >= 0 ? 1 : -1;
      wingA[i * 4 + 2] = opts.chord ? opts.chord(x, y, z, uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0) : 0;
      wingA[i * 4 + 3] = ax <= 2.9 ? 0 : ax <= 5.1 ? 1 : 2;
    } else if (opts.leg) {
      // Reuse the chord slot (aWing.z) as leg-sway weight + side in aWing.y;
      // span (aWing.x) stays 0 so the wing block in the vertex shader skips.
      wingA[i * 4 + 1] = x >= 0 ? 1 : -1;
      // Negative so it can never collide with wing chord (0..1) on wing-root
      // vertices whose span is also 0.
      wingA[i * 4 + 2] = -opts.leg;
    }
    const tailT = clamp01((-z - 2.0) / 7.5);
    flexA[i * 4] = (opts.tailFlex ?? Math.pow(tailT, 1.25) * flexScale);
    const neckT = z > 5.4 ? 1 : clamp01((z - 2.6) / 2.8);
    flexA[i * 4 + 1] = (opts.neckFlex ?? neckT) * (opts.tailFlex !== undefined ? 0 : 1) * (opts.wing ? 0 : 1);
    flexA[i * 4 + 2] = opts.jaw ?? 0;
    flexA[i * 4 + 3] = Math.exp(-((z - 0.4) * (z - 0.4)) / 5.0) * (opts.wing ? 0 : 1);
  }
  geo.setAttribute('aZone', new THREE.BufferAttribute(zoneA, 1));
  geo.setAttribute('aWing', new THREE.BufferAttribute(wingA, 4));
  geo.setAttribute('aFlex', new THREE.BufferAttribute(flexA, 4));
  return geo;
}

type Section = { c: [number, number, number]; rx: number; ry: number };

// Loft elliptical cross-sections along a spine (body/neck/tail, skull, jaw).
// Rings are perpendicular to the local spine tangent; belly is flattened,
// dorsal keel optional. uv.x = arc length (m), uv.y = around (0..1).
function loft(
  sections: Section[],
  radial: number,
  opts: { keel?: number; bellyFlat?: number; capStart?: boolean; capEnd?: boolean } = {},
): THREE.BufferGeometry {
  const keel = opts.keel ?? 0;
  const bellyFlat = opts.bellyFlat ?? 0.12;
  const centers = sections.map((s) => V3(s.c[0], s.c[1], s.c[2]));
  const tangents: THREE.Vector3[] = [];
  for (let i = 0; i < centers.length; i++) {
    const a = centers[Math.max(0, i - 1)]!;
    const b = centers[Math.min(centers.length - 1, i + 1)]!;
    tangents.push(b.clone().sub(a).normalize());
  }
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let arc = 0;
  const arcs: number[] = [0];
  for (let i = 1; i < centers.length; i++) {
    arc += centers[i]!.distanceTo(centers[i - 1]!);
    arcs.push(arc);
  }
  const up0 = V3(0, 1, 0);
  for (let i = 0; i < sections.length; i++) {
    const s = sections[i]!;
    const tan = tangents[i]!;
    let right = new THREE.Vector3().crossVectors(tan, up0);
    if (right.lengthSq() < 1e-6) right = V3(1, 0, 0);
    right.normalize();
    const up2 = new THREE.Vector3().crossVectors(right, tan).normalize();
    for (let j = 0; j <= radial; j++) {
      const th = (j / radial) * Math.PI * 2;
      const co = Math.cos(th);
      const si = Math.sin(th);
      let ox = co * s.rx;
      let oy = si * s.ry;
      if (si < -0.2) oy *= 1 - bellyFlat * (-si - 0.2) * 1.25; // flattened belly
      if (si > 0.7) oy += keel * Math.pow((si - 0.7) / 0.3, 2); // dorsal keel
      const p = centers[i]!.clone()
        .addScaledVector(right, ox)
        .addScaledVector(up2, oy);
      positions.push(p.x, p.y, p.z);
      uvs.push(arcs[i]!, j / radial);
    }
  }
  const cols = radial + 1;
  for (let i = 0; i < sections.length - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  const addCap = (ringStart: number, center: THREE.Vector3, flip: boolean) => {
    const ci = positions.length / 3;
    positions.push(center.x, center.y, center.z);
    uvs.push(0, 0);
    for (let j = 0; j < radial; j++) {
      if (flip) indices.push(ci, ringStart + j + 1, ringStart + j);
      else indices.push(ci, ringStart + j, ringStart + j + 1);
    }
  };
  if (opts.capStart) addCap(0, centers[0]!.clone().addScaledVector(tangents[0]!, -0.04), true);
  if (opts.capEnd) {
    addCap((sections.length - 1) * cols, centers[centers.length - 1]!.clone().addScaledVector(tangents[tangents.length - 1]!, 0.04), false);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return nonIndexed(geo);
}

// Catmull-Rom sample over control points, tGlobal 0..1 across equal segments.
function catmullPoint(pts: THREE.Vector3[], t: number, out: THREE.Vector3): THREE.Vector3 {
  const n = pts.length - 1;
  const ft = Math.max(0, Math.min(0.99999, t)) * n;
  const i = Math.floor(ft);
  const lt = ft - i;
  const p0 = pts[Math.max(0, i - 1)]!;
  const p1 = pts[i]!;
  const p2 = pts[i + 1]!;
  const p3 = pts[Math.min(n, i + 2)]!;
  const lt2 = lt * lt;
  const lt3 = lt2 * lt;
  out.set(
    0.5 * ((2 * p1.x) + (-p0.x + p2.x) * lt + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * lt2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * lt3),
    0.5 * ((2 * p1.y) + (-p0.y + p2.y) * lt + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * lt2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * lt3),
    0.5 * ((2 * p1.z) + (-p0.z + p2.z) * lt + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * lt2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * lt3),
  );
  return out;
}

// Tapered tube along a bent path (horns, wing arms/fingers, legs, claws).
function tubeAlong(
  pts: [number, number, number][],
  radii: number[],
  radial: number,
  subdiv = 3,
): THREE.BufferGeometry {
  const ctrl = pts.map((p) => V3(p[0], p[1], p[2]));
  const samples = Math.max(2, (ctrl.length - 1) * subdiv + 1);
  const ringPts: THREE.Vector3[] = [];
  const ringR: number[] = [];
  const tmp = new THREE.Vector3();
  const tmp2 = new THREE.Vector3();
  for (let i = 0; i < samples; i++) {
    const t = i / (samples - 1);
    catmullPoint(ctrl, t, tmp);
    ringPts.push(tmp.clone());
    const ft = t * (radii.length - 1);
    const ri = Math.floor(ft);
    const rj = Math.min(radii.length - 1, ri + 1);
    ringR.push(lerpN(radii[ri]!, radii[rj]!, ft - ri));
  }
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let arc = 0;
  const upRef = V3(0, 1, 0);
  for (let i = 0; i < samples; i++) {
    if (i > 0) arc += ringPts[i]!.distanceTo(ringPts[i - 1]!);
    const prev = ringPts[Math.max(0, i - 1)]!;
    const next = ringPts[Math.min(samples - 1, i + 1)]!;
    const tan = next.clone().sub(prev).normalize();
    let right = new THREE.Vector3().crossVectors(tan, upRef);
    if (right.lengthSq() < 1e-6) right = new THREE.Vector3().crossVectors(tan, V3(1, 0, 0));
    right.normalize();
    const up2 = new THREE.Vector3().crossVectors(right, tan).normalize();
    for (let j = 0; j <= radial; j++) {
      const th = (j / radial) * Math.PI * 2;
      const p = ringPts[i]!.clone()
        .addScaledVector(right, Math.cos(th) * ringR[i]!)
        .addScaledVector(up2, Math.sin(th) * ringR[i]!);
      positions.push(p.x, p.y, p.z);
      uvs.push(arc, j / radial);
      tmp2.copy(p);
    }
  }
  const cols = radial + 1;
  for (let i = 0; i < samples - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  // Shrink-wrap end caps: centre fans to the path ends.
  const cap = (ringStart: number, centre: THREE.Vector3, flip: boolean) => {
    const ci = positions.length / 3;
    positions.push(centre.x, centre.y, centre.z);
    uvs.push(0, 0);
    for (let j = 0; j < radial; j++) {
      if (flip) indices.push(ci, ringStart + j + 1, ringStart + j);
      else indices.push(ci, ringStart + j, ringStart + j + 1);
    }
  };
  cap(0, ringPts[0]!, true);
  cap((samples - 1) * cols, ringPts[samples - 1]!, false);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return nonIndexed(geo);
}

function xform(
  geo: THREE.BufferGeometry,
  px: number, py: number, pz: number,
  rx: number, ry: number, rz: number,
  sx = 1, sy = 1, sz = 1,
): THREE.BufferGeometry {
  const g = nonIndexed(geo);
  g.applyMatrix4(new THREE.Matrix4().compose(
    V3(px, py, pz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    V3(sx, sy, sz),
  ));
  return g;
}

// Ellipsoid from a unit sphere; paintLocal runs in unit-sphere space
// (used for the eye slit and nostril shading before the transform).
function ellipsoid(
  rx: number, ry: number, rz: number,
  cx: number, cy: number, cz: number,
  yaw = 0, pitch = 0, roll = 0,
  paintLocal?: PaintFn,
): THREE.BufferGeometry {
  const g = nonIndexed(new THREE.SphereGeometry(1, 12, 9));
  if (paintLocal) paint(g, paintLocal);
  g.applyMatrix4(new THREE.Matrix4().compose(
    V3(cx, cy, cz),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll)),
    V3(rx, ry, rz),
  ));
  return g;
}

// Tapered spike/cone from origin along dir (dorsal spikes, mace spikes,
// fangs). Flattened in local X for plate-like osteoderms when flat>0.
function spike(
  origin: [number, number, number],
  dir: [number, number, number],
  len: number,
  baseR: number,
  radial = 5,
  flat = 1,
): THREE.BufferGeometry {
  const d = V3(dir[0], dir[1], dir[2]).normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), d);
  const mid = V3(origin[0], origin[1], origin[2]).addScaledVector(d, len / 2);
  const g = nonIndexed(new THREE.CylinderGeometry(0.012, baseR, len, radial, 1));
  g.applyMatrix4(new THREE.Matrix4().compose(mid, q, V3(flat, 1, 1)));
  return g;
}

// Curved horn: tapered tube swept backward along the neck axis
// (bendBack pulls mid/tip toward -Z so tips trail back, never upright).
function horn(
  origin: [number, number, number],
  dir: [number, number, number],
  len: number,
  baseR: number,
  bendUp = 0.05,
  bendBack = 0.3,
): THREE.BufferGeometry {
  const d = V3(dir[0], dir[1], dir[2]).normalize();
  const o = V3(origin[0], origin[1], origin[2]);
  const mid = o.clone().addScaledVector(d, len * 0.52).add(V3(0, bendUp * len * 0.32, -bendBack * len * 0.22));
  const tip = o.clone().addScaledVector(d, len).add(V3(0, bendUp * len * 0.2, -bendBack * len * 0.42));
  return tubeAlong(
    [[o.x, o.y, o.z], [mid.x, mid.y, mid.z], [tip.x, tip.y, tip.z]],
    [baseR, baseR * 0.55, 0.01],
    7,
    3,
  );
}

function mergeParts(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0;
  for (const p of parts) total += (p.attributes.position as THREE.BufferAttribute).count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  const zone = new Float32Array(total);
  const wing = new Float32Array(total * 4);
  const flex = new Float32Array(total * 4);
  let off = 0;
  for (const p of parts) {
    const n = (p.attributes.position as THREE.BufferAttribute).count;
    pos.set((p.attributes.position as THREE.BufferAttribute).array as Float32Array, off * 3);
    const na = p.attributes.normal as THREE.BufferAttribute | undefined;
    if (na) nor.set(na.array as Float32Array, off * 3);
    const ca = p.attributes.color as THREE.BufferAttribute | undefined;
    if (ca) col.set(ca.array as Float32Array, off * 3);
    const ua = p.attributes.uv as THREE.BufferAttribute | undefined;
    if (ua) uv.set(ua.array as Float32Array, off * 2);
    const za = p.attributes.aZone as THREE.BufferAttribute | undefined;
    if (za) zone.set(za.array as Float32Array, off);
    const wa = p.attributes.aWing as THREE.BufferAttribute | undefined;
    if (wa) wing.set(wa.array as Float32Array, off * 4);
    const fa = p.attributes.aFlex as THREE.BufferAttribute | undefined;
    if (fa) flex.set(fa.array as Float32Array, off * 4);
    off += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setAttribute('aZone', new THREE.BufferAttribute(zone, 1));
  out.setAttribute('aWing', new THREE.BufferAttribute(wing, 4));
  out.setAttribute('aFlex', new THREE.BufferAttribute(flex, 4));
  return out;
}

// --- Palette (linear-space vertex colours) ---
// Pass 2: DARK relief — charcoal/obsidian hide, gunmetal-bronze flank,
// muted grey-brown belly (NOT tan/gold), aged grey-bone horns.
const C_DORSAL: [number, number, number] = lin(0x1f1d1b); // charcoal-obsidian back
const C_FLANK: [number, number, number] = lin(0x2e2c29); // dark gunmetal flank
const C_BELLY: [number, number, number] = lin(0x3f3a33); // muted grey-brown belly/throat
const C_HEAD: [number, number, number] = lin(0x27231f); // dark skull bronze
const C_MEMBRANE: [number, number, number] = lin(0x2a1e14); // soot-brown wing skin
const C_WINGBONE: [number, number, number] = lin(0x25211b); // arm/finger bone-skin
const C_HORN: [number, number, number] = lin(0x6b6353); // aged grey-bone horn
const C_HORN_DARK: [number, number, number] = lin(0x504636); // dark horn base
const C_SPIKE_BASE: [number, number, number] = lin(0x4d3b26); // dark bronze spike base
const C_SPIKE_TIP: [number, number, number] = lin(0x9a8a68); // aged bone spike tip
const C_TEETH: [number, number, number] = lin(0xd9c9a3); // aged ivory fang
const C_TOOTH_ROOT: [number, number, number] = lin(0x9a8663); // shadowed fang root
const C_CLAW: [number, number, number] = lin(0x2e2a24);
const C_GUM: [number, number, number] = lin(0x38220f); // dark gum line
const C_MAW: [number, number, number] = lin(0x2a0d06);
const C_DARK: [number, number, number] = lin(0x171310);

function mix3(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [lerpN(a[0], b[0], t), lerpN(a[1], b[1], t), lerpN(a[2], b[2], t)];
}

// Skin paint: dorsal dark -> flank -> belly by local normal Y, with a
// darker tail gradient. Fragment shader adds scale/bump/mottle detail.
function skinPaint(dorsal: [number, number, number] = C_DORSAL): PaintFn {
  return (_x, y, z, _nx, ny, _nz) => {
    const bellyF = clamp01((0.12 - ny) / 0.75);
    let c = mix3(dorsal, C_FLANK, clamp01((ny + 0.35) / 0.8) * 0.7);
    c = mix3(c, C_BELLY, bellyF * bellyF * 0.9);
    const tailDark = clamp01((-z - 3) / 8) * 0.35;
    c = mix3(c, C_DARK, tailDark * (1 - bellyF));
    void y;
    return c;
  };
}

function gradientPaint(
  a: [number, number, number],
  b: [number, number, number],
  tFn: (x: number, y: number, z: number) => number,
): PaintFn {
  return (x, y, z) => mix3(a, b, clamp01(tFn(x, y, z)));
}

// Body/neck/tail spine: tail tip -> narrow hips -> deep chest -> S-neck.
// Pass 2: hunched muscular torso (deep chest ry>rx, narrower hips) and a
// clearer sinuous S-curve in the neck (dip at chest, rise, level head).
const BODY_SECTIONS: Section[] = [
  { c: [0, 0.02, -11.6], rx: 0.035, ry: 0.035 },
  { c: [0, 0.05, -10.8], rx: 0.11, ry: 0.11 },
  { c: [0, 0.11, -9.6], rx: 0.21, ry: 0.21 },
  { c: [0, 0.17, -8.2], rx: 0.32, ry: 0.33 },
  { c: [0, 0.22, -6.6], rx: 0.44, ry: 0.46 },
  { c: [0, 0.23, -5.0], rx: 0.58, ry: 0.62 },
  { c: [0, 0.18, -3.4], rx: 0.78, ry: 0.82 },
  { c: [0, 0.11, -1.8], rx: 0.94, ry: 1.05 },
  { c: [0, 0.10, -0.2], rx: 1.02, ry: 1.16 },
  { c: [0, 0.15, 1.4], rx: 1.00, ry: 1.14 },
  { c: [0, 0.29, 2.6], rx: 0.88, ry: 0.93 },
  { c: [0, 0.54, 3.6], rx: 0.72, ry: 0.75 },
  { c: [0, 0.93, 4.4], rx: 0.58, ry: 0.60 },
  { c: [0, 1.35, 5.1], rx: 0.49, ry: 0.51 },
  { c: [0, 1.62, 5.7], rx: 0.43, ry: 0.46 },
];

function bodyTopAt(z: number): { cy: number; ry: number } {
  const s = BODY_SECTIONS;
  if (z <= s[0]!.c[2]) return { cy: s[0]!.c[1], ry: s[0]!.ry };
  for (let i = 0; i < s.length - 1; i++) {
    const a = s[i]!;
    const b = s[i + 1]!;
    if (z >= a.c[2] && z <= b.c[2]) {
      const t = (z - a.c[2]) / (b.c[2] - a.c[2]);
      return { cy: lerpN(a.c[1], b.c[1], t), ry: lerpN(a.ry, b.ry, t) };
    }
  }
  const l = s[s.length - 1]!;
  return { cy: l.c[1], ry: l.ry };
}

function buildHead(parts: THREE.BufferGeometry[]): void {
  // Skull loft (pass 2): deep angular cranium, SHORT tapered snout —
  // no more long flat crocodile muzzle. Tip at z≈8.24.
  const skull = loft([
    { c: [0, 1.58, 5.40], rx: 0.38, ry: 0.44 },
    { c: [0, 1.66, 5.95], rx: 0.48, ry: 0.52 },
    { c: [0, 1.64, 6.45], rx: 0.44, ry: 0.47 },
    { c: [0, 1.58, 6.95], rx: 0.38, ry: 0.41 },
    { c: [0, 1.52, 7.40], rx: 0.31, ry: 0.33 },
    { c: [0, 1.47, 7.80], rx: 0.25, ry: 0.27 },
    { c: [0, 1.44, 8.08], rx: 0.18, ry: 0.21 },
    { c: [0, 1.43, 8.24], rx: 0.06, ry: 0.08 },
  ], 20, { keel: 0.07, bellyFlat: 0.05, capStart: true, capEnd: true });
  parts.push(tag(paint(skull, skinPaint(C_HEAD)), Z_SKIN));

  // Nasal ridge along the snout top.
  const ridge = tubeAlong(
    [[0, 1.60, 7.98], [0, 1.70, 7.45], [0, 1.79, 6.92]],
    [0.04, 0.055, 0.07],
    6, 3,
  );
  parts.push(tag(paint(ridge, skinPaint(C_HEAD)), Z_SKIN, { neckFlex: 1 }));

  for (const sd of [1, -1] as const) {
    // Heavy brow ridge overhanging the eye + lower brow ledge.
    const brow = tubeAlong(
      [[sd * 0.13, 1.88, 6.85], [sd * 0.35, 1.93, 6.48], [sd * 0.45, 1.85, 5.98]],
      [0.07, 0.13, 0.05],
      7, 3,
    );
    parts.push(tag(paint(brow, skinPaint(C_HEAD)), Z_SKIN, { neckFlex: 1 }));
    const ledge = tubeAlong(
      [[sd * 0.20, 1.78, 6.80], [sd * 0.38, 1.80, 6.44]],
      [0.05, 0.075],
      6, 3,
    );
    parts.push(tag(paint(ledge, skinPaint(C_HEAD)), Z_SKIN, { neckFlex: 1 }));
    // Cheekbone + visible jaw-hinge bulge.
    const cheek = ellipsoid(0.15, 0.19, 0.30, sd * 0.37, 1.40, 6.18, sd * 0.35, 0.25, 0);
    parts.push(tag(paint(cheek, skinPaint(C_HEAD)), Z_SKIN, { neckFlex: 1 }));
    const hinge = ellipsoid(0.20, 0.22, 0.24, sd * 0.33, 1.16, 5.92);
    parts.push(tag(paint(hinge, skinPaint(C_HEAD)), Z_SKIN, { neckFlex: 1 }));
    // Flared nostrils: dark insets near the snout tip.
    const nos = ellipsoid(0.06, 0.045, 0.095, sd * 0.12, 1.54, 7.92, sd * 0.5, -0.35, 0,
      (x, y, z) => mix3(C_DARK, C_HEAD, clamp01((z + 0.4) * 1.2)));
    parts.push(tag(nos, Z_SKIN, { neckFlex: 1 }));
    // Dark eye socket sunk under the brow.
    const socket = ellipsoid(0.115, 0.135, 0.085, sd * 0.335, 1.66, 6.60, sd * 1.05, 0.05, 0);
    parts.push(tag(paint(socket, C_DARK), Z_SKIN, { neckFlex: 1 }));
    // Eye: flattened, facing outward-forward so the vertical slit
    // (painted on the local +Z face) reads from the side. Fiery amber.
    const eye = ellipsoid(0.11, 0.125, 0.075, sd * 0.365, 1.66, 6.63, sd * 1.05, 0.08, sd * 0.1,
      (x, _y, z) => {
        const slit = Math.abs(x) < 0.20 && z > 0.15 ? 0.05 : 1.0;
        const shade = 0.85 + 0.15 * z;
        return [1.7 * slit * shade, 0.5 * slit * shade, 0.06 * slit];
      });
    parts.push(tag(eye, Z_EYE, { neckFlex: 1 }));
    // Dark gum lines along both jaws (roots the teeth, kills icicle look).
    const gumU = tubeAlong(
      [[sd * 0.20, 1.32, 7.98], [sd * 0.26, 1.30, 7.30], [sd * 0.29, 1.31, 6.65]],
      [0.032, 0.042, 0.036],
      6, 2,
    );
    parts.push(tag(paint(gumU, C_GUM), Z_SKIN, { neckFlex: 1 }));
    const gumL = tubeAlong(
      [[sd * 0.16, 1.22, 7.80], [sd * 0.21, 1.15, 7.10], [sd * 0.24, 1.10, 6.45]],
      [0.028, 0.038, 0.032],
      6, 2,
    );
    parts.push(tag(paint(gumL, C_GUM), Z_SKIN, { jaw: 1, neckFlex: 1 }));
  }

  // Lower jaw loft (hinged in shader via flex.z), built slightly open.
  const jaw = loft([
    { c: [0, 1.02, 5.80], rx: 0.30, ry: 0.17 },
    { c: [0, 1.00, 6.45], rx: 0.32, ry: 0.16 },
    { c: [0, 1.04, 7.05], rx: 0.27, ry: 0.14 },
    { c: [0, 1.12, 7.55], rx: 0.21, ry: 0.12 },
    { c: [0, 1.20, 7.90], rx: 0.13, ry: 0.10 },
    { c: [0, 1.23, 8.08], rx: 0.04, ry: 0.05 },
  ], 16, { bellyFlat: 0.2, capStart: true, capEnd: true });
  parts.push(tag(paint(jaw, skinPaint(C_HEAD)), Z_SKIN, { jaw: 1, neckFlex: 1 }));

  // Inner maw: dark ember ellipsoid between the jaws.
  const maw = ellipsoid(0.23, 0.07, 0.72, 0, 1.26, 7.05);
  parts.push(tag(paint(maw, C_MAW), Z_MAW, { neckFlex: 1 }));

  // Teeth (pass 2): FEWER, shorter, CURVED fangs rooted in the gum and
  // mostly inside the mouth line — two prominent canines, small teeth
  // between/behind, irregular lengths. No icicle comb.
  const fangUp = (x: number, y: number, z: number, len: number, r: number, bend: number) => {
    const g = tubeAlong(
      [[x, y, z], [x * 0.96, y - len * 0.55, z - bend * len * 0.35], [x * 0.9, y - len, z - bend * len]],
      [r, r * 0.6, 0.008],
      6, 2,
    );
    parts.push(tag(
      paint(g, gradientPaint(C_TOOTH_ROOT, C_TEETH, (_x, yy) => clamp01((y - yy) / len))),
      Z_TEETH, { neckFlex: 1 },
    ));
  };
  const fangLo = (x: number, y: number, z: number, len: number, r: number, bend: number) => {
    const g = tubeAlong(
      [[x, y, z], [x * 0.97, y + len * 0.55, z - bend * len * 0.35], [x * 0.93, y + len, z - bend * len]],
      [r, r * 0.62, 0.008],
      6, 2,
    );
    parts.push(tag(
      paint(g, gradientPaint(C_TOOTH_ROOT, C_TEETH, (_x, yy) => clamp01((yy - y) / len))),
      Z_TEETH, { jaw: 1, neckFlex: 1 },
    ));
  };
  for (const sd of [1, -1] as const) {
    fangUp(sd * 0.16, 1.38, 8.00, 0.36, 0.054, 0.30); // prominent canine
    fangUp(sd * 0.085, 1.40, 8.14, 0.20, 0.036, 0.22); // small front tooth
    fangUp(sd * 0.23, 1.35, 7.60, 0.23, 0.042, 0.26);
    fangUp(sd * 0.26, 1.34, 7.12, 0.185, 0.037, 0.24);
    fangUp(sd * 0.285, 1.34, 6.68, 0.15, 0.033, 0.20);
    fangLo(sd * 0.10, 1.18, 7.82, 0.135, 0.034, 0.28);
    fangLo(sd * 0.185, 1.13, 7.38, 0.125, 0.032, 0.24);
    fangLo(sd * 0.225, 1.09, 6.95, 0.105, 0.028, 0.20);
  }
}

function buildHorns(parts: THREE.BufferGeometry[]): void {
  // Pass 2 crown: thick-based, ridged, aged-bone horns radiating BACKWARD
  // from the occiput like the movie Horntail — every dir dominated by -Z
  // (swept back along the neck), tips trailing down-back. No upright tuft.
  const addHorn = (
    o: [number, number, number], d: [number, number, number],
    len: number, r: number, opts: { jaw?: boolean; bendUp?: number; bendBack?: number } = {},
  ) => {
    const g = horn(o, d, len, r, opts.bendUp ?? 0.05, opts.bendBack ?? 0.32);
    const dn = V3(d[0], d[1], d[2]).normalize();
    const paintFn: PaintFn = (x, y, z) => {
      const t = clamp01(((x - o[0]) * dn.x + (y - o[1]) * dn.y + (z - o[2]) * dn.z) / len);
      const c = mix3(C_HORN_DARK, C_HORN, t);
      const ring = 0.88 + 0.12 * Math.sin(t * 46.0); // growth ridges
      return [c[0] * ring, c[1] * ring, c[2] * ring];
    };
    parts.push(tag(paint(g, paintFn), Z_BONE, { neckFlex: 1, jaw: opts.jaw ? 1 : 0 }));
  };
  // Midline crest (3) sweeping back from the occiput.
  addHorn([0, 2.02, 6.15], [0, 0.30, -1], 1.05, 0.16);
  addHorn([0, 2.06, 5.80], [0, 0.22, -1], 0.95, 0.15);
  addHorn([0, 2.02, 5.45], [0, 0.12, -1], 0.80, 0.13);
  // Radiating crown fan (5 per side), all swept back.
  const crown: { o: [number, number, number]; d: [number, number, number]; len: number; r: number }[] = [
    { o: [0.28, 1.98, 6.05], d: [0.38, 0.34, -1], len: 1.12, r: 0.16 },
    { o: [0.40, 1.88, 5.85], d: [0.58, 0.18, -1], len: 1.02, r: 0.145 },
    { o: [0.44, 1.74, 5.65], d: [0.78, 0.02, -0.95], len: 0.90, r: 0.13 },
    { o: [0.40, 1.60, 5.48], d: [0.92, -0.14, -0.85], len: 0.78, r: 0.115 },
    { o: [0.30, 1.94, 6.45], d: [0.30, 0.42, -0.8], len: 0.62, r: 0.10 },
  ];
  for (const sd of [1, -1] as const) {
    for (const h of crown) {
      addHorn([sd * h.o[0], h.o[1], h.o[2]], [sd * h.d[0], h.d[1], h.d[2]], h.len, h.r);
    }
    // Cheek hornlet + jaw hornlets (jaw ones ride the hinge).
    addHorn([sd * 0.36, 1.44, 5.95], [sd * 0.85, -0.22, -0.8], 0.55, 0.07, { bendUp: -0.02 });
    addHorn([sd * 0.26, 1.05, 5.85], [sd * 0.65, -0.05, -1], 0.48, 0.065, { jaw: true });
    addHorn([sd * 0.22, 1.02, 6.28], [sd * 0.75, -0.10, -0.9], 0.38, 0.05, { jaw: true });
  }
}

function buildDorsalSpikes(parts: THREE.BufferGeometry[]): void {
  // Pass 2: graduated, STOUT, swept-back bronze-bone osteoderms embedded
  // in the dorsal keel (peak over the shoulders, taper down the tail),
  // irregular heights — not floating pale needles.
  const zs: number[] = [];
  for (let z = 5.35; z >= -10.2; z -= 0.62) zs.push(z);
  zs.forEach((z, i) => {
    const top = bodyTopAt(z);
    const shoulderPeak = Math.exp(-((z - 1.0) * (z - 1.0)) / 10.0);
    let h = 0.20 + 0.30 * shoulderPeak;
    if (z < -6) h *= Math.max(0.35, 1 - (-6 - z) * 0.18);
    const jitter = 0.88 + 0.24 * (Math.sin(i * 12.9898) * 43758.5453 % 1 + 1) * 0.5;
    h *= jitter;
    if (h < 0.09) return;
    const origin: [number, number, number] = [0, top.cy + top.ry - 0.13, z];
    const g = spike(origin, [0, 0.82, -0.62], h, 0.075 + h * 0.10, 5, 0.38);
    const tOf = (_x: number, y: number, _zz: number) => (y - origin[1]) / h;
    parts.push(tag(
      paint(g, gradientPaint(C_SPIKE_BASE, C_SPIKE_TIP, tOf)),
      Z_SPIKE,
    ));
  });
}

// Wing skeleton (side=+1; x mirrored for the other wing).
// Pass 2: MASSIVE spread bat wing — span 28 m local (~2.4x torso+head
// length), broad chord, trailing tips held high (no drooping cloak).
function wingPoints(sd: number) {
  const P0: [number, number, number] = [sd * 0.55, 0.95, 1.55]; // shoulder
  const P1: [number, number, number] = [sd * 2.90, 1.38, 2.00]; // elbow
  const P2: [number, number, number] = [sd * 5.10, 1.55, 1.15]; // wrist
  const T0: [number, number, number] = [sd * 14.0, 1.12, -2.60]; // leading tip
  const T1: [number, number, number] = [sd * 12.4, 0.98, -5.40];
  const T2: [number, number, number] = [sd * 9.8, 0.90, -6.20];
  const T3: [number, number, number] = [sd * 6.4, 0.96, -5.60];
  const attach: [number, number, number] = [sd * 1.15, 0.52, -3.10];
  return { P0, P1, P2, T0, T1, T2, T3, attach };
}

function buildWing(side: 1 | -1, parts: THREE.BufferGeometry[]): void {
  const sd = side;
  const { P0, P1, P2, T0, T1, T2, T3, attach } = wingPoints(sd);
  const v = (p: [number, number, number]) => V3(p[0], p[1], p[2]);
  const leadCtrl = [v(P0), v(P1), v(P2), v(T0)];
  const trailCtrl = [v(attach), v(T3), v(T2), v(T1), v(T0)];

  // Membrane grid: leading edge -> scalloped trailing edge, cambered.
  const NU = 26;
  const NV = 8;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const Lp = new THREE.Vector3();
  const Tp = new THREE.Vector3();
  const Pp = new THREE.Vector3();
  for (let j = 0; j <= NV; j++) {
    const vv = j / NV;
    for (let i = 0; i <= NU; i++) {
      const u = i / NU;
      catmullPoint(leadCtrl, u, Lp);
      catmullPoint(trailCtrl, u, Tp);
      // Scallop: pull the trailing edge forward (toward leading) between
      // finger tips, deepest mid-way between adjacent fingers.
      const segF = u * (trailCtrl.length - 1);
      const segI = Math.min(trailCtrl.length - 2, Math.floor(segF));
      const segT = segF - segI;
      const sag = Math.sin(segT * Math.PI) * (segI === trailCtrl.length - 2 ? 0.25 : 1.0);
      Tp.z += sag * 0.95; // deep geometric scallops between finger tips
      Tp.y += sag * 0.10;
      Pp.lerpVectors(Lp, Tp, vv);
      Pp.y += Math.sin(vv * Math.PI) * 0.22 * (1 - u * 0.35); // camber
      Pp.y -= vv * vv * u * 0.10; // slight outer droop only
      positions.push(Pp.x, Pp.y, Pp.z);
      uvs.push(u * 10, vv);
    }
  }
  const cols = NU + 1;
  for (let j = 0; j < NV; j++) {
    for (let i = 0; i < NU; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      if (sd > 0) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }
  }
  const mem = new THREE.BufferGeometry();
  mem.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  mem.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
  mem.setIndex(indices);
  mem.computeVertexNormals();
  const memNI = nonIndexed(mem);
  parts.push(tag(
    paint(memNI, (_x, _y, _z, _nx, ny) => mix3(C_MEMBRANE, C_DARK, clamp01((0.25 - ny) * 0.5))),
    Z_MEMBRANE,
    { wing: true, chord: (_x, _y, _z, _u, vv2) => vv2, flexScale: 0 },
  ));

  // Leading-edge arm: shoulder -> elbow -> wrist -> tip (stout spars).
  const armMid: [number, number, number] = [sd * 9.2, 1.50, -0.85];
  const arm = tubeAlong([P0, P1, P2, armMid, T0], [0.24, 0.19, 0.135, 0.08, 0.03], 7, 4);
  parts.push(tag(paint(arm, skinPaint(C_WINGBONE)), Z_SKIN, { wing: true, flexScale: 0 }));

  // Four bony fingers from the wrist fanning to the trailing edge.
  const fingers: [number, number, number][] = [T1, T2, T3];
  fingers.forEach((tip, fi) => {
    const mid: [number, number, number] = [
      (P2[0] + tip[0]) / 2,
      (P2[1] + tip[1]) / 2 + 0.16,
      (P2[2] + tip[2]) / 2 + 0.25,
    ];
    const g = tubeAlong(
      [[P2[0], P2[1] + 0.02, P2[2]], mid, tip],
      [0.09, 0.064, 0.02],
      5, 4,
    );
    parts.push(tag(
      paint(g, skinPaint(C_WINGBONE)),
      Z_SKIN,
      { wing: true, chord: (_x, _y, _z, u) => 0.35 + 0.65 * clamp01(u / 6), flexScale: 0 },
    ));
    void fi;
  });

  // Hooked thumb claw at the wrist, raking forward.
  const claw = tubeAlong(
    [P2, [sd * 5.55, 1.88, 1.70], [sd * 5.45, 1.98, 2.35]],
    [0.10, 0.06, 0.008],
    6, 3,
  );
  parts.push(tag(paint(claw, gradientPaint(C_HORN_DARK, C_CLAW, (_x, y) => clamp01((y - 1.4) * 1.4))), Z_CLAW, { wing: true, flexScale: 0 }));

  // Shoulder muscle mass blending wing into the torso.
  const musc = ellipsoid(0.82, 0.44, 1.25, sd * 1.02, 0.72, 1.28, sd * 0.3, 0, 0);
  parts.push(tag(paint(musc, skinPaint(C_WINGBONE)), Z_SKIN));
}

function buildLegs(parts: THREE.BufferGeometry[]): void {
  // Leg hide: charcoal dorsal -> gunmetal flank -> muted belly, darkening
  // toward the sinewy shin/foot (distal -z). Fragment (Z_LEG) adds the
  // finer armoured-plate field; toes get scute-ring darkening by arc length.
  const legPaint: PaintFn = (_x, _y, z, _nx, ny, _nz) => {
    const bellyF = clamp01((0.05 - ny) / 0.75);
    let c = mix3(C_DORSAL, C_FLANK, clamp01((ny + 0.35) / 0.8) * 0.75);
    c = mix3(c, C_BELLY, bellyF * bellyF * 0.65);
    c = mix3(c, C_DARK, clamp01((-z - 4.1) / 2.2) * 0.46 * (1 - bellyF * 0.5));
    return c;
  };
  const toePaint: PaintFn = (_x, _y, _z, _nx, ny, _nz, u) => {
    let c = mix3(C_FLANK, C_BELLY, clamp01((0.1 - ny) / 0.8) * 0.7);
    c = mix3(c, C_DARK, 0.40);
    const ring = 0.92 + 0.08 * Math.sin(u * 30.0); // soft scute rings between toe joints
    return [c[0] * ring, c[1] * ring, c[2] * ring];
  };
  // Weld duplicated corners and recompute smooth vertex normals: lofted/
  // tubular parts arrive non-indexed (flat facets read as stacked rings on
  // a limb). Paint/material do not depend on uv seams for these parts.
  const smoothWeld = (geo: THREE.BufferGeometry): THREE.BufferGeometry => {
    const src = nonIndexed(geo);
    const posA = src.attributes.position as THREE.BufferAttribute;
    const uvA = src.attributes.uv as THREE.BufferAttribute | undefined;
    const seen = new Map<string, number>();
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i < posA.count; i++) {
      const x = posA.getX(i);
      const y = posA.getY(i);
      const z = posA.getZ(i);
      const key = `${x.toFixed(4)}|${y.toFixed(4)}|${z.toFixed(4)}`;
      let idx = seen.get(key);
      if (idx === undefined) {
        idx = positions.length / 3;
        seen.set(key, idx);
        positions.push(x, y, z);
        uvs.push(uvA ? uvA.getX(i) : 0, uvA ? uvA.getY(i) : 0);
      }
      indices.push(idx);
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
    out.setIndex(indices);
    out.computeVertexNormals();
    // mergeParts concatenates raw vertex arrays and ignores indices.
    return nonIndexed(out);
  };
  // Curved raptor talon: bent tube along dir, hooking down/back at the tip.
  const addTalon = (
    start: [number, number, number],
    dir: [number, number, number],
    len: number,
    baseR: number,
    leg: number,
  ) => {
    const d = V3(dir[0], dir[1], dir[2]).normalize();
    const s = V3(start[0], start[1], start[2]);
    const mid = s.clone().addScaledVector(d, len * 0.52);
    mid.y -= len * 0.12;
    const tip = s.clone().addScaledVector(d, len * 0.8);
    tip.y -= len * 0.32;
    tip.x -= d.x * len * 0.08;
    tip.z -= d.z * len * 0.08;
    const g = smoothWeld(tubeAlong(
      [[s.x, s.y, s.z], [mid.x, mid.y, mid.z], [tip.x, tip.y, tip.z]],
      [baseR, baseR * 0.62, 0.007],
      6, 3,
    ));
    const tOf = (x: number, y: number, z: number) =>
      clamp01(((x - s.x) * d.x + (y - s.y) * d.y + (z - s.z) * d.z) / len);
    // Matte dark bone (Z_BONE spec) rather than glossy Z_CLAW: avoids the
    // white-blade sun streak that made talons look detached/pale.
    parts.push(tag(
      paint(g, gradientPaint(C_HORN_DARK, C_DARK, tOf)),
      Z_BONE,
      { leg, flexScale: 0.15 },
    ));
  };

  for (const sd of [1, -1] as const) {
    // ---- Hind leg: ONE lofted limb, hip buried inside the flank so the
    // haunch emerges organically (no floating blob). Elliptical sections
    // sampled along a Catmull spine: huge thigh teardrop -> knee ->
    // pinched sinewy shin -> hock knob -> flattened metatarsus -> foot.
    // Flight pose stays tucked/trailing: thigh down-aft, shin back-up
    // (reverse bend at the knee), metatarsus down-aft (reverse hock).
    const ctrl: { c: [number, number, number]; rx: number; ry: number }[] = [
      { c: [sd * 0.34, 0.20, -1.62], rx: 0.26, ry: 0.34 }, // inside flank
      { c: [sd * 0.58, 0.08, -2.18], rx: 0.33, ry: 0.45 }, // emerging haunch
      { c: [sd * 0.82, -0.16, -2.92], rx: 0.36, ry: 0.52 }, // thigh apex
      { c: [sd * 0.92, -0.36, -3.62], rx: 0.29, ry: 0.40 }, // thigh taper
      { c: [sd * 0.90, -0.55, -4.15], rx: 0.255, ry: 0.315 }, // knee
      { c: [sd * 0.88, -0.49, -4.58], rx: 0.17, ry: 0.20 }, // post-knee pinch
      { c: [sd * 0.86, -0.37, -5.06], rx: 0.155, ry: 0.195 }, // sinewy shin
      { c: [sd * 0.85, -0.335, -5.28], rx: 0.145, ry: 0.175 }, // pre-hock pinch
      { c: [sd * 0.84, -0.33, -5.46], rx: 0.175, ry: 0.205 }, // hock knob
      { c: [sd * 0.83, -0.48, -5.92], rx: 0.155, ry: 0.165 }, // metatarsus
      { c: [sd * 0.82, -0.56, -6.30], rx: 0.195, ry: 0.135 }, // foot base flare
    ];
    const ctrlPts = ctrl.map((s) => V3(s.c[0], s.c[1], s.c[2]));
    const sampled: Section[] = [];
    const subSteps = (ctrl.length - 1) * 4;
    for (let i = 0; i <= subSteps; i++) {
      const t = i / subSteps;
      const p = catmullPoint(ctrlPts, t, new THREE.Vector3());
      const ft = Math.min(ctrl.length - 1, t * (ctrl.length - 1));
      const ri = Math.floor(ft);
      const rj = Math.min(ctrl.length - 1, ri + 1);
      sampled.push({
        c: [p.x, p.y, p.z],
        rx: lerpN(ctrl[ri]!.rx, ctrl[rj]!.rx, ft - ri),
        ry: lerpN(ctrl[ri]!.ry, ctrl[rj]!.ry, ft - ri),
      });
    }
    const limb = smoothWeld(loft(sampled, 14, { keel: 0.045, bellyFlat: 0.10, capStart: true, capEnd: true }));
    parts.push(tag(paint(limb, legPaint), Z_LEG, { leg: 1, flexScale: 0.15 }));

    // Joint knobs + calf belly, mostly buried in the loft so they read as
    // anatomy (knee / hock / gastrocnemius), never detached blobs.
    const knee = ellipsoid(0.235, 0.27, 0.31, sd * 0.90, -0.50, -4.17, 0, -0.35, 0);
    parts.push(tag(paint(knee, legPaint), Z_LEG, { leg: 1, flexScale: 0.15 }));
    const calf = ellipsoid(0.17, 0.20, 0.38, sd * 0.87, -0.39, -4.85, 0, 0.25, 0);
    parts.push(tag(paint(calf, legPaint), Z_LEG, { leg: 1, flexScale: 0.15 }));
    const hock = ellipsoid(0.16, 0.185, 0.22, sd * 0.845, -0.335, -5.48, 0, -0.3, 0);
    parts.push(tag(paint(hock, legPaint), Z_LEG, { leg: 1, flexScale: 0.15 }));

    // Sinewy tendon cord half-buried along the outer shin.
    const tendon = smoothWeld(tubeAlong(
      [
        [sd * 0.97, -0.46, -4.50],
        [sd * 0.99, -0.38, -5.05],
        [sd * 0.96, -0.36, -5.45],
        [sd * 0.93, -0.48, -5.85],
      ],
      [0.055, 0.045, 0.04, 0.03],
      6, 2,
    ));
    parts.push(tag(paint(tendon, legPaint), Z_LEG, { leg: 1, flexScale: 0.15 }));

    // Stubby bronze osteoderms swept back along the haunch's top-outer edge.
    const legSpikes: { o: [number, number, number]; d: [number, number, number]; len: number }[] = [
      { o: [sd * 0.95, 0.12, -2.75], d: [sd * 0.30, 0.55, -1], len: 0.26 },
      { o: [sd * 1.02, -0.12, -3.30], d: [sd * 0.28, 0.45, -1], len: 0.22 },
      { o: [sd * 1.00, -0.34, -3.88], d: [sd * 0.25, 0.35, -1], len: 0.18 },
    ];
    for (const sp of legSpikes) {
      const g = spike(sp.o, sp.d, sp.len, 0.055, 5, 0.45);
      const dn = V3(sp.d[0], sp.d[1], sp.d[2]).normalize();
      const tOf = (x: number, y: number, z: number) =>
        clamp01(((x - sp.o[0]) * dn.x + (y - sp.o[1]) * dn.y + (z - sp.o[2]) * dn.z) / sp.len);
      parts.push(tag(
        paint(g, gradientPaint(C_SPIKE_BASE, C_SPIKE_TIP, tOf)),
        Z_SPIKE,
        { leg: 1, flexScale: 0.15 },
      ));
    }

    // Foot pad + four splayed, jointed toes trailing toward the tail,
    // each knuckle-bent (radii swell at the joints) ending in a curved talon.
    const pad = ellipsoid(0.24, 0.12, 0.26, sd * 0.82, -0.58, -6.38, sd * 0.15, -0.2, 0);
    parts.push(tag(paint(pad, toePaint), Z_SKIN, { leg: 1, flexScale: 0.15 }));
    const toeSpecs = [
      { dx: -0.17, dir: -0.42, len: 0.80 },
      { dx: -0.06, dir: -0.14, len: 0.95 },
      { dx: 0.07, dir: 0.16, len: 1.0 },
      { dx: 0.18, dir: 0.44, len: 0.86 },
    ];
    for (const spec of toeSpecs) {
      const bx = sd * (0.82 + spec.dx);
      const dirX = sd * spec.dir;
      const p0: [number, number, number] = [bx, -0.57, -6.34];
      const p1: [number, number, number] = [bx + dirX * 0.16, -0.60, -6.34 - 0.19 * spec.len];
      const p2: [number, number, number] = [bx + dirX * 0.30, -0.68, -6.34 - 0.38 * spec.len];
      const p3: [number, number, number] = [bx + dirX * 0.40, -0.79, -6.34 - 0.57 * spec.len];
      const toe = smoothWeld(tubeAlong(
        [p0, p1, p2, p3],
        [0.080, 0.070, 0.073, 0.060, 0.061, 0.050, 0.040],
        7, 3,
      ));
      parts.push(tag(paint(toe, toePaint), Z_SKIN, { leg: 1, flexScale: 0.15 }));
      addTalon(
        [p3[0], p3[1] - 0.01, p3[2] - 0.02],
        [dirX * 0.8, -0.30, -1],
        0.44 * spec.len,
        0.05,
        1,
      );
    }
    // Rear hallux (dewclaw toe) on the inner foot, opposing the toe fan.
    const hx0: [number, number, number] = [sd * 0.66, -0.56, -6.30];
    const hx1: [number, number, number] = [sd * 0.60, -0.63, -6.12];
    const hx2: [number, number, number] = [sd * 0.58, -0.74, -5.98];
    const hallux = smoothWeld(tubeAlong([hx0, hx1, hx2], [0.062, 0.052, 0.042], 6, 3));
    parts.push(tag(paint(hallux, toePaint), Z_SKIN, { leg: 1, flexScale: 0.15 }));
    addTalon(hx2, [sd * -0.15, -0.5, 1], 0.30, 0.042, 1);

    // ---- Small foreleg tucked under the chest (wyvern): shoulder buried
    // in the chest, elbow kink, wrist, then curved toes/talons forward.
    const fore = tubeAlong(
      [
        [sd * 0.42, -0.05, 2.80],
        [sd * 0.72, -0.48, 2.22],
        [sd * 0.80, -0.74, 2.18],
        [sd * 0.66, -0.92, 2.52],
        [sd * 0.62, -0.96, 2.74],
      ],
      [0.20, 0.145, 0.115, 0.090, 0.072],
      8, 3,
    );
    parts.push(tag(paint(fore, legPaint), Z_LEG, { flexScale: 0.08 }));
    const elbow = ellipsoid(0.13, 0.145, 0.17, sd * 0.80, -0.74, 2.18, 0, 0.3, 0);
    parts.push(tag(paint(elbow, legPaint), Z_LEG, { flexScale: 0.08 }));
    const forePad = ellipsoid(0.13, 0.07, 0.15, sd * 0.62, -0.97, 2.78);
    parts.push(tag(paint(forePad, toePaint), Z_SKIN, { flexScale: 0.08 }));
    for (let i = -1; i <= 1; i++) {
      const bx = sd * 0.62 + sd * i * 0.085;
      const p1: [number, number, number] = [bx + sd * i * 0.05, -1.01, 2.98];
      const p2: [number, number, number] = [bx + sd * i * 0.08, -1.09, 3.12];
      const toe = smoothWeld(tubeAlong(
        [[bx, -0.97, 2.80], p1, p2],
        [0.055, 0.048, 0.04],
        6, 2,
      ));
      parts.push(tag(paint(toe, toePaint), Z_SKIN, { flexScale: 0.08 }));
      addTalon(p2, [sd * i * 0.35, -0.45, 1], 0.24 - Math.abs(i) * 0.03, 0.036, 0);
    }
    // Tiny inner fore hallux.
    const fh = tubeAlong(
      [
        [sd * 0.54, -0.95, 2.72],
        [sd * 0.50, -1.02, 2.58],
        [sd * 0.50, -1.08, 2.50],
      ],
      [0.042, 0.036, 0.03],
      6, 2,
    );
    parts.push(tag(paint(fh, toePaint), Z_LEG, { flexScale: 0.08 }));
    addTalon([sd * 0.50, -1.08, 2.50], [sd * -0.2, -0.5, -1], 0.18, 0.03, 0);
  }
}

function buildTailMace(parts: THREE.BufferGeometry[]): void {
  // Signature Horntail mace (pass 2): CHUNKY bronze club core with stout
  // cone spikes swept mostly aft — a spiked club, not a sea urchin.
  const core = ellipsoid(0.37, 0.32, 0.58, 0, 0.05, -11.30, 0, 0.12, 0);
  parts.push(tag(
    paint(core, gradientPaint(C_SPIKE_BASE, C_DORSAL, (_x, _y, z) => clamp01((-11.0 - z) * 0.8))),
    Z_SPIKE,
    { tailFlex: 1 },
  ));
  const dirs: [number, number, number][] = [
    [0, 0.25, -1], [0.5, 0.6, -0.75], [-0.5, 0.6, -0.75],
    [0.85, 0.05, -0.7], [-0.85, 0.05, -0.7], [0.55, -0.65, -0.6],
    [-0.55, -0.65, -0.6], [0, -0.35, -1], [0.95, 0.55, -0.45], [-0.95, 0.55, -0.45],
  ];
  for (const d of dirs) {
    const dn = V3(d[0], d[1], d[2]).normalize();
    const origin: [number, number, number] = [
      dn.x * 0.26,
      0.05 + dn.y * 0.22,
      -11.30 + dn.z * 0.34,
    ];
    const len = 0.48 + (dn.z < -0.8 ? 0.14 : 0);
    const g = spike(origin, [dn.x, dn.y, dn.z], len, 0.105, 5);
    const tOf = (x: number, y: number, z: number) =>
      ((x - origin[0]) * dn.x + (y - origin[1]) * dn.y + (z - origin[2]) * dn.z) / len;
    parts.push(tag(paint(g, gradientPaint(C_SPIKE_BASE, C_SPIKE_TIP, tOf)), Z_SPIKE, { tailFlex: 1 }));
  }
}

function dragonGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Torso / neck / tail as one continuous loft, then subdivided by the
  // loft's own sections (smooth enough at orbit distance with the
  // procedural scale bump carrying surface detail).
  const body = loft(BODY_SECTIONS, 20, { keel: 0.06, bellyFlat: 0.14, capStart: true });
  parts.push(tag(paint(body, skinPaint()), Z_SKIN));
  buildHead(parts);
  buildHorns(parts);
  buildDorsalSpikes(parts);
  buildWing(1, parts);
  buildWing(-1, parts);
  buildLegs(parts);
  buildTailMace(parts);
  return mergeParts(parts);
}

const DRAGON_VERT = /* glsl */ `
uniform float uTime;
attribute float aZone;
attribute vec4 aWing;
attribute vec4 aFlex;
varying vec3 vColor;
varying vec3 vNormalW;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vLocalNormal;
varying vec2 vUv;
varying float vZone;

vec3 rotZ(vec3 p, vec3 piv, float a) {
  float c = cos(a);
  float s = sin(a);
  vec2 q = p.xy - piv.xy;
  q = vec2(c * q.x - s * q.y, s * q.x + c * q.y);
  return vec3(q.x + piv.x, q.y + piv.y, p.z);
}
vec3 rotZN(vec3 n, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(c * n.x - s * n.y, s * n.x + c * n.y, n.z);
}
vec3 rotX(vec3 p, vec3 piv, float a) {
  float c = cos(a);
  float s = sin(a);
  vec2 q = p.yz - piv.yz;
  q = vec2(c * q.x - s * q.y, s * q.x + c * q.y);
  return vec3(p.x, q.x + piv.y, q.y + piv.z);
}
vec3 rotXN(vec3 n, float a) {
  float c = cos(a);
  float s = sin(a);
  return vec3(n.x, c * n.y - s * n.z, s * n.y + c * n.z);
}

void main() {
  vColor = color;
  vUv = uv;
  vZone = aZone;
  vLocalPos = position;
  vLocalNormal = normal;
  vec3 transformed = position;
  vec3 onormal = normal;
  float span = aWing.x;
  float side = aWing.y;
  float chord = aWing.z;

  // Heavy wingbeat: burst/glide envelope, shoulder pitch driving the
  // whole wing, elbow + wrist lag travelling outboard, membrane ripple.
  // Pass 2 amplitudes are tamed so the silhouette stays a SPREAD dragon
  // through the whole cycle (never a folded umbrella): modest joint
  // angles, slight dihedral bias so the glide holds wings level.
  if (span > 0.001) {
    float ph = uTime * 3.55;
    float burst = pow(0.5 + 0.5 * sin(uTime * 0.34 + 0.7), 1.4);
    float amp = mix(0.30, 1.0, burst);
    float aShoulder = (sin(ph) * 0.36 + 0.04) * amp;
    float aElbow = sin(ph - 0.50) * 0.22 * amp;
    float aWrist = sin(ph - 0.95) * 0.26 * amp;
    float wElbow = smoothstep(0.14, 0.20, span);
    float wWrist = smoothstep(0.30, 0.36, span);
    vec3 pShoulder = vec3(side * 0.55, 0.95, 1.55);
    vec3 pElbow = vec3(side * 2.90, 1.38, 2.00);
    vec3 pWrist = vec3(side * 5.10, 1.55, 1.15);
    transformed = rotZ(transformed, pShoulder, aShoulder * side);
    onormal = rotZN(onormal, aShoulder * side);
    transformed = rotZ(transformed, pElbow, aElbow * wElbow * side);
    onormal = rotZN(onormal, aElbow * wElbow * side);
    transformed = rotZ(transformed, pWrist, aWrist * wWrist * side);
    onormal = rotZN(onormal, aWrist * wWrist * side);
    // Outer-span flex wave + trailing-edge flutter + downstroke sweep-back.
    transformed.y += sin(ph - span * 4.6 + chord * 2.4) * 0.13 * span * (0.35 + 0.65 * chord) * amp;
    transformed.y += sin(uTime * 9.0 - span * 16.0) * 0.022 * span * chord * amp;
    transformed.z -= max(sin(ph - 0.85), 0.0) * span * span * 0.65 * amp;
  }

  // Hind-leg trailing sway (feet only tag aWing.z via opts.leg; span==0):
  // pivots at the hip (inside the flank, so the attachment never tears),
  // knee and hock, each lagging the wingbeat (uTime*3.55) a little more
  // distally, plus a distal heave weighted t^2 from the hip. Zero allocs.
  if (chord < -0.001) {
    float legTag = -chord;
    float legSide = side != 0.0 ? side : (position.x >= 0.0 ? 1.0 : -1.0);
    float legPh = uTime * 3.55;
    float legAmp = mix(0.55, 1.0, pow(0.5 + 0.5 * sin(uTime * 0.34 + 0.7), 1.4));
    vec3 hipP = vec3(legSide * 0.58, 0.02, -2.02);
    float hipA = sin(legPh - 0.85) * 0.038 * legAmp * legTag;
    transformed = rotX(transformed, hipP, hipA);
    onormal = rotXN(onormal, hipA);
    float beyondKnee = clamp((-position.z - 3.65) / 1.1, 0.0, 1.0);
    beyondKnee = beyondKnee * beyondKnee * (3.0 - 2.0 * beyondKnee);
    float kneeA = sin(legPh - 1.15) * 0.045 * legAmp * legTag;
    transformed = mix(transformed, rotX(transformed, vec3(legSide * 0.90, -0.52, -4.15), kneeA), beyondKnee);
    float beyondHock = clamp((-position.z - 5.25) / 1.0, 0.0, 1.0);
    beyondHock = beyondHock * beyondHock * (3.0 - 2.0 * beyondHock);
    float hockA = sin(legPh - 1.45) * 0.055 * legAmp * legTag;
    transformed = mix(transformed, rotX(transformed, vec3(legSide * 0.84, -0.34, -5.45), hockA), beyondHock);
    float tDist = clamp((-position.z - 2.05) / 4.4, 0.0, 1.0);
    float legW = legTag * tDist * tDist;
    transformed.y += sin(legPh - 1.05 - tDist * 0.55) * 0.055 * legW * legAmp;
    transformed.x += sin(legPh - 1.35 - tDist * 0.5) * 0.035 * legW * legSide * legAmp;
  }

  // Body heave answering the downstroke + slow breathing at the chest.
  transformed.y += sin(uTime * 3.55 - 0.5) * 0.075;
  float breath = sin(uTime * 1.7) * 0.016 * aFlex.w;
  transformed.x *= 1.0 + breath;
  transformed.y += breath * 0.35 * aFlex.w;

  // Sinuous tail wave travelling toward the mace.
  float tailW = aFlex.x;
  if (tailW > 0.001) {
    transformed.y += sin(uTime * 2.25 + position.z * 0.55) * 0.36 * tailW;
    transformed.x += sin(uTime * 1.65 + position.z * 0.48) * 0.28 * tailW;
  }
  // Neck/head sway and a slow menacing pitch of the head.
  float neckW = aFlex.y;
  if (neckW > 0.001) {
    transformed.x += sin(uTime * 0.85 + position.z * 0.30) * 0.20 * neckW;
    transformed.y += sin(uTime * 1.20 + position.z * 0.22) * 0.06 * neckW;
    float headPitch = (sin(uTime * 0.45) * 0.055 + 0.03) * neckW;
    transformed = rotX(transformed, vec3(0.0, 1.52, 5.45), headPitch);
    onormal = rotXN(onormal, headPitch);
  }
  // Hinged jaw: idle menace + flare open with the flame puff envelope.
  float jawW = aFlex.z;
  if (jawW > 0.001) {
    float fp = mod(uTime, 11.0);
    float fenv = 0.0;
    if (fp < 1.8) fenv = clamp(fp / 0.3, 0.0, 1.0) * max(0.0, 1.0 - max(fp - 0.35, 0.0) / 1.45);
    float menace = pow(max(sin(uTime * 0.42 + 1.0), 0.0), 3.0) * 0.14;
    float jawA = (0.10 + menace + fenv * 0.18) * jawW;
    vec3 pHinge = vec3(0.0, 1.03, 5.95);
    transformed = rotX(transformed, pHinge, jawA);
    onormal = rotXN(onormal, jawA);
  }

  vec4 wp = modelMatrix * vec4(transformed, 1.0);
  vWorldPos = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * onormal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const DRAGON_FRAG = /* glsl */ `
uniform float uTime;
uniform float uPuff;
uniform vec3 uSunDir;
uniform vec3 uFogColor;
varying vec3 vColor;
varying vec3 vNormalW;
varying vec3 vWorldPos;
varying vec3 vLocalPos;
varying vec3 vLocalNormal;
varying vec2 vUv;
varying float vZone;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash12(i.xy + i.z * 17.0);
  float n100 = hash12((i + vec3(1, 0, 0)).xy + (i + vec3(1, 0, 0)).z * 17.0);
  float n010 = hash12((i + vec3(0, 1, 0)).xy + (i + vec3(0, 1, 0)).z * 17.0);
  float n110 = hash12((i + vec3(1, 1, 0)).xy + (i + vec3(1, 1, 0)).z * 17.0);
  float n001 = hash12((i + vec3(0, 0, 1)).xy + (i + vec3(0, 0, 1)).z * 17.0);
  float n101 = hash12((i + vec3(1, 0, 1)).xy + (i + vec3(1, 0, 1)).z * 17.0);
  float n011 = hash12((i + vec3(0, 1, 1)).xy + (i + vec3(0, 1, 1)).z * 17.0);
  float n111 = hash12((i + vec3(1, 1, 1)).xy + (i + vec3(1, 1, 1)).z * 17.0);
  return mix(
    mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
    mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
    f.z);
}

// Overlapping PLATE scale field (pass 2): each plate is WIDER than long
// with a pointed trailing edge (+x here points toward the tail) that
// overlaps the next row. Returns dome, dark seam, per-plate tint, keel.
// NOT round studs: the taper + max-distance shape makes flat plates.
vec4 plateField(vec2 p) {
  float row = floor(p.y);
  // Per-row along-jitter breaks continuous rings around the body.
  float rowJit = (hash12(vec2(row * 3.7, 1.3)) - 0.5) * 0.35;
  vec2 sp = vec2(p.x + mod(row, 2.0) * 0.5 + rowJit, p.y);
  vec2 cell = floor(sp);
  vec2 f = fract(sp) - 0.5; // x: along plate, y: across plate
  float taper = 1.0 - 0.60 * smoothstep(0.0, 0.5, f.x); // narrows to trailing point
  float across = abs(f.y) / max(taper, 0.12);
  float along = abs(f.x) * 2.0;
  float dist = max(across * 0.88, pow(along, 1.35) * 0.82);
  float dome = 1.0 - smoothstep(0.38, 0.92, dist);
  float seam = smoothstep(0.80, 1.02, dist);
  float keel = exp(-pow(f.y * 4.5, 2.0)) * smoothstep(-0.15, 0.45, f.x);
  float tint = hash12(cell * 1.37 + 4.7);
  return vec4(dome, seam, tint, keel);
}

// Derivative bump (three.js perturbNormalArb formulation).
vec3 perturbNormal(vec3 surfPos, vec3 surfNorm, float h, float scale) {
  vec3 vSigmaX = dFdx(surfPos);
  vec3 vSigmaY = dFdy(surfPos);
  vec3 R1 = cross(vSigmaY, surfNorm);
  vec3 R2 = cross(surfNorm, vSigmaX);
  float fDet = dot(vSigmaX, R1);
  vec2 dHd = vec2(dFdx(h), dFdy(h)) * scale;
  vec3 grad = R1 * dHd.x + R2 * dHd.y;
  return normalize(abs(fDet) * surfNorm - grad);
}

void main() {
  vec3 N = normalize(vNormalW);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);
  float zone = vZone;
  bool isMembrane = zone > 0.6 && zone < 1.4;
  bool isSkin = zone < 0.5;
  bool isLeg = zone > 8.6 && zone < 9.4; // leg skin: same plates, finer scale
  bool isBone = (zone > 1.6 && zone < 2.4) || (zone > 6.6);
  bool isTeeth = zone > 2.6 && zone < 3.4;
  bool isEye = zone > 3.6 && zone < 4.4;
  bool isClaw = zone > 4.6 && zone < 5.4;
  bool isMaw = zone > 5.6 && zone < 6.4;

  vec3 albedo = vColor;
  vec3 emissive = vec3(0.0);
  float specAmt = 0.35;
  float specPow = 42.0;
  float bumpScale = 0.0;

  // Mottled sooty patches over the hide (large + fine 3D noise).
  float mottle = vnoise(vLocalPos * 0.55) * 0.6 + vnoise(vLocalPos * 2.4) * 0.4;
  float fine = vnoise(vLocalPos * 7.0);

  if (isSkin || isLeg) {
    float legF = isLeg ? 1.0 : 0.0;
    // Triplanar overlapping PLATES from local position (normal-dominant
    // plane). Size varies by region: big keeled plates on the back,
    // small scales on the head, broad transverse scutes on the belly
    // (very low across-frequency = bands wrapping the belly).
    float belly = 1.0 - smoothstep(-0.55, 0.05, vLocalNormal.y);
    float dorsal = smoothstep(0.05, 0.55, vLocalNormal.y);
    float headF = smoothstep(5.2, 6.2, vLocalPos.z) * (1.0 - belly * 0.4);
    float aF = mix(3.2, 2.4, dorsal); // along-body plate frequency (big plates)
    aF = mix(aF, 3.8, belly);
    aF = mix(aF, 7.0, headF);
    float cF = mix(2.4, 1.8, dorsal); // across-body plate frequency
    cF = mix(cF, 0.95, belly);
    cF = mix(cF, 5.5, headF);
    aF = mix(aF, 5.4, legF); // limbs carry smaller armoured scales than the torso
    cF = mix(cF, 4.4, legF);
    vec3 an = abs(normalize(vLocalNormal));
    vec3 bw = pow(an, vec3(4.0));
    bw /= max(dot(bw, vec3(1.0)), 1e-4);
    // Along coord = -z so plate trailing points aim toward the tail.
    vec4 sSide = plateField(vec2(-vLocalPos.z * aF, vLocalPos.y * cF));
    vec4 sTop = plateField(vec2(-vLocalPos.z * aF, vLocalPos.x * cF));
    vec4 sFront = plateField(vec2(-vLocalPos.y * aF * 0.8, vLocalPos.x * cF));
    vec4 sf = sSide * bw.x + sTop * bw.y + sFront * bw.z;
    float dome = sf.x;
    float seam = sf.y;
    float keel = sf.w;
    albedo *= 0.90 + 0.13 * dome * (1.0 - belly * 0.4);
    albedo *= 0.88 + 0.22 * sf.z; // per-plate tint variation
    albedo *= 1.0 - seam * mix(0.20 - belly * 0.08, 0.34, legF); // dark seams between plates
    albedo *= 0.86 + 0.20 * mottle;
    albedo *= 0.92 + 0.14 * fine;
    albedo += vec3(0.05, 0.035, 0.015) * keel * (1.0 - belly * 0.7); // bronze keel catch
    // Subtle sheen on plate crowns/keels, dead matte in the seams.
    specAmt = mix(0.04, 0.13, dome) * (1.0 - belly * 0.6) + keel * 0.08 * (1.0 - belly);
    specPow = 38.0 + 34.0 * dome + 28.0 * keel;
    bumpScale = mix(0.06, 0.02, belly) * (0.35 + 0.65 * dome);
    bumpScale = mix(bumpScale, 0.10 * (0.35 + 0.65 * dome), legF);
    float hgt = dome * 0.6 + keel * 0.18 - seam * 0.4;
    N = perturbNormal(vWorldPos, N, hgt, bumpScale);
  } else if (isMembrane) {
    // Weathered dark leathery membrane: wrinkle veins along the span.
    float wrinkle = vnoise(vec3(vUv.x * 2.2, vUv.y * 3.0, 3.7));
    float vein = smoothstep(0.42, 0.5, abs(fract(vUv.x * 5.0) - 0.5));
    albedo *= 0.70 + 0.32 * wrinkle;
    albedo *= 1.0 - vein * 0.34;
    albedo *= 0.88 + 0.16 * fine;
    albedo = mix(albedo * 0.65, albedo, smoothstep(0.02, 0.16, vUv.y)); // darker leading skin
    specAmt = 0.08;
    specPow = 22.0;
    N = perturbNormal(vWorldPos, N, wrinkle * 0.6 - vUv.y * 0.25, 0.30);
  } else if (isBone || isTeeth) {
    float grain = vnoise(vLocalPos * 9.0);
    albedo *= 0.90 + 0.16 * grain;
    if (isTeeth) { specAmt = 0.7; specPow = 70.0; }
    else { specAmt = 0.22; specPow = 44.0; }
  } else if (isClaw) {
    albedo *= 0.88 + 0.20 * fine;
    specAmt = 0.9;
    specPow = 80.0;
  } else if (isEye) {
    float pulse = 0.92 + 0.08 * sin(uTime * 2.3);
    emissive = albedo * 1.55 * pulse;
    albedo = vec3(0.04, 0.02, 0.0);
    specAmt = 0.5;
    specPow = 90.0;
  } else if (isMaw) {
    float flick = 0.6 + 0.4 * sin(uTime * 7.0 + vLocalPos.z * 9.0 + fine * 12.0);
    float blast = 1.0 + uPuff * 2.2;
    emissive = vec3(1.0, 0.32, 0.05) * (0.28 + 0.42 * flick) * (0.3 + 0.6 * fine) * blast;
    albedo = vColor * 0.5;
    specAmt = 0.25;
    specPow = 30.0;
  }
  float throat = smoothstep(5.6, 7.8, vLocalPos.z) * smoothstep(1.45, 0.85, vLocalPos.y) * uPuff;
  if (isSkin && throat > 0.001) {
    emissive += vec3(1.0, 0.34, 0.06) * throat * 0.55;
  }

  // Golden-hour lighting: wrapped sun + hemisphere bounce + warm rim.
  float ndlRaw = dot(N, L);
  float wrap = pow(clamp((ndlRaw * 0.5 + 0.5 - 0.12) / 0.88, 0.0, 1.0), 1.7);
  vec3 sunCol = vec3(1.18, 1.00, 0.84);
  vec3 hemi = mix(vec3(0.16, 0.13, 0.09), vec3(0.34, 0.38, 0.46), N.y * 0.5 + 0.5);
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), specPow) * specAmt;
  float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  vec3 rimCol = vec3(0.95, 0.62, 0.34) * fres * (0.035 + 0.09 * max(ndlRaw, 0.0));

  vec3 col = albedo * (hemi * 0.85 + sunCol * wrap * 1.12) + sunCol * spec * 1.1 + rimCol;

  if (isMembrane) {
    // Thin-membrane sunset transmission: looking sunward through the
    // wing lights it amber from behind, tasselled by the wrinkle noise.
    vec3 viewRay = normalize(vWorldPos - cameraPosition);
    float back = pow(clamp((dot(viewRay, L) - 0.42) / 0.58, 0.0, 1.0), 3.0);
    float glow = back * (0.55 + 0.45 * vnoise(vec3(vUv.x * 1.6, vUv.y * 2.0, 8.1)));
    col += vec3(0.88, 0.38, 0.10) * glow * 0.18;
    col += vec3(0.9, 0.45, 0.14) * wrap * 0.04;
  }
  col += emissive;

  // Scene fog (linear 165..690) matched manually for the custom shader.
  float dist = distance(cameraPosition, vWorldPos);
  float fogF = clamp((dist - 165.0) / (690.0 - 165.0), 0.0, 1.0);
  col = mix(col, uFogColor, fogF);

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function makeDragonMaterial(sunDir: THREE.Vector3, flamePuff: { value: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: DRAGON_VERT,
    fragmentShader: DRAGON_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uPuff: flamePuff,
      uSunDir: { value: sunDir.clone().normalize() },
      uFogColor: { value: new THREE.Color(0xa898a0) },
    },
    vertexColors: true,
    side: THREE.DoubleSide,
  });
}

// Figure-8 (lemniscate) high above the castle cliffs / Highland peaks,
// well outside the playable pitch (ellipse 60×22.5 m, height ≤26 m).
// Pass 2: tighter orbit hugging the castle spires (bell-tower crown
// ≈76 m) so the dragon reads dramatic from the stadium, not a speck.
export function dragonOrbit(
  time: number,
  out: { x: number; y: number; z: number; hx: number; hy: number; hz: number; bank: number },
): typeof out {
  const w = 0.085;
  const t = time * w;
  const cx = CASTLE_ANCHOR.x - 10;
  const cy = 76;
  const cz = CASTLE_ANCHOR.z - 14;
  const ax = 58;
  const az = 40;
  const s = Math.sin(t);
  const c = Math.cos(t);
  out.x = cx + ax * s;
  out.z = cz + az * s * c;
  out.y = cy + 7 * Math.sin(t * 2) + 2.5 * Math.sin(t * 0.65);
  out.hx = ax * c;
  out.hz = az * (c * c - s * s);
  out.hy = 14 * Math.cos(t * 2) + 1.6 * Math.cos(t * 0.65);
  const len = Math.hypot(out.hx, out.hy, out.hz) || 1;
  out.hx /= len;
  out.hy /= len;
  out.hz /= len;
  out.bank = Math.sin(2 * t) * 0.42;
  return out;
}

// Nested flame shells + GPU-streamed sparks (one draw, mode 2 shader).
function makeFlame(
  flameMat: THREE.ShaderMaterial,
  flamePuff: { value: number },
): { mesh: THREE.InstancedMesh; puff: { value: number } } {
  const geo = buildDragonFlameGeo();
  const mesh = new THREE.InstancedMesh(geo, flameMat, 1);
  mesh.setMatrixAt(0, new THREE.Matrix4());
  // Sculpted mouth: flame originates at the jaw line / snout opening.
  mesh.position.set(0, 1.28, 8.4);
  mesh.renderOrder = 6;
  mesh.frustumCulled = false;
  mesh.visible = false;
  return { mesh, puff: flamePuff };
}

export function buildDragon(
  scene: Scene,
  sunDir: THREE.Vector3,
  flameMat: THREE.ShaderMaterial,
  flamePuff: { value: number },
): DragonVisual {
  const mat = makeDragonMaterial(sunDir, flamePuff);
  const uTime = mat.uniforms['uTime'] as { value: number };
  const geo = dragonGeometry();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.name = 'Dragon';
  mesh.frustumCulled = false;
  const group = new THREE.Group();
  group.name = 'DragonOrbit';
  group.add(mesh);
  const flame = makeFlame(flameMat, flamePuff);
  group.add(flame.mesh);
  // Pass 2: larger dragon (1.35×) on a tighter spire-hugging orbit.
  group.scale.setScalar(1.35);
  scene.add(group);

  const pose = { x: 0, y: 0, z: 0, hx: 0, hy: 0, hz: -1, bank: 0 };
  const look = new THREE.Vector3();
  const dummy = new THREE.Object3D();

  function update(time: number): void {
    uTime.value = time;
    dragonOrbit(time, pose);
    group.position.set(pose.x, pose.y, pose.z);
    dummy.position.set(pose.x, pose.y, pose.z);
    dummy.up.set(0, 1, 0);
    look.set(pose.x + pose.hx, pose.y + pose.hy, pose.z + pose.hz);
    dummy.lookAt(look);
    group.quaternion.copy(dummy.quaternion);
    group.rotateZ(pose.bank);
    // Flame puff envelope: 1.8 s blast every 11 s, fast rise, soft fall.
    const ph = time % 11;
    let env = 0;
    if (ph < 1.8) {
      env = Math.min(1, ph / 0.3) * Math.max(0, 1 - Math.max(0, ph - 0.35) / 1.45);
    }
    flame.puff.value = env;
    flame.mesh.visible = env > 0.02;
    if (flame.mesh.visible) {
      // Radial width lives in the shared uPuff uniform (mode 2);
      // mesh scale only stretches the cone length with the envelope.
      flame.mesh.scale.set(0.55, 0.55, 0.3 + 0.5 * env);
    }
  }
  update(0);
  return { group, mesh, update };
}
