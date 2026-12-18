// dragon.ts — distant Highlands dragon: silhouette-first, 1 draw call.
// Sculpted dark-bronze/obsidian body, horned head, ridged tail, swept
// bat wings. Wingbeats and tail/body undulation run in a GPU vertex
// shader (uTime, flap scaled by lateral distance from the spine).
// One orbital transform per frame (figure-8 above the castle cliffs).
// No CPU skinning, no alphaTest, no shadow maps.

import * as THREE from '@iwsdk/core';
import type { Group, Mesh, Scene } from '@iwsdk/core';
import { CASTLE_ANCHOR } from './vista.js';

export type DragonVisual = {
  group: Group;
  mesh: Mesh;
  update: (time: number) => void;
};

function xform(
  geo: THREE.BufferGeometry,
  px: number, py: number, pz: number,
  rx: number, ry: number, rz: number,
  sx = 1, sy = 1, sz = 1,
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

function bake(
  geo: THREE.BufferGeometry,
  hex: number,
  sunDir: THREE.Vector3,
  rim = 0.32,
): THREE.BufferGeometry {
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const nor = geo.attributes.normal as THREE.BufferAttribute;
  const n = pos.count;
  const base = new THREE.Color(hex);
  const warm = new THREE.Color(0xffc878);
  const tmp = new THREE.Color();
  const N = new THREE.Vector3();
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    N.set(nor.getX(i), nor.getY(i), nor.getZ(i)).normalize();
    const ndl = Math.max(0, N.dot(sunDir));
    const y = pos.getY(i);
    const down = Math.max(0, -N.y);
    const ao = (0.62 + 0.38 * Math.max(0, Math.min(1, (y + 1.2) / 3.4))) * (1 - down * 0.4);
    tmp.copy(base);
    tmp.lerp(warm, ndl * rim);
    const s = ao * (0.55 + 0.45 * ndl);
    arr[i * 3] = tmp.r * s;
    arr[i * 3 + 1] = tmp.g * s;
    arr[i * 3 + 2] = tmp.b * s;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function cyl(
  rTop: number, rBot: number, h: number, segs: number,
  x: number, y: number, z: number, rx = 0, ry = 0, rz = 0,
): THREE.BufferGeometry {
  return xform(new THREE.CylinderGeometry(rTop, rBot, h, segs, 1, true), x, y, z, rx, ry, rz);
}

function cone(
  r: number, h: number, segs: number,
  x: number, y: number, z: number, rx = 0, ry = 0, rz = 0,
): THREE.BufferGeometry {
  return xform(new THREE.ConeGeometry(r, h, segs, 1), x, y, z, rx, ry, rz);
}

function box(
  w: number, h: number, d: number,
  x: number, y: number, z: number, rx = 0, ry = 0, rz = 0,
): THREE.BufferGeometry {
  return xform(new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz);
}

// Swept bat wing in local +X (side=+1) or -X. Trailing edge scalloped.
function batWing(side: 1 | -1): THREE.BufferGeometry {
  const spanSegs = 6;
  const chordSegs = 4;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= chordSegs; j++) {
    const v = j / chordSegs;
    for (let i = 0; i <= spanSegs; i++) {
      const u = i / spanSegs;
      const x = side * (0.55 + u * 10.4);
      const z = 1.8 - u * 3.1 - v * (2.6 + u * 2.4);
      const scallop = Math.sin(u * Math.PI * 3.2) * v * 0.7;
      const camber = Math.sin(u * Math.PI) * (1 - v) * 0.55;
      const y = 0.62 + camber - v * 0.55 * u - v * v * 0.28 + scallop * 0.18;
      positions.push(x, y, z);
    }
  }
  const cols = spanSegs + 1;
  for (let j = 0; j < chordSegs; j++) {
    for (let i = 0; i < spanSegs; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      if (side > 0) {
        indices.push(a, c, b, b, c, d);
      } else {
        indices.push(a, b, c, b, d, c);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo.index ? geo.toNonIndexed() : geo;
}

function dragonGeometry(sunDir: THREE.Vector3): THREE.BufferGeometry {
  const bronze = 0x6b4a2e;
  const obsidian = 0x33261e;
  const horn = 0x8a7458;
  // Warm copper membrane (Pass 3): backlit sunset glow so the wings
  // read as a dramatic creature, never a black cutout.
  const membrane = 0x9c6736;
  const ridge = 0x54402c;
  const parts: THREE.BufferGeometry[] = [];
  const lit = (g: THREE.BufferGeometry, hex: number, r = 0.3) => bake(g, hex, sunDir, r);

  // Torso / chest / hips along +Z (nose).
  parts.push(lit(cyl(0.72, 0.95, 4.6, 8, 0, 0.15, 0.35, Math.PI / 2, 0, 0), bronze, 0.34));
  parts.push(lit(cyl(0.48, 0.72, 2.2, 8, 0, 0.22, 3.15, Math.PI / 2, 0, 0), bronze, 0.28));
  parts.push(lit(cyl(0.95, 0.55, 2.4, 8, 0, 0.05, -2.35, Math.PI / 2, 0, 0), obsidian, 0.26));
  // Neck + head.
  parts.push(lit(cyl(0.32, 0.48, 1.8, 7, 0, 0.55, 4.45, 0.55, 0, 0), bronze, 0.3));
  parts.push(lit(box(0.72, 0.52, 1.15, 0, 0.72, 5.55, 0.18, 0, 0), bronze, 0.36));
  parts.push(lit(box(0.58, 0.22, 0.7, 0, 0.42, 5.72, 0.12, 0, 0), obsidian, 0.2));
  // Horns.
  parts.push(lit(cone(0.12, 0.85, 6, 0.18, 1.18, 5.28, 0.55, 0, 0.18), horn, 0.22));
  parts.push(lit(cone(0.12, 0.85, 6, -0.18, 1.18, 5.28, 0.55, 0, -0.18), horn, 0.22));
  parts.push(lit(cone(0.08, 0.45, 5, 0.28, 0.95, 5.55, 0.35, 0, 0.4), horn, 0.18));
  parts.push(lit(cone(0.08, 0.45, 5, -0.28, 0.95, 5.55, 0.35, 0, -0.4), horn, 0.18));
  // Ridged tail.
  const tail = [
    [0.5, 0.38, 1.7, -3.9, 0.08],
    [0.38, 0.26, 1.6, -5.5, 0.14],
    [0.26, 0.14, 1.5, -6.95, 0.2],
    [0.14, 0.05, 1.35, -8.25, 0.28],
  ] as const;
  for (const [rt, rb, h, z, rx] of tail) {
    parts.push(lit(cyl(rt, rb, h, 6, 0, 0.02, z, Math.PI / 2 + rx, 0, 0), obsidian, 0.24));
  }
  parts.push(lit(cone(0.22, 0.9, 5, 0, 0.05, -9.15, Math.PI / 2, 0, 0), ridge, 0.2));
  for (let i = 0; i < 6; i++) {
    const z = -1.6 - i * 1.15;
    const hh = 0.55 - i * 0.06;
    parts.push(lit(cone(0.1, hh, 5, 0, 0.62 - i * 0.04, z, 0, 0, 0), ridge, 0.18));
  }
  // Spine plates on the back.
  for (let i = 0; i < 4; i++) {
    parts.push(lit(cone(0.14, 0.62, 5, 0, 0.95, 1.4 - i * 1.05, 0, 0, 0), ridge, 0.2));
  }
  // Bat wings (real geometry, no cards) — strong warm rim so the
  // membranes glow backlit against the sunset.
  parts.push(lit(batWing(1), membrane, 0.72));
  parts.push(lit(batWing(-1), membrane, 0.72));
  // Wing spars (leading-edge bones).
  parts.push(lit(cyl(0.08, 0.05, 10.2, 5, 5.4, 0.7, 0.2, 0, 0, Math.PI / 2), horn, 0.22));
  parts.push(lit(cyl(0.08, 0.05, 10.2, 5, -5.4, 0.7, 0.2, 0, 0, -Math.PI / 2), horn, 0.22));

  const geo = mergeParts(parts);
  geo.computeVertexNormals();
  return geo;
}

function makeDragonMaterial(uTime: { value: number }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    // Pass 3: less metal (was reading near-black), warmer env lift
    // and a faint sunset emissive so the silhouette stays dramatic
    // but never a pure black cutout against the sky.
    roughness: 0.62,
    metalness: 0.22,
    vertexColors: true,
    envMapIntensity: 0.85,
    emissive: 0x2e1a08,
    emissiveIntensity: 0.5,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms['uTime'] = uTime;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uTime;',
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          '{',
          '  float span = abs(position.x);',
          '  float amp = smoothstep(0.45, 9.2, span);',
          '  float flap = sin(uTime * 4.7) * amp;',
          '  float a = flap * 0.48;',
          '  float sig = sign(position.x + 1e-4);',
          '  float c = cos(a * sig);',
          '  float s = sin(a * sig);',
          '  float px = transformed.x;',
          '  float py = transformed.y;',
          '  transformed.x = px * c - py * s;',
          '  transformed.y = px * s + py * c;',
          '  transformed.y += flap * 0.28;',
          '  transformed.z += cos(uTime * 4.7) * amp * 0.22;',
          '  if (position.z < -2.2) {',
          '    float tail = -position.z - 2.2;',
          '    transformed.y += sin(uTime * 2.15 + position.z * 0.55) * tail * 0.045;',
          '    transformed.x += sin(uTime * 1.35 + position.z * 0.4) * tail * 0.03;',
          '  }',
          '  transformed.y += sin(uTime * 1.6 + position.z * 0.22) * 0.05;',
          '}',
        ].join('\n'),
      );
  };
  mat.customProgramCacheKey = () => 'quest-dragon-v1';
  return mat;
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

// Periodic flame puff: additive cone from the jaws, alpha fading
// along its length in the fragment shader, envelope driven per-frame
// in update() (one draw, no alphaTest, depthWrite off).
function makeFlame(uTime: { value: number }): { mesh: Mesh; puff: { value: number } } {
  const puff = { value: 0 };
  const geo = new THREE.ConeGeometry(1.05, 7, 12, 3, true);
  geo.rotateX(Math.PI / 2); // tip forward (+Z local, the nose dir)
  const mat = new THREE.MeshBasicMaterial({
    color: 0xff9a3c, transparent: true, opacity: 0.55,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms['uTime'] = uTime;
    shader.uniforms['uPuff'] = puff;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uPuff;\nvarying float vT;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vT = (position.z + 3.5) / 7.0;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uPuff;\nvarying float vT;')
      .replace('#include <color_fragment>', [
        '#include <color_fragment>',
        '{',
        '  float tip = 1.0 - clamp(vT, 0.0, 1.0);',
        '  float flick = 0.85 + 0.15 * sin(uTime * 31.0 + vT * 14.0);',
        '  diffuseColor.a *= pow(tip, 1.4) * flick * uPuff;',
        '}',
      ].join('\n'));
  };
  mat.customProgramCacheKey = () => 'quest-dragon-flame-v1';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, 0.62, 9.2);
  mesh.renderOrder = 6;
  mesh.frustumCulled = false;
  mesh.visible = false;
  return { mesh, puff };
}

export function buildDragon(scene: Scene, sunDir: THREE.Vector3): DragonVisual {
  const uTime = { value: 0 };
  const geo = dragonGeometry(sunDir);
  const mat = makeDragonMaterial(uTime);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.name = 'Dragon';
  const group = new THREE.Group();
  group.name = 'DragonOrbit';
  group.add(mesh);
  const flame = makeFlame(uTime);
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
      const fs = 0.55 + 0.55 * env;
      flame.mesh.scale.set(fs, fs, 0.4 + 0.75 * env);
    }
  }
  update(0);
  return { group, mesh, update };
}
