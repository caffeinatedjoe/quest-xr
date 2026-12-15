// bludger-ai.js — pure Bludger AI step. NO three.js import: plain
// {x,y,z} objects and numbers, so Node can unit-test this module.
//
// Behaviour (two Bludgers, staggered): each mostly orbits the pitch at
// a distance ('stalk'), then periodically locks on ('telegraph' — the
// game plays a sound cue and the ball visibly banks toward the player),
// then chases ('chase') with a limited turn rate so a turning player
// can dodge, then cools down ('cooldown') back to stalking. A hit is
// decided by the caller (distance check); `registerHit`/`registerMiss`
// move the ball to cooldown. The ball never chases forever: chase has
// a hard time cap, after which it gives up.

export const MODE_STALK = 'stalk';
export const MODE_TELEGRAPH = 'telegraph';
export const MODE_CHASE = 'chase';
export const MODE_COOLDOWN = 'cooldown';

export const STALK_SPEED = 9;
export const CHASE_SPEED = 15.5; // just above player MAX_SPEED (14): a straight-line tail chase catches, turning escapes
export const TELEGRAPH_SPEED = 11;
export const TURN_RATE_DEG_PER_SEC = 55; // limited homing: sidestepping works
export const TELEGRAPH_SEC = 1.2;
export const CHASE_MAX_SEC = 6;
export const COOLDOWN_SEC = 5;
export const FIRST_LOCK_MIN = 10; // first locks start this many seconds in
export const FIRST_LOCK_RANGE = 6;
export const nextLockMin = 13;
export const NEXT_LOCK_RANGE = 9;
export const HIT_RADIUS = 0.95;
export const BOUNDS = { x: 54, z: 20, minY: 1.2, maxY: 24 };

export interface Vec3Like { x: number; y: number; z: number }
export interface BludgerState {
  pos: Vec3Like; vel: Vec3Like; mode: string; time: number;
  modeTimer: number; nextLockIn: number; orbitPhase: number; orbitRadius: number;
  lockPos: Vec3Like; // player position captured at lock-on (telegraph aim point)
  justLocked: boolean; // set true on the step the lock starts (caller plays the cue)
}

export function createBludgerAI(pos: Vec3Like, firstLockDelay: number, orbitPhase: number): BludgerState {
  return {
    pos: { x: pos.x, y: pos.y, z: pos.z },
    vel: { x: 0, y: 0, z: 0 },
    mode: MODE_STALK,
    time: 0,
    modeTimer: 0,
    nextLockIn: firstLockDelay,
    orbitPhase,
    orbitRadius: 26 + (orbitPhase % 1) * 10,
    lockPos: { x: 0, y: 0, z: 0 },
    justLocked: false,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// Steer velocity toward direction `dir` (not normalised) at `speed`,
// limiting the heading change to turnRateDegPerSec. Mutates state.vel.
function steerLimited(state: BludgerState, dir: Vec3Like, speed: number, turnRateDegPerSec: number, dt: number): void {
  const dl = Math.hypot(dir.x, dir.y, dir.z);
  if (dl < 1e-9) return;
  const curSpeed = Math.hypot(state.vel.x, state.vel.y, state.vel.z);
  if (curSpeed < 1e-6) {
    state.vel.x = (dir.x / dl) * speed;
    state.vel.y = (dir.y / dl) * speed;
    state.vel.z = (dir.z / dl) * speed;
    return;
  }
  // Slerp-ish: rotate current velocity direction toward want by at most
  // turnRate*dt, then move speed toward target speed at limited accel.
  const cx = state.vel.x / curSpeed, cy = state.vel.y / curSpeed, cz = state.vel.z / curSpeed;
  const wx = dir.x / dl, wy = dir.y / dl, wz = dir.z / dl;
  let dot = clamp(cx * wx + cy * wy + cz * wz, -1, 1);
  const angle = Math.acos(dot);
  const maxTurn = (turnRateDegPerSec * Math.PI / 180) * dt;
  let nx: number, ny: number, nz: number;
  if (angle < 1e-6 || maxTurn >= angle) {
    nx = wx; ny = wy; nz = wz;
  } else {
    const t = maxTurn / angle;
    // Normalised lerp approximation of slerp (fine for small steps).
    nx = cx + (wx - cx) * t; ny = cy + (wy - cy) * t; nz = cz + (wz - cz) * t;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
  }
  const accel = 22; // m/s^2 toward target speed
  const newSpeed = curSpeed + clamp(speed - curSpeed, -accel * dt, accel * dt);
  state.vel.x = nx * newSpeed; state.vel.y = ny * newSpeed; state.vel.z = nz * newSpeed;
}

function clampToBounds(state: BludgerState): void {
  const e = (state.pos.x * state.pos.x) / (BOUNDS.x * BOUNDS.x) +
    (state.pos.z * state.pos.z) / (BOUNDS.z * BOUNDS.z);
  if (e > 1) {
    const s = 1 / Math.sqrt(e);
    state.pos.x *= s; state.pos.z *= s;
    let nx = state.pos.x / (BOUNDS.x * BOUNDS.x);
    let nz = state.pos.z / (BOUNDS.z * BOUNDS.z);
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl; nz /= nl;
    const outward = state.vel.x * nx + state.vel.z * nz;
    if (outward > 0) { state.vel.x -= outward * nx; state.vel.z -= outward * nz; }
  }
  if (state.pos.y < BOUNDS.minY) { state.pos.y = BOUNDS.minY; if (state.vel.y < 0) state.vel.y = 0; }
  else if (state.pos.y > BOUNDS.maxY) { state.pos.y = BOUNDS.maxY; if (state.vel.y > 0) state.vel.y = 0; }
}

const scratchDir = { x: 0, y: 0, z: 0 };

// Advance one step. playerPos/playerVel are the player's head position
// and velocity ({x,y,z}). Mutates/returns state. No allocation.
export function stepBludger(
  state: BludgerState, playerPos: Vec3Like, playerVel: Vec3Like, dt: number, rng: () => number,
): BludgerState {
  const step = Math.max(0, dt);
  state.time += step;
  state.justLocked = false;

  if (state.mode === MODE_STALK) {
    state.nextLockIn -= step;
    // Orbit a point offset from the player so it stays threateningly
    // near without homing: circle centre drifts with the player.
    state.orbitPhase += step * 0.12;
    const cx = playerPos.x * 0.7 + Math.cos(state.orbitPhase) * state.orbitRadius;
    const cz = playerPos.z * 0.7 + Math.sin(state.orbitPhase) * state.orbitRadius * 0.55;
    const cy = clamp(playerPos.y + 4 + Math.sin(state.time * 0.3 + state.orbitPhase * 3) * 3, 3, 22);
    scratchDir.x = cx - state.pos.x; scratchDir.y = cy - state.pos.y; scratchDir.z = cz - state.pos.z;
    steerLimited(state, scratchDir, STALK_SPEED, 70, step);
    if (state.nextLockIn <= 0) {
      state.mode = MODE_TELEGRAPH;
      state.modeTimer = TELEGRAPH_SEC;
      state.lockPos.x = playerPos.x; state.lockPos.y = playerPos.y; state.lockPos.z = playerPos.z;
      state.justLocked = true;
    }
  } else if (state.mode === MODE_TELEGRAPH) {
    state.modeTimer -= step;
    // Bank toward the lock-on point, leading the player slightly.
    scratchDir.x = state.lockPos.x + playerVel.x * 0.6 - state.pos.x;
    scratchDir.y = state.lockPos.y + playerVel.y * 0.6 - state.pos.y;
    scratchDir.z = state.lockPos.z + playerVel.z * 0.6 - state.pos.z;
    steerLimited(state, scratchDir, TELEGRAPH_SPEED, TURN_RATE_DEG_PER_SEC, step);
    if (state.modeTimer <= 0) {
      state.mode = MODE_CHASE;
      state.modeTimer = CHASE_MAX_SEC;
    }
  } else if (state.mode === MODE_CHASE) {
    state.modeTimer -= step;
    // Pure pursuit of the predicted position, limited turn rate.
    const lead = 0.25;
    scratchDir.x = playerPos.x + playerVel.x * lead - state.pos.x;
    scratchDir.y = playerPos.y + playerVel.y * lead - state.pos.y;
    scratchDir.z = playerPos.z + playerVel.z * lead - state.pos.z;
    steerLimited(state, scratchDir, CHASE_SPEED, TURN_RATE_DEG_PER_SEC, step);
    if (state.modeTimer <= 0) {
      state.mode = MODE_COOLDOWN;
      state.modeTimer = COOLDOWN_SEC;
    }
  } else { // cooldown
    state.modeTimer -= step;
    scratchDir.x = -state.pos.x; scratchDir.y = 12 - state.pos.y; scratchDir.z = -state.pos.z;
    steerLimited(state, scratchDir, STALK_SPEED, 60, step);
    if (state.modeTimer <= 0) {
      state.mode = MODE_STALK;
      state.nextLockIn = nextLockMin + rng() * NEXT_LOCK_RANGE;
    }
  }

  state.pos.x += state.vel.x * step;
  state.pos.y += state.vel.y * step;
  state.pos.z += state.vel.z * step;
  clampToBounds(state);
  return state;
}

// Caller detected a hit (distance < HIT_RADIUS): enter cooldown.
export function registerHit(state: BludgerState, rng: () => number): void {
  state.mode = MODE_COOLDOWN;
  state.modeTimer = COOLDOWN_SEC + rng() * 3;
  state.nextLockIn = nextLockMin + rng() * NEXT_LOCK_RANGE;
}

// Knockback impulse for a hit: sideways shove away from the bludger's
// velocity direction plus a small upward kick. Pure; writes into out.
export function knockbackVelocity(bludgerVel: Vec3Like, out: Vec3Like): Vec3Like {
  const sp = Math.hypot(bludgerVel.x, bludgerVel.y, bludgerVel.z) || 1;
  const ux = bludgerVel.x / sp, uy = bludgerVel.y / sp, uz = bludgerVel.z / sp;
  // Sideways = up x dir, so the shove reads as a sideways smack.
  let sx = -uz, sy = 0, sz = ux;
  const sl = Math.hypot(sx, sy, sz);
  if (sl > 1e-6) { sx /= sl; sz /= sl; } else { sx = 1; sz = 0; }
  out.x = ux * 2.2 + sx * 3.2;
  out.y = Math.abs(uy) * 1.2 + 0.9;
  out.z = uz * 2.2 + sz * 3.2;
  return out;
}
