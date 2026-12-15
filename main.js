import * as THREE from 'three';
import { ARButton } from 'three/addons/webxr/ARButton.js';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';
import { XRHandModelFactory } from 'three/addons/webxr/XRHandModelFactory.js';
import { isPalmUpFlat, isPush, palmCenter } from './gestures.js';

// Dark background used outside XR and in the immersive-vr fallback.
// In immersive-ar it is set to null so Quest passthrough shows through.
const darkBackground = new THREE.Color(0x101418);

const scene = new THREE.Scene();
scene.background = darkBackground;

const camera = new THREE.PerspectiveCamera(
  75,
  window.innerWidth / window.innerHeight,
  0.1,
  100
);
camera.position.set(0, 1.6, 0);

// alpha: true plus a transparent clear color lets the Quest passthrough
// camera show through behind the orb and panel in immersive-ar.
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
document.body.appendChild(renderer.domElement);

// Lighting. The orb's PointLight (below) is the only dynamic light added
// for it; these two static lights keep the panel/grid readable on desktop.
const hemisphereLight = new THREE.HemisphereLight(0xffffff, 0x444444, 1.2);
scene.add(hemisphereLight);

const directionalLight = new THREE.DirectionalLight(0xffffff, 2);
directionalLight.position.set(2, 4, 2);
scene.add(directionalLight);

// Floor
const grid = new THREE.GridHelper(20, 20, 0x888888, 0x444444);
grid.position.y = 0;
scene.add(grid);

// Which XR mode the visible button will start. Set when the button is
// created below ('immersive-ar' normally, 'immersive-vr' as fallback),
// so the session handlers know whether to show passthrough.
let xrMode = null;

renderer.xr.addEventListener('sessionstart', () => {
  if (xrMode === 'immersive-ar') {
    // Passthrough / mixed reality: nothing opaque behind the orb,
    // and no floor grid floating in the real room.
    scene.background = null;
    grid.visible = false;
    renderer.setClearColor(0x000000, 0);
    document.body.classList.add('in-ar');
  } else {
    scene.background = darkBackground;
    grid.visible = true;
    document.body.classList.remove('in-ar');
  }
});

renderer.xr.addEventListener('sessionend', () => {
  scene.background = darkBackground;
  grid.visible = true;
  renderer.setClearColor(0x000000, 0);
  document.body.classList.remove('in-ar');
});

// ---------------------------------------------------------------------------
// The orb: a small emissive core, an additive glow sprite (no bloom
// postprocessing; too heavy for Quest 2), and one PointLight.
// ---------------------------------------------------------------------------
function makeGlowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255, 240, 210, 1)');
  gradient.addColorStop(0.25, 'rgba(255, 205, 130, 0.55)');
  gradient.addColorStop(0.6, 'rgba(255, 170, 80, 0.18)');
  gradient.addColorStop(1, 'rgba(255, 160, 60, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const ORB_RADIUS = 0.03; // ~6 cm diameter

const orbGroup = new THREE.Group();
scene.add(orbGroup);

const orbCore = new THREE.Mesh(
  new THREE.SphereGeometry(ORB_RADIUS, 24, 16),
  new THREE.MeshBasicMaterial({ color: 0xffe9bf })
);
orbGroup.add(orbCore);

const orbGlow = new THREE.Sprite(
  new THREE.SpriteMaterial({
    map: makeGlowTexture(),
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
  })
);
orbGlow.scale.set(0.22, 0.22, 1);
orbGroup.add(orbGlow);

const orbLight = new THREE.PointLight(0xffc37a, 1.6, 4, 2);
orbGroup.add(orbLight);

orbGroup.position.set(0, 1.6, -1.8);

// "Hello, Quest!" panel area, refitted for the one-line hint. Drawn on a
// canvas (no external font files); the font shrinks until the text fits.
function makeTextPanelTexture(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const radius = 48;
  const x = 24;
  const y = 24;
  const width = canvas.width - x * 2;
  const height = canvas.height - y * 2;
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.lineTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
  ctx.fillStyle = 'rgba(12, 16, 20, 0.85)';
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let fontSize = 84;
  ctx.font = `600 ${fontSize}px system-ui, sans-serif`;
  while (ctx.measureText(text).width > width - 64 && fontSize > 20) {
    fontSize -= 4;
    ctx.font = `600 ${fontSize}px system-ui, sans-serif`;
  }
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

const textPanel = new THREE.Mesh(
  new THREE.PlaneGeometry(1.8, 0.45),
  new THREE.MeshBasicMaterial({
    map: makeTextPanelTexture('Palm up to call the light. Push to send it away.'),
    transparent: true,
  })
);
textPanel.position.set(0, 1.9, -2);
scene.add(textPanel);

// ---------------------------------------------------------------------------
// Orb state machine: WANDER -> SUMMONED -> HELD -> THROWN -> WANDER.
// All temporaries are preallocated; the render loop allocates nothing.
// ---------------------------------------------------------------------------
const STATE = { WANDER: 'WANDER', SUMMONED: 'SUMMONED', HELD: 'HELD', THROWN: 'THROWN' };

const SUMMON_HOLD_SECONDS = 0.25; // palm-up-flat must be held this long
const PUSH_MIN_SUMMON_SECONDS = 0.5; // ignore pushes right after a summon
const HAND_LOST_SECONDS = 1.5; // HELD/SUMMONED grace period after tracking loss
const THROWN_SECONDS = 2.0; // then curve back into WANDER
const THROW_SPEED = 3; // m/s along the push direction
const SUMMON_MAX_SPEED = 1.5; // m/s while flying to the hand
const HOVER_HEIGHT = 0.08; // hover point ~8 cm above the palm/controller
const HELD_DISTANCE = 0.03; // SUMMONED -> HELD within ~3 cm of the hover point

let orbState = STATE.WANDER;
let simTime = 0;
let summonedAt = -Infinity;
let thrownAt = -Infinity;
let targetSource = null; // 'hand' | 'controller'
let targetIndex = -1; // hand/controller index the orb is bound to
let handLostFor = 0; // seconds since the bound hand was last tracked

// Preallocated temporaries (reused every frame; no per-frame allocation).
const tmpVecA = new THREE.Vector3();
const tmpVecB = new THREE.Vector3();
const tmpVecC = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const hoverPoint = new THREE.Vector3();
const wanderTarget = new THREE.Vector3();
const headPos = new THREE.Vector3();
const headForward = new THREE.Vector3();
const orbVelocity = new THREE.Vector3();
const stepVec = new THREE.Vector3();
const gestureNormal = { x: 0, y: 0, z: 0 };
const gestureDir = { x: 0, y: 0, z: 0 };
const gestureOpts = { _normal: gestureNormal };
const pushOpts = { _normal: gestureNormal, _dir: gestureDir };

function enterSummoned(source, index) {
  orbState = STATE.SUMMONED;
  targetSource = source;
  targetIndex = index;
  summonedAt = simTime;
  handLostFor = 0;
  orbVelocity.set(0, 0, 0);
  // Seed the hover point at the orb so a not-yet-tracked hand can't snap it.
  hoverPoint.copy(orbGroup.position);
}

function enterThrown(direction, speed) {
  orbState = STATE.THROWN;
  thrownAt = simTime;
  targetSource = null;
  targetIndex = -1;
  orbVelocity.copy(direction).multiplyScalar(speed);
}

function enterWander() {
  orbState = STATE.WANDER;
  targetSource = null;
  targetIndex = -1;
  handLostFor = 0;
}

// Outside XR the desktop camera is fixed, so a full-circle wander is
// off-screen most of the time. There the angle stays within this sector
// either side of the camera's horizontal forward direction instead.
const DESKTOP_WANDER_HALF_ANGLE = (35 * Math.PI) / 180;

// Sum-of-sines wander path around the viewer's head: horizontal radius
// 1-2.5 m, height 0.8-2.2 m. Incommensurate frequencies keep it from
// looking periodic. Frame-rate independent: everything is a function of
// elapsed sim time; the caller smooths toward the target with an
// exponential (delta-based) factor so transitions stay continuous.
// In XR the angle makes full circles around the user; outside XR it is
// confined to the +/-35 degree sector in front of the desktop camera
// (same radius/height/smoothness). At t=0 the offset is 0, i.e. dead
// ahead (matching the orb's starting position in front of the camera).
function updateWanderTarget(t) {
  const radius = 1.75 + 0.55 * Math.sin(t * 0.17) + 0.2 * Math.sin(t * 0.43 + 1.7);
  let angle;
  if (renderer.xr.isPresenting) {
    angle = t * 0.21 + Math.sin(t * 0.13) * 0.8 + Math.sin(t * 0.37) * 0.25;
  } else {
    // Horizontal forward angle in the same cos/sin convention as the
    // position below (forward -Z gives -PI/2). Fall back to -Z when the
    // camera looks straight up/down and has no horizontal forward.
    const fh = Math.hypot(headForward.x, headForward.z);
    const forwardAngle = fh > 1e-6 ? Math.atan2(headForward.z / fh, headForward.x / fh) : -Math.PI / 2;
    // Amplitudes sum to 1, so the offset never exceeds the half-angle.
    const sectorOffset =
      DESKTOP_WANDER_HALF_ANGLE * (0.8 * Math.sin(t * 0.21) + 0.2 * Math.sin(t * 0.47));
    angle = forwardAngle + sectorOffset;
  }

  wanderTarget.set(
    headPos.x + Math.cos(angle) * radius,
    headPos.y + Math.sin(t * 0.53 + 0.7) * 0.5 + Math.sin(t * 1.31) * 0.12,
    headPos.z + Math.sin(angle) * radius
  );
  // Clamp height into the 0.8-2.2 m band (above the local-floor origin in
  // XR, or the desktop camera height outside XR). The band is wider than
  // the sine swing around a standing head, so this only bites at extremes.
  wanderTarget.y = Math.max(0.8, Math.min(2.2, wanderTarget.y));
}

// Move the orb toward `target` with a critically-damped-style spring
// (exponential approach) whose step is capped at maxSpeed * dt.
function moveToward(target, dt, responsiveness, maxSpeed) {
  const factor = 1 - Math.exp(-responsiveness * dt);
  stepVec.copy(target).sub(orbGroup.position).multiplyScalar(factor);
  const maxStep = maxSpeed * dt;
  const stepLen = stepVec.length();
  if (stepLen > maxStep && stepLen > 1e-9) {
    stepVec.multiplyScalar(maxStep / stepLen);
  }
  orbGroup.position.add(stepVec);
}

// XR controllers: ray line + model on each grip (kept from before), plus
// the trigger fallback: selectstart summons the orb to just above the
// controller, or throws it along the controller's forward (-Z) if the orb
// is already summoned/held.
const controllerModelFactory = new XRControllerModelFactory();
const controllers = [];

for (let i = 0; i < 2; i++) {
  const controller = renderer.xr.getController(i);
  const rayGeometry = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, -5)
  ]);
  const rayLine = new THREE.Line(
    rayGeometry,
    new THREE.LineBasicMaterial({ color: 0xffffff })
  );
  controller.add(rayLine);
  scene.add(controller);
  controllers.push(controller);

  const controllerGrip = renderer.xr.getControllerGrip(i);
  controllerGrip.add(controllerModelFactory.createControllerModel(controllerGrip));
  scene.add(controllerGrip);

  const controllerIndex = i;
  controller.addEventListener('selectstart', () => {
    if (orbState === STATE.WANDER || orbState === STATE.THROWN) {
      controller.getWorldPosition(hoverPoint);
      hoverPoint.y += HOVER_HEIGHT;
      enterSummoned('controller', controllerIndex);
      // enterSummoned seeded hoverPoint at the orb; restore the real point.
      controller.getWorldPosition(hoverPoint);
      hoverPoint.y += HOVER_HEIGHT;
    } else if (orbState === STATE.SUMMONED || orbState === STATE.HELD) {
      controller.getWorldQuaternion(tmpQuat);
      tmpVecA.set(0, 0, -1).applyQuaternion(tmpQuat);
      enterThrown(tmpVecA, THROW_SPEED);
    }
  });
}

// ---------------------------------------------------------------------------
// Hand tracking: hand models, joint reading into preallocated plain
// objects, per-hand palm-velocity history (~100 ms smoothing window),
// and the palm-up / push gesture checks.
// ---------------------------------------------------------------------------
// Metacarpals (palm normal/center) plus the full proximal->tip chain
// per finger, which the extension test in gestures.js needs: the
// metacarpal sits at the base near the wrist, so the knuckle
// (phalanx-proximal) and the intermediate/distal joints are what
// distinguish a flat open hand from a fist.
const JOINT_NAMES = [
  'wrist',
  'index-finger-metacarpal',
  'index-finger-phalanx-proximal',
  'index-finger-phalanx-intermediate',
  'index-finger-phalanx-distal',
  'index-finger-tip',
  'middle-finger-metacarpal',
  'middle-finger-phalanx-proximal',
  'middle-finger-phalanx-intermediate',
  'middle-finger-phalanx-distal',
  'middle-finger-tip',
  'ring-finger-metacarpal',
  'ring-finger-phalanx-proximal',
  'ring-finger-phalanx-intermediate',
  'ring-finger-phalanx-distal',
  'ring-finger-tip',
  'pinky-finger-metacarpal',
  'pinky-finger-phalanx-proximal',
  'pinky-finger-phalanx-intermediate',
  'pinky-finger-phalanx-distal',
  'pinky-finger-tip',
];

function makeHandTracker(hand) {
  const joints = {};
  for (const name of JOINT_NAMES) joints[name] = { x: 0, y: 0, z: 0 };
  const samples = [];
  for (let s = 0; s < 16; s++) samples.push({ t: 0, p: new THREE.Vector3() });
  return {
    hand,
    joints,
    tracked: false,
    handedness: 'unknown',
    palmUpSince: -Infinity, // simTime when palm-up-flat started holding
    center: new THREE.Vector3(),
    velocity: new THREE.Vector3(), // smoothed palm velocity, plain {x,y,z} shape
    samples,
    sampleHead: 0,
    sampleCount: 0,
  };
}

const handModelFactory = new XRHandModelFactory();
const handTrackers = [];

for (let i = 0; i < 2; i++) {
  const hand = renderer.xr.getHand(i);
  hand.add(handModelFactory.createHandModel(hand, 'spheres'));
  scene.add(hand);
  const tracker = makeHandTracker(hand);
  handTrackers.push(tracker);
  // Capture handedness from the connection event (the XRInputSource),
  // since the hand group does not reliably expose it every frame.
  hand.addEventListener('connected', (event) => {
    const handedness = event.data && event.data.handedness;
    if (handedness === 'left' || handedness === 'right') {
      tracker.handedness = handedness;
    }
  });
}

// Copy world joint positions into the tracker's plain objects.
// Returns true only if every needed joint exists and is visible/positioned.
function readHandJoints(tracker) {
  const handJoints = tracker.hand.joints;
  if (!handJoints) {
    tracker.tracked = false;
    return false;
  }
  let allOk = true;
  for (const name of JOINT_NAMES) {
    const joint = handJoints[name];
    if (!joint || (joint.visible !== undefined && !joint.visible)) {
      allOk = false;
      continue;
    }
    joint.getWorldPosition(tmpVecA);
    if (!Number.isFinite(tmpVecA.x + tmpVecA.y + tmpVecA.z)) {
      allOk = false;
      continue;
    }
    const p = tracker.joints[name];
    p.x = tmpVecA.x;
    p.y = tmpVecA.y;
    p.z = tmpVecA.z;
  }
  tracker.tracked = allOk;
  return allOk;
}

// Push a palm-center sample and recompute the smoothed velocity from the
// sample closest to ~100 ms ago.
function updatePalmVelocity(tracker, dt) {
  const sample = tracker.samples[tracker.sampleHead];
  sample.t = simTime;
  sample.p.copy(tracker.center);
  tracker.sampleHead = (tracker.sampleHead + 1) % tracker.samples.length;
  if (tracker.sampleCount < tracker.samples.length) tracker.sampleCount++;

  void dt;
  const targetTime = simTime - 0.1;
  let best = null;
  let bestDiff = Infinity;
  for (let s = 0; s < tracker.sampleCount; s++) {
    const idx = (tracker.sampleHead - 1 - s + tracker.samples.length * 2) % tracker.samples.length;
    const cand = tracker.samples[idx];
    const diff = Math.abs(cand.t - targetTime);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = cand;
    }
  }
  if (best) {
    const span = simTime - best.t;
    if (span > 0.02) {
      tracker.velocity.copy(tracker.center).sub(best.p).divideScalar(span);
      const speed = tracker.velocity.length();
      if (speed > 5) tracker.velocity.multiplyScalar(5 / speed); // clamp spikes
      return;
    }
  }
  tracker.velocity.set(0, 0, 0);
}

function updateHandTracker(tracker) {
  const handedness = tracker.hand.inputSource && tracker.hand.inputSource.handedness;
  if (handedness === 'left' || handedness === 'right') {
    tracker.handedness = handedness;
  }
  if (!readHandJoints(tracker)) {
    tracker.palmUpSince = -Infinity;
    tracker.velocity.set(0, 0, 0);
    return;
  }
  palmCenter(tracker.joints, tmpVecB);
  tracker.center.set(tmpVecB.x, tmpVecB.y, tmpVecB.z);
  updatePalmVelocity(tracker);
  if (isPalmUpFlat(tracker.joints, tracker.handedness, gestureOpts)) {
    if (tracker.palmUpSince === -Infinity) tracker.palmUpSince = simTime;
  } else {
    tracker.palmUpSince = -Infinity;
  }
}

// Head position/forward from the XR camera while presenting (cameras look
// down -Z, so forward is -Z rotated by the world quaternion), else the
// desktop camera so the orb still wanders around it outside XR.
function updateHeadPose() {
  if (renderer.xr.isPresenting) {
    const xrCamera = renderer.xr.getCamera();
    xrCamera.getWorldPosition(headPos);
    xrCamera.getWorldQuaternion(tmpQuat);
  } else {
    camera.getWorldPosition(headPos);
    camera.getWorldQuaternion(tmpQuat);
  }
  headForward.set(0, 0, -1).applyQuaternion(tmpQuat);
}

// Hover point for the bound target, refreshed each frame while tracked.
// Hands: ~8 cm above the palm center. Controllers: ~8 cm above the
// controller. Returns false when the bound target is not tracked.
function refreshHoverPoint() {
  if (targetSource === 'hand') {
    const tracker = handTrackers[targetIndex];
    if (!tracker || !tracker.tracked) return false;
    hoverPoint.copy(tracker.center);
    hoverPoint.y += HOVER_HEIGHT;
    return true;
  }
  if (targetSource === 'controller') {
    const controller = controllers[targetIndex];
    if (!controller) return false;
    controller.getWorldPosition(hoverPoint);
    hoverPoint.y += HOVER_HEIGHT;
    return true;
  }
  return false;
}

function updateOrb(dt) {
  updateHeadPose();
  for (const tracker of handTrackers) updateHandTracker(tracker);

  if (orbState === STATE.WANDER || orbState === STATE.THROWN) {
    // Summon check (hand gesture): palm-up-flat held >= 250 ms.
    for (let i = 0; i < handTrackers.length; i++) {
      const tracker = handTrackers[i];
      if (
        tracker.tracked &&
        tracker.palmUpSince !== -Infinity &&
        simTime - tracker.palmUpSince >= SUMMON_HOLD_SECONDS
      ) {
        hoverPoint.copy(tracker.center);
        hoverPoint.y += HOVER_HEIGHT;
        enterSummoned('hand', i);
        hoverPoint.copy(tracker.center);
        hoverPoint.y += HOVER_HEIGHT;
        break;
      }
    }
  }

  if (orbState === STATE.SUMMONED || orbState === STATE.HELD) {
    const trackedNow = refreshHoverPoint();
    if (targetSource === 'hand') {
      if (trackedNow) {
        handLostFor = 0;
      } else {
        // Hysteresis: keep the last hover point briefly, then give up
        // and wander again (~1.5 s). Relaxing the palm-up pose does NOT
        // drop the orb; only a push or this timeout does.
        handLostFor += dt;
        if (handLostFor >= HAND_LOST_SECONDS) enterWander();
      }
    }

    if (orbState === STATE.SUMMONED || orbState === STATE.HELD) {
      // Push check: only the holding hand, only after the 500 ms guard.
      if (
        targetSource === 'hand' &&
        trackedNow &&
        simTime - summonedAt >= PUSH_MIN_SUMMON_SECONDS
      ) {
        const tracker = handTrackers[targetIndex];
        if (
          tracker &&
          isPush(tracker.joints, tracker.handedness, tracker.velocity, headForward, pushOpts)
        ) {
          tmpVecA.copy(tracker.velocity);
          const speed = tmpVecA.length();
          if (speed > 1e-6) {
            tmpVecA.multiplyScalar(1 / speed);
            enterThrown(tmpVecA, THROW_SPEED);
          }
        }
      }
    }

    if (orbState === STATE.SUMMONED) {
      moveToward(hoverPoint, dt, 6, SUMMON_MAX_SPEED);
      if (orbGroup.position.distanceTo(hoverPoint) <= HELD_DISTANCE) {
        orbState = STATE.HELD;
      }
    } else if (orbState === STATE.HELD) {
      // Follow the hover point closely with a slight bob.
      tmpVecA.copy(hoverPoint);
      tmpVecA.y += Math.sin(simTime * 2.2) * 0.01;
      moveToward(tmpVecA, dt, 14, 3);
    }
  }

  if (orbState === STATE.THROWN) {
    // Ballistic step with drag, plus a gentle steering pull toward the
    // wander path so it curves back in; after ~2 s it rejoins WANDER.
    orbVelocity.multiplyScalar(Math.exp(-1.1 * dt));
    updateWanderTarget(simTime);
    tmpVecA.copy(wanderTarget).sub(orbGroup.position);
    const dist = tmpVecA.length();
    if (dist > 1e-6) {
      // Steer: blend velocity toward the wander target direction.
      tmpVecA.multiplyScalar(1 / dist);
      const steer = Math.min(simTime - thrownAt, 1) * 1.6 * dt;
      orbVelocity.lerp(tmpVecA.multiplyScalar(1.2), Math.min(steer, 1));
    }
    orbGroup.position.addScaledVector(orbVelocity, dt);
    if (simTime - thrownAt >= THROWN_SECONDS) enterWander();
  }

  if (orbState === STATE.WANDER) {
    updateWanderTarget(simTime);
    moveToward(wanderTarget, dt, 2.5, 2.5);
  }

  // Gentle pulse in scale and light intensity.
  const pulse = Math.sin(simTime * 3.1);
  const coreScale = 1 + pulse * 0.08;
  orbCore.scale.set(coreScale, coreScale, coreScale);
  const glowScale = 0.22 * (1 + pulse * 0.12);
  orbGlow.scale.set(glowScale, glowScale, 1);
  orbLight.intensity = 1.6 + pulse * 0.45;
}

// Resize handling
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Outside-XR support note and entry button. immersive-ar (Quest
// passthrough) is preferred; immersive-vr (VRButton) is the fallback
// when only that is supported. Exactly one button is shown. Any
// failure (no navigator.xr, rejected promise) just shows the
// unsupported message, with no console errors.
const statusEl = document.getElementById('status');
const unsupportedMessage =
  'Neither immersive-ar (passthrough) nor immersive-vr is supported in this browser. On a Meta Quest 2, open this page over HTTPS in the Quest Browser and tap START AR.';

async function sessionSupported(mode) {
  try {
    return await navigator.xr.isSessionSupported(mode);
  } catch {
    return false;
  }
}

async function setupXRButton() {
  if (!navigator.xr) {
    if (statusEl) statusEl.textContent = unsupportedMessage;
    return;
  }

  if (await sessionSupported('immersive-ar')) {
    xrMode = 'immersive-ar';
    const button = ARButton.createButton(renderer, {
      optionalFeatures: ['local-floor', 'hand-tracking']
    });
    button.addEventListener('click', () => {
      xrMode = 'immersive-ar';
    });
    document.body.appendChild(button);
    if (statusEl) {
      statusEl.textContent =
        'Passthrough (immersive-ar) is supported. Tap START AR to float the glowing orb in your room.';
    }
    return;
  }

  if (await sessionSupported('immersive-vr')) {
    xrMode = 'immersive-vr';
    const button = VRButton.createButton(renderer);
    button.addEventListener('click', () => {
      xrMode = 'immersive-vr';
    });
    document.body.appendChild(button);
    if (statusEl) {
      statusEl.textContent =
        'immersive-ar is not supported here, but immersive-vr is. Tap Enter VR to enter VR.';
    }
    return;
  }

  if (statusEl) statusEl.textContent = unsupportedMessage;
}

setupXRButton().catch(() => {
  if (statusEl) statusEl.textContent = unsupportedMessage;
});

// Render loop (setAnimationLoop so it works in XR). Outside XR the orb
// still wanders around the desktop camera, so the preview is not empty.
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const delta = Math.min(clock.getDelta(), 0.1);
  simTime += delta;
  updateOrb(delta);
  renderer.render(scene, camera);
});



