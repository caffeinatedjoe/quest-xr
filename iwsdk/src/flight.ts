// flight.js — pure broom flight math. NO three.js import: plain {x,y,z}
// objects and numbers only, so Node can unit-test this module.
//
// NOTE: XR broom steering/speed now lives in broom-control.ts
// (grab-relative virtual joystick, see docs/controls.md). This
// module keeps the shared velocity/bounds/desktop-throttle math
// and the legacy point-to-steer helpers that the test harness
// still asserts.
//
// STEERING SCHEME (point-to-steer, one steering hand):
// At grab, the steering hand's pointing direction becomes the neutral:
// its pitch and its yaw relative to the rig/body heading are recorded.
// After that, offsets of the pointing direction from neutral steer:
// pointing left of neutral turns left, right turns right; pointing up
// climbs, down dives. The yaw offset is measured relative to the body
// heading every frame, so yawing the rig (caused by steering) rotates
// both the hand and the heading together and does not feed back.
//
// SIGN CONVENTIONS (used by main.js and tests):
// - Pitch: POSITIVE pitch offset = hand pointing UP relative to neutral
//   = climb. pitchFromDir(dir) = asin(clamp(dir.y)) in degrees.
//   pitchDiffDeg(current, neutral) wraps to [-180, 180).
// - Turn: POSITIVE yaw offset / turn rate = turn RIGHT (clockwise from
//   above). yawRightFromDir(dir) = atan2(dir.x, -dir.z) in degrees:
//   forward (-Z) 0, right (+X) +90, backward (+Z) 180, left (-X) -90.
//   Pointing left of neutral therefore gives a negative offset and a
//   left turn. three.js rig yaw is counter-clockwise positive, so
//   main.js applies rig.rotation.y -= turnRate * dt.
// - Push (speed): POSITIVE push = steering hand displaced FORWARD of
//   its grab position along the rig forward axis (-Z in rig space).
//   Forward push speeds up, pulling back slows toward 0.
// - Speed: metres per second, 0..MAX_SPEED.
//
// All raw hand offsets (yaw, pitch, push) are exponentially smoothed
// with INPUT_SMOOTH_TAU_SEC time constant in main.js BEFORE they reach
// the deadzone mapping below, so hand jitter never reaches the camera.

export const PITCH_DEADZONE_DEG = 5;
export const PITCH_SATURATE_DEG = 35;
export const YAW_DEADZONE_DEG = 5;
export const YAW_SATURATE_DEG = 40;
export const MAX_TURN_DEG_PER_SEC = 70;
// Exponential smoothing time constant for raw hand inputs (seconds).
export const INPUT_SMOOTH_TAU_SEC = 0.15;
// Equivalent exponential rate 1/tau (1/s), for use with smooth().
export const INPUT_SMOOTHNESS = 1 / INPUT_SMOOTH_TAU_SEC;
export const MAX_SPEED = 14;
// Legacy name kept for import compatibility. There is no auto-cruise:
// the speed inside the push deadzone (hand at its grab point) is a
// hover at 0 m/s.
export const CRUISE_SPEED = 0;
// Push-to-speed: deadzone in metres either side of the grab point, and
// the forward push (metres) at which full speed is reached.
export const SPEED_DEADZONE_M = 0.04;
export const SPEED_FULL_PUSH_M = 0.30;
// Controller trigger boost added on top of the push speed (m/s at full
// trigger), still capped at MAX_SPEED.
export const TRIGGER_BOOST_MAX_MPS = 4;
export const TURN_SMOOTHNESS = 6; // output turn smoothing rate (1/s)
export const SPEED_SMOOTHNESS = 2.5; // output speed smoothing rate (1/s)
export interface Vec3Like { x: number; y: number; z: number }
export const PITCH_BOUNDS = { minY: 0, maxY: 28 };
// Oval pitch outline the player is soft-walled inside (metres).
export const PITCH_RADII = { x: 60, z: 22.5 };
// Expanded playable flight area (~1 stadium-width beyond the exterior
// stadium walls, which sit at rx ≈ 78 m, rz ≈ 40 m).
export const FLIGHT_SOFT_RADII = { x: 155, z: 115 };
// Last-resort outer safety envelope if pushed far past the turn-back zone.
export const FLIGHT_HARD_RADII = { x: 190, z: 145 };
// Expanded vertical flight envelope (metres).
export const FLIGHT_BOUNDS = { minY: 0, maxY: 55 };
export const BOUNDARY_MAX_TURN_DEG_PER_SEC = 105;
export const BOUNDARY_EXCESS_SPAN = 0.22;
export const TERRAIN_CLEARANCE_M = 1.5;
export const CEILING_EASE_BAND_M = 6;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// Wrap an angle in degrees to [-180, 180).
export function wrapDeg(a: number): number {
  return ((a + 180) % 360 + 360) % 360 - 180;
}

// Elevation of a direction in degrees: positive = pointing up = climb.
export function pitchFromDir(dir: Vec3Like): number {
  return Math.asin(clamp(dir.y, -1, 1)) * (180 / Math.PI);
}

// Heading in degrees, clockwise from -Z (positive = toward +X = right).
export function yawRightFromDir(dir: Vec3Like): number {
  return Math.atan2(dir.x, -dir.z) * (180 / Math.PI);
}

// Signed difference between two pitches, wrapped. Positive = pointing
// raised relative to the neutral pitch (climb).
export function pitchDiffDeg(currentPitchDeg: number, neutralPitchDeg: number): number {
  return wrapDeg(currentPitchDeg - neutralPitchDeg);
}

// Pointing pitch offset from neutral (degrees, positive = climb).
// Identical to pitchDiffDeg; named for the steering call site.
export function pointingPitchOffsetDeg(currentPitchDeg: number, neutralPitchDeg: number): number {
  return pitchDiffDeg(currentPitchDeg, neutralPitchDeg);
}

// Yaw offset of the steering hand's pointing direction from neutral,
// measured relative to the body heading so rig yaw does not feed back.
// handYawDeg / headingDeg are yawRightFromDir values;
// neutralRelativeYawDeg is (handYaw - heading) recorded at grab.
// Positive = pointing right of neutral = turn right.
export function turnDiffDeg(handYawDeg: number, headingDeg: number, neutralRelativeYawDeg: number): number {
  const relative = wrapDeg(handYawDeg - headingDeg);
  return wrapDeg(relative - neutralRelativeYawDeg);
}

// Pointing yaw offset from neutral (degrees, positive = right).
// Identical to turnDiffDeg; named for the steering call site.
export function pointingYawOffsetDeg(handYawDeg: number, headingDeg: number, neutralRelativeYawDeg: number): number {
  return turnDiffDeg(handYawDeg, headingDeg, neutralRelativeYawDeg);
}

// Deadzone + saturation normaliser: 0 inside the deadzone, +/-1 at or
// beyond the saturation angle, linear in between.
export function deadzoneNormalize(valueDeg: number, deadzoneDeg: number, saturateDeg: number): number {
  const a = Math.abs(valueDeg);
  if (a <= deadzoneDeg) return 0;
  const t = (a - deadzoneDeg) / Math.max(1e-6, saturateDeg - deadzoneDeg);
  return Math.sign(valueDeg) * clamp(t, 0, 1);
}

// Effective pitch angle (degrees) after the +/-5 deg deadzone, capped so
// the input saturates at +/-35 deg. Positive = climb.
export function effectivePitchDeg(pitchDiff: number): number {
  const a = Math.abs(pitchDiff);
  if (a <= PITCH_DEADZONE_DEG) return 0;
  const mag = clamp(a - PITCH_DEADZONE_DEG, 0, PITCH_SATURATE_DEG - PITCH_DEADZONE_DEG);
  return Math.sign(pitchDiff) * mag;
}

// Vertical speed (m/s) from pitch offset. The horizontal speed is kept
// whole and the vertical component is speed * tan(effective pitch), so
// at the 35 deg saturation the climb/dive rate is about 0.58 * speed.
// Positive = climb.
export function climbRate(pitchDiff: number, speed: number): number {
  const rad = (effectivePitchDeg(pitchDiff) * Math.PI) / 180;
  return speed * Math.tan(rad);
}

// Target turn rate in deg/s (positive = right) from the smoothed
// pointing yaw offset: 0 inside +/-5 deg, full 70 deg/s at +/-40 deg.
export function pointingTurnRate(yawOffsetDeg: number): number {
  const n = deadzoneNormalize(yawOffsetDeg, YAW_DEADZONE_DEG, YAW_SATURATE_DEG);
  return clamp(n * MAX_TURN_DEG_PER_SEC, -MAX_TURN_DEG_PER_SEC, MAX_TURN_DEG_PER_SEC);
}

// Back-compatible short name for pointingTurnRate (one-hand pointing
// only; there is no twist or lean input anymore).
export function turnRate(yawOffsetDeg: number): number {
  return pointingTurnRate(yawOffsetDeg);
}

// Target speed (m/s) from the steering hand's forward push since grab.
// pushMeters is the displacement along rig forward (-Z in rig space):
//   push >= +SPEED_FULL_PUSH_M  -> MAX_SPEED
//   +SPEED_DEADZONE_M..full     -> linear 0..MAX_SPEED
//   inside +/-SPEED_DEADZONE_M  -> 0 (hover at the grab point)
//   push <= +SPEED_DEADZONE_M   -> 0 (pulling back stays at hover)
// There is no cruise speed: pushSpeed(0, 0) === 0.
// triggerValue (0..1, controllers only) adds up to
// TRIGGER_BOOST_MAX_MPS on top; the total is clamped to 0..MAX_SPEED.
export function pushSpeed(pushMeters: number, triggerValue: number): number {
  const p = isFinite(pushMeters) ? pushMeters : 0;
  let base;
  if (p >= SPEED_FULL_PUSH_M) {
    base = MAX_SPEED;
  } else if (p > SPEED_DEADZONE_M) {
    const t = (p - SPEED_DEADZONE_M) / (SPEED_FULL_PUSH_M - SPEED_DEADZONE_M);
    base = MAX_SPEED * clamp(t, 0, 1);
  } else {
    base = 0;
  }
  const boost = clamp(triggerValue || 0, 0, 1) * TRIGGER_BOOST_MAX_MPS;
  return clamp(base + boost, 0, MAX_SPEED);
}

// Alias naming the same push mapping for call sites that read better
// as speedFromPush.
export function speedFromPush(pushMeters: number, triggerValue: number): number {
  return pushSpeed(pushMeters, triggerValue);
}

// Grab latch: only the initial grab needs the hand near the handle.
// Once grabbed, a hand stays grabbed until its intent ends (controller
// squeeze released, or tracked hand opens) — drifting beyond grab
// range while pushing the steering hand must not release it.
export function nextGrabLatched(wasGrabbing: boolean, intentHeld: boolean, nearHandle: boolean): boolean {
  return wasGrabbing ? !!intentHeld : !!(intentHeld && nearHandle);
}

// Desktop movement keys: the player stays stationary until one of
// these is first pressed; mouse look alone never translates.
export const DESKTOP_MOVEMENT_CODES = [
  'KeyW', 'KeyS', 'KeyA', 'KeyD', 'Space',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
];
export function isDesktopMovementCode(code: string): boolean {
  return DESKTOP_MOVEMENT_CODES.includes(code);
}

// Desktop throttle rate (m/s per second) while W or S is held.
export const DESKTOP_THROTTLE_RATE = 8;

// One desktop throttle step: W raises the throttle toward MAX_SPEED,
// S lowers it toward 0, and with neither held it eases toward a hover
// at 0. Starts at 0 — there is no auto-cruise throttle.
export function stepDesktopThrottle(currentMps: number, upHeld: boolean, downHeld: boolean, dt: number): number {
  const cur = isFinite(currentMps) ? clamp(currentMps, 0, MAX_SPEED) : 0;
  const step = Math.max(0, dt || 0);
  if (upHeld) return clamp(cur + DESKTOP_THROTTLE_RATE * step, 0, MAX_SPEED);
  if (downHeld) return clamp(cur - DESKTOP_THROTTLE_RATE * step, 0, MAX_SPEED);
  return smooth(cur, 0, step, SPEED_SMOOTHNESS);
}

// Exponential smoothing toward a target: current + (target-current)*(1-e^{-k dt}).
export function smooth(current: number, target: number, dt: number, responsiveness: number): number {
  const f = 1 - Math.exp(-responsiveness * Math.max(0, dt));
  return current + (target - current) * f;
}

// Exponential smoothing with an explicit time constant tau (seconds):
// smoothTau(x, target, dt, 0.15) is the hand-input smoothing.
export function smoothTau(current: number, target: number, dt: number, tauSec: number): number {
  const tau = tauSec > 0 ? tauSec : INPUT_SMOOTH_TAU_SEC;
  return smooth(current, target, dt, 1 / tau);
}

// Flight velocity for one step: horizontal forward (unit {x,z}) at `speed`,
// plus the vertical component from pitch. Writes into `out`, returns it.
export function flightVelocity(forward: Vec3Like, pitch: number, speed: number, out: Vec3Like): Vec3Like {
  const spd = Math.max(0, isFinite(speed) ? speed : 0);
  const vy = climbRate(pitch, spd);
  out.x = forward.x * spd;
  out.y = vy;
  out.z = forward.z * spd;
  return out;
}

// Soft pitch bounds: push pos back inside the oval / height band and remove
// the outward velocity component so the player slides along the wall
// instead of stopping dead. Mutates pos and vel (plain {x,y,z}); returns
// true if any clamping happened. Ellipse test uses PITCH_RADII; the margin
// keeps the player just inside the painted edge.
export function applySoftBounds(pos: Vec3Like, vel: Vec3Like, radii: { x: number; z: number } | null, bounds: { minY: number; maxY: number } | null): boolean {
  let hit = false;
  const rx = (radii && radii.x) || PITCH_RADII.x;
  const rz = (radii && radii.z) || PITCH_RADII.z;
  const b = bounds || PITCH_BOUNDS;
  const e = (pos.x * pos.x) / (rx * rx) + (pos.z * pos.z) / (rz * rz);
  if (e > 1) {
    hit = true;
    const s = 1 / Math.sqrt(e);
    pos.x *= s;
    pos.z *= s;
    // Outward normal of the ellipse at the (scaled) point.
    let nx = pos.x / (rx * rx);
    let nz = pos.z / (rz * rz);
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl;
    nz /= nl;
    const outward = vel.x * nx + vel.z * nz;
    if (outward > 0) {
      vel.x -= outward * nx;
      vel.z -= outward * nz;
    }
  }
  if (pos.y < b.minY) {
    pos.y = b.minY;
    if (vel.y < 0) vel.y = 0;
    hit = true;
  } else if (pos.y > b.maxY) {
    pos.y = b.maxY;
    if (vel.y > 0) vel.y = 0;
    hit = true;
  }
  return hit;
}

function smoothstep01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

// Smooth progressive turn-back yaw rate (deg/s, positive = turn right)
// when the player flies past the soft ellipse (e > 1.0). Returns 0
// inside the soft ellipse, ramps up to BOUNDARY_MAX_TURN_DEG_PER_SEC
// at full excess, and eases smoothly back to 0 once the player's
// heading is pointing back inward toward the stadium center (0, 0).
export function boundaryTurnRateDeg(
  pos: Vec3Like,
  forward: Vec3Like,
  softRadii: { x: number; z: number } | null = FLIGHT_SOFT_RADII,
): number {
  const rx = (softRadii && softRadii.x) || FLIGHT_SOFT_RADII.x;
  const rz = (softRadii && softRadii.z) || FLIGHT_SOFT_RADII.z;
  const e = (pos.x * pos.x) / (rx * rx) + (pos.z * pos.z) / (rz * rz);
  if (!(e > 1)) return 0;

  const excess = smoothstep01((Math.sqrt(e) - 1) / BOUNDARY_EXCESS_SPAN);
  if (excess <= 0) return 0;

  const posLen = Math.hypot(pos.x, pos.z);
  const fwdLen = Math.hypot(forward.x, forward.z);
  if (posLen < 1e-6 || fwdLen < 1e-6) return 0;

  const inX = -pos.x / posLen;
  const inZ = -pos.z / posLen;
  const fwdX = forward.x / fwdLen;
  const fwdZ = forward.z / fwdLen;

  const dot = clamp(fwdX * inX + fwdZ * inZ, -1, 1);
  let headingFactor = 1;
  if (dot > 0.5) {
    headingFactor = 1 - smoothstep01((dot - 0.5) / 0.45);
  }
  if (headingFactor <= 0) return 0;

  const fwdYawDeg = Math.atan2(fwdX, -fwdZ) * (180 / Math.PI);
  const inYawDeg = Math.atan2(inX, -inZ) * (180 / Math.PI);
  const diffDeg = wrapDeg(inYawDeg - fwdYawDeg);

  // Near-180 deg directly-outward case: pick a deterministic right turn
  // so the broom arcs cleanly instead of oscillating.
  const sign = Math.abs(diffDeg) > 179 ? 1 : (diffDeg >= 0 ? 1 : -1);

  return sign * BOUNDARY_MAX_TURN_DEG_PER_SEC * excess * headingFactor;
}

// Gentle inward return velocity (m/s) when hovering or moving very
// slowly outside the soft ellipse so the player never gets stuck out
// of bounds. Writes into `out` (zero allocation) and returns it.
export function boundaryInwardDrift(
  pos: Vec3Like,
  speedMps: number,
  softRadii: { x: number; z: number } | null,
  out: Vec3Like,
): Vec3Like {
  out.x = 0;
  out.y = 0;
  out.z = 0;
  const rx = (softRadii && softRadii.x) || FLIGHT_SOFT_RADII.x;
  const rz = (softRadii && softRadii.z) || FLIGHT_SOFT_RADII.z;
  const e = (pos.x * pos.x) / (rx * rx) + (pos.z * pos.z) / (rz * rz);
  if (!(e > 1)) return out;
  const spd = Math.max(0, isFinite(speedMps) ? speedMps : 0);
  if (spd >= 3) return out;
  const posLen = Math.hypot(pos.x, pos.z);
  if (posLen < 1e-6) return out;

  const s = Math.sqrt(e);
  const excess = smoothstep01((s - 1) / BOUNDARY_EXCESS_SPAN);
  const ramp = smoothstep01((s - 1) / 0.03);
  const lowSpeedFactor = 1 - smoothstep01((spd - 1) / 2);
  const driftSpeed = (1.5 + 3.0 * excess) * ramp * lowSpeedFactor;

  out.x = (-pos.x / posLen) * driftSpeed;
  out.z = (-pos.z / posLen) * driftSpeed;
  return out;
}

// Smoothly dampens upward vertical velocity in the top CEILING_EASE_BAND_M
// metres below maxY so climbing near the ceiling levels off gently instead
// of hitting a hard stop.
export function applyCeilingEase(
  posY: number,
  vel: Vec3Like,
  maxY: number = FLIGHT_BOUNDS.maxY,
  bandM: number = CEILING_EASE_BAND_M,
): void {
  const softStart = maxY - bandM;
  if (posY <= softStart) return;
  const ease = smoothstep01((posY - softStart) / Math.max(1e-6, bandM));
  if (vel.y > 0) {
    vel.y *= 1 - ease;
  }
  if (posY > maxY) {
    const down = -Math.min(4, (posY - maxY) * 2);
    if (vel.y > down) vel.y = down;
  }
}

// Dynamic floor height: enforces at least `minY` (0 on the pitch) and
// clears sculpted Highlands hills outside the stadium bowl (r > 84 m)
// by TERRAIN_CLEARANCE_M metres, blending smoothly across the stadium
// apron (84..96 m) so standing on the pitch at y = 0 is never popped up.
export function flightFloorY(
  x: number,
  z: number,
  terrainY: number,
  minY: number = FLIGHT_BOUNDS.minY,
): number {
  const r = Math.hypot(x, z);
  const blend = smoothstep01((r - 84) / 12);
  return Math.max(minY, terrainY + TERRAIN_CLEARANCE_M * blend);
}
