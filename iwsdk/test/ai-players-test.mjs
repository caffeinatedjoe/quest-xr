// ai-players-test.mjs — unit tests for NPC Quidditch flyer trajectories,
// banking, Keeper hoop patrol, and Quaffle passing (src/ai-players-math.ts).
// Run: node --experimental-strip-types test/ai-players-test.mjs
import * as AI from "../src/ai-players-math.ts";
import { PITCH_RADII, PITCH_BOUNDS } from "../src/flight.ts";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => {
  ok ? pass++ : fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? "  [" + detail + "]" : ""));
};
const r2 = v => Math.round(v * 100) / 100;

check("PLAYER_COUNT is 4 (3 chasers + 1 keeper)", AI.PLAYER_COUNT === 4);

// --- Out-parameter reuse (zero per-frame allocation contract) ---
{
  const out = { x: 0, y: 0, z: 0 };
  check("flyerPosition returns same out object", AI.flyerPosition(0, 1.5, out) === out);
  check("quafflePosition returns same out object", AI.quafflePosition(1.5, out) === out);
}

// --- Chasers: match speed, lap time, vertical swoops, pitch bowl, banking ---
const dt = 0.05;
const prev = { x: 0, y: 0, z: 0 };
const pos = { x: 0, y: 0, z: 0 };
const next = { x: 0, y: 0, z: 0 };

for (let i = 0; i < 3; i++) {
  const omega = AI.CHASER_OMEGA[i];
  const lapSec = (2 * Math.PI) / omega;
  check(
    `chaser ${i} angular speed in match range (0.42..0.52 rad/s, ~12-15 s/lap)`,
    omega >= 0.42 && omega <= 0.52 && lapSec >= 12 && lapSec <= 15,
    `omega=${omega}, lap=${r2(lapSec)}s`,
  );

  let minSp = Infinity, maxSp = 0, sumSp = 0, count = 0;
  let minY = Infinity, maxY = -Infinity, maxEll = 0;
  let minBank = Infinity, maxBank = -Infinity;
  let oob = 0;

  for (let t = 0; t < 120; t += 0.05) {
    AI.flyerPosition(i, t - dt, prev);
    AI.flyerPosition(i, t, pos);
    AI.flyerPosition(i, t + dt, next);
    const vx = (next.x - prev.x) / (2 * dt);
    const vy = (next.y - prev.y) / (2 * dt);
    const vz = (next.z - prev.z) / (2 * dt);
    const sp = Math.hypot(vx, vy, vz);
    minSp = Math.min(minSp, sp);
    maxSp = Math.max(maxSp, sp);
    sumSp += sp;
    count++;

    minY = Math.min(minY, pos.y);
    maxY = Math.max(maxY, pos.y);
    const ell = (pos.x / PITCH_RADII.x) ** 2 + (pos.z / PITCH_RADII.z) ** 2;
    maxEll = Math.max(maxEll, ell);
    if (ell >= 1 || pos.y < PITCH_BOUNDS.minY || pos.y > PITCH_BOUNDS.maxY) oob++;

    const bank = AI.flyerBankAngle(i, t);
    minBank = Math.min(minBank, bank);
    maxBank = Math.max(maxBank, bank);
  }

  const avgSp = sumSp / count;
  check(
    `chaser ${i} flies at lively match speed (avg 11..18 m/s)`,
    avgSp >= 11 && avgSp <= 18 && minSp >= 8 && maxSp <= 20,
    `min=${r2(minSp)} avg=${r2(avgSp)} max=${r2(maxSp)} m/s`,
  );
  check(
    `chaser ${i} swoops across y = 6..19 m with lively vertical range`,
    minY >= 5.5 && maxY <= 19.5 && (maxY - minY) >= 8,
    `y=${r2(minY)}..${r2(maxY)} m`,
  );
  check(
    `chaser ${i} stays cleanly inside pitch bowl`,
    oob === 0 && maxEll < 0.85,
    `maxEll=${r2(maxEll)}, oob=${oob}`,
  );
  check(
    `chaser ${i} banks noticeably into turns (bounded)`,
    maxBank >= 0.55 && maxBank <= 0.9 && (maxBank - minBank) >= 0.35,
    `bank=${r2(minBank * 180 / Math.PI)}..${r2(maxBank * 180 / Math.PI)} deg`,
  );
}

// Chasers have distinct angular speeds so they naturally overtake each other.
check(
  "chasers have distinct angular speeds for natural overtaking",
  AI.CHASER_OMEGA[0] !== AI.CHASER_OMEGA[1] &&
    AI.CHASER_OMEGA[1] !== AI.CHASER_OMEGA[2] &&
    AI.CHASER_OMEGA[0] !== AI.CHASER_OMEGA[2],
  AI.CHASER_OMEGA.join(", "),
);

// --- Keeper (i = 3): active patrol across all three hoops at x ≈ 52 ---
{
  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  let sumSp = 0, count = 0, maxEll = 0;

  for (let t = 0; t < 60; t += 0.05) {
    AI.flyerPosition(3, t - dt, prev);
    AI.flyerPosition(3, t, pos);
    AI.flyerPosition(3, t + dt, next);
    const sp = Math.hypot(
      (next.x - prev.x) / (2 * dt),
      (next.y - prev.y) / (2 * dt),
      (next.z - prev.z) / (2 * dt),
    );
    sumSp += sp;
    count++;
    minX = Math.min(minX, pos.x); maxX = Math.max(maxX, pos.x);
    minY = Math.min(minY, pos.y); maxY = Math.max(maxY, pos.y);
    minZ = Math.min(minZ, pos.z); maxZ = Math.max(maxZ, pos.z);
    maxEll = Math.max(maxEll, (pos.x / PITCH_RADII.x) ** 2 + (pos.z / PITCH_RADII.z) ** 2);
  }

  const avgSp = sumSp / count;
  check(
    "keeper hovers around x ≈ 52 inside pitch bowl",
    minX >= 49 && maxX <= 55 && maxEll < 1,
    `x=${r2(minX)}..${r2(maxX)}, maxEll=${r2(maxEll)}`,
  );
  check(
    "keeper patrols across all three hoops laterally (z covers -4.5..+4.5) and vertically",
    minZ <= -4.5 && maxZ >= 4.5 && (maxY - minY) >= 5 && avgSp >= 3,
    `z=${r2(minZ)}..${r2(maxZ)}, y=${r2(minY)}..${r2(maxY)}, avgSp=${r2(avgSp)} m/s`,
  );
}

// --- Quaffle passing between faster Chasers ---
{
  const q = { x: 0, y: 0, z: 0 };
  const c0 = { x: 0, y: 0, z: 0 };
  const c1 = { x: 0, y: 0, z: 0 };

  check(
    "quaffle cadence is crisp (~1.8..2.2 s)",
    AI.QUAFFLE_CADENCE_SEC >= 1.8 && AI.QUAFFLE_CADENCE_SEC <= 2.2,
    `${AI.QUAFFLE_CADENCE_SEC}s`,
  );

  // During hold phase (t = 0.5), Quaffle sits right at chaser 0.
  AI.quafflePosition(0.5, q);
  AI.flyerPosition(0, 0.5, c0);
  const holdDist = Math.hypot(q.x - (c0.x + 0.3), q.y - (c0.y + 0.45), q.z - c0.z);
  check("quaffle stays with holder during hold phase", holdDist < 1e-6, `dist=${holdDist}`);

  // Mid-pass (frac = 0.86), Quaffle is elevated above the chord between chaser 0 and chaser 1.
  const tMid = AI.QUAFFLE_CADENCE_SEC * 0.86;
  AI.quafflePosition(tMid, q);
  AI.flyerPosition(0, tMid, c0);
  AI.flyerPosition(1, tMid, c1);
  const chordY = (c0.y + c1.y) * 0.5 + 0.45;
  check("quaffle arcs above chord mid-pass", q.y > chordY + 1.0, `q.y=${r2(q.y)} vs chordY=${r2(chordY)}`);

  // Continuity across handoff boundary (t = cadence - eps vs t = cadence + eps).
  const qBefore = { x: 0, y: 0, z: 0 };
  const qAfter = { x: 0, y: 0, z: 0 };
  AI.quafflePosition(AI.QUAFFLE_CADENCE_SEC - 1e-4, qBefore);
  AI.quafflePosition(AI.QUAFFLE_CADENCE_SEC + 1e-4, qAfter);
  const jump = Math.hypot(qAfter.x - qBefore.x, qAfter.y - qBefore.y, qAfter.z - qBefore.z);
  check("quaffle handoff is continuous across cadence boundary", jump < 0.05, `jump=${r2(jump)} m`);
}

console.log("passed " + pass + ", failed " + fail);
if (fail) process.exit(1);
