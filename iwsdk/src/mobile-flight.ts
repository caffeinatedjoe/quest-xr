// mobile-flight.ts — pure quaternion mobile touch-to-fly arc steering math.
// NO three.js import: plain {x,y,z} / {x,y,z,w} objects and numbers only,
// zero per-frame allocations, so Node can unit-test this module directly.
//
// SIGN CONVENTIONS (matches flight.ts & Three.js right-handed coordinates):
// - Identity quaternion {0, 0, 0, 1}: forward = (0, 0, -1), up = (0, 1, 0),
//   right = (1, 0, 0).
// - Virtual thumb-stick:
//   - stickX in [-1, 1]: dragging right (dx > 0) -> stickX > 0 -> turn right (+yawRateDeg).
//   - stickY in [-1, 1]: dragging up (dy < 0) -> stickY > 0 -> pitch up (+pitchRateDeg).
// - Intrinsic local +X rotation pitches the nose up (-Z -> +Y), allowing smooth
//   full 360° vertical loops with zero gimbal lock.
// - World +Y rotation by -yawRad turns right (clockwise from above).

export interface Vec2Like { x: number; y: number }
export interface Vec3Like { x: number; y: number; z: number }
export interface QuatLike { x: number; y: number; z: number; w: number }

export const MOBILE_STICK_DEADZONE_PX = 12;
export const MOBILE_STICK_RADIUS_MIN_PX = 70;
export const MOBILE_STICK_RADIUS_MAX_PX = 120;
export const MOBILE_STICK_RADIUS_FRAC = 0.22;

export const MOBILE_MAX_SPEED = 14;
export const MOBILE_MAX_PITCH_DEG_PER_SEC = 70;
export const MOBILE_MAX_YAW_DEG_PER_SEC = 75;
export const MOBILE_MAX_BANK_DEG = 18;

export const MOBILE_INPUT_SMOOTHNESS = 14;
export const MOBILE_ACCEL_SMOOTHNESS = 2.8;
export const MOBILE_DECEL_SMOOTHNESS = 3.2;
export const MOBILE_BANK_SMOOTHNESS = 5.5;
export const MOBILE_LEVEL_TAU_SEC = 0.4;

export const MOBILE_FLOOR_EASE_BAND_M = 5;
export const MOBILE_CEILING_EASE_BAND_M = 6;
export const MOBILE_AVOID_PITCH_DEG_PER_SEC = 110;

const DEG2RAD = Math.PI / 180;

export interface MobileFlightState {
  holding: boolean;
  anchorX: number;
  anchorY: number;
  pointerX: number;
  pointerY: number;
  stickX: number;
  stickY: number;
  speed: number;
  pitchRateDeg: number;
  yawRateDeg: number;
  bankRad: number;
  quat: QuatLike;
  renderQuat: QuatLike;
}

export interface MobileFlightStepInput {
  dt: number;
  viewportWidth: number;
  viewportHeight: number;
  pos: Vec3Like;
  floorY: number;
  maxY: number;
  boundaryTurnDeg: number;
  speedScale?: number;
  maxSpeed?: number;
}

// Module-scoped scratch buffers: zero per-frame heap allocations.
const _qStep: QuatLike = { x: 0, y: 0, z: 0, w: 1 };
const _qTarget: QuatLike = { x: 0, y: 0, z: 0, w: 1 };
const _qBank: QuatLike = { x: 0, y: 0, z: 0, w: 1 };
const _qYaw: QuatLike = { x: 0, y: 0, z: 0, w: 1 };
const _qPitch: QuatLike = { x: 0, y: 0, z: 0, w: 1 };
const _fwd: Vec3Like = { x: 0, y: 0, z: -1 };
const _up: Vec3Like = { x: 0, y: 1, z: 0 };
const _right: Vec3Like = { x: 1, y: 0, z: 0 };
const _stick: Vec2Like = { x: 0, y: 0 };

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function smoothExp(current: number, target: number, dt: number, responsiveness: number): number {
  const f = 1 - Math.exp(-responsiveness * Math.max(0, dt));
  return current + (target - current) * f;
}

export function quatIdentity(out: QuatLike): QuatLike {
  out.x = 0;
  out.y = 0;
  out.z = 0;
  out.w = 1;
  return out;
}

export function quatNormalize(q: QuatLike, out: QuatLike = q): QuatLike {
  const len = Math.hypot(q.x, q.y, q.z, q.w);
  if (!(len > 1e-12)) {
    return quatIdentity(out);
  }
  const inv = 1 / len;
  out.x = q.x * inv;
  out.y = q.y * inv;
  out.z = q.z * inv;
  out.w = q.w * inv;
  return out;
}

export function quatMultiply(a: QuatLike, b: QuatLike, out: QuatLike): QuatLike {
  const ax = a.x, ay = a.y, az = a.z, aw = a.w;
  const bx = b.x, by = b.y, bz = b.z, bw = b.w;
  out.x = aw * bx + ax * bw + ay * bz - az * by;
  out.y = aw * by - ax * bz + ay * bw + az * bx;
  out.z = aw * bz + ax * by - ay * bx + az * bw;
  out.w = aw * bw - ax * bx - ay * by - az * bz;
  return out;
}

export function quatFromAxisAngle(
  ax: number,
  ay: number,
  az: number,
  angleRad: number,
  out: QuatLike,
): QuatLike {
  const half = angleRad * 0.5;
  const s = Math.sin(half);
  const len = Math.hypot(ax, ay, az);
  if (!(len > 1e-12)) {
    return quatIdentity(out);
  }
  const inv = s / len;
  out.x = ax * inv;
  out.y = ay * inv;
  out.z = az * inv;
  out.w = Math.cos(half);
  return out;
}

// Construct an upright quaternion matching Three.js YXZ Euler (pitchRad, yawRad, 0):
// yawRad > 0 turns left (counter-clockwise), pitchRad > 0 pitches nose up.
export function quatFromYawPitch(yawRad: number, pitchRad: number, out: QuatLike): QuatLike {
  const hy = yawRad * 0.5;
  const hp = pitchRad * 0.5;
  _qYaw.x = 0;
  _qYaw.y = Math.sin(hy);
  _qYaw.z = 0;
  _qYaw.w = Math.cos(hy);
  _qPitch.x = Math.sin(hp);
  _qPitch.y = 0;
  _qPitch.z = 0;
  _qPitch.w = Math.cos(hp);
  return quatMultiply(_qYaw, _qPitch, out);
}

// Rotate local forward (0, 0, -1) by unit quaternion q.
export function quatForward(q: QuatLike, out: Vec3Like): Vec3Like {
  const { x, y, z, w } = q;
  out.x = -2 * (x * z + w * y);
  out.y = -2 * (y * z - w * x);
  out.z = -(1 - 2 * (x * x + y * y));
  return out;
}

// Rotate local up (0, 1, 0) by unit quaternion q.
export function quatUp(q: QuatLike, out: Vec3Like): Vec3Like {
  const { x, y, z, w } = q;
  out.x = 2 * (x * y - w * z);
  out.y = 1 - 2 * (x * x + z * z);
  out.z = 2 * (y * z + w * x);
  return out;
}

// Rotate local right (1, 0, 0) by unit quaternion q.
export function quatRight(q: QuatLike, out: Vec3Like): Vec3Like {
  const { x, y, z, w } = q;
  out.x = 1 - 2 * (y * y + z * z);
  out.y = 2 * (x * y + w * z);
  out.z = 2 * (x * z - w * y);
  return out;
}

// Shortest-path spherical linear interpolation between unit quaternions.
export function quatSlerp(a: QuatLike, b: QuatLike, t: number, out: QuatLike): QuatLike {
  const u = clamp(t, 0, 1);
  let bx = b.x, by = b.y, bz = b.z, bw = b.w;
  let dot = a.x * bx + a.y * by + a.z * bz + a.w * bw;
  if (dot < 0) {
    dot = -dot;
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
  }
  if (dot > 0.9995) {
    out.x = a.x + (bx - a.x) * u;
    out.y = a.y + (by - a.y) * u;
    out.z = a.z + (bz - a.z) * u;
    out.w = a.w + (bw - a.w) * u;
    return quatNormalize(out, out);
  }
  const theta0 = Math.acos(clamp(dot, -1, 1));
  const sinTheta0 = Math.sin(theta0);
  const theta = theta0 * u;
  const s1 = Math.sin(theta) / sinTheta0;
  const s0 = Math.cos(theta) - dot * s1;
  out.x = s0 * a.x + s1 * bx;
  out.y = s0 * a.y + s1 * by;
  out.z = s0 * a.z + s1 * bz;
  out.w = s0 * a.w + s1 * bw;
  return quatNormalize(out, out);
}

export function mobileStickRadiusPx(viewportWidth: number, viewportHeight: number): number {
  const minDim = Math.min(
    isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 390,
    isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 844,
  );
  return clamp(minDim * MOBILE_STICK_RADIUS_FRAC, MOBILE_STICK_RADIUS_MIN_PX, MOBILE_STICK_RADIUS_MAX_PX);
}

// Map pointer displacement (dx, dy) in CSS pixels from the touch-down anchor
// to a normalized circular thumb-stick vector:
//   out.x in [-1, 1] (+ = right -> turn right)
//   out.y in [-1, 1] (+ = up (dy < 0) -> pitch up)
export function mapMobileStick(
  dx: number,
  dy: number,
  deadzonePx: number = MOBILE_STICK_DEADZONE_PX,
  radiusPx: number = 96,
  out: Vec2Like = { x: 0, y: 0 },
): Vec2Like {
  const fx = isFinite(dx) ? dx : 0;
  const fy = isFinite(dy) ? dy : 0;
  const dist = Math.hypot(fx, fy);
  if (dist <= deadzonePx || dist < 1e-6) {
    out.x = 0;
    out.y = 0;
    return out;
  }
  const span = Math.max(1e-6, radiusPx - deadzonePx);
  const mag = clamp((dist - deadzonePx) / span, 0, 1);
  out.x = (fx / dist) * mag;
  out.y = (-fy / dist) * mag;
  return out;
}

export function createMobileFlightState(): MobileFlightState {
  return {
    holding: false,
    anchorX: 0,
    anchorY: 0,
    pointerX: 0,
    pointerY: 0,
    stickX: 0,
    stickY: 0,
    speed: 0,
    pitchRateDeg: 0,
    yawRateDeg: 0,
    bankRad: 0,
    quat: { x: 0, y: 0, z: 0, w: 1 },
    renderQuat: { x: 0, y: 0, z: 0, w: 1 },
  };
}

export function resetMobileFlight(
  state: MobileFlightState,
  yawRad: number = 0,
  pitchRad: number = 0,
): void {
  state.holding = false;
  state.anchorX = 0;
  state.anchorY = 0;
  state.pointerX = 0;
  state.pointerY = 0;
  state.stickX = 0;
  state.stickY = 0;
  state.speed = 0;
  state.pitchRateDeg = 0;
  state.yawRateDeg = 0;
  state.bankRad = 0;
  quatFromYawPitch(yawRad, pitchRad, state.quat);
  quatNormalize(state.quat, state.quat);
  state.renderQuat.x = state.quat.x;
  state.renderQuat.y = state.quat.y;
  state.renderQuat.z = state.quat.z;
  state.renderQuat.w = state.quat.w;
}

export function beginMobileTouch(state: MobileFlightState, x: number, y: number): void {
  state.holding = true;
  state.anchorX = x;
  state.anchorY = y;
  state.pointerX = x;
  state.pointerY = y;
}

export function moveMobileTouch(state: MobileFlightState, x: number, y: number): void {
  if (!state.holding) return;
  state.pointerX = x;
  state.pointerY = y;
}

export function endMobileTouch(state: MobileFlightState): void {
  state.holding = false;
}

// Advance mobile touch-to-fly state by one frame.
// Writes 3D velocity (m/s) into `outVel` and unit forward vector into `outFwd`.
export function stepMobileFlight(
  state: MobileFlightState,
  input: MobileFlightStepInput,
  outVel: Vec3Like,
  outFwd: Vec3Like,
): void {
  const dt = clamp(isFinite(input.dt) ? input.dt : 0, 0, 0.1);
  const maxSpeed = input.maxSpeed != null && isFinite(input.maxSpeed) ? input.maxSpeed : MOBILE_MAX_SPEED;
  const speedScale = input.speedScale != null && isFinite(input.speedScale) ? input.speedScale : 1;

  if (state.holding) {
    const radius = mobileStickRadiusPx(input.viewportWidth, input.viewportHeight);
    mapMobileStick(
      state.pointerX - state.anchorX,
      state.pointerY - state.anchorY,
      MOBILE_STICK_DEADZONE_PX,
      radius,
      _stick,
    );
  } else {
    _stick.x = 0;
    _stick.y = 0;
  }

  state.stickX = smoothExp(state.stickX, _stick.x, dt, MOBILE_INPUT_SMOOTHNESS);
  state.stickY = smoothExp(state.stickY, _stick.y, dt, MOBILE_INPUT_SMOOTHNESS);

  const targetSpeed = state.holding ? Math.max(0, maxSpeed * speedScale) : 0;
  const speedResp = targetSpeed > state.speed ? MOBILE_ACCEL_SMOOTHNESS : MOBILE_DECEL_SMOOTHNESS;
  state.speed = Math.max(0, smoothExp(state.speed, targetSpeed, dt, speedResp));

  quatForward(state.quat, _fwd);
  quatUp(state.quat, _up);

  const userPitchDeg = state.stickY * MOBILE_MAX_PITCH_DEG_PER_SEC;
  const userYawDeg = state.stickX * MOBILE_MAX_YAW_DEG_PER_SEC;

  // Smoothly pitch away from the terrain floor or ceiling when moving toward them.
  let avoidPitchDeg = 0;
  const motionFactor = clamp(state.speed / 2, 0, 1);
  if (motionFactor > 0) {
    const noseUpSign = _up.y >= 0 ? 1 : -1;
    const floorClearance = input.pos.y - input.floorY;
    if (floorClearance < MOBILE_FLOOR_EASE_BAND_M && _fwd.y < 0) {
      const t = smoothstep01((MOBILE_FLOOR_EASE_BAND_M - floorClearance) / MOBILE_FLOOR_EASE_BAND_M);
      avoidPitchDeg += noseUpSign * t * Math.min(1, -_fwd.y * 1.6 + 0.25) * MOBILE_AVOID_PITCH_DEG_PER_SEC * motionFactor;
    }
    const ceilingClearance = input.maxY - input.pos.y;
    if (ceilingClearance < MOBILE_CEILING_EASE_BAND_M && _fwd.y > 0) {
      const t = smoothstep01((MOBILE_CEILING_EASE_BAND_M - ceilingClearance) / MOBILE_CEILING_EASE_BAND_M);
      avoidPitchDeg -= noseUpSign * t * Math.min(1, _fwd.y * 1.6 + 0.25) * MOBILE_AVOID_PITCH_DEG_PER_SEC * motionFactor;
    }
  }

  const boundaryTurnDeg = isFinite(input.boundaryTurnDeg) ? input.boundaryTurnDeg : 0;
  const totalPitchDeg = userPitchDeg + avoidPitchDeg;
  const totalYawDeg = userYawDeg + boundaryTurnDeg;
  state.pitchRateDeg = totalPitchDeg;
  state.yawRateDeg = totalYawDeg;

  // Apply local-X pitch (gimbal-lock free, supports full 360° vertical loops).
  if (totalPitchDeg !== 0 && dt > 0) {
    quatFromAxisAngle(1, 0, 0, totalPitchDeg * DEG2RAD * dt, _qStep);
    quatMultiply(state.quat, _qStep, state.quat);
  }
  // Apply world-Y yaw (clockwise from above for positive totalYawDeg).
  if (totalYawDeg !== 0 && dt > 0) {
    quatFromAxisAngle(0, 1, 0, -totalYawDeg * DEG2RAD * dt, _qStep);
    quatMultiply(_qStep, state.quat, state.quat);
  }
  quatNormalize(state.quat, state.quat);

  // When released, gently auto-level roll and ease extreme/inverted pitch back toward upright.
  if (!state.holding && dt > 0) {
    quatForward(state.quat, _fwd);
    quatUp(state.quat, _up);
    quatRight(state.quat, _right);
    const horiz = Math.hypot(_fwd.x, _fwd.z);
    const yawRad = horiz > 0.15
      ? Math.atan2(-_fwd.x, -_fwd.z)
      : Math.atan2(-_right.z, _right.x);
    const invertedOrSteep = _up.y < 0 || Math.abs(_fwd.y) > 0.65;
    const targetPitch = invertedOrSteep
      ? 0
      : clamp(Math.asin(clamp(_fwd.y, -1, 1)), -0.45, 0.45);
    quatFromYawPitch(yawRad, targetPitch, _qTarget);
    const levelFactor = 1 - Math.exp(-dt / MOBILE_LEVEL_TAU_SEC);
    quatSlerp(state.quat, _qTarget, levelFactor, state.quat);
  }

  // Subtle roll banking into turns while holding, easing cleanly to 0 on release.
  const targetBankRad = state.holding ? -state.stickX * (MOBILE_MAX_BANK_DEG * DEG2RAD) : 0;
  state.bankRad = smoothExp(state.bankRad, targetBankRad, dt, MOBILE_BANK_SMOOTHNESS);
  if (Math.abs(state.bankRad) > 1e-6) {
    quatFromAxisAngle(0, 0, 1, state.bankRad, _qBank);
    quatMultiply(state.quat, _qBank, state.renderQuat);
    quatNormalize(state.renderQuat, state.renderQuat);
  } else {
    state.renderQuat.x = state.quat.x;
    state.renderQuat.y = state.quat.y;
    state.renderQuat.z = state.quat.z;
    state.renderQuat.w = state.quat.w;
  }

  quatForward(state.quat, outFwd);
  outVel.x = outFwd.x * state.speed;
  outVel.y = outFwd.y * state.speed;
  outVel.z = outFwd.z * state.speed;
}
