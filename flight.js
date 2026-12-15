// flight.js — pure broom flight math. NO three.js import: plain {x,y,z}
// objects and numbers only, so Node can unit-test this module.
//
// SIGN CONVENTIONS (used by main.js and the tests):
// - Pitch: POSITIVE pitch = nose UP = climb. pitchDiffDeg is the broom's
//   pitch minus the neutral pitch recorded at grab (wrapped to [-180,180)).
//   pitchFromDir(dir) returns degrees of elevation of dir: asin(clamp(dir.y))
//   in degrees, so a direction tilted up gives a positive value.
// - Turn: POSITIVE turn = turn RIGHT (clockwise seen from above).
//   yawRightDeg(dir) measures heading clockwise from -Z:
//   atan2(dir.x, -dir.z) in degrees. Forward (-Z) is 0, right (+X) is +90,
//   backward (+Z) is 180/-180, left (-X) is -90. So a broom twisted to the
//   player's right gives a positive relative yaw, and rig.rotation.y -=
//   turnRate (three.js yaw is counter-clockwise positive, hence the minus).
// - Lean: POSITIVE lean = head displaced toward the rig's RIGHT axis from
//   the head position stored at grab. Positive lean turns right.
// - Speed: metres per second along the flight direction, 0..MAX_SPEED.

export const PITCH_DEADZONE_DEG = 5;
export const PITCH_SATURATE_DEG = 35;
export const YAW_DEADZONE_DEG = 5;
export const YAW_SATURATE_DEG = 45;
export const MAX_TURN_DEG_PER_SEC = 70;
export const LEAN_FULL_METERS = 0.35; // head offset that counts as full lean
export const LEAN_TURN_WEIGHT = 0.45; // lean adds up to 45% of max turn rate
export const MAX_SPEED = 14;
export const CRUISE_SPEED = 3;
export const TURN_SMOOTHNESS = 6; // exponential smoothing rate (1/s)
export const SPEED_SMOOTHNESS = 2.5;
export const PITCH_BOUNDS = { minY: 1.0, maxY: 28 };
// Oval pitch outline the player is soft-walled inside (metres).
export const PITCH_RADII = { x: 60, z: 22.5 };

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// Wrap an angle in degrees to [-180, 180).
export function wrapDeg(a) {
  let r = ((a + 180) % 360 + 360) % 360 - 180;
  return r;
}

// Elevation of a direction in degrees: positive = pointing up = climb.
export function pitchFromDir(dir) {
  return Math.asin(clamp(dir.y, -1, 1)) * (180 / Math.PI);
}

// Heading in degrees, clockwise from -Z (positive = toward +X = right turn).
export function yawRightFromDir(dir) {
  return Math.atan2(dir.x, -dir.z) * (180 / Math.PI);
}

// Signed difference between two pitches, wrapped. Positive = nose raised
// relative to the reference (neutral) pitch.
export function pitchDiffDeg(currentPitchDeg, neutralPitchDeg) {
  return wrapDeg(currentPitchDeg - neutralPitchDeg);
}

// Signed broom twist relative to neutral, in the turn convention above.
// broomYawDeg / headingDeg are yawRightFromDir values; neutralRelativeYawDeg
// is (broomYaw - heading) recorded at grab. Positive = twisted right.
export function turnDiffDeg(broomYawDeg, headingDeg, neutralRelativeYawDeg) {
  const relative = wrapDeg(broomYawDeg - headingDeg);
  return wrapDeg(relative - neutralRelativeYawDeg);
}

// Deadzone + saturation normaliser: 0 inside the deadzone, +/-1 at or
// beyond the saturation angle, linear in between.
export function deadzoneNormalize(valueDeg, deadzoneDeg, saturateDeg) {
  const a = Math.abs(valueDeg);
  if (a <= deadzoneDeg) return 0;
  const t = (a - deadzoneDeg) / Math.max(1e-6, saturateDeg - deadzoneDeg);
  return Math.sign(valueDeg) * clamp(t, 0, 1);
}

// Effective pitch angle (degrees) after the +/-5 deg deadzone, capped so
// the input saturates at +/-35 deg. Positive = climb.
export function effectivePitchDeg(pitchDiff) {
  const a = Math.abs(pitchDiff);
  if (a <= PITCH_DEADZONE_DEG) return 0;
  const mag = clamp(a - PITCH_DEADZONE_DEG, 0, PITCH_SATURATE_DEG - PITCH_DEADZONE_DEG);
  return Math.sign(pitchDiff) * mag;
}

// Vertical speed (m/s) from pitch. The horizontal speed is kept whole and
// the vertical component is speed * tan(effective pitch), so at the 35 deg
// saturation the climb/dive rate is about 0.58 * speed. Positive = climb.
export function climbRate(pitchDiff, speed) {
  const rad = (effectivePitchDeg(pitchDiff) * Math.PI) / 180;
  return speed * Math.tan(rad);
}

// Target turn rate in deg/s (positive = right). Twist beyond the yaw
// deadzone saturates at YAW_SATURATE_DEG; leaning (metres toward the rig's
// right) adds up to LEAN_TURN_WEIGHT of the max rate on top. Total is
// capped at +/-MAX_TURN_DEG_PER_SEC.
export function turnRate(twistDeg, leanMeters) {
  const twist = deadzoneNormalize(twistDeg, YAW_DEADZONE_DEG, YAW_SATURATE_DEG);
  const lean = clamp(leanMeters / LEAN_FULL_METERS, -1, 1);
  const total = twist * MAX_TURN_DEG_PER_SEC + lean * LEAN_TURN_WEIGHT * MAX_TURN_DEG_PER_SEC;
  return clamp(total, -MAX_TURN_DEG_PER_SEC, MAX_TURN_DEG_PER_SEC);
}

// Target speed (m/s) while holding the broom. triggerValue is the front
// hand's analog trigger 0..1. Held with no trigger still auto-cruises.
export function throttleSpeed(held, triggerValue) {
  if (!held) return 0;
  const t = clamp(triggerValue || 0, 0, 1);
  return Math.max(CRUISE_SPEED, t * MAX_SPEED);
}

// Exponential smoothing toward a target: current + (target-current)*(1-e^{-k dt}).
export function smooth(current, target, dt, responsiveness) {
  const f = 1 - Math.exp(-responsiveness * Math.max(0, dt));
  return current + (target - current) * f;
}

// Flight velocity for one step: horizontal forward (unit {x,z}) at `speed`,
// plus the vertical component from pitch. Writes into `out`, returns it.
export function flightVelocity(forward, pitch, speed, out) {
  const vy = climbRate(pitch, speed);
  out.x = forward.x * speed;
  out.y = vy;
  out.z = forward.z * speed;
  return out;
}

// Soft pitch bounds: push pos back inside the oval / height band and remove
// the outward velocity component so the player slides along the wall
// instead of stopping dead. Mutates pos and vel (plain {x,y,z}); returns
// true if any clamping happened. Ellipse test uses PITCH_RADII; the margin
// keeps the player just inside the painted edge.
export function applySoftBounds(pos, vel, radii, bounds) {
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

