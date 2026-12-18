// bludger.js — the Bludger mesh: a heavy black iron ball (the films'
// plain iron sphere, about 25 cm across). One mesh, one material, no
// textures. The caller spins it and pulses its scale while telegraphing.

import * as THREE from '@iwsdk/core';
import type { Mesh } from '@iwsdk/core';

export const BLUDGER_RADIUS = 0.14;

export function buildBludger(): Mesh {
  const mat = new THREE.MeshStandardMaterial({
    color: 0x32343a,
    metalness: 0.96,
    roughness: 0.2,
    envMapIntensity: 1.25,
    emissive: 0x0e0e11,
  });
  const ball = new THREE.Mesh(new THREE.SphereGeometry(BLUDGER_RADIUS, 20, 14), mat);
  return ball;
}
