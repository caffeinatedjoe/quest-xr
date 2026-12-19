// ai-players-math.ts — pure trajectory, banking, and Quaffle-pass math
// for the NPC Quidditch flyers (3 Chasers + 1 Keeper). No three.js
// import so Node can unit-test this module directly. Zero per-frame
// allocations.

import type { Vec3Like } from './flight.js';

export const PLAYER_COUNT = 4; // 3 chasers + 1 keeper, one per House

export const CHASER_OMEGA = [0.46, 0.50, 0.43] as const;
const CHASER_PHASE = [0, 2.1, 4.2] as const;
const CHASER_RX = [40.0, 38.0, 41.5] as const;
const CHASER_RZ = [16.2, 15.2, 17.0] as const;
const CHASER_Y_BASE = [12.0, 13.0, 12.4] as const;
const CHASER_Y_AMP = [4.5, 4.8, 4.3] as const;
const CHASER_Y_FREQ = [1.22, 1.35, 1.12] as const;
const CHASER_Y_PHASE = [0.3, 2.0, 3.9] as const;

export const QUAFFLE_CADENCE_SEC = 2.0;
const QUAFFLE_HOLD_FRAC = 0.72;

const BANK_DT = 0.06;
const MAX_CHASER_BANK = 0.85;
const MAX_KEEPER_BANK = 0.35;

// Position of flyer i at time t (seconds). Keeper (i >= 3) patrols
// actively across the three hoops at x ≈ 52.
export function flyerPosition(i: number, t: number, out: Vec3Like): Vec3Like {
  if (i >= 3) {
    out.x = 52 + Math.cos(t * 1.15) * 2.0;
    out.y = 15.5 + Math.sin(t * 1.45 + 0.7) * 3.0;
    out.z = Math.sin(t * 0.95) * 5.8;
    return out;
  }
  const idx = i < 0 ? 0 : i;
  const raw = CHASER_PHASE[idx]! + t * CHASER_OMEGA[idx]!;
  // Gentle harmonic speed modulation equalizes linear speed around the
  // tight ends vs long straightaways of the stadium oval.
  const phase = raw + 0.17 * Math.sin(2 * raw);
  const rx = CHASER_RX[idx]! + Math.sin(t * 0.65 + idx * 2.3) * 1.8;
  const rz = CHASER_RZ[idx]! + Math.cos(t * 0.55 + idx * 1.9) * 1.2;
  out.x = Math.cos(phase) * rx;
  out.z = Math.sin(phase) * rz;
  out.y = CHASER_Y_BASE[idx]!
    + Math.sin(t * CHASER_Y_FREQ[idx]! + CHASER_Y_PHASE[idx]!) * CHASER_Y_AMP[idx]!
    + Math.sin(t * 0.58 + idx * 1.4) * 1.0;
  return out;
}

const bankPrev = { x: 0, y: 0, z: 0 };
const bankPos = { x: 0, y: 0, z: 0 };
const bankNext = { x: 0, y: 0, z: 0 };

// Roll/bank angle (radians around local +Z) derived from horizontal
// centripetal acceleration so riders lean noticeably into each turn.
export function flyerBankAngle(i: number, t: number): number {
  flyerPosition(i, t - BANK_DT, bankPrev);
  flyerPosition(i, t, bankPos);
  flyerPosition(i, t + BANK_DT, bankNext);
  const vx = (bankNext.x - bankPrev.x) / (2 * BANK_DT);
  const vz = (bankNext.z - bankPrev.z) / (2 * BANK_DT);
  const ax = (bankNext.x - 2 * bankPos.x + bankPrev.x) / (BANK_DT * BANK_DT);
  const az = (bankNext.z - 2 * bankPos.z + bankPrev.z) / (BANK_DT * BANK_DT);
  const vh = Math.hypot(vx, vz);
  const isKeeper = i >= 3;
  // Lateral acceleration toward the rider's right (local -X when facing +Z);
  // positive rotateZ leans the rider's head toward -X (into a right turn).
  const aRight = (az * vx - ax * vz) / (vh + (isKeeper ? 1.5 : 0.5));
  const raw = Math.atan2(aRight, isKeeper ? 16 : 11);
  const maxBank = isKeeper ? MAX_KEEPER_BANK : MAX_CHASER_BANK;
  return raw < -maxBank ? -maxBank : raw > maxBank ? maxBank : raw;
}

// Quaffle: handed between chasers — it sits at chaser
// (floor(t / QUAFFLE_CADENCE_SEC) % 3) with a crisp arc toward the next
// chaser near the handoff.
const scratchA = { x: 0, y: 0, z: 0 };
const scratchB = { x: 0, y: 0, z: 0 };

export function quafflePosition(t: number, out: Vec3Like): Vec3Like {
  const step = Math.floor(t / QUAFFLE_CADENCE_SEC);
  const holder = ((step % 3) + 3) % 3;
  const frac = (t - step * QUAFFLE_CADENCE_SEC) / QUAFFLE_CADENCE_SEC;
  const a = scratchA;
  const b = scratchB;
  flyerPosition(holder, t, a);
  flyerPosition((holder + 1) % 3, t, b);
  if (frac < QUAFFLE_HOLD_FRAC) {
    out.x = a.x + 0.3;
    out.y = a.y + 0.45;
    out.z = a.z;
  } else {
    const k = (frac - QUAFFLE_HOLD_FRAC) / (1 - QUAFFLE_HOLD_FRAC);
    out.x = a.x + (b.x - a.x) * k + 0.3;
    out.y = a.y + (b.y - a.y) * k + 0.45 + Math.sin(k * Math.PI) * 1.6;
    out.z = a.z + (b.z - a.z) * k;
  }
  return out;
}
