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
  // NOTE: no `transmission` — on Quest 2 a transmissive material forces
  // an extra scene render into a transmission buffer every frame. Plain
  // translucency plus the fresnel rim below reads the same at a fraction
  // of the cost.
  const material = new THREE.MeshPhysicalMaterial({
    color: 0xd7e6f5,
    metalness: 0,
    roughness: 0.22,
    transparent: true,
    opacity: 0.34,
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
// PERF: this used to be 49 separate Meshes per hand (24 segment
// cylinders + 25 joint spheres) — the two 49-mesh groups that pushed
// XR draw calls to ~182. It is now two InstancedMeshes (segments and
// joints); update() packs the visible instances at the front and sets
// `.count`, so a missing joint just drops its instance.
export function createFallbackHand(material: Material): { group: Group; update: (positions: Record<string, THREE.Vector3>) => boolean } {
  const group = new THREE.Group();
  const segMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.009, 0.009, 1, 8), material, FALLBACK_SEGMENTS.length);
  segMesh.frustumCulled = false;
  segMesh.renderOrder = 20;
  segMesh.count = 0;
  group.add(segMesh);
  const jointMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.011, 10, 8), material, FALLBACK_JOINTS.length);
  jointMesh.frustumCulled = false;
  jointMesh.renderOrder = 20;
  jointMesh.count = 0;
  group.add(jointMesh);
  const up = new THREE.Vector3(0, 1, 0);
  const dir = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const dummy = new THREE.Object3D();
  function update(positions: Record<string, THREE.Vector3>): boolean {
    let segCount = 0;
    let any = false;
    for (const [aName, bName] of FALLBACK_SEGMENTS) {
      const a = positions[aName!];
      const b = positions[bName!];
      if (!a || !b) continue;
      dir.copy(b).sub(a);
      const len = dir.length();
      if (len < 1e-6) continue;
      any = true;
      mid.copy(a).add(b).multiplyScalar(0.5);
      dummy.position.copy(mid);
      dummy.quaternion.setFromUnitVectors(up, dir.multiplyScalar(1 / len));
      dummy.scale.set(1, len, 1);
      dummy.updateMatrix();
      segMesh.setMatrixAt(segCount++, dummy.matrix);
    }
    segMesh.count = segCount;
    if (segCount > 0) segMesh.instanceMatrix.needsUpdate = true;
    let jointCount = 0;
    for (const name of FALLBACK_JOINTS) {
      const p = positions[name];
      if (!p) continue;
      dummy.position.copy(p);
      dummy.quaternion.identity();
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      jointMesh.setMatrixAt(jointCount++, dummy.matrix);
    }
    jointMesh.count = jointCount;
    if (jointCount > 0) jointMesh.instanceMatrix.needsUpdate = true;
    group.visible = any;
    return any;
  }
  return { group, update };
}

// Merge small indexed geometries (position/normal/uv) into one
// non-indexed BufferGeometry, each pre-transformed by its matrix.
// Hand-rolled so the grip hand is a single draw call without pulling
// the three addons graph into the bundle.
function mergeTransformedGeometries(parts: { geo: THREE.BufferGeometry; matrix: THREE.Matrix4 }[]): THREE.BufferGeometry {
  let total = 0;
  const chunks: { pos: Float32Array; nor: Float32Array; uv: Float32Array }[] = [];
  const v = new THREE.Vector3();
  const nm = new THREE.Matrix3();
  for (const part of parts) {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo;
    nm.getNormalMatrix(part.matrix);
    const pa = g.attributes.position as THREE.BufferAttribute;
    const na = g.attributes.normal as THREE.BufferAttribute;
    const ua = g.attributes.uv as THREE.BufferAttribute | undefined;
    const count = pa.count;
    const pos = new Float32Array(count * 3);
    const nor = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(pa, i).applyMatrix4(part.matrix);
      pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
      v.fromBufferAttribute(na, i).applyMatrix3(nm).normalize();
      nor[i * 3] = v.x; nor[i * 3 + 1] = v.y; nor[i * 3 + 2] = v.z;
      if (ua) { uv[i * 2] = ua.getX(i); uv[i * 2 + 1] = ua.getY(i); }
    }
    chunks.push({ pos, nor, uv });
    total += count;
  }
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  let off = 0;
  for (const c of chunks) {
    pos.set(c.pos, off * 3);
    nor.set(c.nor, off * 3);
    uv.set(c.uv, off * 2);
    off += c.pos.length / 3;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}

function partMatrix(px: number, py: number, pz: number, rx: number, ry: number, rz: number, sx: number, sy: number, sz: number): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  m.compose(new THREE.Vector3(px, py, pz), q, new THREE.Vector3(sx, sy, sz));
  return m;
}

// Procedural curled-fist hand for controller grips, in grip space:
// a flattened palm, four curled fingers (torus arcs wrapping the grip)
// and a thumb capsule. side 'left'|'right' mirrors the thumb across.
// PERF: all parts are merged into ONE mesh (was 10 meshes per hand).
export function createGripHand(side: string, material: Material): Group {
  const group = new THREE.Group();
  const parts: { geo: THREE.BufferGeometry; matrix: THREE.Matrix4 }[] = [];
  parts.push({
    geo: new THREE.SphereGeometry(0.045, 14, 10),
    matrix: partMatrix(0, -0.028, 0.045, 0, 0, 0, 1.15, 0.62, 1.5),
  });
  // Curled fingers: partial tori around the grip axis (Z), stacked
  // along Z like fingers wrapped round a handle pointing forward.
  for (let i = 0; i < 4; i++) {
    const z = -0.018 + i * 0.023;
    parts.push({
      geo: new THREE.TorusGeometry(0.034, 0.0115, 8, 14, 3.9),
      matrix: partMatrix(0, 0.004, z, 0, 0, 2.25, 1, 1, 1),
    });
    parts.push({
      geo: new THREE.SphereGeometry(0.0135, 10, 8),
      matrix: partMatrix(0, 0.038, z, 0, 0, 0, 1, 1, 1),
    });
  }
  const thumbSide = side === 'left' ? -1 : 1;
  parts.push({
    geo: new THREE.CapsuleGeometry(0.012, 0.045, 4, 8),
    matrix: partMatrix(thumbSide * 0.045, -0.008, -0.01, 0.5, 0, thumbSide * -0.9, 1, 1, 1),
  });
  const merged = new THREE.Mesh(mergeTransformedGeometries(parts), material);
  merged.renderOrder = 20;
  merged.frustumCulled = false;
  group.add(merged);
  return group;
}
