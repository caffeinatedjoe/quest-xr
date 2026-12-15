// broom.js — the player's broom: a wooden stick with a bristle bundle at
// the rear. Built along local -Z: the front tip (nose) is at -Z, the
// bristles trail at +Z. Length about 1.5 m so both hands can grip it.

import * as THREE from '@iwsdk/core';
import type { Group } from '@iwsdk/core';

export const BROOM_LENGTH = 1.5;
// Local offsets along the stick: front tip, rear grip end.
export const BROOM_TIP_Z = -BROOM_LENGTH / 2;
export const BROOM_REAR_Z = BROOM_LENGTH / 2;

export function buildBroom(): Group {
  const group = new THREE.Group();
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x8a5a33, roughness: 0.8 });
  const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x5f3d20, roughness: 0.9 });
  const bristleMat = new THREE.MeshStandardMaterial({ color: 0xc2a35c, roughness: 1 });

  // Stick: cylinder along Z (rotate the default Y axis to Z).
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.038, BROOM_LENGTH, 10), woodMat);
  stick.rotation.x = Math.PI / 2;
  group.add(stick);

  // Grip wraps: two darker bands where the hands hold, near the rear half.
  for (const z of [0.18, 0.42]) {
    const wrap = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.1, 10), darkWoodMat);
    wrap.rotation.x = Math.PI / 2;
    wrap.position.z = z;
    group.add(wrap);
  }

  // Bristle bundle: a flattened cone fanning out at the rear (+Z end).
  const bristles = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.55, 12), bristleMat);
  bristles.rotation.x = -Math.PI / 2; // cone point toward the stick (-Z side)
  bristles.scale.set(1, 0.55, 1);
  bristles.position.z = BROOM_REAR_Z + 0.24;
  group.add(bristles);

  // Binding where bristles meet the stick.
  const binding = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.12, 10), darkWoodMat);
  binding.rotation.x = Math.PI / 2;
  binding.position.z = BROOM_REAR_Z + 0.02;
  group.add(binding);

  // Small knob at the front tip.
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), darkWoodMat);
  knob.position.z = BROOM_TIP_Z;
  group.add(knob);

  return group;
}
