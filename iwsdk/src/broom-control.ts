// broom-control.ts — pure grab-relative broom control math. NO three.js
// import: plain {x,y,z} objects and numbers only, so Node can
// unit-test this module (test/broom-control-test.mjs).
//
// MODEL (see docs/controls.md):
// - Body pivot: estimated hip/crotch point pinned under the CURRENT
//   head XZ (follows physical walking), shifted slightly back along
//   the headset-following yaw.
// - The control frame is tied to the headset, not the room or the
//   XR-origin -Z. While idle, body yaw eases toward head yaw so a
//   glance does not yank the parked broom. While grabbing, body yaw
//   snaps to head yaw: physically turning in the room retargets the
//   stick with the user and cannot invert into backwards flight.
// - Grab (fist / squeeze) is a clutch. At the rising edge, the
//   pivot→hand vector is recorded as the NEUTRAL pose in that
//   headset frame. A still hand therefore produces zero speed,
//   turn and pitch.
// - Extra reach beyond the grab distance is the throttle, but only
//   in the forward hemisphere of the headset frame (body +Z).
//   Pulling back to/inside the grab distance (or swinging the
//   broom behind the torso) is hover. Speed is never negative;
//   flight velocity is along (rig yaw + body yaw), i.e. the
//   direction the user is facing, never a stale room-space -Z.
// - Left/right of the neutral direction is yaw rate. Pitch is
//   the dominant of two commands: (1) rig-local grip Y vs the
//   grab-time grip Y (NOT grip.y − live pivot.y — looking /
//   leaning down drops head.y and would eat the hand drop);
//   (2) on controllers, grip-space −Z pitch vs the grab-time
//   controller pitch, so pointing the handle at the floor is a
//   full dive even if the hand barely lowered. Tracked hands
//   have no stable pointing axis and use (1) only. Yaw rate is
//   measured in a STEER FRAME that does not snap 1:1 to the
//   headset: a look into the turn must not cancel a held
//   left/right broom. The steer frame retargets onto the
//   headset only while the broom stays in front of the gaze,
//   so a whole-body physical turn still cannot invert.
// - In-game turning yaws the XR origin AROUND THE HEAD XZ, so
//   walking away from the tracking origin cannot swing the player
//   in an arc.
// - The broom mesh is still drawn along pivot→grip (visual only),
//   with the tip (-Z) along that vector. Pivot, grip and placement
//   are rig-local so the hip stays pinned under the player.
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
  // Yaw deadzone/saturation (degrees) on the steer-frame heading
  // offset from the grab pose.
  yawDeadzoneDeg: number;
  yawSaturateDeg: number;
  // While the broom stays this close (degrees) to the headset
  // forward, the steer frame snaps onto the headset so a physical
  // turn in the room retargets and cannot invert. Must not be
  // larger than yawDeadzoneDeg: a deflection that should turn
  // must not be eaten by a retarget.
  steerRetargetDeadzoneDeg: number;
  // Pitch is grab-relative vertical stick travel (metres of
  // body-local ΔY), not the elevation angle of pivot→grip.
  // Deadzone covers Quest 2 hand jitter after One Euro; saturate
  // is a modest raise/lower that stays above the hips so dive
  // does not require dropping the hand out of tracking FOV.
  pitchDeadzoneM: number;
  pitchSaturateM: number;
  // Mapped pitch command at full stick travel (degrees, + = climb).
  // XR vertical speed maps this to a direct vy (no tan, no second
  // deadzone) so a hover dive is actually fast.
  pitchSaturateDeg: number;
  // Controller handle tilt vs grab (degrees). Deadzone covers
  // Quest 2 grip jitter; saturate is a clear nose-down / nose-up
  // (straight at the floor is well past saturate). Combined with
  // the ΔY command by whichever has larger |magnitude|.
  ctrlPitchDeadzoneDeg: number;
  ctrlPitchSaturateDeg: number;
  // Direct |vy| at full dive/climb while hovering (m/s). Scales
  // linearly up to diveFullSpeedMps at maxSpeedMps. Replaces the
  // old max(speed, 5)·tan(pitch) floor that bottomed out at
  // ~3.5 m/s — a crawl in a 26 m stadium.
  diveHoverSpeedMps: number;
  diveFullSpeedMps: number;
  // Speed / trigger caps match flight.ts. maxTurnDegPerSec is the
  // XR broom yaw-rate cap (faster than the legacy pointing 70°/s
  // so a held left/right steer is an unmistakable circle).
  maxSpeedMps: number;
  maxTurnDegPerSec: number;
  triggerBoostMaxMps: number;
  // VR upward loop curve: pitch deadzone before curve integrates (deg).
  loopCurvePitchDeadzoneDeg: number;
  // Peak loop-curve integration rate at full upward aim & full speed (deg/s).
  loopCurveMaxRateDegPerSec: number;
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
  yawDeadzoneDeg: 5,
  yawSaturateDeg: 32,
  steerRetargetDeadzoneDeg: 5,
  pitchDeadzoneM: 0.03,
  pitchSaturateM: 0.10,
  pitchSaturateDeg: 35,
  ctrlPitchDeadzoneDeg: 8,
  ctrlPitchSaturateDeg: 38,
  diveHoverSpeedMps: 11,
  diveFullSpeedMps: 14,
  maxSpeedMps: 14,
  maxTurnDegPerSec: 120,
  triggerBoostMaxMps: 4,
  loopCurvePitchDeadzoneDeg: 8,
  loopCurveMaxRateDegPerSec: 24,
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

// World-space flight heading: rig yawRight + headset-relative body
// yaw. A user who has physically turned 180° in the room (body yaw
// 180, rig still 0) therefore flies along +Z — the direction they
// face — not along a stale origin -Z.
export function flightHeadingDeg(rigYawRightDeg: number, bodyYawDeg: number): number {
  return wrapDeg(
    (isFinite(rigYawRightDeg) ? rigYawRightDeg : 0) +
    (isFinite(bodyYawDeg) ? bodyYawDeg : 0),
  );
}

// Yaw the XR origin about the player's head XZ so room-scale walking
// does not turn into an orbit around the tracking origin. deltaYawRad
// is the three.js Y-rotation delta (the same sign game.ts applies to
// rig.rotation.y). Writes the compensated origin into outPos and
// returns the new yaw. Head world XZ is unchanged; Y is untouched.
export function yawRigAroundHead(
  rigPos: Vec3Like,
  rigYawRad: number,
  headLocal: Vec3Like,
  deltaYawRad: number,
  outPos: Vec3Like = { x: 0, y: 0, z: 0 },
): number {
  const yaw0 = isFinite(rigYawRad) ? rigYawRad : 0;
  const dy = isFinite(deltaYawRad) ? deltaYawRad : 0;
  const yaw1 = yaw0 + dy;
  const rx = rigPos.x, ry = rigPos.y, rz = rigPos.z;
  const lx = headLocal.x, lz = headLocal.z;
  const c0 = Math.cos(yaw0), s0 = Math.sin(yaw0);
  const hx = rx + c0 * lx + s0 * lz;
  const hz = rz - s0 * lx + c0 * lz;
  const c1 = Math.cos(yaw1), s1 = Math.sin(yaw1);
  const ax = rx + c1 * lx + s1 * lz;
  const az = rz - s1 * lx + c1 * lz;
  outPos.x = rx + hx - ax;
  outPos.y = ry;
  outPos.z = rz + hz - az;
  return yaw1;
}

// three.js Y-rotation delta for a yawRight turn rate. Positive turn
// rate = turn right, and three.js Y is CCW, so game.ts applies this
// (negative for a right turn) to rig.rotation.y via yawRigAroundHead.
export function inGameYawDeltaRad(turnRateDegPerSec: number, dt: number): number {
  const rate = isFinite(turnRateDegPerSec) ? turnRateDegPerSec : 0;
  const step = isFinite(dt) ? dt : 0;
  return -((rate * Math.PI) / 180) * step;
}

// Horizontal turn radius (metres) at a given speed and |turn rate|.
// Larger |turn rate| → tighter circle. Infinite / huge when the rate
// is essentially zero (no curve).
export function turnRadiusM(speedMps: number, turnRateDegPerSec: number): number {
  const spd = Math.abs(isFinite(speedMps) ? speedMps : 0);
  const omega = Math.abs(isFinite(turnRateDegPerSec) ? turnRateDegPerSec : 0) * (Math.PI / 180);
  if (!(omega > 1e-6)) return Number.POSITIVE_INFINITY;
  return spd / omega;
}

// Object3D.lookAt (NOT Camera/Light) aims local +Z at the target.
// The broom tip is local -Z and bristles are +Z, so to put the tip
// along +dir (pivot→grip) the look-at point is centre − dir. Looking
// at centre + dir pointed the bristles forward and the tip at the hip.
export function broomTipLookAt(
  center: Vec3Like, dir: Vec3Like, out: Vec3Like = { x: 0, y: 0, z: 0 },
): Vec3Like {
  out.x = center.x - dir.x;
  out.y = center.y - dir.y;
  out.z = center.z - dir.z;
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
  // Steer-frame yaw (rig-relative). Frozen while the broom is held
  // left/right of the gaze so looking into a turn cannot cancel
  // yaw rate. Snaps onto bodyYawDeg while the broom stays in front
  // of the headset (physical turn / still hands).
  steerYawDeg: number;
  steerYawReady: boolean;
  hasNeutral: boolean;
  neutralBody: Vec3Like;
  neutralReachM: number;
  // Rig-local grip.y captured at grab. Pitch ΔY is grip.y minus
  // this, never grip.y − live pivot.y: looking/leaning down
  // drops head.y → pivot.y and would cancel the hand drop.
  neutralGripY: number;
  // Controller grip-space −Z elevation (degrees) at grab. Only
  // set when a controller pitch sample was present on capture.
  hasCtrlPitch: boolean;
  neutralCtrlPitchDeg: number;
  releaseLostSec: number;
  yawErrSmooth: number;
  // Smoothed combined pitch command (degrees, already mapped).
  pitchErrSmooth: number;
  errSmoothReady: boolean;
  // Bitmask of hands that started this grab (bit 0 = left, bit 1 =
  // right). Frozen until a real release so a second hand joining,
  // or one dropping for a frame, does not jump the grip to a
  // midpoint / the other wrist.
  gripHandMask: number;
  // VR sweeping upward pitch curve (degrees added to pitch for velocity arc).
  loopCurveDeg: number;
}

export function createBroomSession(): BroomSession {
  return {
    gripping: false,
    bodyYawReady: false,
    bodyYawDeg: 0,
    grabBodyYawDeg: 0,
    grabFlightYawDeg: 0,
    steerYawDeg: 0,
    steerYawReady: false,
    hasNeutral: false,
    neutralBody: { x: 0, y: 0, z: 0 },
    neutralReachM: 0,
    neutralGripY: 0,
    hasCtrlPitch: false,
    neutralCtrlPitchDeg: 0,
    releaseLostSec: 0,
    yawErrSmooth: 0,
    pitchErrSmooth: 0,
    errSmoothReady: false,
    gripHandMask: 0,
    loopCurveDeg: 0,
  };
}

export function resetBroomSession(session: BroomSession): void {
  session.gripping = false;
  session.bodyYawReady = false;
  session.bodyYawDeg = 0;
  session.grabBodyYawDeg = 0;
  session.grabFlightYawDeg = 0;
  session.steerYawDeg = 0;
  session.steerYawReady = false;
  session.hasNeutral = false;
  session.neutralBody.x = 0;
  session.neutralBody.y = 0;
  session.neutralBody.z = 0;
  session.neutralReachM = 0;
  session.neutralGripY = 0;
  session.hasCtrlPitch = false;
  session.neutralCtrlPitchDeg = 0;
  session.releaseLostSec = 0;
  session.yawErrSmooth = 0;
  session.pitchErrSmooth = 0;
  session.errSmoothReady = false;
  session.gripHandMask = 0;
  session.loopCurveDeg = 0;
}

export function captureNeutral(
  session: BroomSession, pivot: Vec3Like, grip: Vec3Like,
  ctrlPitchDeg?: number | null,
): void {
  const ox = grip.x - pivot.x;
  const oy = grip.y - pivot.y;
  const oz = grip.z - pivot.z;
  const frameYaw = session.steerYawReady ? session.steerYawDeg : session.bodyYawDeg;
  worldOffsetToBody({ x: ox, y: oy, z: oz }, frameYaw, session.neutralBody);
  const reach = Math.hypot(ox, oy, oz);
  session.neutralReachM = isFinite(reach) ? reach : 0;
  session.neutralGripY = isFinite(grip.y) ? grip.y : 0;
  if (ctrlPitchDeg != null && isFinite(ctrlPitchDeg)) {
    session.neutralCtrlPitchDeg = ctrlPitchDeg;
    session.hasCtrlPitch = true;
  } else {
    session.neutralCtrlPitchDeg = 0;
    session.hasCtrlPitch = false;
  }
  session.hasNeutral = true;
  session.yawErrSmooth = 0;
  session.pitchErrSmooth = 0;
  session.errSmoothReady = false;
}

// Advance body yaw. The FLIGHT / pivot frame is headset-tied:
// - Idle: ease toward head yaw so a glance does not yank the parked
//   broom, but a real torso turn eventually follows.
// - Grabbing (including the dropout hold): snap to head yaw so a
//   physical turn in the room cannot leave speed/forward in a stale
//   room-space frame (which is what produced backwards flight).
// Yaw RATE uses a separate steer frame (see evaluateBroomControl)
// that does not snap 1:1 with this value — looking into a turn
// must not cancel a held left/right broom.
// In-game yaw is applied to the XR origin, not to this value, so
// steering does not feed back. flightYawDeg is accepted for call-
// site compatibility and recorded at grab; it does not drive body
// yaw (poses are already rig-local).
// The grab-time pivot→hand vector is captured on the first
// evaluateBroomControl after the rising edge, once this frame's
// pivot has been refreshed along the headset yaw.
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
      session.bodyYawDeg = wrapDeg(headYaw);
      session.steerYawDeg = session.bodyYawDeg;
      session.steerYawReady = true;
      session.grabBodyYawDeg = session.bodyYawDeg;
      session.grabFlightYawDeg = flightYaw;
      session.gripping = true;
      session.hasNeutral = false;
      session.errSmoothReady = false;
    } else {
      session.bodyYawDeg = wrapDeg(headYaw);
      session.gripping = true;
    }
  } else if (wasGripping || session.gripping) {
    session.releaseLostSec += Math.max(0, dt || 0);
    if (session.releaseLostSec < cfg.releaseHoldSec) {
      // Dropout: keep the grab, stay in the headset frame, do not
      // recapture the neutral pose.
      session.bodyYawDeg = wrapDeg(headYaw);
      session.gripping = true;
    } else {
      session.bodyYawDeg = smoothAngleDeg(
        session.bodyYawDeg, headYaw, dt, cfg.bodyYawSmoothTauSec,
      );
      session.gripping = false;
      session.hasNeutral = false;
      session.neutralReachM = 0;
      session.neutralGripY = 0;
      session.hasCtrlPitch = false;
      session.neutralCtrlPitchDeg = 0;
      session.gripHandMask = 0;
      session.errSmoothReady = false;
      session.steerYawReady = false;
    }
  } else {
    session.bodyYawDeg = smoothAngleDeg(
      session.bodyYawDeg, headYaw, dt, cfg.bodyYawSmoothTauSec,
    );
    session.steerYawDeg = session.bodyYawDeg;
    session.steerYawReady = false;
    session.gripping = false;
    session.hasNeutral = false;
    session.neutralReachM = 0;
    session.neutralGripY = 0;
    session.hasCtrlPitch = false;
    session.neutralCtrlPitchDeg = 0;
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

// Pitch command (degrees, positive = climb) from rig-local grip
// ΔY vs the grab-time grip Y: 0 inside pitchDeadzoneM, linear to
// ±pitchSaturateDeg at pitchSaturateM. Modest lowering of the
// hand (well above the hips) saturates dive; the same raise
// saturates climb. Independent of extra reach / throttle, and
// independent of live pivot.y / head.y.
export function pitchFromDeltaY(
  deltaY: number,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
): number {
  if (!isFinite(deltaY)) return 0;
  const a = Math.abs(deltaY);
  if (a <= cfg.pitchDeadzoneM) return 0;
  const span = Math.max(1e-6, cfg.pitchSaturateM - cfg.pitchDeadzoneM);
  const t = clampNum((a - cfg.pitchDeadzoneM) / span, 0, 1);
  return Math.sign(deltaY) * cfg.pitchSaturateDeg * t;
}

// Pitch command from controller handle tilt vs grab (degrees of
// grip-space −Z elevation offset). 0 inside ctrlPitchDeadzoneDeg,
// linear to ±pitchSaturateDeg at ctrlPitchSaturateDeg. Pointing
// the nose at the floor saturates a dive even with zero hand ΔY.
export function pitchFromCtrlOffset(
  offsetDeg: number,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
): number {
  if (!isFinite(offsetDeg)) return 0;
  const a = Math.abs(offsetDeg);
  if (a <= cfg.ctrlPitchDeadzoneDeg) return 0;
  const span = Math.max(1e-6, cfg.ctrlPitchSaturateDeg - cfg.ctrlPitchDeadzoneDeg);
  const t = clampNum((a - cfg.ctrlPitchDeadzoneDeg) / span, 0, 1);
  return Math.sign(offsetDeg) * cfg.pitchSaturateDeg * t;
}

// Combine hand-ΔY and controller-tilt pitch commands: whichever
// has larger |magnitude| wins, so either input can full-dive
// alone and they cannot cancel each other when they agree.
export function dominantPitchDeg(a: number, b: number): number {
  const aa = isFinite(a) ? a : 0;
  const bb = isFinite(b) ? b : 0;
  return Math.abs(aa) >= Math.abs(bb) ? aa : bb;
}

// Back-compat clamp of a degree offset. XR steering uses
// pitchFromDeltaY; this remains for callers that already mapped
// an angle and only need the saturate cap (no extra deadzone).
export function pitchControlDeg(
  elevOffsetDeg: number,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
): number {
  if (!isFinite(elevOffsetDeg)) return 0;
  return clampNum(elevOffsetDeg, -cfg.pitchSaturateDeg, cfg.pitchSaturateDeg);
}

// Vertical speed (m/s, + = climb) from an already-mapped pitch
// command. Direct mapping: full command is diveHoverSpeedMps at
// hover, scaling to diveFullSpeedMps at maxSpeedMps. No tan(),
// no second angular deadzone — a hover dive is ~11 m/s, not the
// old 5·tan(35°) ≈ 3.5 m/s crawl.
export function verticalSpeedFromPitch(
  pitchDeg: number,
  speedMps: number,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
): number {
  const pitch = clampNum(
    isFinite(pitchDeg) ? pitchDeg : 0,
    -cfg.pitchSaturateDeg,
    cfg.pitchSaturateDeg,
  );
  if (pitch === 0) return 0;
  const n = pitch / Math.max(1e-6, cfg.pitchSaturateDeg);
  const horiz = Math.max(0, isFinite(speedMps) ? speedMps : 0);
  const t = cfg.maxSpeedMps > 0 ? clampNum(horiz / cfg.maxSpeedMps, 0, 1) : 0;
  const cap = cfg.diveHoverSpeedMps + (cfg.diveFullSpeedMps - cfg.diveHoverSpeedMps) * t;
  return n * cap;
}

// Integrate or decay the VR bidirectional loop-curve angle (degrees).
// Positive curve assists inside/up loops; negative assists outside/down loops.
export function stepPitchCurveDeg(
  loopCurveDeg: number,
  pitchInputDeg: number,
  speedMps: number,
  gripping: boolean,
  dt: number,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
): number {
  const curve = isFinite(loopCurveDeg) ? loopCurveDeg : 0;
  if (!(dt > 0)) return wrapDeg(curve);
  const pitch = isFinite(pitchInputDeg) ? pitchInputDeg : 0;
  const spd = Math.max(0, isFinite(speedMps) ? speedMps : 0);
  const dz = cfg.loopCurvePitchDeadzoneDeg;
  const absPitch = Math.abs(pitch);
  if (gripping && absPitch > dz && spd > 2.0) {
    const sat = Math.max(dz + 1e-6, cfg.pitchSaturateDeg);
    const signedFrac = Math.sign(pitch) * clampNum((absPitch - dz) / (sat - dz), 0, 1);
    const speedScale = cfg.maxSpeedMps > 0
      ? clampNum(spd / cfg.maxSpeedMps, 0, 1)
      : 0;
    const rate = cfg.loopCurveMaxRateDegPerSec * signedFrac * speedScale;
    return curve + rate * dt;
  }
  if (curve === 0) return 0;
  const err = wrapDeg(-curve);
  const f = 1 - Math.exp(-3.0 * dt);
  const next = curve + err * f;
  return Math.abs(wrapDeg(next)) < 1e-6 ? 0 : next;
}

// XR flight velocity: horizontal along `forward` at `speedMps`
// (never reverse), vertical from the combined pitch command. When
// `curveDeg` is non-zero, maps effective pitch to a speed-preserving
// arc (cos/sin) so loops stay sweeping; curveDeg 0 keeps the fast
// hover-dive path via verticalSpeedFromPitch.
export function broomFlightVelocity(
  forward: Vec3Like,
  pitchDeg: number,
  speedMps: number,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
  out: Vec3Like = { x: 0, y: 0, z: 0 },
  curveDeg = 0,
): Vec3Like {
  const spd = Math.max(0, isFinite(speedMps) ? speedMps : 0);
  const curve = isFinite(curveDeg) ? curveDeg : 0;
  if (curve !== 0 && spd > 0) {
    const effective = (isFinite(pitchDeg) ? pitchDeg : 0) + curve;
    const rad = effective * (Math.PI / 180);
    const vHoriz = spd * Math.cos(rad);
    const vVert = spd * Math.sin(rad);
    out.x = forward.x * vHoriz;
    out.z = forward.z * vHoriz;
    out.y = vVert;
    return out;
  }
  out.x = forward.x * spd;
  out.z = forward.z * spd;
  out.y = verticalSpeedFromPitch(pitchDeg, spd, cfg);
  return out;
}

export interface BroomControlInput {
  pivot: Vec3Like;
  grip: Vec3Like | null;
  session: BroomSession;
  triggerValue: number;
  gripping: boolean;
  dt?: number;
  // Controller grip-space −Z elevation in degrees (positive =
  // nose up). Null/omit for tracked hands (no stable pointing
  // axis). Averaged across active grip controllers by the caller.
  ctrlPitchDeg?: number | null;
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
// grab pose is also zero. Yaw offsets are steer-frame vs the grab
// vector; speed's rear-hemisphere test is headset-frame.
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
  const session = input.session;
  if (!session.steerYawReady) {
    session.steerYawDeg = session.bodyYawDeg;
    session.steerYawReady = true;
  }
  if (!session.hasNeutral) {
    captureNeutral(session, input.pivot, input.grip, input.ctrlPitchDeg);
  } else if (
    !session.hasCtrlPitch &&
    input.ctrlPitchDeg != null &&
    isFinite(input.ctrlPitchDeg)
  ) {
    // First controller sample after a hand-only capture: record
    // the current tilt as neutral so we do not instantly dive.
    session.neutralCtrlPitchDeg = input.ctrlPitchDeg;
    session.hasCtrlPitch = true;
  }
  const dx = input.grip.x - input.pivot.x;
  const dy = input.grip.y - input.pivot.y;
  const dz = input.grip.z - input.pivot.z;
  const reach = Math.hypot(dx, dy, dz);
  r.gripping = true;
  r.reachM = isFinite(reach) ? reach : 0;
  r.extraReachM = r.reachM - session.neutralReachM;
  if (!(reach > 1e-4)) {
    r.dir = null;
    r.yawErrorDeg = 0;
    r.turnRateDegPerSec = 0;
    r.pitchDeg = 0;
    r.speedMps = speedFromExtraReach(r.extraReachM, input.triggerValue, cfg);
    return r;
  }
  if (!r.dir) r.dir = { x: 0, y: 0, z: 0 };
  r.dir.x = dx / reach; r.dir.y = dy / reach; r.dir.z = dz / reach;

  const offset = { x: dx, y: dy, z: dz };
  // Forward-only uses the headset frame (body yaw snaps to the
  // head): extra reach behind the torso is hover, never reverse.
  const headBody = worldOffsetToBody(offset, session.bodyYawDeg);
  r.speedMps = headBody.z > 0
    ? speedFromExtraReach(r.extraReachM, input.triggerValue, cfg)
    : 0;

  const yawNeutral = bodyYawOffsetDeg(session.neutralBody);
  const yawVsHead = wrapDeg(bodyYawOffsetDeg(headBody) - yawNeutral);
  // Hands in front of the gaze: this is a physical turn or a still
  // pose, so the steer frame follows the headset (PR #3). Hands
  // left/right of the gaze: freeze the steer frame so looking into
  // the turn cannot drive yawErr back to 0.
  if (Math.abs(yawVsHead) <= cfg.steerRetargetDeadzoneDeg) {
    session.steerYawDeg = session.bodyYawDeg;
  }

  const steerBody = worldOffsetToBody(offset, session.steerYawDeg);
  const yawErrRaw = wrapDeg(bodyYawOffsetDeg(steerBody) - yawNeutral);
  // Vertical stick: rig-local grip Y vs grab-time grip Y, not
  // (grip.y − live pivot.y) and not asin(y/len). Looking down
  // must not eat the hand drop. Forward extra-reach must not
  // pitch the broom. Controller handle tilt (when present) is
  // mapped the same way and combined by dominant magnitude, so
  // pitching the nose at the floor dives even with zero ΔY.
  const handPitch = pitchFromDeltaY(input.grip.y - session.neutralGripY, cfg);
  let ctrlPitch = 0;
  if (
    session.hasCtrlPitch &&
    input.ctrlPitchDeg != null &&
    isFinite(input.ctrlPitchDeg)
  ) {
    ctrlPitch = pitchFromCtrlOffset(
      wrapDeg(input.ctrlPitchDeg - session.neutralCtrlPitchDeg), cfg,
    );
  }
  const pitchErrRaw = dominantPitchDeg(handPitch, ctrlPitch);

  const smoothed = applyErrorSmoothing(
    session, yawErrRaw, pitchErrRaw, input.dt ?? 0, cfg,
  );
  r.yawErrorDeg = smoothed.yaw;
  r.turnRateDegPerSec = turnRateFromYawError(r.yawErrorDeg, cfg);
  r.pitchDeg = clampNum(smoothed.pitch, -cfg.pitchSaturateDeg, cfg.pitchSaturateDeg);
  return r;
}

// Smooth yaw (wrapped degrees) and pitch (linear mapped command
// degrees) with an explicit dt (72 vs 90 fps). dt <= 0 snaps
// (keeps older call sites that omit dt bit-identical).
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
    if (!(cfg.pitchInputSmoothTauSec > 0) || !(dt > 0)) {
      session.pitchErrSmooth = pitchErrRaw;
    } else {
      const f = 1 - Math.exp(-dt / cfg.pitchInputSmoothTauSec);
      session.pitchErrSmooth += (pitchErrRaw - session.pitchErrSmooth) * f;
    }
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
