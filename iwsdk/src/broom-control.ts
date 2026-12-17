// broom-control.ts — pure grab-relative broom control math. NO three.js
// import: plain {x,y,z} objects and numbers only, so Node can
// unit-test this module (test/broom-control-test.mjs).
//
// MODEL (see docs/controls.md):
// - Body pivot: estimated hip point pinned under the head, shifted
//   slightly back along BODY yaw (not instantaneous head yaw).
// - Grab (fist / squeeze) is a clutch. At the rising edge, the
//   pivot→hand vector is recorded as the NEUTRAL pose. A still hand
//   therefore produces zero speed, turn and pitch.
// - Extra reach beyond the grab distance is the throttle (virtual
//   joystick along the broom). Pulling back to/inside the grab
//   distance coasts to a hover. Left/right of the neutral direction
//   is yaw rate; raising/lowering relative to neutral is pitch.
// - Offsets are measured in a body yaw that does not snap to the
//   head: smoothed toward head yaw while idle, frozen at grab, then
//   advanced by flight yaw so steering does not feed back and a
//   look-around does not steer.
// - The broom mesh is still drawn along pivot→grip (visual only).
//   Pivot, grip and placement are rig-local so the hip stays pinned
//   under the player while the origin translates and yaws. World-space
//   smoothing of either point is what made the broom float away.
//
// SIGN CONVENTIONS (same as flight.ts):
// - Yaw degrees are yawRightFromDir: atan2(dir.x, -dir.z), forward
//   (-Z) 0, right (+X) +90. Positive turn rate = turn right.
// - Pitch/elevation degrees positive = pointing up = climb.
// - Speed is metres per second, 0..maxSpeedMps; no camera roll.
// - Body-local offset: +X right, +Y up, +Z forward (ahead of the
//   torso). World -Z at body yaw 0 maps to body +Z.

export interface Vec3Like { x: number; y: number; z: number }

export interface BroomControlConfig {
  // Pivot height above the reference floor as a fraction of the
  // current head height above that floor (0.50 standing ~ hip).
  pivotHeightRatio: number;
  // Backward shift of the pivot along body yaw (metres), so it sits
  // under the torso rather than under the face.
  pivotBackOffsetM: number;
  // Unused for the hip itself (the pivot is rigid in rig-local
  // space). Kept so older call sites that still pass a tau compile.
  pivotSmoothTauSec: number;
  // Extra exponential low-pass on the already One-Euro'd grip, in
  // rig-local space (seconds). 0 skips the extra pass.
  gripSmoothTauSec: number;
  // One Euro filter on the rig-local grip (Hz and speed coefficient).
  // mincutoff is the baseline; beta raises the cutoff when the hand
  // moves so intentional reaches are not lagged.
  gripOneEuroMinCutoffHz: number;
  gripOneEuroBeta: number;
  gripOneEuroDCutoffHz: number;
  // How long a missing squeeze/fist/joint sample may last before
  // the grab actually ends. Covers one-frame tracking dropouts.
  releaseHoldSec: number;
  // While idle, body yaw eases toward head yaw with this tau so a
  // glance does not yank the parked broom, but a real torso turn
  // eventually follows.
  bodyYawSmoothTauSec: number;
  // Extra smoothing on the yaw/pitch *error* (seconds) before it
  // is mapped to a rate, so tracking noise does not twitch the
  // horizon even when it clears the deadzone.
  yawInputSmoothTauSec: number;
  pitchInputSmoothTauSec: number;
  // Broom-local Z of the grip point. Broom local axes: tip at -Z,
  // bristles at +Z (see broom.ts). The grip sits forward of centre
  // so the bristle binding stays behind the pivot at typical reach.
  gripLocalZ: number;
  // Synthetic grip distance ahead of the pivot when nothing is held
  // (neutral parked pose along the fallback/forward direction).
  neutralGripReachM: number;
  // Extra metres of reach beyond the grab reach that still count as
  // hover (radial deadzone of the virtual joystick).
  reachDeadzoneM: number;
  // Extra metres of reach at which speed saturates at maxSpeedMps.
  // grabReach + reachFullExtraM = full speed. Matches the old
  // SPEED_FULL_PUSH_M so snitch difficulty holds.
  reachFullExtraM: number;
  // Yaw deadzone/saturation (degrees) on the body-frame heading
  // offset from the grab pose.
  yawDeadzoneDeg: number;
  yawSaturateDeg: number;
  // Pitch deadzone/saturation (degrees) on the elevation offset
  // from the grab pose. flight.ts climbRate applies its own matching
  // deadzone when the result drives vertical velocity.
  pitchDeadzoneDeg: number;
  pitchSaturateDeg: number;
  // Caps kept in step with flight.ts MAX_SPEED / MAX_TURN_DEG_PER_SEC
  // / TRIGGER_BOOST_MAX_MPS so snitch difficulty is unchanged.
  maxSpeedMps: number;
  maxTurnDegPerSec: number;
  triggerBoostMaxMps: number;
}

export const BROOM_CONTROL_CONFIG: BroomControlConfig = {
  pivotHeightRatio: 0.50,
  pivotBackOffsetM: 0.06,
  pivotSmoothTauSec: 0,
  gripSmoothTauSec: 0.08,
  gripOneEuroMinCutoffHz: 1.2,
  gripOneEuroBeta: 0.03,
  gripOneEuroDCutoffHz: 1.0,
  releaseHoldSec: 0.18,
  bodyYawSmoothTauSec: 0.45,
  yawInputSmoothTauSec: 0.12,
  pitchInputSmoothTauSec: 0.12,
  gripLocalZ: -0.20,
  neutralGripReachM: 0.35,
  reachDeadzoneM: 0.06,
  reachFullExtraM: 0.30,
  yawDeadzoneDeg: 8,
  yawSaturateDeg: 40,
  pitchDeadzoneDeg: 8,
  pitchSaturateDeg: 35,
  maxSpeedMps: 14,
  maxTurnDegPerSec: 70,
  triggerBoostMaxMps: 4,
};

export function clampNum(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// Wrap an angle in degrees to [-180, 180).
export function wrapDeg(a: number): number {
  return ((a + 180) % 360 + 360) % 360 - 180;
}

// Exponential smoothing of a wrapped angle toward a target.
export function smoothAngleDeg(
  current: number, target: number, dt: number, tauSec: number,
): number {
  if (!(tauSec > 0) || !(dt > 0)) return wrapDeg(target);
  const err = wrapDeg(target - current);
  const f = 1 - Math.exp(-dt / tauSec);
  return wrapDeg(current + err * f);
}

// Horizontal forward for a yawRight heading: 0 → -Z, +90 → +X.
// Rig-local ↔ world. three.js Y-rotation: local (0,0,-1) is world
// forward at yaw 0. Used so tests (and game.ts) can prove the hip
// is computed in origin space, not mixed with world flight motion.
export function worldToRigLocal(
  world: Vec3Like, rigPos: Vec3Like, rigYawRad: number, out: Vec3Like = { x: 0, y: 0, z: 0 },
): Vec3Like {
  const dx = world.x - rigPos.x;
  const dy = world.y - rigPos.y;
  const dz = world.z - rigPos.z;
  const c = Math.cos(rigYawRad);
  const s = Math.sin(rigYawRad);
  out.x = c * dx - s * dz;
  out.y = dy;
  out.z = s * dx + c * dz;
  return out;
}

export function rigLocalToWorld(
  local: Vec3Like, rigPos: Vec3Like, rigYawRad: number, out: Vec3Like = { x: 0, y: 0, z: 0 },
): Vec3Like {
  const c = Math.cos(rigYawRad);
  const s = Math.sin(rigYawRad);
  out.x = rigPos.x + c * local.x + s * local.z;
  out.y = rigPos.y + local.y;
  out.z = rigPos.z - s * local.x + c * local.z;
  return out;
}

export function worldDirToRigLocal(
  dir: Vec3Like, rigYawRad: number, out: Vec3Like = { x: 0, y: 0, z: 0 },
): Vec3Like {
  const c = Math.cos(rigYawRad);
  const s = Math.sin(rigYawRad);
  out.x = c * dir.x - s * dir.z;
  out.y = dir.y;
  out.z = s * dir.x + c * dir.z;
  return out;
}

function oneEuroAlpha(dt: number, cutoffHz: number): number {
  const tau = 1 / (2 * Math.PI * Math.max(1e-4, cutoffHz));
  return 1 / (1 + tau / Math.max(dt, 1e-6));
}

export interface OneEuro3 {
  x: Vec3Like;
  dx: Vec3Like;
  ready: boolean;
}

export function createOneEuro3(): OneEuro3 {
  return { x: { x: 0, y: 0, z: 0 }, dx: { x: 0, y: 0, z: 0 }, ready: false };
}

export function resetOneEuro3(state: OneEuro3): void {
  state.ready = false;
  state.x.x = 0; state.x.y = 0; state.x.z = 0;
  state.dx.x = 0; state.dx.y = 0; state.dx.z = 0;
}

// One Euro filter (Casiez et al.): low-pass whose cutoff rises with
// speed, so jitter is killed while fast reaches stay responsive.
// Frame-rate independent (uses dt).
export function stepOneEuro3(
  state: OneEuro3,
  tx: number, ty: number, tz: number, dt: number,
  minCutoffHz: number, beta: number, dCutoffHz: number,
): Vec3Like {
  if (!state.ready || !(dt > 0)) {
    state.x.x = tx; state.x.y = ty; state.x.z = tz;
    state.dx.x = 0; state.dx.y = 0; state.dx.z = 0;
    state.ready = true;
    return state.x;
  }
  const ad = oneEuroAlpha(dt, dCutoffHz);
  const dx = (tx - state.x.x) / dt;
  const dy = (ty - state.x.y) / dt;
  const dz = (tz - state.x.z) / dt;
  state.dx.x += (dx - state.dx.x) * ad;
  state.dx.y += (dy - state.dx.y) * ad;
  state.dx.z += (dz - state.dx.z) * ad;
  const speed = Math.hypot(state.dx.x, state.dx.y, state.dx.z);
  const a = oneEuroAlpha(dt, minCutoffHz + beta * speed);
  state.x.x += (tx - state.x.x) * a;
  state.x.y += (ty - state.x.y) * a;
  state.x.z += (tz - state.x.z) * a;
  return state.x;
}

// Hold the last good local grip across short tracking holes. sample
// null = dropout this frame. After releaseHoldSec with no sample the
// filter resets (caller should treat that as a real release).
export function stepGripLocalHold(
  euro: OneEuro3,
  sample: Vec3Like | null,
  dt: number,
  lostSec: { v: number },
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
): Vec3Like | null {
  if (sample) {
    lostSec.v = 0;
    stepOneEuro3(
      euro, sample.x, sample.y, sample.z, dt,
      cfg.gripOneEuroMinCutoffHz, cfg.gripOneEuroBeta, cfg.gripOneEuroDCutoffHz,
    );
    return euro.x;
  }
  if (!euro.ready) return null;
  lostSec.v += Math.max(0, dt || 0);
  if (lostSec.v > cfg.releaseHoldSec) {
    resetOneEuro3(euro);
    return null;
  }
  return euro.x;
}

export function yawRightToForward(yawDeg: number, out: Vec3Like = { x: 0, y: 0, z: 0 }): Vec3Like {
  const r = (isFinite(yawDeg) ? yawDeg : 0) * (Math.PI / 180);
  out.x = Math.sin(r);
  out.y = 0;
  out.z = -Math.cos(r);
  return out;
}

// World offset → body-local: +X right, +Y up, +Z forward.
export function worldOffsetToBody(
  offset: Vec3Like, bodyYawDeg: number, out: Vec3Like = { x: 0, y: 0, z: 0 },
): Vec3Like {
  const r = (isFinite(bodyYawDeg) ? bodyYawDeg : 0) * (Math.PI / 180);
  const s = Math.sin(r);
  const c = Math.cos(r);
  out.x = offset.x * c + offset.z * s;
  out.y = offset.y;
  out.z = offset.x * s - offset.z * c;
  return out;
}

export function bodyOffsetToWorld(
  body: Vec3Like, bodyYawDeg: number, out: Vec3Like = { x: 0, y: 0, z: 0 },
): Vec3Like {
  const r = (isFinite(bodyYawDeg) ? bodyYawDeg : 0) * (Math.PI / 180);
  const s = Math.sin(r);
  const c = Math.cos(r);
  out.x = body.x * c + body.z * s;
  out.y = body.y;
  out.z = body.x * s - body.z * c;
  return out;
}

// Horizontal heading of a body-local offset: 0 = ahead (+Z), + = right.
export function bodyYawOffsetDeg(body: Vec3Like): number {
  if (Math.hypot(body.x, body.z) < 1e-3) return 0;
  return Math.atan2(body.x, body.z) * (180 / Math.PI);
}

// Estimated body pivot: below the head at pivotHeightRatio of the
// head height above floorY, shifted backward along bodyForward
// (horizontal). floorY is the reference floor (rig ground plane in
// game.ts, so flight altitude does not detach the broom). Degenerate
// head heights (<= 5 cm, e.g. overview cameras at the rig origin)
// fall back to the head position itself.
export function computePivot(
  headPos: Vec3Like,
  bodyForward: Vec3Like,
  floorY: number,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
  out: Vec3Like = { x: 0, y: 0, z: 0 },
): Vec3Like {
  const headHeight = headPos.y - floorY;
  if (!isFinite(headHeight) || headHeight <= 0.05) {
    out.x = headPos.x; out.y = headPos.y; out.z = headPos.z;
    return out;
  }
  let fx = bodyForward.x;
  let fz = bodyForward.z;
  const fl = Math.hypot(fx, fz);
  if (!isFinite(fl) || fl < 1e-4) { fx = 0; fz = -1; } else { fx /= fl; fz /= fl; }
  out.x = headPos.x - fx * cfg.pivotBackOffsetM;
  out.y = floorY + headHeight * cfg.pivotHeightRatio;
  out.z = headPos.z - fz * cfg.pivotBackOffsetM;
  return out;
}

// Exponential low-pass of a 3D point toward a target with time
// constant tauSec. tau <= 0 snaps to the target.
export function smoothVec3Into(
  out: Vec3Like, tx: number, ty: number, tz: number, dt: number, tauSec: number,
): Vec3Like {
  if (!(tauSec > 0) || !(dt > 0)) {
    if (tauSec > 0 && !(dt > 0)) return out;
    out.x = tx; out.y = ty; out.z = tz;
    return out;
  }
  const f = 1 - Math.exp(-dt / tauSec);
  out.x += (tx - out.x) * f;
  out.y += (ty - out.y) * f;
  out.z += (tz - out.z) * f;
  return out;
}

// Grip point from the two hand/controller positions: midpoint when
// both grip, the single gripping source otherwise, null when idle.
export function gripPointFromHands(
  leftPos: Vec3Like | null,
  rightPos: Vec3Like | null,
  leftGripping: boolean,
  rightGripping: boolean,
  out: Vec3Like = { x: 0, y: 0, z: 0 },
): Vec3Like | null {
  if (leftGripping && rightGripping && leftPos && rightPos) {
    out.x = (leftPos.x + rightPos.x) / 2;
    out.y = (leftPos.y + rightPos.y) / 2;
    out.z = (leftPos.z + rightPos.z) / 2;
    return out;
  }
  const src = leftGripping ? leftPos : rightGripping ? rightPos : null;
  if (!src) return null;
  out.x = src.x; out.y = src.y; out.z = src.z;
  return out;
}

// Bit 0 = left, bit 1 = right. Frozen at grab so a second hand
// joining (or one dropping for a frame) cannot jump the grip from
// a wrist to the midpoint or the other wrist.
export function gripMaskFromFlags(left: boolean, right: boolean): number {
  return (left ? 1 : 0) | (right ? 2 : 0);
}

export function applyGripHandMask(
  left: boolean, right: boolean, mask: number,
): { left: boolean; right: boolean } {
  if (!mask) return { left, right };
  return { left: left && (mask & 1) !== 0, right: right && (mask & 2) !== 0 };
}

// Grab session: body yaw + the pivot→hand vector captured at grab.
export interface BroomSession {
  gripping: boolean;
  bodyYawReady: boolean;
  bodyYawDeg: number;
  grabBodyYawDeg: number;
  grabFlightYawDeg: number;
  hasNeutral: boolean;
  neutralBody: Vec3Like;
  neutralReachM: number;
  releaseLostSec: number;
  yawErrSmooth: number;
  pitchErrSmooth: number;
  errSmoothReady: boolean;
  // Bitmask of hands that started this grab (bit 0 = left, bit 1 =
  // right). Frozen until a real release so a second hand joining,
  // or one dropping for a frame, does not jump the grip to a
  // midpoint / the other wrist.
  gripHandMask: number;
}

export function createBroomSession(): BroomSession {
  return {
    gripping: false,
    bodyYawReady: false,
    bodyYawDeg: 0,
    grabBodyYawDeg: 0,
    grabFlightYawDeg: 0,
    hasNeutral: false,
    neutralBody: { x: 0, y: 0, z: 0 },
    neutralReachM: 0,
    releaseLostSec: 0,
    yawErrSmooth: 0,
    pitchErrSmooth: 0,
    errSmoothReady: false,
    gripHandMask: 0,
  };
}

export function resetBroomSession(session: BroomSession): void {
  session.gripping = false;
  session.bodyYawReady = false;
  session.bodyYawDeg = 0;
  session.grabBodyYawDeg = 0;
  session.grabFlightYawDeg = 0;
  session.hasNeutral = false;
  session.neutralBody.x = 0;
  session.neutralBody.y = 0;
  session.neutralBody.z = 0;
  session.neutralReachM = 0;
  session.releaseLostSec = 0;
  session.yawErrSmooth = 0;
  session.pitchErrSmooth = 0;
  session.errSmoothReady = false;
  session.gripHandMask = 0;
}

export function captureNeutral(
  session: BroomSession, pivot: Vec3Like, grip: Vec3Like,
): void {
  const ox = grip.x - pivot.x;
  const oy = grip.y - pivot.y;
  const oz = grip.z - pivot.z;
  worldOffsetToBody({ x: ox, y: oy, z: oz }, session.bodyYawDeg, session.neutralBody);
  const reach = Math.hypot(ox, oy, oz);
  session.neutralReachM = isFinite(reach) ? reach : 0;
  session.hasNeutral = true;
  session.yawErrSmooth = 0;
  session.pitchErrSmooth = 0;
  session.errSmoothReady = false;
}

// Advance body yaw. Head yaw is only followed while idle; while
// grabbing, body yaw equals grabBodyYaw + (flightYaw − grabFlightYaw).
// The grab-time pivot→hand vector is captured on the first
// evaluateBroomControl after the rising edge, once this frame's
// pivot has been refreshed along the frozen body yaw.
export function stepBroomSession(
  session: BroomSession,
  input: {
    gripping: boolean;
    headYawDeg: number;
    flightYawDeg: number;
    dt: number;
  },
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
): BroomSession {
  const headYaw = isFinite(input.headYawDeg) ? input.headYawDeg : 0;
  const flightYaw = isFinite(input.flightYawDeg) ? input.flightYawDeg : 0;
  const dt = input.dt;
  const wantGrip = !!input.gripping;
  const wasGripping = session.gripping;

  if (!session.bodyYawReady) {
    session.bodyYawDeg = headYaw;
    session.bodyYawReady = true;
  }

  if (wantGrip) {
    session.releaseLostSec = 0;
    if (!wasGripping) {
      session.grabBodyYawDeg = session.bodyYawDeg;
      session.grabFlightYawDeg = flightYaw;
      session.gripping = true;
      session.hasNeutral = false;
      session.errSmoothReady = false;
    } else {
      session.bodyYawDeg = wrapDeg(
        session.grabBodyYawDeg + wrapDeg(flightYaw - session.grabFlightYawDeg),
      );
      session.gripping = true;
    }
  } else if (wasGripping || session.gripping) {
    session.releaseLostSec += Math.max(0, dt || 0);
    if (session.releaseLostSec < cfg.releaseHoldSec) {
      // Dropout: keep the grab, keep following flight yaw, do not
      // recapture the neutral pose.
      session.bodyYawDeg = wrapDeg(
        session.grabBodyYawDeg + wrapDeg(flightYaw - session.grabFlightYawDeg),
      );
      session.gripping = true;
    } else {
      session.bodyYawDeg = smoothAngleDeg(
        session.bodyYawDeg, headYaw, dt, cfg.bodyYawSmoothTauSec,
      );
      session.gripping = false;
      session.hasNeutral = false;
      session.neutralReachM = 0;
      session.gripHandMask = 0;
      session.errSmoothReady = false;
    }
  } else {
    session.bodyYawDeg = smoothAngleDeg(
      session.bodyYawDeg, headYaw, dt, cfg.bodyYawSmoothTauSec,
    );
    session.gripping = false;
    session.hasNeutral = false;
    session.neutralReachM = 0;
  }
  return session;
}

// Speed (m/s) from extra reach beyond the grab pose: 0 at/below the
// radial deadzone, full maxSpeedMps at/above reachFullExtraM,
// smoothstep between. Trigger (controllers, 0..1) adds up to
// triggerBoostMaxMps on top, total clamped to maxSpeedMps.
export function speedFromExtraReach(
  extraM: number,
  triggerValue: number,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
): number {
  const extra = isFinite(extraM) ? extraM : 0;
  let base = 0;
  if (extra > cfg.reachDeadzoneM) {
    const span = Math.max(1e-6, cfg.reachFullExtraM - cfg.reachDeadzoneM);
    const t = clampNum((extra - cfg.reachDeadzoneM) / span, 0, 1);
    const shaped = t * t * (3 - 2 * t);
    base = cfg.maxSpeedMps * shaped;
  }
  const boost = clampNum(triggerValue || 0, 0, 1) * cfg.triggerBoostMaxMps;
  return clampNum(base + boost, 0, cfg.maxSpeedMps);
}

// Heading of a (world) direction in yawRight degrees (see header).
export function yawRightDeg(dir: Vec3Like): number {
  return Math.atan2(dir.x, -dir.z) * (180 / Math.PI);
}

export function yawErrorDeg(dir: Vec3Like, headingDeg: number): number {
  if (Math.hypot(dir.x, dir.z) < 1e-3) return 0;
  return wrapDeg(yawRightDeg(dir) - headingDeg);
}

// Turn rate (deg/s, positive = right) from a yaw error: 0 inside the
// deadzone, linear (proportional) to maxTurnDegPerSec at saturation.
export function turnRateFromYawError(
  errorDeg: number,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
): number {
  const a = Math.abs(errorDeg);
  if (!isFinite(a) || a <= cfg.yawDeadzoneDeg) return 0;
  const span = Math.max(1e-6, cfg.yawSaturateDeg - cfg.yawDeadzoneDeg);
  const t = clampNum((a - cfg.yawDeadzoneDeg) / span, 0, 1);
  return Math.sign(errorDeg) * cfg.maxTurnDegPerSec * t;
}

// Elevation of a direction (or body-local offset) in degrees:
// positive = pointing up.
export function elevationDeg(dir: Vec3Like): number {
  const len = Math.hypot(dir.x, dir.y, dir.z);
  if (!(len > 1e-9)) return 0;
  return Math.asin(clampNum(dir.y / len, -1, 1)) * (180 / Math.PI);
}

// Pitch control (degrees, positive = climb) from the elevation
// offset vs the grab pose: 0 inside the pitch deadzone, clamped.
export function pitchControlDeg(
  elevOffsetDeg: number,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
): number {
  if (!isFinite(elevOffsetDeg) || Math.abs(elevOffsetDeg) <= cfg.pitchDeadzoneDeg) return 0;
  return clampNum(elevOffsetDeg, -cfg.pitchSaturateDeg, cfg.pitchSaturateDeg);
}

export interface BroomControlInput {
  pivot: Vec3Like;
  grip: Vec3Like | null;
  session: BroomSession;
  triggerValue: number;
  gripping: boolean;
  dt?: number;
}

export interface BroomControlResult {
  gripping: boolean;
  reachM: number;
  extraReachM: number;
  dir: Vec3Like | null;
  yawErrorDeg: number;
  turnRateDegPerSec: number;
  pitchDeg: number;
  speedMps: number;
}

function zeroResult(r: BroomControlResult): BroomControlResult {
  r.gripping = false; r.reachM = 0; r.extraReachM = 0; r.dir = null;
  r.yawErrorDeg = 0; r.turnRateDegPerSec = 0; r.pitchDeg = 0; r.speedMps = 0;
  return r;
}

// One control evaluation for a frame. No grip (or grip released)
// coasts: speed/turn/pitch targets all zero, so the caller's output
// smoothing eases the broom to a hover. A still hand at the recorded
// grab pose is also zero. Offsets are body-frame vs the grab vector.
export function evaluateBroomControl(
  input: BroomControlInput,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
  out?: BroomControlResult,
): BroomControlResult {
  const r: BroomControlResult = out ?? {
    gripping: false, reachM: 0, extraReachM: 0, dir: null, yawErrorDeg: 0,
    turnRateDegPerSec: 0, pitchDeg: 0, speedMps: 0,
  };
  if (!input.gripping || !input.grip || !input.pivot) {
    return zeroResult(r);
  }
  if (!input.session.hasNeutral) captureNeutral(input.session, input.pivot, input.grip);
  const dx = input.grip.x - input.pivot.x;
  const dy = input.grip.y - input.pivot.y;
  const dz = input.grip.z - input.pivot.z;
  const reach = Math.hypot(dx, dy, dz);
  r.gripping = true;
  r.reachM = isFinite(reach) ? reach : 0;
  r.extraReachM = r.reachM - input.session.neutralReachM;
  r.speedMps = speedFromExtraReach(r.extraReachM, input.triggerValue, cfg);
  if (!(reach > 1e-4)) {
    r.dir = null;
    r.yawErrorDeg = 0;
    r.turnRateDegPerSec = 0;
    r.pitchDeg = 0;
    return r;
  }
  if (!r.dir) r.dir = { x: 0, y: 0, z: 0 };
  r.dir.x = dx / reach; r.dir.y = dy / reach; r.dir.z = dz / reach;

  const body = worldOffsetToBody(
    { x: dx, y: dy, z: dz }, input.session.bodyYawDeg,
  );
  const yawNow = bodyYawOffsetDeg(body);
  const yawNeutral = bodyYawOffsetDeg(input.session.neutralBody);
  const yawErrRaw = wrapDeg(yawNow - yawNeutral);
  const elevNow = elevationDeg(body);
  const elevNeutral = elevationDeg(input.session.neutralBody);
  const pitchErrRaw = wrapDeg(elevNow - elevNeutral);

  const smoothed = applyErrorSmoothing(
    input.session, yawErrRaw, pitchErrRaw, input.dt ?? 0, cfg,
  );
  r.yawErrorDeg = smoothed.yaw;
  r.turnRateDegPerSec = turnRateFromYawError(r.yawErrorDeg, cfg);
  r.pitchDeg = pitchControlDeg(smoothed.pitch, cfg);
  return r;
}

// Smooth yaw/pitch errors with an explicit dt (72 vs 90 fps).
// dt <= 0 snaps (keeps older call sites that omit dt bit-identical).
export function applyErrorSmoothing(
  session: BroomSession, yawErrRaw: number, pitchErrRaw: number, dt: number,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
): { yaw: number; pitch: number } {
  if (!session.errSmoothReady) {
    session.yawErrSmooth = yawErrRaw;
    session.pitchErrSmooth = pitchErrRaw;
    session.errSmoothReady = true;
  } else {
    session.yawErrSmooth = smoothAngleDeg(session.yawErrSmooth, yawErrRaw, dt, cfg.yawInputSmoothTauSec);
    session.pitchErrSmooth = smoothAngleDeg(session.pitchErrSmooth, pitchErrRaw, dt, cfg.pitchInputSmoothTauSec);
  }
  return { yaw: session.yawErrSmooth, pitch: session.pitchErrSmooth };
}

// Broom placement along the pivot->grip line: returns the shaft
// direction and the broom centre so the shaft passes through the
// grip point at broom-local Z = cfg.gripLocalZ (world of a local
// point L is centre - dir*L, since local +Z maps to -dir). With no
// grip the direction is the normalized fallback (rig forward) and
// the synthetic grip sits neutralGripReachM ahead of the pivot, so
// the shaft still passes through the pivot.
export function broomPlacement(
  pivot: Vec3Like,
  grip: Vec3Like | null,
  fallbackDir: Vec3Like,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
  outCenter: Vec3Like = { x: 0, y: 0, z: 0 },
  outDir: Vec3Like = { x: 0, y: 0, z: 0 },
): { center: Vec3Like; dir: Vec3Like } {
  let dx = 0, dy = 0, dz = -1;
  let anchorX = 0, anchorY = 0, anchorZ = 0;
  let haveDir = false;
  if (grip) {
    const ox = grip.x - pivot.x;
    const oy = grip.y - pivot.y;
    const oz = grip.z - pivot.z;
    const len = Math.hypot(ox, oy, oz);
    if (len > 1e-4) {
      dx = ox / len; dy = oy / len; dz = oz / len;
      anchorX = grip.x; anchorY = grip.y; anchorZ = grip.z;
      haveDir = true;
    }
  }
  if (!haveDir) {
    const fl = Math.hypot(fallbackDir.x, fallbackDir.y, fallbackDir.z);
    if (fl > 1e-6 && isFinite(fl)) {
      dx = fallbackDir.x / fl; dy = fallbackDir.y / fl; dz = fallbackDir.z / fl;
    }
    anchorX = pivot.x + dx * cfg.neutralGripReachM;
    anchorY = pivot.y + dy * cfg.neutralGripReachM;
    anchorZ = pivot.z + dz * cfg.neutralGripReachM;
  }
  outDir.x = dx; outDir.y = dy; outDir.z = dz;
  outCenter.x = anchorX + dx * cfg.gripLocalZ;
  outCenter.y = anchorY + dy * cfg.gripLocalZ;
  outCenter.z = anchorZ + dz * cfg.gripLocalZ;
  return { center: outCenter, dir: outDir };
}
