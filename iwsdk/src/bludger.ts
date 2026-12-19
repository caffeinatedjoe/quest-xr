// bludger.js — the Bludger mesh: a heavy black iron ball (the films'
// plain iron sphere, about 25 cm across). One mesh, one material, no
// textures. The caller spins it and pulses its scale while telegraphing.

import * as THREE from '@iwsdk/core';
import type { InstancedMesh, Mesh } from '@iwsdk/core';

export const BLUDGER_RADIUS = 0.14;

export function buildBludgerPair(): InstancedMesh {
  const mat = new THREE.MeshStandardMaterial({
    color: 0x32343a,
    metalness: 0.96,
    roughness: 0.2,
    envMapIntensity: 1.25,
    emissive: 0x0e0e11,
  });
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(BLUDGER_RADIUS, 16, 12), mat, 2);
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  return mesh;
}

export function buildBludger(): Mesh {
  const mat = new THREE.MeshStandardMaterial({
    color: 0x32343a,
    metalness: 0.96,
    roughness: 0.2,
    envMapIntensity: 1.25,
    emissive: 0x0e0e11,
  });
  const ball = new THREE.Mesh(new THREE.SphereGeometry(BLUDGER_RADIUS, 16, 12), mat);
  return ball;
}
