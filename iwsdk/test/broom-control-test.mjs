// broom-control-test.mjs — pivot->grip broom control math.
// Pure Node tests for src/broom-control.ts (no three.js), wired into
// `npm test`. Run: node --experimental-strip-types test/broom-control-test.mjs
import * as C from "../src/broom-control.ts";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (detail ? "  [" + detail + "]" : "")); };
const r3 = v => Math.round(v * 1000) / 1000;
const cfg = C.BROOM_CONTROL_CONFIG;
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// --- Config sanity ---
check("config pivot ratio 0.50", cfg.pivotHeightRatio === 0.50);
check("config caps match flight (14 m/s, 70 deg/s, boost 4)", cfg.maxSpeedMps === 14 && cfg.maxTurnDegPerSec === 70 && cfg.triggerBoostMaxMps === 4);

// --- Pivot height from head height ---
{
  const p = C.computePivot({ x: 0, y: 1.65, z: 0 }, { x: 0, y: 0, z: -1 }, 0);
  check("standing pivot at 50% of 1.65 m head height", near(p.y, 0.825) && near(p.x, 0), JSON.stringify(p));
  check("standing pivot offset backward (+Z) by 6 cm", near(p.z, 0.06), r3(p.z));
}
{
  // Seated: same ratio of the lower current head height.
  const p = C.computePivot({ x: 0, y: 1.20, z: 0 }, { x: 0, y: 0, z: -1 }, 0);
  check("seated pivot at 50% of 1.20 m head height", near(p.y, 0.60), JSON.stringify(p));
}
{
  // Flying: floor reference travels with rig altitude, so the pivot
  // stays ~0.825 m below the head instead of sinking toward y=0.
  const p = C.computePivot({ x: 0, y: 11.65, z: 0 }, { x: 0, y: 0, z: -1 }, 10);
  check("at altitude pivot stays under head (floorY=rig y)", near(p.y, 10.825), JSON.stringify(p));
}
{
  // Backward offset follows head yaw, not rig forward: looking +X
  // puts the pivot 6 cm toward -X.
  const p = C.computePivot({ x: 0, y: 1.65, z: 0 }, { x: 1, y: -0.4, z: 0 }, 0);
  check("pivot back-offset follows head horizontal yaw", near(p.x, -0.06) && near(p.z, 0) && near(p.y, 0.825), JSON.stringify(p));
}
{
  const p = C.computePivot({ x: 1, y: 0, z: 2 }, { x: 0, y: 0, z: -1 }, 0);
  check("degenerate head height falls back to head pos", near(p.x, 1) && near(p.y, 0) && near(p.z, 2), JSON.stringify(p));
}

// --- Pivot/grip smoothing ---
{
  const v = { x: 0, y: 0, z: 0 };
  C.smoothVec3Into(v, 1, 2, 3, 0.12, 0.12);
  const f = 1 - Math.exp(-1);
  check("smoothVec3Into reaches ~63% after one tau", near(v.x, f) && near(v.z, 3 * f), JSON.stringify(v));
  const s = { x: 0, y: 0, z: 0 };
  C.smoothVec3Into(s, 5, 5, 5, 0, 0.12);
  check("smoothVec3Into holds still at dt=0", s.x === 0 && s.y === 0);
  const snap = { x: 0, y: 0, z: 0 };
  C.smoothVec3Into(snap, 5, 5, 5, 0.016, 0);
  check("smoothVec3Into snaps when tau<=0", snap.x === 5 && snap.y === 5 && snap.z === 5);
}

// --- Grip point selection ---
{
  const L = { x: -0.4, y: 1, z: -0.3 }, R = { x: 0.4, y: 1, z: -0.3 };
  const both = C.gripPointFromHands(L, R, true, true);
  check("both hands gripping -> midpoint", near(both.x, 0) && near(both.y, 1) && near(both.z, -0.3), JSON.stringify(both));
  const left = C.gripPointFromHands(L, R, true, false);
  check("left only -> left grip", near(left.x, -0.4));
  const right = C.gripPointFromHands(L, R, false, true);
  check("right only -> right grip", near(right.x, 0.4));
  check("neither gripping -> null", C.gripPointFromHands(L, R, false, false) === null);
}

// --- Heading follows pivot->grip yaw ---
const pivot = { x: 0, y: 0.8, z: 0 };
const dirFromYawPitch = (yawDeg, pitchDeg = 0, len = 0.6) => {
  const y = yawDeg * Math.PI / 180, p = pitchDeg * Math.PI / 180;
  return {
    x: pivot.x + len * Math.cos(p) * Math.sin(y),
    y: pivot.y + len * Math.sin(p),
    z: pivot.z - len * Math.cos(p) * Math.cos(y),
  };
};
function evaluate(grip, headingDeg = 0, extra = {}) {
  return C.evaluateBroomControl({
    pivot, grip, headingDeg, headHeightM: 1.65, triggerValue: 0, gripping: grip != null, ...extra,
  });
}
{
  const ahead = evaluate(dirFromYawPitch(0));
  check("grip straight ahead -> no turn, level", ahead.turnRateDegPerSec === 0 && ahead.pitchDeg === 0 && near(ahead.yawErrorDeg, 0), JSON.stringify(ahead));
  const right = evaluate(dirFromYawPitch(30));
  check("grip 30 deg right -> yaw error +30, turn right", near(right.yawErrorDeg, 30, 1e-9) && right.turnRateDegPerSec > 0, r3(right.turnRateDegPerSec));
  const left = evaluate(dirFromYawPitch(-30));
  check("grip 30 deg left -> turn left", near(left.yawErrorDeg, -30, 1e-9) && left.turnRateDegPerSec < 0, r3(left.turnRateDegPerSec));
  // Rig already turned 90 deg right, hand still ahead of body:
  // desired and heading rotate together, error stays 0.
  const turned = evaluate(dirFromYawPitch(90), 90);
  check("hand ahead of turned body -> no feedback turn", near(turned.yawErrorDeg, 0, 1e-9) && turned.turnRateDegPerSec === 0);
  const sat = evaluate(dirFromYawPitch(90));
  check("grip 90 deg right -> turn saturates at 70 deg/s", sat.turnRateDegPerSec === 70, r3(sat.turnRateDegPerSec));
  const behind = evaluate(dirFromYawPitch(180));
  check("grip behind -> |turn| saturates without sign flip-flop", Math.abs(behind.turnRateDegPerSec) === 70, r3(behind.turnRateDegPerSec));
}

// --- Pitch up/down ---
{
  const up = evaluate(dirFromYawPitch(0, 25));
  check("grip raised 25 deg -> climb pitch", up.pitchDeg > 0 && near(up.pitchDeg, 25, 1e-9) && C.elevationDeg(up.dir) > 0, r3(up.pitchDeg));
  const down = evaluate(dirFromYawPitch(0, -25));
  check("grip lowered 25 deg -> dive pitch", down.pitchDeg < 0 && near(down.pitchDeg, -25, 1e-9), r3(down.pitchDeg));
  const level = evaluate(dirFromYawPitch(0, 3));
  check("elevation inside pitch deadzone -> 0", level.pitchDeg === 0);
  const steep = evaluate(dirFromYawPitch(0, 70));
  check("elevation clamps at pitch saturation", steep.pitchDeg === cfg.pitchSaturateDeg, r3(steep.pitchDeg));
}

// --- Deadzone: yaw, pitch-by-reach, hover reach ---
{
  const smallYaw = evaluate(dirFromYawPitch(3));
  check("yaw error inside deadzone -> no turn", smallYaw.turnRateDegPerSec === 0, r3(smallYaw.yawErrorDeg));
  const justOut = evaluate(dirFromYawPitch(10));
  check("yaw just outside deadzone -> gentle proportional turn", justOut.turnRateDegPerSec > 0 && justOut.turnRateDegPerSec < 20, r3(justOut.turnRateDegPerSec));
  // Hand pulled in close but off to the side and up: no direction.
  const close = C.evaluateBroomControl({
    pivot, grip: { x: 0.15, y: 0.95, z: 0 }, headingDeg: 0, headHeightM: 1.65, triggerValue: 0, gripping: true,
  });
  check("reach inside min -> hover: speed/turn/pitch all 0", close.speedMps === 0 && close.turnRateDegPerSec === 0 && close.pitchDeg === 0, JSON.stringify(close));
}

// --- Speed monotonic with reach, clamped ---
{
  const reaches = [0, 0.1, 0.29, 0.30, 0.4, 0.5, 0.6, 0.7, 0.8, 0.858, 0.95, 1.3];
  const speeds = reaches.map(r => C.speedFromReach(r, 1.65, 0));
  let mono = true;
  for (let i = 1; i < speeds.length; i++) if (speeds[i] < speeds[i - 1] - 1e-12) mono = false;
  check("speed non-decreasing with reach", mono, speeds.map(r3).join(","));
  check("speed 0 at/below min reach", speeds[0] === 0 && speeds[2] === 0 && C.speedFromReach(cfg.minReachM, 1.65, 0) === 0);
  check("speed full 14 at/above max reach, never above", speeds[speeds.length - 1] === 14 && speeds.every(s => s <= 14));
  check("mid reach gives mid speed (smooth curve)", C.speedFromReach(0.58, 1.65, 0) > 4 && C.speedFromReach(0.58, 1.65, 0) < 10, r3(C.speedFromReach(0.58, 1.65, 0)));
  // evaluate() agrees: extended arm at full reach is fast.
  const fast = evaluate({ x: 0, y: 0.8, z: -0.95 });
  check("extended arm -> near top speed", fast.speedMps > 13, r3(fast.speedMps));
  const pulled = evaluate({ x: 0, y: 0.8, z: -0.32 });
  check("arm pulled in -> near hover", pulled.speedMps < 0.5, r3(pulled.speedMps));
}
{
  // Seated pilot: max reach scales down with head height.
  const seatedMax = C.resolveMaxReachM(1.20);
  check("seated max reach < standing max reach", seatedMax < C.resolveMaxReachM(1.65), r3(seatedMax) + " vs " + r3(C.resolveMaxReachM(1.65)));
  check("seated full speed at seated max reach", C.speedFromReach(seatedMax, 1.20, 0) === 14);
  check("max reach clamped to band for extreme heights", C.resolveMaxReachM(3) === cfg.maxReachMaxM && C.resolveMaxReachM(0.8) === cfg.maxReachMinM);
}
{
  // Trigger boost kept from flight.ts, still capped.
  check("trigger alone at hover reach -> +4 m/s boost", C.speedFromReach(0, 1.65, 1) === 4);
  check("trigger boost never exceeds top speed", C.speedFromReach(2, 1.65, 1) === 14);
  check("trigger value clamped to 0..1", C.speedFromReach(0, 1.65, 9) === 4 && C.speedFromReach(0.5, 1.65, -2) > 0);
}

// --- No grip coasts ---
{
  const released = C.evaluateBroomControl({
    pivot, grip: { x: 0, y: 0.8, z: -0.9 }, headingDeg: 0, headHeightM: 1.65, triggerValue: 1, gripping: false,
  });
  check("released grip -> coast (all targets 0, no boost)", released.speedMps === 0 && released.turnRateDegPerSec === 0 && released.pitchDeg === 0 && released.dir === null);
  const noGrip = C.evaluateBroomControl({
    pivot, grip: null, headingDeg: 0, headHeightM: 1.65, triggerValue: 0, gripping: true,
  });
  check("null grip -> coast", noGrip.speedMps === 0 && noGrip.turnRateDegPerSec === 0 && noGrip.pitchDeg === 0);
  // Coast model: easing speed toward the 0 target (game.ts smoothing
  // shape) decays to hover instead of stopping dead.
  let speed = 14;
  const dt = 1 / 72;
  for (let i = 0; i < 72 * 3; i++) {
    const f = 1 - Math.exp(-2.5 * dt);
    speed += (0 - speed) * f;
  }
  check("coast eases toward hover over ~3 s", speed > 0.001 && speed < 0.05, r3(speed));
}

// --- Broom placement along pivot->grip ---
{
  const grip = { x: 0.25, y: 1.0, z: -0.55 };
  const { center, dir } = C.broomPlacement(pivot, grip, { x: 0, y: 0, z: -1 });
  const len = Math.hypot(grip.x - pivot.x, grip.y - pivot.y, grip.z - pivot.z);
  check("placement dir is pivot->grip direction", near(dir.x, (grip.x - pivot.x) / len) && near(dir.z, (grip.z - pivot.z) / len));
  // World of broom-local point L is center - dir*L; the grip must
  // land exactly on the shaft at L = gripLocalZ.
  const gx = center.x - dir.x * cfg.gripLocalZ;
  const gy = center.y - dir.y * cfg.gripLocalZ;
  const gz = center.z - dir.z * cfg.gripLocalZ;
  check("shaft passes through grip point", near(gx, grip.x) && near(gy, grip.y) && near(gz, grip.z), JSON.stringify({ gx: r3(gx), gy: r3(gy), gz: r3(gz) }));
  // Tip (local -0.75) is ahead of the grip along dir.
  const tipAhead = (center.x + dir.x * 0.75 - grip.x) * dir.x + (center.y + dir.y * 0.75 - grip.y) * dir.y + (center.z + dir.z * 0.75 - grip.z) * dir.z;
  check("broom extends forward past grip", tipAhead > 0, r3(tipAhead));
}
{
  // Bristles (local +Z end ~1.39 incl. fan) stay behind the pivot
  // across the whole reach band; binding (0.77) too.
  let okBristle = true, okBinding = true;
  for (const reach of [cfg.minReachM, 0.45, 0.6, C.resolveMaxReachM(1.65)]) {
    const grip = { x: 0, y: pivot.y, z: pivot.z - reach };
    const { center, dir } = C.broomPlacement(pivot, grip, { x: 0, y: 0, z: -1 });
    const pivotLocalZ = reach + cfg.gripLocalZ;
    const bristleBehind = center.z - dir.z * 1.39 > pivot.z + 1e-9; // -Z is forward here
    if (!bristleBehind) okBristle = false;
    if (!(pivotLocalZ < 0.77)) okBinding = false;
  }
  check("bristle end behind pivot across reach band", okBristle);
  check("pivot stays on wooden shaft (binding behind pivot)", okBinding);
}
{
  // No grip: neutral forward pose pinned at the pivot.
  const { center, dir } = C.broomPlacement(pivot, null, { x: 0, y: 0, z: -1 });
  check("no grip -> fallback forward direction", near(dir.x, 0) && near(dir.y, 0) && near(dir.z, -1));
  const cross = Math.abs((pivot.x - center.x) * dir.z - (pivot.z - center.z) * dir.x);
  check("no grip -> shaft line passes through pivot", cross < 1e-9, r3(center.x) + "," + r3(center.z));
  const zero = C.broomPlacement(pivot, null, { x: 0, y: 0, z: 0 });
  check("zero fallback -> -Z default", near(zero.dir.z, -1));
}

console.log("passed " + pass + ", failed " + fail);
if (fail > 0) process.exitCode = 1;
