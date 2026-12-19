// atmosphere.ts — speed-reactive peripheral wind streaks. One draw
// call. (Pass 5: dust motes deleted — they rendered black since
// Pass 2 because vertexColors was set on colourless octahedron
// geometry, so removal is pixel-identical.) Streaks live on the
// camera (outer cone, never
// covering central vision). Motes fill the stadium volume and drift in
// a GPU vertex shader. Additive/alpha blend, depthWrite false, no
// alphaTest, no per-instance CPU loops.

import * as THREE from '@iwsdk/core';
import type { InstancedMesh, PerspectiveCamera } from '@iwsdk/core';

export const WIND_STREAK_COUNT = 32;
export const WIND_CRUISE_MPS = 5.5;

export type AtmosphereVisual = {
  streaks: InstancedMesh;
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

export function buildAtmosphere(sunDir: THREE.Vector3): AtmosphereVisual {
  const uTime = { value: 0 };
  const uSpeed = { value: 0 };
  const streaks = buildStreaks(uTime, uSpeed);
  return {
    streaks,
    attach(camera: PerspectiveCamera) {
      camera.add(streaks);
    },
    update(time: number, speed: number) {
      uTime.value = time;
      uSpeed.value = speed;
    },
  };
}
