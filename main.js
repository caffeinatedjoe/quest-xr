// main.js — VR Quidditch: catch the golden snitch from a broom.
//
// Comfort rules enforced here: only the rig yaws and translates; the
// camera/rig are never pitched or rolled, motion is exponentially
// smoothed, and a head-locked vignette darkens with speed and turning.
//
// Flight math lives in flight.js, snitch AI in snitch-ai.js (both pure
// and Node-testable). This module owns the three.js scene, XR input and
// the desktop fallback.

import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { XRHandModelFactory } from 'three/addons/webxr/XRHandModelFactory.js';
import {
  MAX_SPEED, SPEED_SMOOTHNESS, TURN_SMOOTHNESS, INPUT_SMOOTHNESS,
  pitchFromDir, yawRightFromDir, pitchDiffDeg, turnDiffDeg, pointingTurnRate,
  pushSpeed, smooth, flightVelocity, applySoftBounds,
  nextGrabLatched, isDesktopMovementCode, stepDesktopThrottle,
} from './flight.js';
import { classifyHandGesture, createGestureDebouncer } from './hand-gesture.js';
import {
  HAND_PROFILE_PATH, HAND_MESH_TIMEOUT_SEC, createHandMaterial,
  applyHandMaterial, createFallbackHand, createGripHand, FALLBACK_JOINTS,
} from './hands.js';
import {
  createSnitchAI, stepSnitch, respawnSnitch, createRng,
} from './snitch-ai.js';
import { buildPitch } from './pitch.js';
import { buildBroom, BROOM_TIP_Z } from './broom.js';
import { buildSnitch } from './snitch.js';
import { createStartPanel, createBroomHud, createCaughtPanel } from './hud.js';
import { createAudio } from './audio.js';

const params = new URLSearchParams(window.location.search);
const viewMode = params.get('view'); // 'overview' | 'side' | null

const statusEl = document.getElementById('status');

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setClearColor(0x7fb2e0, 1); // opaque sky colour behind the dome
renderer.xr.enabled = true;
document.body.appendChild(renderer.domElement);
window.__renderer = renderer;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x7fb2e0);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.05, 900);
camera.rotation.order = 'YXZ';
camera.position.set(0, 1.6, 0);

// Player rig: everything player-mounted (camera, controller grips) hangs
// off this. Only rig.rotation.y and rig.position ever change in flight.
// Starts standing on the pitch at ground level near midfield (rig y=0,
// so the head at rig+1.6 m is at standing eye height). Stationary
// until the broom is grabbed in VR, or a movement key is pressed on
// desktop — there is no auto-cruise.
const rig = new THREE.Group();
rig.position.set(0, 0, 0);
rig.add(camera);
scene.add(rig);

buildPitch(scene);
window.__game = { renderer, scene, rig, camera };

// --- Broom ---------------------------------------------------------------
const broom = buildBroom();
scene.add(broom);
const broomHud = createBroomHud();
broomHud.mesh.position.set(0, 0.19, -0.25);
broomHud.mesh.rotation.x = -0.6;
broom.add(broomHud.mesh);

// --- Snitch ---------------------------------------------------------------
const snitchVisual = buildSnitch();
scene.add(snitchVisual.group);
scene.add(snitchVisual.trail);
scene.add(snitchVisual.burst);
const snitchRng = createRng(1337);
const snitch = createSnitchAI({ x: 2, y: 4, z: -6 });
snitchVisual.resetTrail(snitch.pos);
snitchVisual.group.position.set(snitch.pos.x, snitch.pos.y, snitch.pos.z);

// --- Panels ---------------------------------------------------------------
const startPanel = createStartPanel();
startPanel.position.set(0, 1.7, -4.5);
scene.add(startPanel);

const caughtPanel = createCaughtPanel();
scene.add(caughtPanel.mesh);

// --- Comfort vignette (head-locked, darkens with speed/turn) -------------
function makeVignetteTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 60, 128, 128, 128);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.72, 'rgba(0,0,0,0.25)');
  g.addColorStop(1, 'rgba(0,0,0,0.92)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(canvas);
}
const vignette = new THREE.Mesh(
  new THREE.PlaneGeometry(2.6, 2.6),
  new THREE.MeshBasicMaterial({
    map: makeVignetteTexture(), transparent: true, opacity: 0,
    depthTest: false, depthWrite: false,
  })
);
vignette.position.set(0, 0, -0.7);
vignette.renderOrder = 999;
camera.add(vignette);

// --- Off-screen snitch arrow (head-locked edge indicator) -----------------
const arrowShape = new THREE.Shape();
arrowShape.moveTo(0, 0.045);
arrowShape.lineTo(-0.032, -0.028);
arrowShape.lineTo(0.032, -0.028);
arrowShape.closePath();
const arrow = new THREE.Mesh(
  new THREE.ShapeGeometry(arrowShape),
  new THREE.MeshBasicMaterial({ color: 0xffd777, depthTest: false, depthWrite: false, side: THREE.DoubleSide })
);
arrow.renderOrder = 998;
arrow.visible = false;
camera.add(arrow);

// Cheap blob shadow under the player (no shadow maps on Quest 2).
const blobShadow = new THREE.Mesh(
  new THREE.CircleGeometry(0.7, 20),
  new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false })
);
blobShadow.rotation.x = -Math.PI / 2;
blobShadow.position.y = 0.03;
scene.add(blobShadow);

// --- Controllers + tracked hands -------------------------------------------
// Both are parented to the rig (the standard dolly pattern), NOT to the
// camera: WebXRManager writes their LOCAL matrix straight from the
// reference-space pose, and the XR camera is itself a child of the rig,
// so camera-parenting would multiply in the head pose and put the hands
// in the wrong place. Hand joints are children of the hand group with
// the same reference-space-as-local matrices, so reading them in world
// space (getWorldPosition) is equally correct under the rig.
const controllers = [];
const grips = [];
const hands = [];
const squeezes = [false, false];
const selects = [false, false];
// Per-index input mode: 'controller' (grip squeeze/trigger) or 'hand'
// (tracked-hand fist). Set from the connected input source.
const inputModes = ['controller', 'controller'];
const handMaterial = createHandMaterial();
const handMeshLoaded = [false, false];
const handConnectedAt = [-1e9, -1e9];
const handFallbacks = [];
const handGestureDebouncers = [createGestureDebouncer(), createGestureDebouncer()];
const handStableGesture = ['unknown', 'unknown'];
for (let i = 0; i < 2; i++) {
  const controller = renderer.xr.getController(i);
  rig.add(controller);
  const grip = renderer.xr.getControllerGrip(i);
  rig.add(grip);
  // Stylized translucent grip hand; the physical controller model is
  // not shown (the grip hand replaces it).
  const gripSide = i === 0 ? 'left' : 'right';
  grip.add(createGripHand(gripSide, handMaterial));
  // Tracked-hand skinned mesh ('mesh' profile) with the shared
  // translucent material swapped in on load.
  const hand = renderer.xr.getHand(i);
  rig.add(hand);
  const handFactory = new XRHandModelFactory(null, (object) => {
    applyHandMaterial(object, handMaterial);
    handMeshLoaded[i] = true;
  });
  handFactory.setPath(HAND_PROFILE_PATH);
  hand.add(handFactory.createHandModel(hand, 'mesh'));
  const fallback = createFallbackHand(handMaterial);
  fallback.group.visible = false;
  rig.add(fallback.group);
  handFallbacks.push(fallback);
  controllers.push(controller);
  grips.push(grip);
  hands.push(hand);
  controller.addEventListener('squeezestart', () => { squeezes[i] = true; });
  controller.addEventListener('squeezeend', () => { squeezes[i] = false; });
  controller.addEventListener('selectstart', () => { selects[i] = true; });
  controller.addEventListener('selectend', () => { selects[i] = false; });
  controller.addEventListener('connected', (ev) => {
    audio.ensure();
    inputModes[i] = ev.data && ev.data.hand ? 'hand' : 'controller';
  });
  grip.addEventListener('connected', (ev) => {
    if (!ev.data || !ev.data.hand) inputModes[i] = 'controller';
  });
  hand.addEventListener('connected', (ev) => {
    if (ev.data && ev.data.hand) {
      inputModes[i] = 'hand';
      handConnectedAt[i] = simTime;
    }
  });
  hand.addEventListener('disconnected', () => {
    handGestureDebouncers[i].reset();
    handStableGesture[i] = 'unknown';
    handMeshLoaded[i] = false;
    handConnectedAt[i] = -1e9;
  });
}

// --- Audio + best time -----------------------------------------------------
const audio = createAudio();
const BEST_KEY = 'quidditch-best-sec';
let bestSec = null;
try {
  const raw = window.localStorage.getItem(BEST_KEY);
  if (raw) {
    const v = parseFloat(raw);
    if (isFinite(v) && v > 0) bestSec = v;
  }
} catch (err) { /* storage unavailable; best time just will not persist */ }
function saveBest() {
  try {
    if (bestSec != null) window.localStorage.setItem(BEST_KEY, String(bestSec));
  } catch (err) { /* ignore */ }
}

// --- VR entry button (VR only; no passthrough/AR code) --------------------
const vrButton = VRButton.createButton(renderer, {
  optionalFeatures: ['local-floor', 'hand-tracking'],
});
document.body.appendChild(vrButton);
if (viewMode) {
  statusEl.textContent =
    'Desktop preview (?view=' + viewMode + '). VR needs the Quest browser: open the HTTPS link and tap Enter VR.';
} else {
  statusEl.textContent =
    'You start standing still: grab the broom in VR, or press a movement key (WASD, arrows, Space) on desktop. Mouse look alone does not move you. ' +
    'VR needs the Quest browser — open the HTTPS link on your Quest 2 and tap Enter VR.';
}
renderer.xr.addEventListener('sessionstart', () => {
  audio.ensure();
  audio.startBuzz();
  startPanel.visible = false;
  roundStart = simTime;
  // Entering VR starts stationary: nothing moves until the first grab.
  speedSmooth = 0;
  turnSmooth = 0;
  held = false;
  steeringHand = -1;
  grabbingHands[0] = false;
  grabbingHands[1] = false;
  smYawOffsetDeg = 0;
  smPitchOffsetDeg = 0;
  smPushM = 0;
});
renderer.xr.addEventListener('sessionend', () => {
  audio.stopBuzz();
  held = false;
  steeringHand = -1;
  grabbingHands[0] = false;
  grabbingHands[1] = false;
  squeezes[0] = false;
  squeezes[1] = false;
  selects[0] = false;
  selects[1] = false;
  for (const d of handGestureDebouncers) d.reset();
});

// --- Desktop input -----------------------------------------------------------
const keys = new Set();
let dragging = false;
let lastPointer = { x: 0, y: 0 };
let desktopStarted = false;
window.addEventListener('keydown', (ev) => {
  keys.add(ev.code);
  if (isDesktopMovementCode(ev.code)) desktopStarted = true;
  if (ev.code === 'Space') ev.preventDefault();
  audio.ensure();
});
window.addEventListener('keyup', (ev) => { keys.delete(ev.code); });
renderer.domElement.addEventListener('pointerdown', (ev) => {
  audio.ensure();
  if (!viewMode && !renderer.xr.isPresenting) {
    renderer.domElement.requestPointerLock && renderer.domElement.requestPointerLock();
  }
  dragging = true;
  lastPointer.x = ev.clientX;
  lastPointer.y = ev.clientY;
});
window.addEventListener('pointerup', () => { dragging = false; });
let desktopPitchDeg = 0; // from mouse look; positive = looking up = climb
// 0 at load: nothing moves until the first movement-key press. Mouse
// look may rotate the view before that, but never translates.
let desktopThrottle = 0;
window.addEventListener('mousemove', (ev) => {
  if (viewMode || renderer.xr.isPresenting) return;
  const locked = document.pointerLockElement === renderer.domElement;
  let dx = 0;
  let dy = 0;
  if (locked) {
    dx = ev.movementX || 0;
    dy = ev.movementY || 0;
  } else if (dragging) {
    dx = ev.clientX - lastPointer.x;
    dy = ev.clientY - lastPointer.y;
    lastPointer.x = ev.clientX;
    lastPointer.y = ev.clientY;
  } else {
    return;
  }
  // Mouse right turns the rig right (rotation.y decreases for a right turn).
  rig.rotation.y -= dx * 0.0022;
  desktopPitchDeg = Math.max(-45, Math.min(45, desktopPitchDeg - dy * 0.12));
  camera.rotation.y = 0;
  camera.rotation.x = (desktopPitchDeg * Math.PI) / 180;
});

// --- ?view= screenshot placements ---------------------------------------------
// In view modes the snitch AI is not stepped; the snitch is parked at
// viewSnitchPos (re-placed every frame in update) at a spot chosen to be
// in frame for that view. Both framings pull far enough back that the
// hoops at BOTH ends of the pitch are in frame.
const viewSnitchPos = { x: 10, y: 10, z: 0 };
if (viewMode === 'overview') {
  // Beyond the east end, looking down the length (-X): the east hoops
  // sit large in the foreground and the west hoops beyond them, so both
  // ends read in one frame. Parked snitch near the centre line.
  rig.position.set(85, 26, 0);
  rig.rotation.y = Math.PI / 2; // face -X, down the length of the pitch
  camera.position.set(0, 0, 0);
  camera.rotation.set(-0.26, 0, 0);
  viewSnitchPos.x = 10; viewSnitchPos.y = 10; viewSnitchPos.z = 0;
  snitch.pos.x = viewSnitchPos.x; snitch.pos.y = viewSnitchPos.y; snitch.pos.z = viewSnitchPos.z;
  snitchVisual.resetTrail(snitch.pos);
} else if (viewMode === 'side') {
  // High on the south side looking across (-Z): far enough back that
  // both hoop stands (x = +/-52) fit left and right in the frame.
  rig.position.set(0, 20, 78);
  rig.rotation.y = 0; // face -Z across the pitch from the stands side
  camera.position.set(0, 0, 0);
  camera.rotation.set(-0.2, 0, 0);
  viewSnitchPos.x = -8; viewSnitchPos.y = 7; viewSnitchPos.z = 8;
  snitch.pos.x = viewSnitchPos.x; snitch.pos.y = viewSnitchPos.y; snitch.pos.z = viewSnitchPos.z;
  snitchVisual.resetTrail(snitch.pos);
}
window.__game.snitch = snitch;

// --- Flight / game state ------------------------------------------------------
// All temporaries are preallocated at module scope: the loop never
// allocates vectors in the hot path.
let simTime = 0;
let roundStart = 0;
let snitchAlive = true;
let respawnIn = -1;
let lastCatchSec = 0;
let speedSmooth = 0;
let turnSmooth = 0; // deg/s, positive = right
let held = false; // broom grabbed (VR). Desktop holds it implicitly.
const grabbingHands = [false, false];
// Point-to-steer: the FIRST hand to grab steers; a second grabbing hand
// is ignored for steering. -1 = nobody steering.
let steeringHand = -1;
let neutralPitchDeg = 0;
let neutralRelYawDeg = 0; // hand yaw minus rig heading, recorded at grab
// Smoothed raw steering inputs (150 ms exponential, before deadzones).
let smYawOffsetDeg = 0;
let smPitchOffsetDeg = 0;
let smPushM = 0;
let broomParked = false; // released broom left floating where it was dropped
let hasGrabbed = false;

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpC = new THREE.Vector3();
const tmpD = new THREE.Vector3();
const tmpDir = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const dummy = new THREE.Object3D();
const broomDirV = new THREE.Vector3(0, 0, -1);
// Steering hand position at grab in RIG space (world position converted
// into the rig's local space). Push is the displacement from this point
// along the rig forward (-Z local), so rig motion itself never counts
// as pushing; only moving the hand relative to your body does.
const steeringGrabRigPos = new THREE.Vector3();
const plainPos = { x: 0, y: 0, z: 0 };
const plainVel = { x: 0, y: 0, z: 0 };
const plainFwd = { x: 0, y: 0, z: -1 };
const plainDir = { x: 0, y: 0, z: -1 };
const plainHead = { x: 0, y: 1.6, z: 0 };
// Active-camera forward/up as plain numbers for the audio listener. No
// per-frame allocation: refilled from the same preallocated temps.
const plainCamFwd = { x: 0, y: 0, z: -1 };
const plainCamUp = { x: 0, y: 1, z: 0 };
const catchPos = new THREE.Vector3();
const gripPos = [new THREE.Vector3(), new THREE.Vector3()];
// Tracked-hand wrist world positions (the hand-mode grab/catch point).
const wristPos = [new THREE.Vector3(), new THREE.Vector3()];
// Per-index steering source position in world space: grip position in
// controller mode, wrist position in hand mode. Refreshed every frame.
const sourcePos = [new THREE.Vector3(), new THREE.Vector3()];
// Plain {x,y,z} joint positions per hand for the pure gesture module,
// plus rig-space Vector3s for the capsule fallback. Preallocated.
const plainJoints = [{}, {}];
const rigJoints = [{}, {}];
for (let i = 0; i < 2; i++) {
  for (const name of FALLBACK_JOINTS) {
    plainJoints[i][name] = { x: 0, y: 0, z: 0 };
    rigJoints[i][name] = new THREE.Vector3();
  }
}
const RIG_BOUNDS = { minY: 0, maxY: 26 };

function triggerValue(i) {
  const src = controllers[i].inputSource;
  const pad = src && src.gamepad;
  if (pad && pad.buttons && pad.buttons[0]) return pad.buttons[0].value || 0;
  return selects[i] ? 1 : 0;
}

// Distance from point p to the broom handle segment (in world space).
function distanceToHandle(p) {
  // Segment from tip to rear. broomDirV points to the nose (local -Z),
  // so the rear point is pos - dir*half.
  const half = 0.75;
  const ax = broom.position.x + broomDirV.x * half; // tip (front)
  const ay = broom.position.y + broomDirV.y * half;
  const az = broom.position.z + broomDirV.z * half;
  const bx = broom.position.x - broomDirV.x * half; // rear
  const by = broom.position.y - broomDirV.y * half;
  const bz = broom.position.z - broomDirV.z * half;
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const len2 = abx * abx + aby * aby + abz * abz || 1e-9;
  let t = ((p.x - ax) * abx + (p.y - ay) * aby + (p.z - az) * abz) / len2;
  t = Math.max(0, Math.min(1, t));
  const qx = ax + abx * t;
  const qy = ay + aby * t;
  const qz = az + abz * t;
  return Math.hypot(p.x - qx, p.y - qy, p.z - qz);
}

// Pointing direction (world, normalised) of hand i. Controller mode:
// -Z of the grip space. Tracked hand: wrist -> middle-finger proximal
// (knuckle) joint — chosen because that segment keeps pointing along
// the hand's extension direction even with the fingers curled into a
// fist (the fingertip direction would swing as the fist closes).
// plainJoints[i] must be current in hand mode. Falls back to rig
// forward when degenerate. Writes into `out` and returns it.
function pointingDir(i, out) {
  if (inputModes[i] === 'hand') {
    const w = plainJoints[i]['wrist'];
    const m = plainJoints[i]['middle-finger-phalanx-proximal'];
    out.set(m.x - w.x, m.y - w.y, m.z - w.z);
    if (out.lengthSq() < 1e-10) {
      const idx = plainJoints[i]['index-finger-phalanx-proximal'];
      out.set(idx.x - w.x, idx.y - w.y, idx.z - w.z);
    }
  } else {
    grips[i].getWorldDirection(out); // +Z of grip space; pointing is -Z
    out.multiplyScalar(-1);
  }
  if (out.lengthSq() < 1e-10) out.set(plainFwd.x, 0, plainFwd.z);
  out.normalize();
  return out;
}

// Capture the neutral steering pose when hand i becomes the steering
// hand (first grab, or promotion when the previous steering hand let
// go while the other still holds): neutral pitch, neutral yaw relative
// to the current rig heading, and the hand's rig-space grab position
// for push-to-speed. Smoothed inputs restart at zero so the capture
// itself never steers. Callers must have sourcePos[]/plainJoints[]
// current and plainFwd set for this frame.
function captureSteering(i) {
  steeringHand = i;
  pointingDir(i, tmpDir);
  plainDir.x = tmpDir.x; plainDir.y = tmpDir.y; plainDir.z = tmpDir.z;
  neutralPitchDeg = pitchFromDir(plainDir);
  const heading = yawRightFromDir(plainFwd);
  neutralRelYawDeg = ((yawRightFromDir(plainDir) - heading + 540) % 360) - 180;
  tmpA.copy(sourcePos[i]);
  rig.worldToLocal(tmpA);
  steeringGrabRigPos.copy(tmpA);
  smYawOffsetDeg = 0;
  smPitchOffsetDeg = 0;
  smPushM = 0;
}

// Refresh tracked-hand joint positions (world) for hand i into
// plainJoints[i], plus wristPos. Returns false when the hand has no
// usable joints this frame.
function refreshHandJoints(i) {
  const joints = hands[i].joints;
  const wristJoint = joints && joints['wrist'];
  if (!wristJoint || !wristJoint.visible) return false;
  let any = false;
  for (const name of FALLBACK_JOINTS) {
    const j = joints[name];
    if (j && j.visible) {
      j.getWorldPosition(tmpC);
      const p = plainJoints[i][name];
      p.x = tmpC.x; p.y = tmpC.y; p.z = tmpC.z;
      any = true;
    }
  }
  if (any) wristPos[i].set(
    plainJoints[i]['wrist'].x, plainJoints[i]['wrist'].y, plainJoints[i]['wrist'].z
  );
  return any;
}

// Show/update the capsule fallback for hand i: needed in hand mode
// when the skinned mesh never arrived (load failure). Positions are
// converted world -> rig space because the fallback group hangs off
// the rig, like the joints themselves.
function updateHandFallback(i) {
  const show =
    inputModes[i] === 'hand' && hands[i].visible && !handMeshLoaded[i] &&
    simTime - handConnectedAt[i] > HAND_MESH_TIMEOUT_SEC;
  const fb = handFallbacks[i];
  if (!show) {
    fb.group.visible = false;
    return;
  }
  for (const name of FALLBACK_JOINTS) {
    const p = plainJoints[i][name];
    const v = rigJoints[i][name];
    v.set(p.x, p.y, p.z);
    rig.worldToLocal(v);
  }
  fb.update(rigJoints[i]);
}

function onCatch() {
  const elapsed = simTime - roundStart;
  lastCatchSec = elapsed;
  if (bestSec == null || elapsed < bestSec) {
    bestSec = elapsed;
    saveBest();
  }
  catchPos.set(snitch.pos.x, snitch.pos.y, snitch.pos.z);
  snitchVisual.triggerBurst(snitch.pos);
  audio.chime();
  caughtPanel.show(elapsed, bestSec);
  caughtPanel.mesh.position.copy(catchPos);
  snitchAlive = false;
  snitchVisual.group.visible = false;
  snitchVisual.trail.visible = false;
  respawnIn = 4;
}

function placeBroomAtAnchor(dt) {
  // Rest pose: waist height in front of the player, horizontal, pointing
  // along the rig forward (pitched by desktop mouse look on desktop).
  camera.getWorldPosition(tmpA);
  tmpA.x += plainFwd.x * 1.0;
  tmpA.z += plainFwd.z * 1.0;
  tmpA.y -= 0.65;
  const f = 1 - Math.exp(-6 * dt);
  broom.position.lerp(tmpA, f);
  let pitchRad = 0;
  if (!renderer.xr.isPresenting && !viewMode) pitchRad = (desktopPitchDeg * Math.PI) / 180;
  tmpDir.set(plainFwd.x * Math.cos(pitchRad), Math.sin(pitchRad), plainFwd.z * Math.cos(pitchRad));
  dummy.position.copy(broom.position);
  dummy.up.set(0, 1, 0);
  tmpB.copy(broom.position).addScaledVector(tmpDir, -1); // +Z faces target: aim backwards so -Z nose leads
  dummy.lookAt(tmpB);
  broom.quaternion.slerp(dummy.quaternion, f);
}

// --- Per-frame update ---------------------------------------------------------
const clock = new THREE.Clock();
let hudTimer = 0;

function update(dt) {
  simTime += dt;
  const presenting = renderer.xr.isPresenting;

  // Rig forward (horizontal) as plain numbers for the pure flight math.
  const yaw = rig.rotation.y;
  plainFwd.x = -Math.sin(yaw);
  plainFwd.z = -Math.cos(yaw);
  plainFwd.y = 0;

  let targetSpeed = 0;
  let targetTurn = 0; // deg/s, positive = right
  let pitchInput = 0; // deg beyond neutral, positive = climb

  if (viewMode) {
    // Screenshot placement: hold still; the snitch is parked (see below).
    targetSpeed = 0;
  } else if (presenting) {
    // Per-hand world positions and grab inputs. Controllers grab by
    // squeezing near the handle; tracked hands grab by holding a fist
    // (debounced ~100 ms) with the wrist near the handle. The 0.4 m
    // proximity check applies only to the initial grab: once latched,
    // a hand stays grabbed until the squeeze ends / the hand opens,
    // even if pushing the steering hand forward drifts it past 0.4 m.
    const intentGrab = [false, false];
    const nearHandle = [false, false];
    for (let i = 0; i < 2; i++) {
      grips[i].getWorldPosition(gripPos[i]);
      let gestureHeld = false;
      if (inputModes[i] === 'hand') {
        if (refreshHandJoints(i)) {
          const rawState = classifyHandGesture(plainJoints[i]).state;
          handStableGesture[i] = handGestureDebouncers[i].update(rawState, dt);
        }
        gestureHeld = handStableGesture[i] === 'fist';
        sourcePos[i].copy(wristPos[i]);
      } else {
        handStableGesture[i] = 'unknown';
        sourcePos[i].copy(gripPos[i]);
      }
      updateHandFallback(i);
      intentGrab[i] = inputModes[i] === 'hand' ? gestureHeld : squeezes[i];
      nearHandle[i] = distanceToHandle(sourcePos[i]) < 0.4;
    }
    const latchedGrab = [false, false];
    for (let i = 0; i < 2; i++) {
      latchedGrab[i] = nextGrabLatched(grabbingHands[i], intentGrab[i], nearHandle[i]);
    }

    // Grab state machine (point-to-steer, one steering hand): the first
    // hand to grab captures neutral + push origin and steers. A second
    // hand may hold on but is ignored for steering. If the steering
    // hand lets go while the other still holds, the other is promoted
    // and re-captures neutral, so the switch causes no jump. Releasing
    // every hand hovers (targets stay 0; speedSmooth decays smoothly).
    if (!held) {
      let first = -1;
      for (let i = 0; i < 2; i++) {
        if (latchedGrab[i] && !grabbingHands[i]) {
          grabbingHands[i] = true;
          if (first < 0) first = i;
        }
      }
      if (grabbingHands[0] || grabbingHands[1]) {
        held = true;
        hasGrabbed = true;
        broomParked = false;
        startPanel.visible = false;
        captureSteering(first < 0 ? (grabbingHands[0] ? 0 : 1) : first);
      }
    } else {
      let steeringReleased = false;
      for (let i = 0; i < 2; i++) {
        const wasGrabbing = grabbingHands[i];
        grabbingHands[i] = latchedGrab[i];
        if (wasGrabbing && !latchedGrab[i] && i === steeringHand) {
          steeringReleased = true;
        }
        // A hand that was not grabbing joins only via the initial
        // proximity check inside nextGrabLatched (passenger, never steers).
      }
      if (!grabbingHands[0] && !grabbingHands[1]) {
        held = false;
        steeringHand = -1;
        broomParked = true;
      } else if (steeringReleased) {
        captureSteering(grabbingHands[0] ? 0 : 1);
      }
    }

    if (held && steeringHand >= 0) {
      const si = steeringHand;
      pointingDir(si, tmpDir);
      // Broom visual follows the steering hand, nose along its pointing.
      tmpA.copy(sourcePos[si]).addScaledVector(tmpDir, 0.3);
      const f = 1 - Math.exp(-20 * dt);
      broom.position.lerp(tmpA, f);
      dummy.position.copy(broom.position);
      dummy.up.set(0, 1, 0);
      tmpB.copy(broom.position).addScaledVector(tmpDir, -1); // +Z faces target: aim backwards so -Z nose leads
      dummy.lookAt(tmpB);
      broom.quaternion.slerp(dummy.quaternion, f);

      // Raw offsets from neutral, smoothed (150 ms) BEFORE deadzones.
      plainDir.x = tmpDir.x; plainDir.y = tmpDir.y; plainDir.z = tmpDir.z;
      const rawPitch = pitchDiffDeg(pitchFromDir(plainDir), neutralPitchDeg);
      const rawYaw = turnDiffDeg(
        yawRightFromDir(plainDir), yawRightFromDir(plainFwd), neutralRelYawDeg
      );
      smPitchOffsetDeg = smooth(smPitchOffsetDeg, rawPitch, dt, INPUT_SMOOTHNESS);
      // Yaw smoothing is wrap-aware so offsets near +/-180 do not spin.
      const yawDelta = ((rawYaw - smYawOffsetDeg + 540) % 360) - 180;
      smYawOffsetDeg += yawDelta * (1 - Math.exp(-INPUT_SMOOTHNESS * Math.max(0, dt)));
      // Push: steering hand displacement from its rig-space grab point
      // along rig forward (-Z local => grab.z - current.z).
      tmpA.copy(sourcePos[si]);
      rig.worldToLocal(tmpA);
      const rawPush = steeringGrabRigPos.z - tmpA.z;
      smPushM = smooth(smPushM, rawPush, dt, INPUT_SMOOTHNESS);

      pitchInput = smPitchOffsetDeg; // + = pointing up = climb
      targetTurn = pointingTurnRate(smYawOffsetDeg); // + = right
      const trig = inputModes[si] === 'controller' ? triggerValue(si) : 0;
      targetSpeed = pushSpeed(smPushM, trig);
    }
  } else if (desktopStarted) {
    // Desktop after the first movement key: mouse pitch steers
    // climb/dive, A/D add turn, W raises throttle, S lowers it
    // toward 0, releasing W/S eases to a hover, Space boosts
    // while held. Before the first key press nothing moves.
    desktopThrottle = stepDesktopThrottle(
      desktopThrottle, keys.has('KeyW'), keys.has('KeyS'), dt
    );
    targetSpeed = keys.has('Space') ? MAX_SPEED : desktopThrottle;
    pitchInput = desktopPitchDeg;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) targetTurn -= 45;
    if (keys.has('KeyD') || keys.has('ArrowRight')) targetTurn += 45;
    if (keys.has('ArrowUp')) pitchInput = 30;
    if (keys.has('ArrowDown')) pitchInput = -30;
  }
  // else: desktop before the first movement key — targetSpeed,
  // targetTurn and pitchInput stay 0, so the player stands still
  // even though mouse look may have rotated the view.

  // Smooth speed/turn, then move only the rig (yaw + translation).
  speedSmooth = smooth(speedSmooth, targetSpeed, dt, SPEED_SMOOTHNESS);
  turnSmooth = smooth(turnSmooth, targetTurn, dt, TURN_SMOOTHNESS);
  if (!viewMode) {
    rig.rotation.y -= (turnSmooth * Math.PI) / 180 * dt; // +turn = right
    flightVelocity(plainFwd, pitchInput, speedSmooth, plainVel);
    plainPos.x = rig.position.x + plainVel.x * dt;
    plainPos.y = rig.position.y + plainVel.y * dt;
    plainPos.z = rig.position.z + plainVel.z * dt;
    applySoftBounds(plainPos, plainVel, null, RIG_BOUNDS);
    rig.position.set(plainPos.x, plainPos.y, plainPos.z);
  }

  // Broom rest pose when not held: stays where dropped unless left far
  // behind, then it flies back to in front of the player.
  if (!held && !presenting) {
    placeBroomAtAnchor(dt);
  } else if (!held && presenting) {
    camera.getWorldPosition(tmpA);
    const distToPlayer = broom.position.distanceTo(tmpA);
    if (!broomParked || distToPlayer > 3.5) placeBroomAtAnchor(dt);
  }
  broomDirV.set(0, 0, -1).applyQuaternion(broom.quaternion);

  // Snitch AI + visuals. Camera world pose here is world-intended
  // (snitch AI, caught panel, audio listener, glow sizing).
  camera.getWorldPosition(tmpA);
  plainHead.x = tmpA.x; plainHead.y = tmpA.y; plainHead.z = tmpA.z;
  // Positional audio: listener rides the active camera every frame.
  camera.getWorldDirection(tmpB);
  plainCamFwd.x = tmpB.x; plainCamFwd.y = tmpB.y; plainCamFwd.z = tmpB.z;
  camera.getWorldQuaternion(tmpQuat);
  tmpC.set(0, 1, 0).applyQuaternion(tmpQuat);
  plainCamUp.x = tmpC.x; plainCamUp.y = tmpC.y; plainCamUp.z = tmpC.z;
  audio.updateListener(plainHead, plainCamFwd, plainCamUp);
  if (viewMode) {
    // Parked for screenshots: AI not stepped, fixed in-frame spot.
    snitch.pos.x = viewSnitchPos.x; snitch.pos.y = viewSnitchPos.y; snitch.pos.z = viewSnitchPos.z;
    snitch.vel.x = 0; snitch.vel.y = 0; snitch.vel.z = 0;
    snitchVisual.group.visible = true;
    snitchVisual.trail.visible = true;
    snitchVisual.update(snitch.pos, dt, simTime, plainHead);
  } else if (snitchAlive) {
    stepSnitch(snitch, plainHead, dt, snitchRng);
    snitchVisual.update(snitch.pos, dt, simTime, plainHead);
    audio.setBuzzPosition(snitch.pos.x, snitch.pos.y, snitch.pos.z);
    // Face along velocity when moving.
    const sp2 =
      snitch.vel.x * snitch.vel.x + snitch.vel.y * snitch.vel.y + snitch.vel.z * snitch.vel.z;
    if (sp2 > 0.25) {
      tmpB.set(snitch.pos.x + snitch.vel.x, snitch.pos.y + snitch.vel.y, snitch.pos.z + snitch.vel.z);
      snitchVisual.group.lookAt(tmpB);
    }
  } else {
    snitchVisual.update(snitch.pos, dt, simTime, plainHead); // wings/trail settle; group hidden
    respawnIn -= dt;
    if (respawnIn <= 0) {
      respawnSnitch(snitch, snitchRng);
      snitchVisual.resetTrail(snitch.pos);
      snitchVisual.group.visible = true;
      snitchVisual.trail.visible = true;
      caughtPanel.hide();
      snitchAlive = true;
      roundStart = simTime;
    }
  }
  // Caught panel faces the player while shown.
  if (caughtPanel.mesh.visible) {
    caughtPanel.mesh.position.copy(catchPos);
    caughtPanel.mesh.lookAt(tmpA.x, tmpA.y, tmpA.z);
  }

  // Catch detection: hands/grips within 0.35 m, broom tip within 0.6 m.
  // Disabled in view modes, where the snitch is parked for screenshots.
  if (snitchAlive && !viewMode) {
    let caught = false;
    tmpB.set(snitch.pos.x, snitch.pos.y, snitch.pos.z);
    if (presenting) {
      for (let i = 0; i < 2; i++) {
        if (tmpB.distanceTo(gripPos[i]) < 0.35) caught = true;
        // Tracked hand: the hand itself (wrist point) catches too.
        if (inputModes[i] === 'hand' && tmpB.distanceTo(wristPos[i]) < 0.35) {
          caught = true;
        }
      }
    }
    tmpC.set(0, 0, BROOM_TIP_Z);
    broom.localToWorld(tmpC);
    if (tmpB.distanceTo(tmpC) < 0.6) caught = true;
    if (caught) onCatch();
  }

  // Blob shadow follows the player on the ground.
  blobShadow.position.x = rig.position.x;
  blobShadow.position.z = rig.position.z;
  const shadowScale = 1 + rig.position.y * 0.05;
  blobShadow.scale.set(shadowScale, shadowScale, 1);
  blobShadow.material.opacity = Math.max(0.05, 0.32 - rig.position.y * 0.01);

  // Comfort vignette: proportional to speed and turn rate.
  const vig =
    (speedSmooth / MAX_SPEED) * 0.55 + (Math.abs(turnSmooth) / 70) * 0.4;
  vignette.material.opacity = Math.max(0, Math.min(0.85, vig));

  // Off-screen arrow toward the snitch.
  updateArrow();

  // Broom HUD at ~10 Hz; its canvas only redraws when values change.
  hudTimer -= dt;
  if (hudTimer <= 0) {
    hudTimer = 0.1;
    const t = snitchAlive ? simTime - roundStart : lastCatchSec;
    broomHud.update(t, bestSec, speedSmooth);
  }
}

function updateArrow() {
  if (!snitchAlive || viewMode) {
    arrow.visible = false;
    return;
  }
  camera.updateMatrixWorld();
  tmpA.set(snitch.pos.x, snitch.pos.y, snitch.pos.z).applyMatrix4(camera.matrixWorldInverse);
  // tmpA is now in camera space; forward is -Z.
  const horiz = Math.hypot(tmpA.x, tmpA.y);
  const angle = Math.atan2(horiz, -tmpA.z); // 0 = centre of view
  const dist = Math.hypot(tmpA.x, tmpA.y, tmpA.z);
  if (angle < 0.9 || dist < 3 || horiz < 1e-6) {
    arrow.visible = false;
    return;
  }
  arrow.visible = true;
  const nx = tmpA.x / horiz;
  const ny = tmpA.y / horiz;
  arrow.position.set(nx * 0.3, ny * 0.3, -0.5);
  arrow.rotation.set(0, 0, Math.atan2(ny, nx) - Math.PI / 2);
}

// Initial broom pose: horizontal, waist height, in front of the player.
broom.position.set(0, rig.position.y + 0.95, rig.position.z - 1.0);
broomDirV.set(0, 0, -1);
if (viewMode) {
  // Keep the broom out of the screenshot framing centre in view modes.
  broom.position.set(rig.position.x, rig.position.y + 1.05, rig.position.z);
  broom.visible = false;
  broomHud.mesh.visible = false;
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  update(dt);
  renderer.render(scene, camera);
});




