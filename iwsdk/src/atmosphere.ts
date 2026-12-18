// atmosphere.ts — speed-reactive peripheral wind streaks + golden dust
// motes. Two draw calls. Streaks live on the camera (outer cone, never
// covering central vision). Motes fill the stadium volume and drift in
// a GPU vertex shader. Additive/alpha blend, depthWrite false, no
// alphaTest, no per-instance CPU loops.

import * as THREE from '@iwsdk/core';
import type { InstancedMesh, PerspectiveCamera } from '@iwsdk/core';

export const WIND_STREAK_COUNT = 32;
export const MOTE_COUNT = 150;
export const WIND_CRUISE_MPS = 5.5;

export type AtmosphereVisual = {
  streaks: InstancedMesh;
  motes: InstancedMesh;
  attach: (camera: PerspectiveCamera) => void;
  update: (time: number, speed: number) => void;
};

export function windStreakStrength(speedMps: number): number {
  const s = speedMps > 0 ? speedMps : 0;
  if (s <= WIND_CRUISE_MPS) return 0;
  const t = (s - WIND_CRUISE_MPS) / (14 - WIND_CRUISE_MPS);
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  return k * k;
}

function hash01(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function makeStreakMaterial(uTime: { value: number }, uSpeed: { value: number }): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({
    color: 0xffe6c4,
    transparent: true,
    opacity: 0.7,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
    vertexColors: true,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms['uTime'] = uTime;
    shader.uniforms['uSpeed'] = uSpeed;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uTime;\nuniform float uSpeed;',
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          '{',
          '  float k = smoothstep(5.5, 13.0, uSpeed);',
          '  k *= k;',
          '  vec3 ipos = instanceMatrix[3].xyz;',
          '  float phase = fract(sin(dot(ipos.xy, vec2(12.9898, 78.233))) * 43758.5453);',
          '  transformed.y *= mix(0.05, 1.2, k);',
          '  transformed.y += (fract(uTime * mix(0.15, 1.7, k) + phase) - 0.5) * 0.22;',
          '}',
        ].join('\n'),
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uSpeed;',
      )
      .replace(
        '#include <color_fragment>',
        [
          '#include <color_fragment>',
          '{',
          '  float k = smoothstep(5.5, 13.0, uSpeed);',
          '  k *= k;',
          '  diffuseColor.a *= k;',
          '}',
        ].join('\n'),
      );
  };
  mat.customProgramCacheKey = () => 'quest-wind-streak-v1';
  return mat;
}

function makeMoteMaterial(uTime: { value: number }): THREE.MeshBasicMaterial {
  const mat = new THREE.MeshBasicMaterial({
    color: 0xffd89a,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
    vertexColors: true,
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
          '  vec3 ipos = instanceMatrix[3].xyz;',
          '  float phase = fract(sin(dot(ipos.xz, vec2(12.9898, 78.233))) * 43758.5453) * 6.28318;',
          '  transformed.x += sin(uTime * 0.31 + phase) * 0.85;',
          '  transformed.y += sin(uTime * 0.19 + phase * 1.3) * 0.55;',
          '  transformed.z += cos(uTime * 0.27 + phase * 0.7) * 0.85;',
          // Embers slowly rise and loop through the stadium air.
          '  transformed.y += (fract(uTime * 0.035 + phase * 0.159) - 0.5) * 3.2;',
          '}',
        ].join('\n'),
      );
  };
  mat.customProgramCacheKey = () => 'quest-motes-v1';
  return mat;
}

function buildStreaks(uTime: { value: number }, uSpeed: { value: number }): InstancedMesh {
  const geo = new THREE.PlaneGeometry(0.01, 0.9);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const fade = 1 - Math.min(1, Math.abs(pos.getY(i)) * 2.1);
    col[i * 3] = fade;
    col[i * 3 + 1] = fade;
    col[i * 3 + 2] = fade;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));

  const mesh = new THREE.InstancedMesh(geo, makeStreakMaterial(uTime, uSpeed), WIND_STREAK_COUNT);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 8;
  mesh.name = 'WindStreaks';
  const dummy = new THREE.Object3D();
  for (let i = 0; i < WIND_STREAK_COUNT; i++) {
    const theta = (i / WIND_STREAK_COUNT) * Math.PI * 2 + hash01(i) * 0.28;
    const r = 0.46 + hash01(i + 5) * 0.22;
    dummy.position.set(Math.cos(theta) * r, Math.sin(theta) * r * 0.7, -0.84);
    dummy.rotation.set(-Math.PI / 2, 0, theta * 0.15);
    dummy.scale.set(1, 0.7 + hash01(i + 9) * 0.8, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

function buildMotes(uTime: { value: number }, sunDir: THREE.Vector3): InstancedMesh {
  const geo = new THREE.OctahedronGeometry(0.045, 0);
  const mesh = new THREE.InstancedMesh(geo, makeMoteMaterial(uTime), MOTE_COUNT);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.name = 'DustMotes';
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const warm = new THREE.Color(0xffe2a8);
  const gold = new THREE.Color(0xffc878);
  // Subtle house-colour confetti flecks among the golden dust.
  const flecks = [0x8b1a1a, 0x1a5c38, 0x1b3a6b, 0xe0b020];
  for (let i = 0; i < MOTE_COUNT; i++) {
    const a = hash01(i) * Math.PI * 2;
    const r = 8 + hash01(i + 2) * 58;
    dummy.position.set(
      Math.cos(a) * r * 1.35,
      1.5 + hash01(i + 4) * 22,
      Math.sin(a) * r * 0.7,
    );
    const sc = 0.45 + hash01(i + 8) * 1.4;
    dummy.scale.set(sc, sc, sc);
    dummy.rotation.set(hash01(i + 11) * 2, hash01(i + 13) * 2, 0);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    const lit = Math.max(0, sunDir.y) * 0.3 + hash01(i + 17) * 0.7;
    col.copy(gold).lerp(warm, lit);
    if (hash01(i + 23) > 0.68) col.setHex(flecks[i % flecks.length]!).lerp(warm, 0.35);
    mesh.setColorAt(i, col);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

export function buildAtmosphere(sunDir: THREE.Vector3): AtmosphereVisual {
  const uTime = { value: 0 };
  const uSpeed = { value: 0 };
  const streaks = buildStreaks(uTime, uSpeed);
  const motes = buildMotes(uTime, sunDir);
  return {
    streaks,
    motes,
    attach(camera: PerspectiveCamera) {
      camera.add(streaks);
    },
    update(time: number, speed: number) {
      uTime.value = time;
      uSpeed.value = speed;
    },
  };
}
