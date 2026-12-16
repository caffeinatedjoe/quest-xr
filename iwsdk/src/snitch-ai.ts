// snitch-ai.js — pure golden-snitch AI step. NO three.js import: plain
// {x,y,z} objects and numbers, so Node can unit-test this module.
//
// Modes: 'wander' (smooth sum-of-sines path around the pitch), 'flee'
// (dart away from the player with random jinks when the player is close),
// 'hover' (occasional pause, drifting slowly). The snitch stays inside the
// pitch volume. Its top flee speed is below the player's top speed
// (flight.js MAX_SPEED = 14 m/s) so it can be caught by good flying.

export const FLEE_RADIUS = 9;
export const WANDER_SPEED = 7.0;
export const FLEE_SPEED = 11.4;
export const MAX_SPEED = 12.2;
export const HOVER_SPEED = 0.6;
export const BOUNDS = { x: 52, z: 19, minY: 1.5, maxY: 22 };
export const HOVER_EVERY_MIN = 9; // seconds between hover chances (wander)
export const HOVER_EVERY_RANGE = 7;
export const HOVER_DURATION_MIN = 1;
export const HOVER_DURATION_RANGE = 1;
// First hover only well after spawn: early hovers (9-16 s) coincided
// with the first chase and were free catches (hover also ignored an
// approaching player). Later hovers keep HOVER_EVERY_* spacing.
export const FIRST_HOVER_MIN = 16;
export const FIRST_HOVER_RANGE = 8;
// Close-range dodge: inside DODGE_RADIUS the snitch sidesteps
// perpendicular to the chase at MAX_SPEED for DODGE_DURATION, then is
// vulnerable again for DODGE_COOLDOWN_* seconds. Turns a first-pass
// tip catch into a near miss without making the snitch uncatchable.
export const DODGE_RADIUS = 3.4;
export const DODGE_DURATION = 0.30;
export const DODGE_COOLDOWN_MIN = 8;
export const DODGE_COOLDOWN_RANGE = 3;
// Minimum spawn distance from the player start (0, 1.6, 0.5).
export const MIN_SPAWN_DIST = 17;

export interface Vec3Like { x: number; y: number; z: number }
export interface SnitchState {
  pos: Vec3Like; vel: Vec3Like; mode: string; time: number; modeTimer: number;
  nextHoverIn: number; jinkTimer: number; jink: Vec3Like;
  dodgeTimer: number; dodgeCooldown: number; dodge: Vec3Like;
  seedA: number; seedB: number; target: Vec3Like; desired: Vec3Like;
}
export const MODE_WANDER = 'wander';
export const MODE_FLEE = 'flee';
export const MODE_HOVER = 'hover';

// Small deterministic RNG (mulberry32) so tests and spawns are repeatable.
// Returns a function producing numbers in [0, 1).
export function createRng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// Create the AI state. `pos` is the optional start position (copied).
// The caller owns `rng` and passes it to stepSnitch each call, so tests
// can drive the AI deterministically.
export function createSnitchAI(pos?: Vec3Like): SnitchState {
  return {
    pos: pos ? { x: pos.x, y: pos.y, z: pos.z } : { x: 0, y: 10, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    mode: MODE_WANDER,
    time: 0,
    modeTimer: 0, // seconds left in the current hover / until next hover
    nextHoverIn: FIRST_HOVER_MIN, // no early free hover after spawn
    jinkTimer: 0,
    jink: { x: 0, y: 0, z: 0 },
    dodgeTimer: 0,
    dodgeCooldown: 0,
    dodge: { x: 0, y: 0, z: 0 },
    seedA: 1.37,
    seedB: 4.71,
    // Scratch target, reused every step (no per-frame allocation).
    target: { x: 0, y: 10, z: 0 },
    desired: { x: 0, y: 0, z: 0 },
  };
}

// Wander target: sum of sines, always inside the pitch volume and the
// 2..20 m height band the design calls for.
export function wanderTarget(state: SnitchState, t: number, out: Vec3Like): Vec3Like {
  const ax = BOUNDS.x * 0.82;
  const az = BOUNDS.z * 0.82;
  out.x = ax * (0.62 * Math.sin(t * 0.13 + state.seedA) + 0.38 * Math.sin(t * 0.31 + state.seedB));
  out.z = az * (0.62 * Math.sin(t * 0.17 + state.seedB) + 0.38 * Math.cos(t * 0.23 + state.seedA));
  out.y = 11 + 7.5 * Math.sin(t * 0.21 + state.seedA * 2) + 1.8 * Math.sin(t * 0.53);
  out.y = clamp(out.y, 2, 20);
  return out;
}

function pickJink(state: SnitchState, rng: () => number): void {
  state.jink.x = (rng() * 2 - 1) * 0.62;
  state.jink.y = (rng() * 2 - 1) * 0.35;
  state.jink.z = (rng() * 2 - 1) * 0.62;
  state.jinkTimer = 0.4 + rng() * 0.4;
}

// Pick a sidestep perpendicular to the player->snitch axis (horizontal),
// with a random vertical bias. Stored unit-ish; steer() caps the speed.
function pickDodge(state: SnitchState, dx: number, dz: number, rng: () => number): void {
  const hl = Math.hypot(dx, dz);
  const ux = hl > 1e-6 ? dx / hl : 1;
  const uz = hl > 1e-6 ? dz / hl : 0;
  const sign = rng() < 0.5 ? -1 : 1;
  state.dodge.x = -uz * sign;
  state.dodge.z = ux * sign;
  state.dodge.y = (rng() * 2 - 1) * 0.35;
  const dl = Math.hypot(state.dodge.x, state.dodge.y, state.dodge.z) || 1;
  state.dodge.x /= dl;
  state.dodge.y /= dl;
  state.dodge.z /= dl;
  state.dodgeTimer = DODGE_DURATION;
  state.dodgeCooldown = DODGE_COOLDOWN_MIN + rng() * DODGE_COOLDOWN_RANGE;
}

// Steer velocity toward `desired` speed vector with an exponential
// response, capped at maxSpeed. Mutates state.vel.
function steer(state: SnitchState, desired: Vec3Like, maxSpeed: number, responsiveness: number, dt: number): void {
  let dx = desired.x;
  let dy = desired.y;
  let dz = desired.z;
  const len = Math.hypot(dx, dy, dz);
  if (len > maxSpeed && len > 1e-9) {
    const s = maxSpeed / len;
    dx *= s;
    dy *= s;
    dz *= s;
  }
  const f = 1 - Math.exp(-responsiveness * Math.max(0, dt));
  state.vel.x += (dx - state.vel.x) * f;
  state.vel.y += (dy - state.vel.y) * f;
  state.vel.z += (dz - state.vel.z) * f;
}

// Soft-clamp the snitch into BOUNDS: position is pulled back inside and
// the outward velocity component is removed (slides along the wall).
function clampToBounds(state: SnitchState): void {
  const e = (state.pos.x * state.pos.x) / (BOUNDS.x * BOUNDS.x) +
    (state.pos.z * state.pos.z) / (BOUNDS.z * BOUNDS.z);
  if (e > 1) {
    const s = 1 / Math.sqrt(e);
    state.pos.x *= s;
    state.pos.z *= s;
    let nx = state.pos.x / (BOUNDS.x * BOUNDS.x);
    let nz = state.pos.z / (BOUNDS.z * BOUNDS.z);
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl;
    nz /= nl;
    const outward = state.vel.x * nx + state.vel.z * nz;
    if (outward > 0) {
      state.vel.x -= outward * nx;
      state.vel.z -= outward * nz;
    }
  }
  if (state.pos.y < BOUNDS.minY) {
    state.pos.y = BOUNDS.minY;
    if (state.vel.y < 0) state.vel.y = 0;
  } else if (state.pos.y > BOUNDS.maxY) {
    state.pos.y = BOUNDS.maxY;
    if (state.vel.y > 0) state.vel.y = 0;
  }
}

// Advance the snitch one step. playerPos is the player's head position
// {x,y,z}. Mutates and returns state. No allocation.
export function stepSnitch(state: SnitchState, playerPos: Vec3Like, dt: number, rng: () => number): SnitchState {
  const step = Math.max(0, dt);
  state.time += step;
  const dx = state.pos.x - playerPos.x;
  const dy = state.pos.y - playerPos.y;
  const dz = state.pos.z - playerPos.z;
  const distToPlayer = Math.hypot(dx, dy, dz);

  if (state.mode === MODE_HOVER && distToPlayer < FLEE_RADIUS) {
    // Approaching player cancels the hover: falling through to the
    // flee branch below (previously hover took precedence and the
    // snitch sat still while the player closed in — a free catch).
    state.mode = MODE_WANDER;
    pickJink(state, rng);
  }

  if (state.mode === MODE_HOVER) {
    state.modeTimer -= step;
    // Drift almost still, gently bobbing via the wander target pull.
    wanderTarget(state, state.time, state.target);
    state.desired.x = (state.target.x - state.pos.x) * 0.05;
    state.desired.y = (state.target.y - state.pos.y) * 0.1;
    state.desired.z = (state.target.z - state.pos.z) * 0.05;
    steer(state, state.desired, HOVER_SPEED, 2.5, step);
    if (state.modeTimer <= 0) {
      state.mode = MODE_WANDER;
      state.nextHoverIn = HOVER_EVERY_MIN + rng() * HOVER_EVERY_RANGE;
    }
  } else if (distToPlayer < FLEE_RADIUS) {
    if (state.mode !== MODE_FLEE) {
      state.mode = MODE_FLEE;
      pickJink(state, rng);
    }
    state.jinkTimer -= step;
    if (state.jinkTimer <= 0) pickJink(state, rng);
    const inv = distToPlayer > 1e-6 ? 1 / distToPlayer : 0;
    // Away from the player plus a strong random jink, biased to keep
    // flying inside the volume. Near the boundary the centre bias
    // grows so the snitch turns inward instead of sliding along the
    // wall at full flee speed (which made some seeds uncatchable:
    // the pursuer had to match tangential speed while turning).
    const eb = (state.pos.x * state.pos.x) / (BOUNDS.x * BOUNDS.x) +
      (state.pos.z * state.pos.z) / (BOUNDS.z * BOUNDS.z);
    const centrePull = eb > 0.64 ? 0.02 : 0.004;
    let fx = dx * inv + state.jink.x - state.pos.x * centrePull;
    let fy = dy * inv * 0.7 + state.jink.y;
    let fz = dz * inv + state.jink.z - state.pos.z * centrePull;
    const fl = Math.hypot(fx, fy, fz) || 1;
    // Scale the flee direction up to full flee speed (steer() only caps).
    const burst = (FLEE_SPEED * (0.75 + 0.25 * rng())) / fl;
    fx *= burst;
    fy *= burst;
    fz *= burst;
    // Close-range dodge burst: sidestep perpendicular to the chase at
    // top speed, then a cooldown window where no dodge fires, so the
    // next pass can still connect. This turns most first passes into
    // near misses instead of tip catches.
    state.dodgeTimer -= step;
    state.dodgeCooldown -= step;
    if (distToPlayer < DODGE_RADIUS && state.dodgeCooldown <= 0 && state.dodgeTimer <= 0) {
      pickDodge(state, dx, dz, rng);
    }
    if (state.dodgeTimer > 0) {
      fx = state.dodge.x * MAX_SPEED + fx * 0.25;
      fy = state.dodge.y * MAX_SPEED + fy * 0.25;
      fz = state.dodge.z * MAX_SPEED + fz * 0.25;
    }
    state.desired.x = fx;
    state.desired.y = fy;
    state.desired.z = fz;
    steer(state, state.desired, MAX_SPEED, state.dodgeTimer > 0 ? 9 : 6, step);
  } else {
    state.mode = MODE_WANDER;
    state.nextHoverIn -= step;
    if (state.nextHoverIn <= 0) {
      state.mode = MODE_HOVER;
      state.modeTimer = HOVER_DURATION_MIN + rng() * HOVER_DURATION_RANGE;
    } else {
      wanderTarget(state, state.time, state.target);
      state.desired.x = (state.target.x - state.pos.x) * 0.9;
      state.desired.y = (state.target.y - state.pos.y) * 1.2;
      state.desired.z = (state.target.z - state.pos.z) * 0.9;
      steer(state, state.desired, WANDER_SPEED, 2.2, step);
    }
  }

  // Hard speed cap (MAX_SPEED) regardless of mode.
  const speed = Math.hypot(state.vel.x, state.vel.y, state.vel.z);
  if (speed > MAX_SPEED && speed > 1e-9) {
    const s = MAX_SPEED / speed;
    state.vel.x *= s;
    state.vel.y *= s;
    state.vel.z *= s;
  }

  state.pos.x += state.vel.x * step;
  state.pos.y += state.vel.y * step;
  state.pos.z += state.vel.z * step;
  clampToBounds(state);
  return state;
}

// Reset the snitch to a fresh spawn near a random spot inside the pitch.
// `rng` picks the spot; velocity is zeroed and mode returns to wander.
export function respawnSnitch(state: SnitchState, rng: () => number): SnitchState {
  // Far, varied spawn: radius 0.35-0.85 of the ellipse, resampled until
  // at least MIN_SPAWN_DIST from the player start (0, 1.6, 0.5), so no
  // spawn is a short hop from the start pose.
  for (let attempt = 0; attempt < 8; attempt++) {
    const angle = rng() * Math.PI * 2;
    const radius = 0.35 + rng() * 0.5;
    state.pos.x = Math.cos(angle) * radius * BOUNDS.x;
    state.pos.z = Math.sin(angle) * radius * BOUNDS.z;
    state.pos.y = 4 + rng() * 12;
    const ddx = state.pos.x;
    const ddy = state.pos.y - 1.6;
    const ddz = state.pos.z - 0.5;
    if (Math.hypot(ddx, ddy, ddz) >= MIN_SPAWN_DIST) break;
    if (attempt === 7) {
      // Fallback: push straight out along the ellipse direction.
      const s = 1.4;
      state.pos.x *= s;
      state.pos.z *= s;
      const e = (state.pos.x * state.pos.x) / (BOUNDS.x * BOUNDS.x) +
        (state.pos.z * state.pos.z) / (BOUNDS.z * BOUNDS.z);
      if (e > 1) {
        const c = 1 / Math.sqrt(e);
        state.pos.x *= c;
        state.pos.z *= c;
      }
    }
  }
  state.vel.x = 0;
  state.vel.y = 0;
  state.vel.z = 0;
  state.mode = MODE_WANDER;
  state.modeTimer = 0;
  state.nextHoverIn = FIRST_HOVER_MIN + rng() * FIRST_HOVER_RANGE;
  state.jinkTimer = 0;
  state.dodgeTimer = 0;
  state.dodgeCooldown = 0;
  // Per-spawn wander phases (were fixed constants, so every run drove
  // the same opening wander path toward the start corridor).
  state.seedA = rng() * Math.PI * 2;
  state.seedB = rng() * Math.PI * 2;
  return state;
}

