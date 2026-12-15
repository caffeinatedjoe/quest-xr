// ai-players.js — atmosphere flyers (optional, kept only because they
// cost two draw calls): three Chasers looping the pitch on brooms and
// a Keeper hovering at one hoop, plus the Quaffle passed between
// chasers. One InstancedMesh for the riders (per-instance colour),
// one small sphere for the Quaffle. Pure position math, no allocation.

import * as THREE from '@iwsdk/core';
import type { Group, InstancedMesh, Mesh } from '@iwsdk/core';
import type { Vec3Like } from './flight.js';

export const PLAYER_COUNT = 4; // 3 chasers + 1 keeper

function riderGeometry(): THREE.BufferGeometry {
  // Proxy rider: a long broom stick (thin elongated box) with an
  // upright torso capsule. Two parts merged without colour (instance
  // colour tints the whole figure).
  const parts: THREE.BufferGeometry[] = [];
  const stick = new THREE.BoxGeometry(0.05, 0.05, 1.5);
  stick.translate(0, 0, 0.1);
  parts.push(stick.index ? stick.toNonIndexed() : stick);
  const torso = new THREE.CapsuleGeometry(0.09, 0.34, 4, 8);
  torso.translate(0, 0.3, 0.25);
  parts.push(torso.index ? torso.toNonIndexed() : torso);
  const head = new THREE.SphereGeometry(0.085, 8, 6);
  head.translate(0, 0.62, 0.22);
  parts.push(head.index ? head.toNonIndexed() : head);
  let total = 0;
  for (const p of parts) total += (p.attributes.position as THREE.BufferAttribute).count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  let off = 0;
  for (const p of parts) {
    const n = (p.attributes.position as THREE.BufferAttribute).count;
    pos.set((p.attributes.position as THREE.BufferAttribute).array as Float32Array, off * 3);
    nor.set((p.attributes.normal as THREE.BufferAttribute).array as Float32Array, off * 3);
    const u = p.attributes.uv as THREE.BufferAttribute | undefined;
    if (u) uv.set(u.array as Float32Array, off * 2);
    off += n;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

// Position of flyer i at time t (seconds). Keeper (last) hovers by a hoop.
export function flyerPosition(i: number, t: number, out: Vec3Like): Vec3Like {
  if (i >= 3) {
    out.x = 52 + Math.sin(t * 0.35) * 2.5;
    out.y = 13.5 + Math.sin(t * 0.8) * 1.2;
    out.z = Math.sin(t * 0.23) * 5;
    return out;
  }
  const phase = i * 2.1 + t * 0.055;
  out.x = Math.cos(phase) * 40;
  out.z = Math.sin(phase) * 13;
  out.y = 9 + i * 2 + Math.sin(t * 0.5 + i * 1.7) * 1.8;
  return out;
}

// Quaffle: handed between chasers — it sits at chaser (floor(t/2.5) % 3)
// with a small arc toward the next one near the switch.
const scratchA = { x: 0, y: 0, z: 0 };
const scratchB = { x: 0, y: 0, z: 0 };
export function quafflePosition(t: number, out: Vec3Like): Vec3Like {
  const holder = Math.floor(t / 2.5) % 3;
  const frac = (t % 2.5) / 2.5;
  const a = scratchA;
  const b = scratchB;
  flyerPosition(holder, t, a);
  flyerPosition((holder + 1) % 3, t, b);
  if (frac < 0.75) {
    out.x = a.x + 0.3; out.y = a.y + 0.45; out.z = a.z;
  } else {
    const k = (frac - 0.75) / 0.25;
    out.x = a.x + (b.x - a.x) * k + 0.3;
    out.y = a.y + (b.y - a.y) * k + 0.45 + Math.sin(k * Math.PI) * 1.2;
    out.z = a.z + (b.z - a.z) * k;
  }
  return out;
}

export function buildAiPlayers(): { group: Group; update: (t: number) => void } {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.9 });
  const riders = new THREE.InstancedMesh(riderGeometry(), mat, PLAYER_COUNT);
  riders.frustumCulled = false;
  const colors = [0x9e1b1b, 0x9e1b1b, 0x9e1b1b, 0x1e6b3a];
  const col = new THREE.Color();
  colors.forEach((c, i) => riders.setColorAt(i, col.setHex(c)));
  if (riders.instanceColor) riders.instanceColor.needsUpdate = true;
  group.add(riders);

  const quaffle = new THREE.Mesh(
    new THREE.SphereGeometry(0.14, 14, 10),
    new THREE.MeshStandardMaterial({ color: 0x8c2f22, roughness: 0.7 }),
  );
  group.add(quaffle);

  const dummy = new THREE.Object3D();
  const pos = { x: 0, y: 0, z: 0 };
  const next = { x: 0, y: 0, z: 0 };
  const vPos = new THREE.Vector3();
  const vNext = new THREE.Vector3();
  function update(t: number): void {
    for (let i = 0; i < PLAYER_COUNT; i++) {
      flyerPosition(i, t, pos);
      flyerPosition(i, t + 0.4, next);
      dummy.position.set(pos.x, pos.y, pos.z);
      vNext.set(next.x, next.y, next.z);
      dummy.up.set(0, 1, 0);
      dummy.lookAt(vNext);
      dummy.updateMatrix();
      riders.setMatrixAt(i, dummy.matrix);
    }
    riders.instanceMatrix.needsUpdate = true;
    quafflePosition(t, pos);
    vPos.set(pos.x, pos.y, pos.z);
    quaffle.position.copy(vPos);
  }
  update(0);
  return { group, update };
}
