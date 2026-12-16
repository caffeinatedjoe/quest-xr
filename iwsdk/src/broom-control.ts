// broom-control.ts — pure pivot->grip broom control math. NO three.js
// import: plain {x,y,z} objects and numbers only, so Node can
// unit-test this module (test/broom-control-test.mjs).
//
// MODEL (see docs/controls.md):
// - Body pivot: estimated hip/crotch point pinned under the head.
//   WebXR exposes no body kinematics, so the pivot sits directly
//   below the head at pivotHeightRatio of the head height above the
//   reference floor (the rig-local ground plane, which travels with
//   flight altitude), shifted pivotBackOffsetM backward along the
//   head's horizontal yaw. The caller low-passes the pivot.
// - Grip point: the gripping hand/controller, or the midpoint of
//   both hands when both grip. The broom shaft runs pivot -> grip
//   and extends forward past the grip; bristles trail behind.
// - Steering/speed come from the pivot->grip vector: heading of
//   that vector turns the rig proportionally, its elevation climbs
//   or dives, and its length (reach) is the throttle.
//
// SIGN CONVENTIONS (same as flight.ts):
// - Yaw degrees are yawRightFromDir: atan2(dir.x, -dir.z), forward
//   (-Z) 0, right (+X) +90. Positive turn rate = turn right.
// - Pitch/elevation degrees positive = pointing up = climb.
// - Speed is metres per second, 0..maxSpeedMps; no camera roll.

export interface Vec3Like { x: number; y: number; z: number }

export interface BroomControlConfig {
  // Pivot height above the reference floor as a fraction of the
  // current head height above that floor (0.50 standing ~ hip).
  pivotHeightRatio: number;
  // Backward shift of the pivot along head yaw (metres), so it sits
  // under the torso rather than under the face.
  pivotBackOffsetM: number;
  // Low-pass time constants (seconds) for pivot and grip smoothing.
  pivotSmoothTauSec: number;
  gripSmoothTauSec: number;
  // Broom-local Z of the grip point. Broom local axes: tip at -Z,
  // bristles at +Z (see broom.ts). The grip sits forward of centre
  // so the bristle binding stays behind the pivot at full reach:
  // invariant maxReach + gripLocalZ < 0.77 (binding local Z).
  gripLocalZ: number;
  // Synthetic grip distance ahead of the pivot when nothing is held
  // (neutral parked pose along the fallback/forward direction).
  neutralGripReachM: number;
  // Reach (metres, pivot->grip) at/below which speed, turn and
  // pitch are all zero (hover with the hand pulled in).
  minReachM: number;
  // Full-speed reach as a fraction of head height, clamped to
  // [maxReachMinM, maxReachMaxM].
  maxReachHeadFraction: number;
  maxReachMinM: number;
  maxReachMaxM: number;
  // Yaw deadzone/saturation (degrees) for the turn-rate mapping.
  yawDeadzoneDeg: number;
  yawSaturateDeg: number;
  // Pitch deadzone/saturation (degrees) on the elevation angle.
  // flight.ts climbRate applies its own matching deadzone when the
  // result drives vertical velocity; see docs/controls.md.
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
  pivotSmoothTauSec: 0.12,
  gripSmoothTauSec: 0.07,
  gripLocalZ: -0.20,
  neutralGripReachM: 0.35,
  minReachM: 0.30,
  maxReachHeadFraction: 0.52,
  maxReachMinM: 0.60,
  maxReachMaxM: 0.95,
  yawDeadzoneDeg: 4,
  yawSaturateDeg: 45,
  pitchDeadzoneDeg: 5,
  pitchSaturateDeg: 40,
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

// Estimated body pivot: below the head at pivotHeightRatio of the
// head height above floorY, shifted backward along the horizontal
// head-forward. floorY is the reference floor (rig ground plane in
// game.ts, so flight altitude does not detach the broom). Degenerate
// head heights (<= 5 cm, e.g. overview cameras at the rig origin)
// fall back to the head position itself.
export function computePivot(
  headPos: Vec3Like,
  headForward: Vec3Like,
  floorY: number,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
  out: Vec3Like = { x: 0, y: 0, z: 0 },
): Vec3Like {
  const headHeight = headPos.y - floorY;
  if (!isFinite(headHeight) || headHeight <= 0.05) {
    out.x = headPos.x; out.y = headPos.y; out.z = headPos.z;
    return out;
  }
  let fx = headForward.x;
  let fz = headForward.z;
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

// Full-speed reach (metres) for a head height: a fraction of head
// height clamped to a sane arm-reach band.
export function resolveMaxReachM(
  headHeightM: number,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
): number {
  if (!isFinite(headHeightM) || headHeightM <= 0.05) return cfg.maxReachMinM;
  return clampNum(cfg.maxReachHeadFraction * headHeightM, cfg.maxReachMinM, cfg.maxReachMaxM);
}

// Speed (m/s) from pivot->grip reach: 0 at/below minReachM, full
// maxSpeedMps at/above the resolved max reach, smoothstep between
// (gentle lift-off from hover and gentle arrival at top speed).
// Trigger (controllers, 0..1) adds up to triggerBoostMaxMps on top,
// total clamped to maxSpeedMps — the flight.ts boost behaviour.
export function speedFromReach(
  reachM: number,
  headHeightM: number,
  triggerValue: number,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
): number {
  const reach = isFinite(reachM) ? Math.max(0, reachM) : 0;
  const maxReach = Math.max(cfg.minReachM + 0.05, resolveMaxReachM(headHeightM, cfg));
  const t = clampNum((reach - cfg.minReachM) / (maxReach - cfg.minReachM), 0, 1);
  const shaped = t * t * (3 - 2 * t);
  const boost = clampNum(triggerValue || 0, 0, 1) * cfg.triggerBoostMaxMps;
  return clampNum(cfg.maxSpeedMps * shaped + boost, 0, cfg.maxSpeedMps);
}

// Heading of a direction in yawRight degrees (see header).
export function yawRightDeg(dir: Vec3Like): number {
  return Math.atan2(dir.x, -dir.z) * (180 / Math.PI);
}

// Signed yaw error of a flight direction vs the current heading,
// wrapped to [-180, 180). Positive = direction is right of heading
// = turn right. Near-vertical directions carry no yaw: error 0.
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

// Elevation of a direction in degrees: positive = pointing up.
export function elevationDeg(dir: Vec3Like): number {
  const len = Math.hypot(dir.x, dir.y, dir.z);
  if (!(len > 1e-9)) return 0;
  return Math.asin(clampNum(dir.y / len, -1, 1)) * (180 / Math.PI);
}

// Pitch control (degrees, positive = climb) from the pivot->grip
// elevation: 0 below minReachM (no meaningful hand direction when
// pulled in) and inside the pitch deadzone, clamped at saturation.
export function pitchControlDeg(
  elevation: number,
  reachM: number,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
): number {
  if (!isFinite(reachM) || reachM < cfg.minReachM) return 0;
  if (!isFinite(elevation) || Math.abs(elevation) <= cfg.pitchDeadzoneDeg) return 0;
  return clampNum(elevation, -cfg.pitchSaturateDeg, cfg.pitchSaturateDeg);
}

export interface BroomControlInput {
  pivot: Vec3Like;
  grip: Vec3Like | null;
  headingDeg: number;
  headHeightM: number;
  triggerValue: number;
  gripping: boolean;
}

export interface BroomControlResult {
  gripping: boolean;
  reachM: number;
  dir: Vec3Like | null;
  yawErrorDeg: number;
  turnRateDegPerSec: number;
  pitchDeg: number;
  speedMps: number;
}

// One control evaluation for a frame. No grip (or grip released)
// coasts: speed/turn/pitch targets all zero, so the caller's output
// smoothing eases the broom to a hover. Below minReachM the hand
// direction is ignored (turn/pitch 0) and speed is hover + boost.
export function evaluateBroomControl(
  input: BroomControlInput,
  cfg: BroomControlConfig = BROOM_CONTROL_CONFIG,
  out?: BroomControlResult,
): BroomControlResult {
  const r: BroomControlResult = out ?? {
    gripping: false, reachM: 0, dir: null, yawErrorDeg: 0,
    turnRateDegPerSec: 0, pitchDeg: 0, speedMps: 0,
  };
  r.gripping = false; r.reachM = 0; r.yawErrorDeg = 0;
  r.turnRateDegPerSec = 0; r.pitchDeg = 0; r.speedMps = 0;
  if (!input.gripping || !input.grip || !input.pivot) {
    r.dir = null;
    return r;
  }
  const dx = input.grip.x - input.pivot.x;
  const dy = input.grip.y - input.pivot.y;
  const dz = input.grip.z - input.pivot.z;
  const reach = Math.hypot(dx, dy, dz);
  r.gripping = true;
  r.reachM = isFinite(reach) ? reach : 0;
  if (!(reach > 1e-4)) {
    r.dir = null;
    r.speedMps = speedFromReach(0, input.headHeightM, input.triggerValue, cfg);
    return r;
  }
  if (!r.dir) r.dir = { x: 0, y: 0, z: 0 };
  r.dir.x = dx / reach; r.dir.y = dy / reach; r.dir.z = dz / reach;
  const err = yawErrorDeg(r.dir, input.headingDeg);
  r.yawErrorDeg = err;
  r.turnRateDegPerSec = reach >= cfg.minReachM ? turnRateFromYawError(err, cfg) : 0;
  r.pitchDeg = pitchControlDeg(elevationDeg(r.dir), reach, cfg);
  r.speedMps = speedFromReach(reach, input.headHeightM, input.triggerValue, cfg);
  return r;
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
