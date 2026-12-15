// pitch.js — the Quidditch pitch: grass oval with a procedural canvas
// texture, three golden hoops at each end, low stands with house-colour
// banners, gradient sky dome, fog and lights. Stands and banners are
// InstancedMesh so the whole scene stays well under the draw-call budget.
// No real-time shadows (Quest 2 frame budget).

import * as THREE from '@iwsdk/core';
import type { Scene, Group, Mesh, InstancedMesh } from '@iwsdk/core';

export const PITCH_LENGTH = 120; // long axis (x), metres
export const PITCH_WIDTH = 45; // short axis (z), metres
export const HOOP_HEIGHTS = [9, 12, 15];
export const HOOP_DIAMETER = 2.5;
const HOOP_X = 52; // hoops sit just inside each end of the oval
const HOOP_Z = [-4.5, 0, 4.5];

const HOUSE_COLORS = [0xc0392b, 0x1e8449, 0x2471a3, 0xf1c40f]; // red green blue yellow

function makePitchTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 384;
  const ctx = canvas.getContext('2d')!;
  // Mowing stripes along the length of the pitch.
  const stripes = 16;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#3d8b37' : '#357a30';
    ctx.fillRect((canvas.width / stripes) * i, 0, canvas.width / stripes, canvas.height);
  }
  // Subtle noise speckle so the grass is not flat colour.
  ctx.fillStyle = 'rgba(0,0,0,0.05)';
  for (let i = 0; i < 2500; i++) {
    ctx.fillRect(Math.random() * canvas.width, Math.random() * canvas.height, 2, 2);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 5;
  // Centre circle and centre line.
  ctx.beginPath();
  ctx.arc(canvas.width / 2, canvas.height / 2, 46, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(canvas.width / 2, 0);
  ctx.lineTo(canvas.width / 2, canvas.height);
  ctx.stroke();
  // Boundary ellipse-ish rectangle inset (the oval edge comes from the
  // circular geometry scaled to an ellipse; this inset line reads as the
  // pitch boundary from the air).
  ctx.strokeRect(14, 14, canvas.width - 28, canvas.height - 28);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function makeSkyDome() {
  const geo = new THREE.SphereGeometry(420, 24, 12);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color(0x2b62a8) },
      mid: { value: new THREE.Color(0x7fb2e0) },
      bottom: { value: new THREE.Color(0xdfeecf) },
    },
    vertexShader: [
      'varying vec3 vPos;',
      'void main() {',
      '  vPos = position;',
      '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
      '}',
    ].join('\n'),
    fragmentShader: [
      'uniform vec3 top;',
      'uniform vec3 mid;',
      'uniform vec3 bottom;',
      'varying vec3 vPos;',
      'void main() {',
      '  float h = normalize(vPos).y;',
      '  vec3 c = h > 0.12 ? mix(mid, top, smoothstep(0.12, 0.65, h))',
      '                    : mix(bottom, mid, smoothstep(-0.08, 0.12, h));',
      '  gl_FragColor = vec4(c, 1.0);',
      '}',
    ].join('\n'),
  });
  const dome = new THREE.Mesh(geo, mat);
  dome.renderOrder = -10;
  return dome;
}

function buildHoops(scene: Scene): Group {
  const group = new THREE.Group();
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xd4af37,
    metalness: 0.9,
    roughness: 0.3,
  });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 0.9 });
  const ringGeo = new THREE.TorusGeometry(HOOP_DIAMETER / 2, 0.11, 10, 32);
  const poleGeo = new THREE.CylinderGeometry(0.09, 0.13, 1, 8);
  const rings = new THREE.InstancedMesh(ringGeo, goldMat, 6);
  const poles = new THREE.InstancedMesh(poleGeo, poleMat, 6);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3(1, 1, 1);
  let idx = 0;
  for (const endX of [-HOOP_X, HOOP_X]) {
    for (let i = 0; i < 3; i++) {
      const h = HOOP_HEIGHTS[i]!;
      const z = HOOP_Z[i]!;
      // Ring plane faces along the pitch (toward the other end).
      e.set(0, Math.PI / 2, 0);
      q.setFromEuler(e);
      pos.set(endX, h, z);
      scl.set(1, 1, 1);
      m.compose(pos, q, scl);
      rings.setMatrixAt(idx, m);
      // Thin pole from the ground to the bottom of the ring, just behind it.
      const poleHeight = h - HOOP_DIAMETER / 2;
      e.set(0, 0, 0);
      q.setFromEuler(e);
      pos.set(endX + (endX > 0 ? 0.35 : -0.35), poleHeight / 2, z);
      scl.set(1, poleHeight, 1);
      m.compose(pos, q, scl);
      poles.setMatrixAt(idx, m);
      idx++;
    }
  }
  rings.instanceMatrix.needsUpdate = true;
  poles.instanceMatrix.needsUpdate = true;
  group.add(rings);
  group.add(poles);
  scene.add(group);
  return group;
}

// Low tiered stands all around the oval (one InstancedMesh) plus hanging
// house-colour banners (another InstancedMesh with per-instance colour).
function buildStands(scene: Scene): { blocks: InstancedMesh; banners: InstancedMesh } {
  const segments = 44;
  const tiers = 3;
  const blockCount = segments * tiers;
  const blockGeo = new THREE.BoxGeometry(7.2, 1.6, 2.2);
  const blockMat = new THREE.MeshStandardMaterial({ color: 0x8a7f72, roughness: 0.95 });
  const blocks = new THREE.InstancedMesh(blockGeo, blockMat, blockCount);
  const bannerGeo = new THREE.PlaneGeometry(1.5, 2.4);
  const bannerMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const banners = new THREE.InstancedMesh(bannerGeo, bannerMat, segments * 2);

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3(1, 1, 1);
  const col = new THREE.Color();
  let bi = 0;
  let ni = 0;
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    // Tangent to the ellipse at angle a: d/da (60cos a, 22.5 sin a).
    // Box local +X rotated by yaw gives (cos yaw, 0, -sin yaw), so
    // yaw = atan2(-tz, tx) aligns the block length with the tangent.
    const yaw = Math.atan2(-(PITCH_WIDTH / 2) * ca, -(PITCH_LENGTH / 2) * sa);
    e.set(0, yaw, 0);
    q.setFromEuler(e);
    for (let t = 0; t < tiers; t++) {
      const f = 1.16 + t * 0.055;
      p.set(ca * (PITCH_LENGTH / 2) * f, 0.8 + t * 1.5, sa * (PITCH_WIDTH / 2) * f + sa * t * 1.2);
      p.z = sa * ((PITCH_WIDTH / 2) * f + t * 1.1);
      m.compose(p, q, s);
      blocks.setMatrixAt(bi++, m);
    }
    // One banner per segment on the front tier, alternating house colours.
    const f = 1.14;
    p.set(ca * (PITCH_LENGTH / 2) * f, 2.6, sa * ((PITCH_WIDTH / 2) * f));
    // Banner faces the pitch centre.
    e.set(0, Math.atan2(-p.x, -p.z), 0);
    q.setFromEuler(e);
    m.compose(p, q, s);
    banners.setMatrixAt(ni, m);
    banners.setColorAt(ni, col.setHex(HOUSE_COLORS[i % 4]));
    ni++;
    // Second banner offset along the tangent.
    const tx = -sa;
    const tz = ca;
    p.x += tx * 3.4;
    p.z += tz * 3.4;
    e.set(0, Math.atan2(-p.x, -p.z), 0);
    q.setFromEuler(e);
    m.compose(p, q, s);
    banners.setMatrixAt(ni, m);
    banners.setColorAt(ni, col.setHex(HOUSE_COLORS[(i + 2) % 4]));
    ni++;
  }
  blocks.count = bi;
  banners.count = ni;
  blocks.instanceMatrix.needsUpdate = true;
  banners.instanceMatrix.needsUpdate = true;
  if (banners.instanceColor) banners.instanceColor.needsUpdate = true;
  scene.add(blocks);
  scene.add(banners);
  return { blocks, banners };
}

// Four corner tower boxes (commentary / score towers) as a single merged
// set of meshes is overkill; one InstancedMesh of stacked boxes suffices.
function buildTowers(scene: Scene): InstancedMesh {
  const geo = new THREE.BoxGeometry(4, 1, 4);
  const mat = new THREE.MeshStandardMaterial({ color: 0x74685a, roughness: 0.95 });
  const towers = new THREE.InstancedMesh(geo, mat, 16);
  const m = new THREE.Matrix4();
  const corners = [
    [62, 26], [-62, 26], [62, -26], [-62, -26],
  ];
  let idx = 0;
  for (const [cx, cz] of corners) {
    for (let lvl = 0; lvl < 4; lvl++) {
      const w = 1 - lvl * 0.12;
      m.makeScale(w, 2.4, w);
      m.setPosition(cx, 1.2 + lvl * 2.4, cz);
      towers.setMatrixAt(idx++, m);
    }
  }
  towers.instanceMatrix.needsUpdate = true;
  scene.add(towers);
  return towers;
}

// Build the whole pitch into `scene`. Returns refs a caller may need.
export function buildPitch(scene: Scene): { field: Mesh; hoops: Group; stands: { blocks: InstancedMesh; banners: InstancedMesh }; towers: InstancedMesh } {
  scene.fog = new THREE.Fog(0xbcd4e8, 90, 340);

  const hemi = new THREE.HemisphereLight(0xcfe5ff, 0x4a6b3a, 1.15);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff2d8, 2.0);
  sun.position.set(60, 90, 30);
  scene.add(sun);

  scene.add(makeSkyDome());

  // Outer apron so the horizon is grass-green, not void.
  const apron = new THREE.Mesh(
    new THREE.CircleGeometry(300, 40),
    new THREE.MeshStandardMaterial({ color: 0x2f652b, roughness: 1 })
  );
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = -0.05;
  scene.add(apron);

  // The oval itself: a circle scaled to 120 x 45 m, planar UVs map the
  // canvas texture across it.
  const field = new THREE.Mesh(
    new THREE.CircleGeometry(1, 48),
    new THREE.MeshStandardMaterial({ map: makePitchTexture(), roughness: 1 })
  );
  field.scale.set(PITCH_LENGTH / 2 + 3, PITCH_WIDTH / 2 + 2, 1);
  field.rotation.x = -Math.PI / 2;
  scene.add(field);

  const hoops = buildHoops(scene);
  const stands = buildStands(scene);
  const towers = buildTowers(scene);
  return { field, hoops, stands, towers };
}

