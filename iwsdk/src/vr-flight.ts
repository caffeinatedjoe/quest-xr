// vr-flight.ts — pure 3D quaternion VR broom flight & arcing math.
// NO three.js import and NO external imports: plain {x,y,z} / {x,y,z,w}
// objects and numbers only, zero per-frame allocations, so Node can
// unit-test this module directly (test/vr-flight-test.mjs).
//
// Matches mobile-flight.ts quaternion arcing behavior:
// - Continuous pitch rate around the broom/body local right axis (+X in
//   the body heading frame), supporting smooth upward/downward arcs and
//   full 360° vertical loops with zero gimbal lock.
// - World-Y yaw rotation from broom steer + outer boundary turn-back.
// - Full 3D head-pivot compensation (rotateRigAroundHead) so pitching,
//   yawing, or auto-leveling the XR rig never swings an off-center player
//   around the tracking origin.
// - Gentle auto-leveling (~1.2 s) back to upright (zero pitch & roll,
//   preserving horizontal yaw heading) on release or near-zero hover.
// - Smooth floor (flightFloorY) and ceiling (FLIGHT_BOUNDS.maxY) pitch-away.

export interface Vec3Like { x: number; y: number; z: number }
export interface QuatLike { x: number; y: number; z: number; w: number }

export const VR_MAX_PITCH_DEG_PER_SEC = 70;
export const VR_PITCH_INPUT_SATURATE_DEG = 35;
export const VR_AUTO_LEVEL_TAU_SEC = 0.4;
export const VR_HOVER_LEVEL_SPEED_MPS = 0.6;

export const VR_FLOOR_EASE_BAND_M = 5;
export const VR_CEILING_EASE_BAND_M = 6;
export const VR_AVOID_PITCH_DEG_PER_SEC = 110;

const DEG2RAD = Math.PI / 180;

export interface VrFlightState {
  quat: QuatLike;
  pitchRateDeg: number;
  yawRateDeg: number;
  autoLeveling: boolean;
  levelTargetYawRad: number;
}

export interface VrFlightStepInput {
  dt: number;
  gripping: boolean;
  speedMps: number;
  pitchInputDeg: number;
  pitchSaturateDeg?: number;
  turnRateDeg: number;
  boundaryTurnDeg: number;
  wobbleYawDeg?: number;
  bodyYawDeg: number;
  rigPos: Vec3Like;
  headLocal: Vec3Like;
  floorY: number;
  maxY: number;
}

// Module-scoped scratch buffers: zero per-frame heap allocations.
const _qBefore: QuatLike = { x: 0, y: 0, z: 0, w: 1 };
const _qBody: QuatLike = { x: 0, y: 0, z: 0, w: 1 };
const _qFlight: QuatLike = { x: 0, y: 0, z: 0, w: 1 };
const _qStep: QuatLike = { x: 0, y: 0, z: 0, w: 1 };
const _qTarget: QuatLike = { x: 0, y: 0, z: 0, w: 1 };
const _qYaw: QuatLike = { x: 0, y: 0, z: 0, w: 1 };
const _qPitch: QuatLike = { x: 0, y: 0, z: 0, w: 1 };
const _fwd: Vec3Like = { x: 0, y: 0, z: -1 };
const _up: Vec3Like = { x: 0, y: 1, z: 0 };
const _right: Vec3Like = { x: 1, y: 0, z: 0 };
const _headBefore: Vec3Like = { x: 0, y: 0, z: 0 };
const _headAfter: Vec3Like = { x: 0, y: 0, z: 0 };

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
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
// yawRad > 0 turns left (CCW), pitchRad > 0 pitches nose up.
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

// Rotate vector v by unit quaternion q. Safe when out === v.
export function quatRotateVec(q: QuatLike, v: Vec3Like, out: Vec3Like): Vec3Like {
  const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
  const vx = v.x, vy = v.y, vz = v.z;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out.x = vx + qw * tx + (qy * tz - qz * ty);
  out.y = vy + qw * ty + (qz * tx - qx * tz);
  out.z = vz + qw * tz + (qx * ty - qy * tx);
  return out;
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

// 3D generalization of yawRigAroundHead: when changing the XR rig's
// orientation from prevQuat to nextQuat, compensate rigPos so the
// player's current world head position (rigPos + rotate(q, headLocal))
// remains fixed in 3D space.
export function rotateRigAroundHead(
  rigPos: Vec3Like,
  prevQuat: QuatLike,
  nextQuat: QuatLike,
  headLocal: Vec3Like,
  outPos: Vec3Like = { x: 0, y: 0, z: 0 },
): Vec3Like {
  quatRotateVec(prevQuat, headLocal, _headBefore);
  quatRotateVec(nextQuat, headLocal, _headAfter);
  outPos.x = rigPos.x + _headBefore.x - _headAfter.x;
  outPos.y = rigPos.y + _headBefore.y - _headAfter.y;
  outPos.z = rigPos.z + _headBefore.z - _headAfter.z;
  return outPos;
}

// Extract horizontal yaw (Three.js CCW Y-rotation radians) from a unit
// quaternion, falling back to the right axis when pointing straight up/down.
export function extractUprightYawRad(q: QuatLike): number {
  quatForward(q, _fwd);
  const horiz = Math.hypot(_fwd.x, _fwd.z);
  if (horiz > 0.15) {
    return Math.atan2(-_fwd.x, -_fwd.z);
  }
  quatRight(q, _right);
  return Math.atan2(-_right.z, _right.x);
}

// Map broom-control pitch command (-pitchSaturateDeg..+pitchSaturateDeg)
// to a continuous pitch rate in deg/s (-VR_MAX_PITCH_DEG_PER_SEC..+VR_MAX_PITCH_DEG_PER_SEC).
export function vrPitchRateFromInput(
  pitchInputDeg: number,
  pitchSaturateDeg: number = VR_PITCH_INPUT_SATURATE_DEG,
): number {
  if (!isFinite(pitchInputDeg)) return 0;
  const sat = pitchSaturateDeg > 1e-6 && isFinite(pitchSaturateDeg)
    ? pitchSaturateDeg
    : VR_PITCH_INPUT_SATURATE_DEG;
  const norm = clamp(pitchInputDeg / sat, -1, 1);
  return norm * VR_MAX_PITCH_DEG_PER_SEC;
}

// World-space 3D forward vector for (rigQuat, bodyYawDeg).
// bodyYawDeg uses yawRight convention: 0 = rig -Z, +90 = rig +X.
export function vrFlightForward(
  rigQuat: QuatLike,
  bodyYawDeg: number,
  outFwd: Vec3Like,
): Vec3Like {
  const bodyYawRad = (isFinite(bodyYawDeg) ? bodyYawDeg : 0) * DEG2RAD;
  quatFromAxisAngle(0, 1, 0, -bodyYawRad, _qBody);
  quatMultiply(rigQuat, _qBody, _qFlight);
  return quatForward(_qFlight, outFwd);
}

export function createVrFlightState(): VrFlightState {
  return {
    quat: { x: 0, y: 0, z: 0, w: 1 },
    pitchRateDeg: 0,
    yawRateDeg: 0,
    autoLeveling: false,
    levelTargetYawRad: 0,
  };
}

export function resetVrFlight(
  state: VrFlightState,
  yawRad: number = 0,
  pitchRad: number = 0,
): void {
  state.pitchRateDeg = 0;
  state.yawRateDeg = 0;
  state.autoLeveling = false;
  state.levelTargetYawRad = isFinite(yawRad) ? yawRad : 0;
  quatFromYawPitch(
    isFinite(yawRad) ? yawRad : 0,
    isFinite(pitchRad) ? pitchRad : 0,
    state.quat,
  );
  quatNormalize(state.quat, state.quat);
}

// Advance VR 3D quaternion flight orientation by one frame:
// - Applies local body-right pitch (full 360° loops, zero gimbal lock)
//   + smooth floor/ceiling pitch-away.
// - Applies world-Y yaw (broom steer + boundary turn-back + hit wobble).
// - Gently auto-levels back to upright (zero pitch & roll, preserving
//   horizontal yaw heading) when released or hovering near 0 speed.
// - Pivots the entire 3D rig rotation around the player's world head
//   position into `outRigPos`.
// - Writes 3D forward vector into `outFwd` and 3D velocity into `outVel`.
export function stepVrFlight(
  state: VrFlightState,
  input: VrFlightStepInput,
  outRigPos: Vec3Like,
  outVel: Vec3Like,
  outFwd: Vec3Like,
): void {
  const dt = clamp(isFinite(input.dt) ? input.dt : 0, 0, 0.1);
  const spd = Math.max(0, isFinite(input.speedMps) ? input.speedMps : 0);
  const bodyYawRad = (isFinite(input.bodyYawDeg) ? input.bodyYawDeg : 0) * DEG2RAD;
  const pitchInput = isFinite(input.pitchInputDeg) ? input.pitchInputDeg : 0;

  _qBefore.x = state.quat.x;
  _qBefore.y = state.quat.y;
  _qBefore.z = state.quat.z;
  _qBefore.w = state.quat.w;

  // Current 3D flight frame = rigQuat * bodyYawQuat.
  quatFromAxisAngle(0, 1, 0, -bodyYawRad, _qBody);
  quatMultiply(state.quat, _qBody, _qFlight);
  quatForward(_qFlight, _fwd);
  quatUp(_qFlight, _up);

  const userPitchDeg = input.gripping
    ? vrPitchRateFromInput(pitchInput, input.pitchSaturateDeg)
    : 0;
  const userYawDeg = isFinite(input.turnRateDeg) ? input.turnRateDeg : 0;
  const boundaryTurnDeg = isFinite(input.boundaryTurnDeg) ? input.boundaryTurnDeg : 0;
  const wobbleYawDeg = input.wobbleYawDeg != null && isFinite(input.wobbleYawDeg)
    ? input.wobbleYawDeg
    : 0;

  // Smoothly pitch away from terrain floor or ceiling when moving toward them.
  let avoidPitchDeg = 0;
  const motionFactor = clamp(spd / 2, 0, 1);
  if (motionFactor > 0) {
    const noseUpSign = _up.y >= 0 ? 1 : -1;
    const floorClearance = input.rigPos.y - input.floorY;
    if (floorClearance < VR_FLOOR_EASE_BAND_M && _fwd.y < 0) {
      const t = smoothstep01((VR_FLOOR_EASE_BAND_M - floorClearance) / VR_FLOOR_EASE_BAND_M);
      avoidPitchDeg += noseUpSign * t * Math.min(1, -_fwd.y * 1.6 + 0.25) * VR_AVOID_PITCH_DEG_PER_SEC * motionFactor;
    }
    const ceilingClearance = input.maxY - input.rigPos.y;
    if (ceilingClearance < VR_CEILING_EASE_BAND_M && _fwd.y > 0) {
      const t = smoothstep01((VR_CEILING_EASE_BAND_M - ceilingClearance) / VR_CEILING_EASE_BAND_M);
      avoidPitchDeg -= noseUpSign * t * Math.min(1, _fwd.y * 1.6 + 0.25) * VR_AVOID_PITCH_DEG_PER_SEC * motionFactor;
    }
  }

  const totalPitchDeg = userPitchDeg + avoidPitchDeg;
  const totalYawDeg = userYawDeg + boundaryTurnDeg + wobbleYawDeg;
  state.pitchRateDeg = totalPitchDeg;
  state.yawRateDeg = totalYawDeg;

  // Apply pitch around the body's local right axis (+X in body heading frame).
  // In rig-local space, body +X is (cos(bodyYawRad), 0, sin(bodyYawRad)).
  if (totalPitchDeg !== 0 && dt > 0) {
    const rx = Math.cos(bodyYawRad);
    const rz = Math.sin(bodyYawRad);
    quatFromAxisAngle(rx, 0, rz, totalPitchDeg * DEG2RAD * dt, _qStep);
    quatMultiply(state.quat, _qStep, state.quat);
  }

  // Apply world-Y yaw (clockwise from above for positive totalYawDeg).
  if (totalYawDeg !== 0 && dt > 0) {
    quatFromAxisAngle(0, 1, 0, -totalYawDeg * DEG2RAD * dt, _qStep);
    quatMultiply(_qStep, state.quat, state.quat);
  }
  quatNormalize(state.quat, state.quat);

  // Gently auto-level back toward upright (zero pitch & roll, preserving
  // horizontal yaw heading) when released or hovering near 0 speed without
  // active pitch input. Lock the horizontal target yaw on entry so large-angle
  // combined pitch+roll slerps never drift the heading mid-level.
  const shouldAutoLevel = !input.gripping || (
    spd < VR_HOVER_LEVEL_SPEED_MPS && Math.abs(pitchInput) < 1e-3
  );
  if (shouldAutoLevel && dt > 0) {
    if (!state.autoLeveling) {
      quatMultiply(state.quat, _qBody, _qFlight);
      state.levelTargetYawRad = extractUprightYawRad(_qFlight);
      state.autoLeveling = true;
    } else if (totalYawDeg !== 0) {
      state.levelTargetYawRad -= totalYawDeg * DEG2RAD * dt;
    }
    const targetRigYawRad = state.levelTargetYawRad + bodyYawRad;
    quatFromYawPitch(targetRigYawRad, 0, _qTarget);
    const levelFactor = 1 - Math.exp(-dt / VR_AUTO_LEVEL_TAU_SEC);
    quatSlerp(state.quat, _qTarget, levelFactor, state.quat);
  } else if (!shouldAutoLevel) {
    state.autoLeveling = false;
  }

  // Pivot the entire 3D rig rotation around the player's world head position.
  rotateRigAroundHead(input.rigPos, _qBefore, state.quat, input.headLocal, outRigPos);

  // Compute updated 3D forward and velocity along the curved nose direction.
  quatMultiply(state.quat, _qBody, _qFlight);
  quatForward(_qFlight, outFwd);
  outVel.x = outFwd.x * spd;
  outVel.y = outFwd.y * spd;
  outVel.z = outFwd.z * spd;
}
