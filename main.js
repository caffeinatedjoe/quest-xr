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
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import {
  MAX_SPEED, CRUISE_SPEED, SPEED_SMOOTHNESS, TURN_SMOOTHNESS,
  pitchFromDir, yawRightFromDir, pitchDiffDeg, turnDiffDeg, turnRate,
  throttleSpeed, smooth, flightVelocity, applySoftBounds,
} from './flight.js';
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
// Starts airborne (rig y=2, so the desktop head at rig+1.6 m sits at
// 3.6 m) instead of at y=0 where the soft floor clamp would snap it up.
const rig = new THREE.Group();
rig.position.set(0, 2, 20);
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
startPanel.position.set(0, 2.4, 15.5);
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

// --- Controllers -----------------------------------------------------------
const controllers = [];
const grips = [];
const squeezes = [false, false];
const selects = [false, false];
const modelFactory = new XRControllerModelFactory();
for (let i = 0; i < 2; i++) {
  // Parent controllers/grips to the rig (the standard dolly pattern), NOT
  // to the camera: WebXRManager writes their LOCAL matrix straight from
  // the reference-space pose, and the XR camera is itself a child of the
  // rig, so camera-parenting would multiply in the head pose and put the
  // hands in the wrong place.
  const controller = renderer.xr.getController(i);
  rig.add(controller);
  const grip = renderer.xr.getControllerGrip(i);
  rig.add(grip);
  const model = modelFactory.createControllerModel(grip);
  grip.add(model);
  controllers.push(controller);
  grips.push(grip);
  controller.addEventListener('squeezestart', () => { squeezes[i] = true; });
  controller.addEventListener('squeezeend', () => { squeezes[i] = false; });
  controller.addEventListener('selectstart', () => { selects[i] = true; });
  controller.addEventListener('selectend', () => { selects[i] = false; });
  controller.addEventListener('connected', () => { audio.ensure(); });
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
    'Desktop: WASD + mouse fly, Space boosts, click to lock the mouse. ' +
    'VR needs the Quest browser — open the HTTPS link on your Quest 2 and tap Enter VR.';
}
renderer.xr.addEventListener('sessionstart', () => {
  audio.ensure();
  audio.startBuzz();
  startPanel.visible = false;
  roundStart = simTime;
});
renderer.xr.addEventListener('sessionend', () => {
  audio.stopBuzz();
});

// --- Desktop input -----------------------------------------------------------
const keys = new Set();
let dragging = false;
let lastPointer = { x: 0, y: 0 };
window.addEventListener('keydown', (ev) => {
  keys.add(ev.code);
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
let desktopThrottle = CRUISE_SPEED;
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
let neutralPitchDeg = 0;
let neutralRelYawDeg = 0;
let frontHand = -1;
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
// Head position at grab in RIG space (camera.position, since the camera's
// parent is the rig). Lean is the rig-space X offset from this point, so
// it stays correct however far the rig itself has moved or yawed since.
const headAtGrabRig = new THREE.Vector3();
const plainPos = { x: 0, y: 0, z: 0 };
const plainVel = { x: 0, y: 0, z: 0 };
const plainFwd = { x: 0, y: 0, z: -1 };
const plainDir = { x: 0, y: 0, z: -1 };
const plainHead = { x: 0, y: 3.6, z: 20 };
// Active-camera forward/up as plain numbers for the audio listener. No
// per-frame allocation: refilled from the same preallocated temps.
const plainCamFwd = { x: 0, y: 0, z: -1 };
const plainCamUp = { x: 0, y: 1, z: 0 };
const catchPos = new THREE.Vector3();
const gripPos = [new THREE.Vector3(), new THREE.Vector3()];
const RIG_BOUNDS = { minY: 0.3, maxY: 26 };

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

// Front hand = grabbing hand farther forward along the rig forward.
// Callers must have gripPos[] current (world) and plainFwd set for this frame.
function computeFrontHand() {
  if (grabbingHands[0] && grabbingHands[1]) {
    const d0 = gripPos[0].x * plainFwd.x + gripPos[0].z * plainFwd.z;
    const d1 = gripPos[1].x * plainFwd.x + gripPos[1].z * plainFwd.z;
    frontHand = d1 > d0 ? 1 : 0;
  } else {
    frontHand = grabbingHands[0] ? 0 : 1;
  }
  return frontHand;
}

// Hand-derived broom direction (world, normalised) for the current grab:
// rear hand -> front hand with two hands, else the gripping controller's
// forward (-Z of grip space). Falls back to the rig forward if degenerate.
// Writes into `out` and returns it. gripPos[] must be current.
function handDerivedDir(out) {
  if (grabbingHands[0] && grabbingHands[1]) {
    const fh = computeFrontHand();
    out.copy(gripPos[fh]).sub(gripPos[1 - fh]);
    if (out.lengthSq() < 1e-6) out.set(plainFwd.x, 0, plainFwd.z);
  } else {
    const fh = computeFrontHand();
    grips[fh].getWorldDirection(out); // +Z of grip space; nose is -Z
    out.multiplyScalar(-1);
    if (out.lengthSq() < 1e-6) out.set(plainFwd.x, 0, plainFwd.z);
  }
  out.normalize();
  return out;
}

// Record the neutral flight pose from the HAND-derived direction at the
// moment of the grab (or grab-composition change) — not from broomDirV,
// which is still the broom mesh's resting/smoothed orientation then and
// would make the neutral a jump away from the actual grab pose.
function recordNeutral(dir) {
  plainDir.x = dir.x; plainDir.y = dir.y; plainDir.z = dir.z;
  neutralPitchDeg = pitchFromDir(plainDir);
  const heading = yawRightFromDir(plainFwd);
  neutralRelYawDeg = ((yawRightFromDir(plainDir) - heading + 540) % 360) - 180;
  headAtGrabRig.set(camera.position.x, camera.position.y, camera.position.z);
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
    // Grip world positions for both hands.
    for (let i = 0; i < 2; i++) grips[i].getWorldPosition(gripPos[i]);

    // Grab: squeeze while a hand is near the handle. While held, a second
    // hand squeezing near the handle joins the grab; releasing one of two
    // hands keeps holding with the remaining hand; releasing all hovers.
    // Any change of grab composition re-records the neutral from the new
    // hand-derived direction, so the switch causes no jump.
    if (!held) {
      for (let i = 0; i < 2; i++) {
        if (squeezes[i] && distanceToHandle(gripPos[i]) < 0.4 && !grabbingHands[i]) {
          grabbingHands[i] = true;
        }
      }
      if (grabbingHands[0] || grabbingHands[1]) {
        held = true;
        hasGrabbed = true;
        broomParked = false;
        startPanel.visible = false;
        handDerivedDir(tmpDir);
        recordNeutral(tmpDir);
      }
    } else {
      let joined = false;
      let left = false;
      for (let i = 0; i < 2; i++) {
        if (grabbingHands[i] && !squeezes[i]) {
          grabbingHands[i] = false;
          left = true;
        } else if (!grabbingHands[i] && squeezes[i] && distanceToHandle(gripPos[i]) < 0.4) {
          grabbingHands[i] = true;
          joined = true;
        }
      }
      if (!grabbingHands[0] && !grabbingHands[1]) {
        held = false;
        broomParked = true;
      } else if (joined || left) {
        // One hand joining a one-hand grab, or one of two hands letting
        // go: re-record neutral from the resulting hand-derived direction
        // (two-hand vector, or the remaining controller's forward).
        handDerivedDir(tmpDir);
        recordNeutral(tmpDir);
      }
    }

    if (held) {
      const bothHands = grabbingHands[0] && grabbingHands[1];
      computeFrontHand();
      handDerivedDir(tmpDir);
      if (bothHands) {
        tmpA.copy(gripPos[0]).add(gripPos[1]).multiplyScalar(0.5);
      } else {
        tmpA.copy(gripPos[frontHand]).addScaledVector(tmpDir, 0.3);
      }
      const f = 1 - Math.exp(-20 * dt);
      broom.position.lerp(tmpA, f);
      dummy.position.copy(broom.position);
      dummy.up.set(0, 1, 0);
      tmpB.copy(broom.position).addScaledVector(tmpDir, -1); // +Z faces target: aim backwards so -Z nose leads
      dummy.lookAt(tmpB);
      broom.quaternion.slerp(dummy.quaternion, f);

      // Flight inputs from the broom pose vs the neutral pose at grab.
      plainDir.x = broomDirV.x; plainDir.y = broomDirV.y; plainDir.z = broomDirV.z;
      pitchInput = pitchDiffDeg(pitchFromDir(plainDir), neutralPitchDeg);
      const twist = turnDiffDeg(
        yawRightFromDir(plainDir), yawRightFromDir(plainFwd), neutralRelYawDeg
      );
      // Lean: head offset from the grab point along the rig local +X
      // (right) axis, in RIG space. camera.position is already in rig
      // space (the camera's parent is the rig), so this is unaffected by
      // how far the rig has since translated or yawed — unlike a world
      // position difference dotted with a world right axis.
      const lean = camera.position.x - headAtGrabRig.x;
      targetTurn = turnRate(twist, lean);
      targetSpeed = throttleSpeed(true, triggerValue(frontHand));
    }
  } else {
    // Desktop: broom is implicitly held; mouse pitch steers climb/dive,
    // A/D add turn, W/S set throttle, Space boosts.
    if (keys.has('KeyW')) desktopThrottle = Math.min(MAX_SPEED, desktopThrottle + 8 * dt);
    if (keys.has('KeyS')) desktopThrottle = Math.max(CRUISE_SPEED, desktopThrottle - 8 * dt);
    targetSpeed = keys.has('Space') ? MAX_SPEED : desktopThrottle;
    pitchInput = desktopPitchDeg;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) targetTurn -= 45;
    if (keys.has('KeyD') || keys.has('ArrowRight')) targetTurn += 45;
    if (keys.has('ArrowUp')) pitchInput = 30;
    if (keys.has('ArrowDown')) pitchInput = -30;
  }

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
broom.position.set(0, rig.position.y + 0.95, 19.0);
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




