// hands.js — stylized translucent hands close to Meta's Quest home
// hands, for both hand tracking and controller grips.
//
// Tracked hands use three's XRHandModelFactory 'mesh' profile (skinned
// GLB driven by the XR joints). In three@0.171.0 the mesh model
// defaults to https://cdn.jsdelivr.net/npm/@webxr-input-profiles/assets@1.0/dist/profiles/generic-hand/
// (left.glb / right.glb there; the three npm package itself does not
// ship the GLBs at a 200 URL), so main.js pins that same path via
// XRHandModelFactory.setPath(HAND_PROFILE_PATH). The factory's loader
// has no error callback, so callers show the capsule fallback below
// when no skinned mesh arrives shortly after the hand connects.
//
// Every hand surface shares one translucent material: pale blue-white
// with a fresnel rim injected into MeshPhysicalMaterial (rim brightens
// at grazing angles), low opacity and depthWrite off, like the Quest
// home hands. Controller grips get a simple procedural curled-fist
// shape in the same material (posing a static skinned GLB into a grip
// is impractical); the physical controller model is not shown.

import * as THREE from '@iwsdk/core';
import type { Group, Material, Mesh, Object3D } from '@iwsdk/core';

export const HAND_PROFILE_PATH =
  'https://cdn.jsdelivr.net/npm/@webxr-input-profiles/assets@1.0/dist/profiles/generic-hand/';

// How long after a tracked hand connects to wait for the skinned mesh
// before showing the capsule fallback (seconds, caller compares with
// its own clock).
export const HAND_MESH_TIMEOUT_SEC = 4;

export function createHandMaterial(): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    color: 0xd7e6f5,
    metalness: 0,
    roughness: 0.22,
    transparent: true,
    opacity: 0.34,
    transmission: 0.35,
    thickness: 0.4,
    depthWrite: false,
    side: THREE.DoubleSide,
    emissive: 0x7fb2e0,
    emissiveIntensity: 0.12,
  });
  // Fresnel rim glow: add a view-angle rim term to the emissive colour
  // so edges glow pale blue like the Quest home hands.
  material.onBeforeCompile = (shader: { vertexShader: string; fragmentShader: string }): void => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vHandNormal;\nvarying vec3 vHandViewDir;'
      )
      .replace(
        '#include <defaultnormal_vertex>',
        '#include <defaultnormal_vertex>\nvHandNormal = normal;'
      )
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvHandViewDir = -mvPosition.xyz;'
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vHandNormal;\nvarying vec3 vHandViewDir;'
      )
      .replace(
        '#include <emissivemap_fragment>',
        [
          '#include <emissivemap_fragment>',
          '{',
          '  vec3 hn = normalize(vHandNormal);',
          '  vec3 hv = normalize(vHandViewDir);',
          '  float fresnel = pow(1.0 - abs(dot(hn, hv)), 2.5);',
          '  totalEmissiveRadiance += vec3(0.45, 0.65, 0.9) * fresnel * 0.55;',
          '}',
        ].join('\n')
      );
  };
  return material;
}

// Replace every mesh material under root with the translucent hand
// material; skinned meshes must not be frustum-culled (their bounds
// do not track the bones) and must not write depth.
export function applyHandMaterial(root: Object3D, material: Material): void {
  root.traverse((obj) => {
    if ((obj as Mesh).isMesh) {
      (obj as Mesh).material = material;
      obj.frustumCulled = false;
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.renderOrder = 20;
    }
  });
}

// Bone segments for the capsule fallback, as [jointA, jointB] pairs.
export const FALLBACK_SEGMENTS = [
  ['wrist', 'thumb-metacarpal'],
  ['thumb-metacarpal', 'thumb-phalanx-proximal'],
  ['thumb-phalanx-proximal', 'thumb-phalanx-distal'],
  ['thumb-phalanx-distal', 'thumb-tip'],
  ['wrist', 'index-finger-metacarpal'],
  ['wrist', 'middle-finger-metacarpal'],
  ['wrist', 'ring-finger-metacarpal'],
  ['wrist', 'pinky-finger-metacarpal'],
];
for (const f of ['index', 'middle', 'ring', 'pinky']) {
  FALLBACK_SEGMENTS.push(
    [f + '-finger-metacarpal', f + '-finger-phalanx-proximal'],
    [f + '-finger-phalanx-proximal', f + '-finger-phalanx-intermediate'],
    [f + '-finger-phalanx-intermediate', f + '-finger-phalanx-distal'],
    [f + '-finger-phalanx-distal', f + '-finger-tip']
  );
}
export const FALLBACK_JOINTS = [
  'wrist',
  'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  'index-finger-metacarpal', 'index-finger-phalanx-proximal',
  'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip',
  'middle-finger-metacarpal', 'middle-finger-phalanx-proximal',
  'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip',
  'ring-finger-metacarpal', 'ring-finger-phalanx-proximal',
  'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip',
  'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal',
  'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip',
];

// Capsule/sphere fallback hand in the same translucent style. The
// group is parented to the rig by the caller; update() takes joint
// positions already converted into that parent's space (name ->
// THREE.Vector3) and stretches segments between them.
export function createFallbackHand(material: Material): { group: Group; update: (positions: Record<string, THREE.Vector3>) => boolean } {
  const group = new THREE.Group();
  const segments = FALLBACK_SEGMENTS.map(([a, b]) => {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 1, 8), material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 20;
    group.add(mesh);
    return { mesh, a, b };
  });
  const joints = FALLBACK_JOINTS.map((name) => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.011, 10, 8), material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 20;
    group.add(mesh);
    return { mesh, name };
  });
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  const mid = new THREE.Vector3();
  function update(positions: Record<string, THREE.Vector3>): boolean {
    let any = false;
    for (const s of segments) {
      const a = positions[s.a];
      const b = positions[s.b];
      if (!a || !b) { s.mesh.visible = false; continue; }
      dir.copy(b).sub(a);
      const len = dir.length();
      if (len < 1e-6) { s.mesh.visible = false; continue; }
      any = true;
      s.mesh.visible = true;
      mid.copy(a).add(b).multiplyScalar(0.5);
      s.mesh.position.copy(mid);
      s.mesh.quaternion.setFromUnitVectors(up, dir.multiplyScalar(1 / len));
      s.mesh.scale.set(1, len, 1);
    }
    for (const j of joints) {
      const p = positions[j.name];
      j.mesh.visible = !!p;
      if (p) { any = true; j.mesh.position.copy(p); }
    }
    group.visible = any;
    return any;
  }
  return { group, update };
}

// Procedural curled-fist hand for controller grips, in grip space:
// a flattened palm, four curled fingers (torus arcs wrapping the grip)
// and a thumb capsule. side 'left'|'right' mirrors the thumb across.
export function createGripHand(side: string, material: Material): Group {
  const group = new THREE.Group();
  const palm = new THREE.Mesh(new THREE.SphereGeometry(0.045, 14, 10), material);
  palm.scale.set(1.15, 0.62, 1.5);
  palm.position.set(0, -0.028, 0.045);
  palm.renderOrder = 20;
  group.add(palm);
  // Curled fingers: partial tori around the grip axis (Z), stacked
  // along Z like fingers wrapped round a handle pointing forward.
  for (let i = 0; i < 4; i++) {
    const finger = new THREE.Mesh(new THREE.TorusGeometry(0.034, 0.0115, 8, 14, 3.9), material);
    finger.position.set(0, 0.004, -0.018 + i * 0.023);
    finger.rotation.z = 2.25; // opening of the arc faces the palm side
    finger.renderOrder = 20;
    group.add(finger);
    const knuckle = new THREE.Mesh(new THREE.SphereGeometry(0.0135, 10, 8), material);
    knuckle.position.set(0, 0.038, -0.018 + i * 0.023);
    knuckle.renderOrder = 20;
    group.add(knuckle);
  }
  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.012, 0.045, 4, 8), material);
  const thumbSide = side === 'left' ? -1 : 1;
  thumb.position.set(thumbSide * 0.045, -0.008, -0.01);
  thumb.rotation.set(0.5, 0, thumbSide * -0.9);
  thumb.renderOrder = 20;
  group.add(thumb);
  return group;
}
