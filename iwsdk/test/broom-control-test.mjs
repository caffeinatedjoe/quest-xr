// broom-control-test.mjs — grab-relative (virtual joystick) broom math.
// broom-control.ts itself has no three.js import. This file imports
// three only to prove Object3D.lookAt aims +Z (the broom-tip bug).
// Run: node --experimental-strip-types test/broom-control-test.mjs
import * as C from "../src/broom-control.ts";
import { Object3D, Vector3 } from "three";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (detail ? "  [" + detail + "]" : "")); };
const r3 = v => Math.round(v * 1000) / 1000;
const cfg = C.BROOM_CONTROL_CONFIG;
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// --- Config sanity ---
check("config pivot ratio 0.50", cfg.pivotHeightRatio === 0.50);
check("config caps: 14 m/s, 120 deg/s turn, boost 4", cfg.maxSpeedMps === 14 && cfg.maxTurnDegPerSec === 120 && cfg.triggerBoostMaxMps === 4);
check("config grab-relative extras (deadzone 6 cm, full 30 cm)", cfg.reachDeadzoneM === 0.06 && cfg.reachFullExtraM === 0.30);
check("config yaw deadzone/sat for unmistakable steer", cfg.yawDeadzoneDeg === 5 && cfg.yawSaturateDeg === 32);
check("config pitch is modest ΔY (3 cm deadzone, 10 cm saturate)", cfg.pitchDeadzoneM === 0.03 && cfg.pitchSaturateM === 0.10 && cfg.pitchSaturateDeg === 35);
check("config controller pitch deadzone/sat for handle tilt", cfg.ctrlPitchDeadzoneDeg === 8 && cfg.ctrlPitchSaturateDeg === 38);
check("config dive speeds are Quidditch-fast, not a 3.5 m/s crawl", cfg.diveHoverSpeedMps === 11 && cfg.diveFullSpeedMps === 14);
check("config steer retarget is not wider than the yaw deadzone", cfg.steerRetargetDeadzoneDeg <= cfg.yawDeadzoneDeg);
check("config pivot unsmoothed in local space", cfg.pivotSmoothTauSec === 0);
check("config release hold covers ~13 frames at 72 Hz", cfg.releaseHoldSec === 0.18);
check("config One Euro + yaw/pitch input tau", cfg.gripOneEuroMinCutoffHz === 1.2 && cfg.yawInputSmoothTauSec === 0.12 && cfg.pitchInputSmoothTauSec === 0.12);

// --- Pivot height from head height; back-offset along BODY forward ---
{
  const p = C.computePivot({ x: 0, y: 1.65, z: 0 }, { x: 0, y: 0, z: -1 }, 0);
  check("standing pivot at 50% of 1.65 m head height", near(p.y, 0.825) && near(p.x, 0), JSON.stringify(p));
  check("standing pivot offset backward (+Z) by 6 cm", near(p.z, 0.06), r3(p.z));
}
{
  const p = C.computePivot({ x: 0, y: 1.20, z: 0 }, { x: 0, y: 0, z: -1 }, 0);
  check("seated pivot at 50% of 1.20 m head height", near(p.y, 0.60), JSON.stringify(p));
}
{
  const p = C.computePivot({ x: 0, y: 11.65, z: 0 }, { x: 0, y: 0, z: -1 }, 10);
  check("at altitude pivot stays under head (floorY=rig y)", near(p.y, 10.825), JSON.stringify(p));
}
{
  // Body facing +X: pivot 6 cm toward -X, even if the head looks elsewhere.
  const p = C.computePivot({ x: 0, y: 1.65, z: 0 }, { x: 1, y: 0, z: 0 }, 0);
  check("pivot back-offset follows body forward, not head", near(p.x, -0.06) && near(p.z, 0) && near(p.y, 0.825), JSON.stringify(p));
}
{
  const p = C.computePivot({ x: 1, y: 0, z: 2 }, { x: 0, y: 0, z: -1 }, 0);
  check("degenerate head height falls back to head pos", near(p.x, 1) && near(p.y, 0) && near(p.z, 2), JSON.stringify(p));
}

// --- Body frame ---
{
  const b = C.worldOffsetToBody({ x: 0, y: 0.1, z: -0.5 }, 0);
  check("body frame at yaw 0: world -Z is forward +Z", near(b.x, 0) && near(b.y, 0.1) && near(b.z, 0.5), JSON.stringify(b));
  const w = C.bodyOffsetToWorld(b, 0);
  check("body↔world inverse at yaw 0", near(w.x, 0) && near(w.z, -0.5));
  const b90 = C.worldOffsetToBody({ x: 0.5, y: 0, z: 0 }, 90);
  check("body frame at yaw 90: world +X is forward", near(b90.x, 0, 1e-9) && near(b90.z, 0.5, 1e-9), JSON.stringify(b90));
  check("body yaw of ahead offset is 0", near(C.bodyYawOffsetDeg({ x: 0, y: 0, z: 0.5 }), 0));
  check("body yaw of right offset is +90", near(C.bodyYawOffsetDeg({ x: 0.5, y: 0, z: 0 }), 90));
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

const pivot = { x: 0, y: 0.8, z: 0 };
const dt = 1 / 72;

function grabAt(grip, extra = {}) {
  const session = C.createBroomSession();
  C.stepBroomSession(session, {
    gripping: true, headYawDeg: 0, flightYawDeg: 0, dt, ...extra,
  });
  // Capture the grab-time vector the same way game.ts does: after
  // the session has frozen body yaw, evaluate once at this pose.
  C.evaluateBroomControl({
    pivot, grip, session, triggerValue: 0, gripping: true, ...extra,
  });
  return session;
}

function evaluate(session, grip, extra = {}) {
  return C.evaluateBroomControl({
    pivot, grip, session, triggerValue: 0, gripping: grip != null, ...extra,
  });
}

function holdRelease(session, headYawDeg = 0, flightYawDeg = 0) {
  const step = 1 / 72;
  const n = Math.ceil(cfg.releaseHoldSec / step) + 2;
  for (let i = 0; i < n; i++) {
    C.stepBroomSession(session, {
      gripping: false, headYawDeg, flightYawDeg, dt: step,
    });
  }
}

function dirFromYawPitch(yawDeg, pitchDeg = 0, len = 0.6) {
  const y = yawDeg * Math.PI / 180, p = pitchDeg * Math.PI / 180;
  return {
    x: pivot.x + len * Math.cos(p) * Math.sin(y),
    y: pivot.y + len * Math.sin(p),
    z: pivot.z - len * Math.cos(p) * Math.cos(y),
  };
}

// --- Still hand at grab pose gives zero velocity ---
{
  const grip = dirFromYawPitch(20, 12, 0.55);
  const session = grabAt(grip);
  const still = evaluate(session, grip);
  check("still hand at grab pose -> speed 0", still.speedMps === 0, r3(still.speedMps));
  check("still hand at grab pose -> turn 0", still.turnRateDegPerSec === 0, r3(still.turnRateDegPerSec));
  check("still hand at grab pose -> pitch 0", still.pitchDeg === 0, r3(still.pitchDeg));
  check("still hand extra reach is 0", near(still.extraReachM, 0, 1e-9), r3(still.extraReachM));
}

// --- Reach beyond grab distance: positive speed, monotonic, clamped ---
{
  const grabGrip = dirFromYawPitch(0, 0, 0.50);
  const session = grabAt(grabGrip);
  const extras = [0, 0.02, 0.04, 0.05, 0.10, 0.20, 0.30, 0.45, 0.80];
  const speeds = extras.map((e) => C.speedFromExtraReach(e, 0));
  let mono = true;
  for (let i = 1; i < speeds.length; i++) if (speeds[i] < speeds[i - 1] - 1e-12) mono = false;
  check("speed non-decreasing with extra reach", mono, speeds.map(r3).join(","));
  check("speed 0 at/below reach deadzone", speeds[0] === 0 && speeds[1] === 0 && C.speedFromExtraReach(cfg.reachDeadzoneM, 0) === 0);
  check("speed full 14 at/above full extra, never above", speeds[speeds.length - 1] === 14 && speeds.every((s) => s <= 14));
  const pushed = evaluate(session, dirFromYawPitch(0, 0, 0.50 + 0.30));
  check("reach +30 cm from grab -> top speed", pushed.speedMps === 14, r3(pushed.speedMps));
  const mid = evaluate(session, dirFromYawPitch(0, 0, 0.50 + 0.17));
  check("mid extra reach gives mid speed", mid.speedMps > 4 && mid.speedMps < 12, r3(mid.speedMps));
}

// --- Pulling back toward / inside grab distance slows you to hover ---
{
  const grabGrip = dirFromYawPitch(0, 0, 0.55);
  const session = grabAt(grabGrip);
  const pulled = evaluate(session, dirFromYawPitch(0, 0, 0.40));
  check("pulling closer than grab reach -> hover", pulled.speedMps === 0 && pulled.extraReachM < 0, r3(pulled.extraReachM));
  const toward = evaluate(session, dirFromYawPitch(0, 0, 0.56));
  check("tiny extra inside deadzone -> still hover", toward.speedMps === 0, r3(toward.speedMps));
  check("negative extra reach maps to 0 speed", C.speedFromExtraReach(-0.2, 0) === 0);
}

{
  check("trigger alone at grab reach -> +4 m/s boost", C.speedFromExtraReach(0, 1) === 4);
  check("trigger boost never exceeds top speed", C.speedFromExtraReach(1, 1) === 14);
  check("trigger value clamped to 0..1", C.speedFromExtraReach(0, 9) === 4 && C.speedFromExtraReach(0.2, -2) >= 0);
}

// --- Left / right of neutral direction: opposite yaw rates ---
{
  const grabGrip = dirFromYawPitch(15, 0, 0.55);
  const session = grabAt(grabGrip);
  const right = evaluate(session, dirFromYawPitch(15 + 25, 0, 0.55));
  const left = evaluate(session, dirFromYawPitch(15 - 25, 0, 0.55));
  check("hand right of grab pose -> turn right", right.turnRateDegPerSec > 0 && near(right.yawErrorDeg, 25, 1e-6), r3(right.turnRateDegPerSec));
  check("hand left of grab pose -> turn left", left.turnRateDegPerSec < 0 && near(left.yawErrorDeg, -25, 1e-6), r3(left.turnRateDegPerSec));
  check("left and right offsets give opposite yaw rates", Math.sign(right.turnRateDegPerSec) === -Math.sign(left.turnRateDegPerSec)
    && near(Math.abs(right.turnRateDegPerSec), Math.abs(left.turnRateDegPerSec), 1e-6));
  const sat = evaluate(session, dirFromYawPitch(15 + 90, 0, 0.55));
  check("large yaw offset saturates at max turn", sat.turnRateDegPerSec === cfg.maxTurnDegPerSec, r3(sat.turnRateDegPerSec));
}

// --- Up / down of grab pose: pitch is body-local ΔY, not elevation ---
{
  const grabGrip = dirFromYawPitch(0, 8, 0.55);
  const session = grabAt(grabGrip);
  const up = evaluate(session, { x: grabGrip.x, y: grabGrip.y + 0.08, z: grabGrip.z });
  const down = evaluate(session, { x: grabGrip.x, y: grabGrip.y - 0.08, z: grabGrip.z });
  check("raising hand vs grab pose -> climb pitch", up.pitchDeg > 0, r3(up.pitchDeg));
  check("lowering hand vs grab pose -> dive pitch", down.pitchDeg < 0, r3(down.pitchDeg));
  check("equal raise/lower give equal |pitch| (ΔY mapping)", near(up.pitchDeg, -down.pitchDeg, 1e-6), `${r3(up.pitchDeg)} vs ${r3(down.pitchDeg)}`);
  const steep = evaluate(session, { x: grabGrip.x, y: grabGrip.y + 0.30, z: grabGrip.z });
  check("pitch offset clamps at saturation", steep.pitchDeg === cfg.pitchSaturateDeg, r3(steep.pitchDeg));
}

// --- Deadzone ---
{
  const grabGrip = dirFromYawPitch(0, 0, 0.55);
  const session = grabAt(grabGrip);
  const smallYaw = evaluate(session, dirFromYawPitch(4, 0, 0.55));
  check("yaw offset inside deadzone -> no turn", smallYaw.turnRateDegPerSec === 0, r3(smallYaw.yawErrorDeg));
  const justOut = evaluate(session, dirFromYawPitch(10, 0, 0.55));
  check("yaw just outside deadzone -> gentle proportional turn", justOut.turnRateDegPerSec > 10 && justOut.turnRateDegPerSec < 40, r3(justOut.turnRateDegPerSec));
  const smallPitch = evaluate(session, { x: grabGrip.x, y: grabGrip.y + 0.02, z: grabGrip.z });
  check("pitch ΔY inside 3 cm deadzone -> 0", smallPitch.pitchDeg === 0, r3(smallPitch.pitchDeg));
  const smallReach = evaluate(session, dirFromYawPitch(0, 0, 0.55 + 0.03));
  check("extra reach inside deadzone -> hover", smallReach.speedMps === 0, r3(smallReach.extraReachM));
}

// --- Headset-tied frame while grabbing: body yaw follows head ---
{
  const grip = dirFromYawPitch(10, 0, 0.55);
  const session = grabAt(grip, { headYawDeg: 0, flightYawDeg: 0 });
  // One-frame 5° glance with still hands stays inside the yaw
  // deadzone (headset jitter / a tiny look).
  C.stepBroomSession(session, {
    gripping: true, headYawDeg: 5, flightYawDeg: 0, dt,
  });
  const glanced = evaluate(session, grip);
  check("while grabbing, body yaw snaps to headset yaw", near(session.bodyYawDeg, 5, 1e-9), r3(session.bodyYawDeg));
  check("tiny still-hands glance stays inside yaw deadzone", glanced.turnRateDegPerSec === 0, r3(glanced.yawErrorDeg));
  check("tiny glance does not add speed", glanced.speedMps === 0);
  check("tiny glance retargets the steer frame onto the headset", near(session.steerYawDeg, 5, 1e-9), r3(session.steerYawDeg));
}

// --- In-game yaw of the origin does not feed back into the stick ---
{
  const grip0 = dirFromYawPitch(0, 0, 0.55);
  const session = grabAt(grip0);
  // In-game turn yaws the XR origin. Hands and headset are children
  // of that origin, so rig-local grip and head yaw do not change.
  C.stepBroomSession(session, {
    gripping: true, headYawDeg: 0, flightYawDeg: 30, dt,
  });
  const held = evaluate(session, grip0);
  check("in-game yaw does not change headset-relative body yaw", near(session.bodyYawDeg, 0, 1e-6), r3(session.bodyYawDeg));
  check("local grip unchanged after in-game yaw -> no steer", held.turnRateDegPerSec === 0 && near(held.yawErrorDeg, 0, 1e-6), r3(held.yawErrorDeg));
}

// --- Idle body yaw eases toward head, does not snap ---
{
  const session = C.createBroomSession();
  C.stepBroomSession(session, {
    gripping: false, headYawDeg: 0, flightYawDeg: 0, dt: 0,
  });
  C.stepBroomSession(session, {
    gripping: false, headYawDeg: 40, flightYawDeg: 0, dt: 0.05,
  });
  check("idle body yaw does not snap to a 40 deg glance", Math.abs(session.bodyYawDeg) < 20, r3(session.bodyYawDeg));
}

// --- Release coasts ---
{
  const grabGrip = dirFromYawPitch(0, 0, 0.55);
  const session = grabAt(grabGrip);
  const flying = evaluate(session, dirFromYawPitch(25, 15, 0.90), { triggerValue: 1 });
  check("pre-release is flying (sanity)", flying.speedMps > 0 && flying.turnRateDegPerSec !== 0);
  holdRelease(session);
  const released = C.evaluateBroomControl({
    pivot, grip: dirFromYawPitch(25, 15, 0.90), session, triggerValue: 1, gripping: false,
  });
  check("released grip -> coast (all targets 0, no boost)", released.speedMps === 0 && released.turnRateDegPerSec === 0 && released.pitchDeg === 0 && released.dir === null);
  check("release clears the stored neutral", session.hasNeutral === false && session.gripping === false);
  let speed = 14;
  for (let i = 0; i < 72 * 3; i++) {
    const f = 1 - Math.exp(-2.5 * dt);
    speed += (0 - speed) * f;
  }
  check("coast eases toward hover over ~3 s", speed > 0.001 && speed < 0.05, r3(speed));
}

// --- Re-grabbing resets the neutral pose ---
{
  const first = dirFromYawPitch(0, 0, 0.50);
  const second = dirFromYawPitch(20, 10, 0.70);
  const session = grabAt(first);
  const moved = evaluate(session, second);
  check("after moving from first grab, inputs are nonzero", moved.speedMps > 0 && moved.turnRateDegPerSec !== 0 && moved.pitchDeg !== 0);
  holdRelease(session);
  C.stepBroomSession(session, {
    gripping: true, headYawDeg: 0, flightYawDeg: 0, dt,
  });
  const regrab = evaluate(session, second);
  check("re-grab at the new pose -> zero velocity", regrab.speedMps === 0 && regrab.turnRateDegPerSec === 0 && regrab.pitchDeg === 0);
  check("re-grab stores the new reach as neutral", near(session.neutralReachM, 0.70, 1e-9), r3(session.neutralReachM));
}

// --- Broom placement along pivot->grip (visual, independent of grab) ---
{
  const grip = { x: 0.25, y: 1.0, z: -0.55 };
  const { center, dir } = C.broomPlacement(pivot, grip, { x: 0, y: 0, z: -1 });
  const len = Math.hypot(grip.x - pivot.x, grip.y - pivot.y, grip.z - pivot.z);
  check("placement dir is pivot->grip direction", near(dir.x, (grip.x - pivot.x) / len) && near(dir.z, (grip.z - pivot.z) / len));
  const gx = center.x - dir.x * cfg.gripLocalZ;
  const gy = center.y - dir.y * cfg.gripLocalZ;
  const gz = center.z - dir.z * cfg.gripLocalZ;
  check("shaft passes through grip point", near(gx, grip.x) && near(gy, grip.y) && near(gz, grip.z), JSON.stringify({ gx: r3(gx), gy: r3(gy), gz: r3(gz) }));
  const tipAhead = (center.x + dir.x * 0.75 - grip.x) * dir.x + (center.y + dir.y * 0.75 - grip.y) * dir.y + (center.z + dir.z * 0.75 - grip.z) * dir.z;
  check("broom extends forward past grip", tipAhead > 0, r3(tipAhead));
}
{
  let okBristle = true, okBinding = true;
  for (const reach of [0.35, 0.45, 0.6, 0.85]) {
    const grip = { x: 0, y: pivot.y, z: pivot.z - reach };
    const { center, dir } = C.broomPlacement(pivot, grip, { x: 0, y: 0, z: -1 });
    const pivotLocalZ = reach + cfg.gripLocalZ;
    const bristleBehind = center.z - dir.z * 1.39 > pivot.z + 1e-9;
    if (!bristleBehind) okBristle = false;
    if (!(pivotLocalZ < 0.77)) okBinding = false;
  }
  check("bristle end behind pivot across typical reach", okBristle);
  check("pivot stays on wooden shaft (binding behind pivot)", okBinding);
}
{
  const { center, dir } = C.broomPlacement(pivot, null, { x: 0, y: 0, z: -1 });
  check("no grip -> fallback forward direction", near(dir.x, 0) && near(dir.y, 0) && near(dir.z, -1));
  const cross = Math.abs((pivot.x - center.x) * dir.z - (pivot.z - center.z) * dir.x);
  check("no grip -> shaft line passes through pivot", cross < 1e-9, r3(center.x) + "," + r3(center.z));
  const zero = C.broomPlacement(pivot, null, { x: 0, y: 0, z: 0 });
  check("zero fallback -> -Z default", near(zero.dir.z, -1));
}

// --- Rig-local pivot stays under the head while the origin flies ---
{
  const headLocal = { x: 0.02, y: 1.65, z: 0.01 };
  const bodyFwd = { x: 0, y: 0, z: -1 };
  const p0 = C.computePivot(headLocal, bodyFwd, 0);
  const rigPos = { x: 0, y: 0, z: 0 };
  let rigYaw = 0;
  const vel = 14; // m/s, top speed
  const yawRate = 70 * Math.PI / 180; // rad/s, max turn
  const step = 1 / 72;
  let maxLocalErr = 0;
  let maxUnderHead = 0;
  for (let i = 0; i < 72 * 4; i++) {
    rigPos.x += Math.sin(rigYaw) * vel * step;
    rigPos.z -= Math.cos(rigYaw) * vel * step;
    rigPos.y += 2 * step; // climbing
    rigYaw += yawRate * step;
    const pLocal = C.computePivot(headLocal, bodyFwd, 0);
    maxLocalErr = Math.max(
      maxLocalErr,
      Math.hypot(pLocal.x - p0.x, pLocal.y - p0.y, pLocal.z - p0.z),
    );
    const headWorld = C.rigLocalToWorld(headLocal, rigPos, rigYaw);
    const pivotWorld = C.rigLocalToWorld(pLocal, rigPos, rigYaw);
    const pivotBack = C.worldToRigLocal(pivotWorld, rigPos, rigYaw);
    maxUnderHead = Math.max(
      maxUnderHead,
      Math.hypot(pivotBack.x - p0.x, pivotBack.y - p0.y, pivotBack.z - p0.z),
    );
    const horiz = Math.hypot(pivotWorld.x - headWorld.x, pivotWorld.z - headWorld.z);
    if (horiz > 0.08) maxUnderHead = 1;
  }
  check("pivot in rig-local is unchanged across 4 s of 14 m/s + yaw", maxLocalErr < 1e-9, maxLocalErr);
  check("world pivot maps back to the same local hip", maxUnderHead < 1e-9, maxUnderHead);
  const round = C.worldToRigLocal(
    C.rigLocalToWorld({ x: 0.3, y: 1.1, z: -0.4 }, { x: 10, y: 5, z: -8 }, 1.2),
    { x: 10, y: 5, z: -8 }, 1.2,
  );
  check("rig-local ↔ world round-trip", near(round.x, 0.3, 1e-9) && near(round.y, 1.1, 1e-9) && near(round.z, -0.4, 1e-9), JSON.stringify(round));
}

// --- Smoothing is the same at 72 Hz and 90 Hz ---
{
  const tau = 0.12;
  const seconds = 0.5;
  const target = 1;
  const run = (hz) => {
    const s = { x: 0, y: 0, z: 0 };
    const d = 1 / hz;
    const n = Math.round(seconds / d);
    for (let i = 0; i < n; i++) C.smoothVec3Into(s, target, 0, 0, d, tau);
    return s.x;
  };
  const a = run(72);
  const b = run(90);
  check("vec3 exp smoothing matches at 72 and 90 fps", near(a, b, 0.02), `72=${r3(a)} 90=${r3(b)}`);
  const analytic = 1 - Math.exp(-seconds / tau);
  check("72 fps smoothing matches the continuous exp", near(a, analytic, 0.02), r3(a) + " vs " + r3(analytic));

  const runErr = (hz) => {
    const session = C.createBroomSession();
    C.applyErrorSmoothing(session, 0, 0, 0);
    const d = 1 / hz;
    const n = Math.round(seconds / d);
    let last = 0;
    for (let i = 0; i < n; i++) {
      last = C.applyErrorSmoothing(session, 25, 20, d).yaw;
    }
    return last;
  };
  const e72 = runErr(72);
  const e90 = runErr(90);
  const eAnalytic = 25 * (1 - Math.exp(-seconds / cfg.yawInputSmoothTauSec));
  check("yaw error smoothing matches at 72 and 90 fps", near(e72, e90, 0.35), `72=${r3(e72)} 90=${r3(e90)}`);
  check("yaw error smoothing matches continuous exp", near(e72, eAnalytic, 0.4), r3(e72) + " vs " + r3(eAnalytic));
}

// --- One-frame grip dropout does not recapture or spike yaw ---
{
  const grabGrip = dirFromYawPitch(0, 0, 0.55);
  const session = grabAt(grabGrip);
  const flyingGrip = dirFromYawPitch(25, 0, 0.85);
  const flying = evaluate(session, flyingGrip);
  check("dropout setup is turning", flying.turnRateDegPerSec > 0);
  const reachBefore = session.neutralReachM;
  C.stepBroomSession(session, {
    gripping: false, headYawDeg: 0, flightYawDeg: 0, dt,
  });
  check("one-frame dropout keeps the grab", session.gripping === true && session.hasNeutral === true);
  check("one-frame dropout does not recapture neutral", near(session.neutralReachM, reachBefore, 1e-12));
  const jumped = dirFromYawPitch(80, 0, 0.85);
  const after = evaluate(session, jumped, { dt });
  check("one-frame grip jump does not spike yaw to saturation", Math.abs(after.turnRateDegPerSec) < cfg.maxTurnDegPerSec, r3(after.turnRateDegPerSec));
  check("one-frame grip jump does not snap yaw error to the jump", Math.abs(after.yawErrorDeg) < Math.abs(C.wrapDeg(80)) - 1, r3(after.yawErrorDeg));
  // Held last-good local grip (One Euro hold).
  const euro = C.createOneEuro3();
  const lost = { v: 0 };
  const a = C.stepGripLocalHold(euro, { x: 0.2, y: 1, z: -0.5 }, dt, lost);
  const held = C.stepGripLocalHold(euro, null, dt, lost);
  check("One Euro hold returns last local grip on a hole", held && near(held.x, a.x) && near(held.z, a.z));
  const jumpedGrip = { x: 0.2 + 0.6, y: 1, z: -0.5 };
  const filtered = C.stepGripLocalHold(euro, jumpedGrip, dt, lost);
  const jumpDist = Math.hypot(filtered.x - a.x, filtered.y - a.y, filtered.z - a.z);
  check("One Euro does not teleport a 60 cm grip jump in one frame", jumpDist < 0.35, r3(jumpDist));
}

// --- Grip hand mask: second hand joining cannot jump to the midpoint ---
{
  const L = { x: -0.4, y: 1, z: -0.3 }, R = { x: 0.4, y: 1, z: -0.3 };
  const mask = C.gripMaskFromFlags(true, false);
  check("grip mask from left-only is bit 0", mask === 1);
  const locked = C.applyGripHandMask(true, true, mask);
  check("mask ignores a late right hand", locked.left === true && locked.right === false);
  const mid = C.gripPointFromHands(L, R, locked.left, locked.right);
  check("masked both-hands still uses the original wrist", near(mid.x, -0.4));
}

// --- Physical walking: crotch pivot stays under the head ---
{
  const bodyFwd = { x: 0, y: 0, z: -1 };
  const atOrigin = C.computePivot({ x: 0, y: 1.65, z: 0 }, bodyFwd, 0);
  const walked = C.computePivot({ x: 1.2, y: 1.65, z: -0.8 }, bodyFwd, 0);
  check("walked pivot follows head X", near(walked.x, 1.2) && !near(walked.x, atOrigin.x), r3(walked.x));
  check("walked pivot follows head Z (plus back-offset)", near(walked.z, -0.8 + 0.06), r3(walked.z));
  check("walked pivot stays at crotch height", near(walked.y, atOrigin.y), r3(walked.y));
}

// --- Physical walking + in-game turn: yaw around the HEAD, not origin ---
{
  const headLocal = { x: 1.5, y: 1.65, z: -0.6 };
  const rigPos = { x: 10, y: 4, z: -3 };
  const rigYaw = 0.3;
  const head0 = C.rigLocalToWorld(headLocal, rigPos, rigYaw);
  const naivePos = { x: 10, y: 4, z: -3 };
  const naiveYaw = rigYaw + Math.PI / 2;
  const naiveHead = C.rigLocalToWorld(headLocal, naivePos, naiveYaw);
  const swung = Math.hypot(naiveHead.x - head0.x, naiveHead.z - head0.z);
  check("yawing the origin without compensation swings a walked-away head", swung > 1.0, r3(swung));

  const outPos = { x: 0, y: 0, z: 0 };
  const newYaw = C.yawRigAroundHead(rigPos, rigYaw, headLocal, Math.PI / 2, outPos);
  const head1 = C.rigLocalToWorld(headLocal, outPos, newYaw);
  check("yaw around head keeps head world XZ still (90 deg)", near(head1.x, head0.x, 1e-9) && near(head1.z, head0.z, 1e-9), JSON.stringify({ x: r3(head1.x), z: r3(head1.z) }));
  check("yaw around head does not change origin Y", near(outPos.y, rigPos.y), r3(outPos.y));
  const out180 = { x: 0, y: 0, z: 0 };
  const yaw180 = C.yawRigAroundHead(rigPos, rigYaw, headLocal, Math.PI, out180);
  const head180 = C.rigLocalToWorld(headLocal, out180, yaw180);
  check("yaw around head keeps head world XZ still (180 deg)", near(head180.x, head0.x, 1e-9) && near(head180.z, head0.z, 1e-9));
  const pivotLocal = C.computePivot(headLocal, { x: 0, y: 0, z: -1 }, 0);
  const pivotWorld0 = C.rigLocalToWorld(pivotLocal, rigPos, rigYaw);
  const pivotWorld1 = C.rigLocalToWorld(pivotLocal, outPos, newYaw);
  const under = Math.hypot(pivotWorld1.x - head1.x, pivotWorld1.z - head1.z);
  const under0 = Math.hypot(pivotWorld0.x - head0.x, pivotWorld0.z - head0.z);
  check("after yaw-around-head, pivot stays under the head", near(under, under0, 1e-9), r3(under));
}

// --- Physical turning: fly forward relative to the user, never backwards ---
{
  check("flight heading at identity is 0 (rig -Z)", near(C.flightHeadingDeg(0, 0), 0));
  check("physical 180 in the room -> heading 180/-180", Math.abs(Math.abs(C.flightHeadingDeg(0, 180)) - 180) < 1e-9, r3(C.flightHeadingDeg(0, 180)));
  check("physical 90 in the room -> heading +90", near(C.flightHeadingDeg(0, 90), 90));
  const fwd0 = C.yawRightToForward(C.flightHeadingDeg(0, 0));
  const fwd180 = C.yawRightToForward(C.flightHeadingDeg(0, 180));
  const fwd90 = C.yawRightToForward(C.flightHeadingDeg(0, 90));
  check("facing 0 flies along -Z", near(fwd0.x, 0) && near(fwd0.z, -1));
  check("facing 180 flies along +Z (not backwards along -Z)", near(fwd180.x, 0, 1e-9) && fwd180.z > 0.99, JSON.stringify(fwd180));
  check("facing 90 flies along +X", near(fwd90.x, 1, 1e-9) && near(fwd90.z, 0, 1e-9), JSON.stringify(fwd90));
  check("facing 180 is opposite of facing 0", near(fwd180.x, -fwd0.x, 1e-9) && near(fwd180.z, -fwd0.z, 1e-9));
}

function physicalFrontGrip(headYawDeg, reach) {
  const fwd = C.yawRightToForward(headYawDeg);
  const head = { x: 0, y: 1.65, z: 0 };
  const p = C.computePivot(head, fwd, 0);
  return {
    pivot: p,
    grip: { x: p.x + fwd.x * reach, y: p.y, z: p.z + fwd.z * reach },
    fwd,
  };
}

{
  // Grab while already facing 180° in the room, then push farther.
  const grabPose = physicalFrontGrip(180, 0.55);
  const session = C.createBroomSession();
  C.stepBroomSession(session, {
    gripping: true, headYawDeg: 180, flightYawDeg: 0, dt,
  });
  C.evaluateBroomControl({
    pivot: grabPose.pivot, grip: grabPose.grip, session, triggerValue: 0, gripping: true,
  });
  check("grab facing 180: body yaw is headset 180/-180", Math.abs(Math.abs(session.bodyYawDeg) - 180) < 1e-6, r3(session.bodyYawDeg));
  const still = C.evaluateBroomControl({
    pivot: grabPose.pivot, grip: grabPose.grip, session, triggerValue: 0, gripping: true,
  });
  check("grab facing 180: still hands -> 0 speed/turn/pitch", still.speedMps === 0 && still.turnRateDegPerSec === 0 && still.pitchDeg === 0);
  const pushed = physicalFrontGrip(180, 0.55 + 0.30);
  const flying = C.evaluateBroomControl({
    pivot: pushed.pivot, grip: pushed.grip, session, triggerValue: 0, gripping: true,
  });
  check("grab facing 180: extra forward reach -> top speed", flying.speedMps === 14, r3(flying.speedMps));
  check("grab facing 180: extra reach does not invert into a turn", flying.turnRateDegPerSec === 0, r3(flying.yawErrorDeg));
  const heading = C.flightHeadingDeg(0, session.bodyYawDeg);
  const flightFwd = C.yawRightToForward(heading);
  check("grab facing 180: flight is along +Z (user facing), never -Z", flightFwd.z > 0.99 && Math.abs(flightFwd.x) < 1e-6, JSON.stringify(flightFwd));
  check("speed is strictly >= 0 after a 180 physical turn", flying.speedMps >= 0);
}

{
  // Grab facing 0, then physically turn 90° WITH the hands (whole-body).
  const grabPose = physicalFrontGrip(0, 0.55);
  const session = C.createBroomSession();
  C.stepBroomSession(session, {
    gripping: true, headYawDeg: 0, flightYawDeg: 0, dt,
  });
  C.evaluateBroomControl({
    pivot: grabPose.pivot, grip: grabPose.grip, session, triggerValue: 0, gripping: true,
  });
  const turned = physicalFrontGrip(90, 0.55 + 0.30);
  C.stepBroomSession(session, {
    gripping: true, headYawDeg: 90, flightYawDeg: 0, dt,
  });
  const flying = C.evaluateBroomControl({
    pivot: turned.pivot, grip: turned.grip, session, triggerValue: 0, gripping: true,
  });
  check("physical 90 turn with hands: body follows headset", near(session.bodyYawDeg, 90, 1e-6), r3(session.bodyYawDeg));
  check("physical 90 turn with hands: no inverted steer", flying.turnRateDegPerSec === 0, r3(flying.yawErrorDeg));
  check("physical 90 turn with hands: extra reach still speeds up", flying.speedMps === 14, r3(flying.speedMps));
  const flightFwd = C.yawRightToForward(C.flightHeadingDeg(0, session.bodyYawDeg));
  check("physical 90 turn: flies along +X (new facing), not -Z", near(flightFwd.x, 1, 1e-9) && near(flightFwd.z, 0, 1e-9), JSON.stringify(flightFwd));
}

{
  // Grab facing 0, then physically turn 180° WITH the hands.
  const grabPose = physicalFrontGrip(0, 0.50);
  const session = C.createBroomSession();
  C.stepBroomSession(session, {
    gripping: true, headYawDeg: 0, flightYawDeg: 0, dt,
  });
  C.evaluateBroomControl({
    pivot: grabPose.pivot, grip: grabPose.grip, session, triggerValue: 0, gripping: true,
  });
  const turned = physicalFrontGrip(180, 0.50 + 0.30);
  C.stepBroomSession(session, {
    gripping: true, headYawDeg: 180, flightYawDeg: 0, dt,
  });
  const flying = C.evaluateBroomControl({
    pivot: turned.pivot, grip: turned.grip, session, triggerValue: 0, gripping: true,
  });
  check("physical 180 turn with hands: no inverted steer", flying.turnRateDegPerSec === 0, r3(flying.yawErrorDeg));
  check("physical 180 turn with hands: still forward speed", flying.speedMps === 14 && flying.speedMps >= 0, r3(flying.speedMps));
  const flightFwd = C.yawRightToForward(C.flightHeadingDeg(0, session.bodyYawDeg));
  check("physical 180 turn: flies along +Z, never original -Z", flightFwd.z > 0.99, JSON.stringify(flightFwd));
}

// --- Forward-only: extra reach behind the torso is hover ---
{
  const grabGrip = dirFromYawPitch(0, 0, 0.55);
  const session = grabAt(grabGrip);
  const behind = dirFromYawPitch(180, 0, 0.85);
  const back = evaluate(session, behind, { triggerValue: 1 });
  check("broom swung behind torso -> 0 speed (no reverse, no trigger)", back.speedMps === 0, r3(back.speedMps));
  check("speedFromExtraReach itself never goes negative", C.speedFromExtraReach(-10, 1) >= 0 && C.speedFromExtraReach(0, -5) >= 0);
}

// --- Look-into-turn must not cancel a held left/right broom ---
{
  const grabGrip = dirFromYawPitch(0, 0, 0.55);
  const session = grabAt(grabGrip);
  C.stepBroomSession(session, {
    gripping: true, headYawDeg: -12, flightYawDeg: 0, dt,
  });
  const left = evaluate(session, dirFromYawPitch(-25, 0, 0.55));
  check("look into a left steer does not cancel left turn", left.turnRateDegPerSec < -40, r3(left.turnRateDegPerSec));
  check("steer frame stays at grab yaw while broom is left of gaze", near(session.steerYawDeg, 0, 1e-6), r3(session.steerYawDeg));
  check("body yaw still snaps to the headset (flight frame)", near(session.bodyYawDeg, -12, 1e-6), r3(session.bodyYawDeg));
}
{
  const grabGrip = dirFromYawPitch(0, 0, 0.55);
  const session = grabAt(grabGrip);
  C.stepBroomSession(session, {
    gripping: true, headYawDeg: 12, flightYawDeg: 0, dt,
  });
  const right = evaluate(session, dirFromYawPitch(25, 0, 0.55));
  check("look into a right steer does not cancel right turn", right.turnRateDegPerSec > 40, r3(right.turnRateDegPerSec));
  check("steer frame stays at grab yaw while broom is right of gaze", near(session.steerYawDeg, 0, 1e-6), r3(session.steerYawDeg));
}

// --- Holding left/right with zero head rotation continuously yaws ---
{
  check("inGameYawDeltaRad: left turn rate increases three.js Y (CCW)", C.inGameYawDeltaRad(-90, 1) > 0);
  check("inGameYawDeltaRad: right turn rate decreases three.js Y", C.inGameYawDeltaRad(90, 1) < 0);
  check("turn radius shrinks as |rate| grows", C.turnRadiusM(14, 120) < C.turnRadiusM(14, 40));
  check("turn radius is infinite at zero rate", !isFinite(C.turnRadiusM(14, 0)));
}

function integrateHeldYaw(yawOffsetDeg, seconds, extraReachM = 0) {
  const grabGrip = dirFromYawPitch(0, 0, 0.55);
  const session = grabAt(grabGrip);
  const grip = dirFromYawPitch(yawOffsetDeg, 0, 0.55 + extraReachM);
  const headLocal = { x: 0.2, y: 1.65, z: -0.15 };
  const rigPos = { x: 4, y: 2, z: -3 };
  let rigYaw = 0.1;
  const head0 = C.rigLocalToWorld(headLocal, rigPos, rigYaw);
  const step = 1 / 72;
  const n = Math.round(seconds / step);
  let heading = C.flightHeadingDeg((-rigYaw * 180) / Math.PI, 0);
  let lastRate = 0;
  let signFlips = 0;
  let prevSign = 0;
  for (let i = 0; i < n; i++) {
    C.stepBroomSession(session, {
      gripping: true, headYawDeg: 0, flightYawDeg: 0, dt: step,
    });
    const ctl = C.evaluateBroomControl({
      pivot, grip, session, triggerValue: 0, gripping: true, dt: step,
    });
    lastRate = ctl.turnRateDegPerSec;
    const sign = Math.sign(lastRate) || prevSign;
    if (prevSign && sign && sign !== prevSign) signFlips++;
    prevSign = sign;
    const dYaw = C.inGameYawDeltaRad(ctl.turnRateDegPerSec, step);
    const out = { x: 0, y: 0, z: 0 };
    rigYaw = C.yawRigAroundHead(rigPos, rigYaw, headLocal, dYaw, out);
    rigPos.x = out.x; rigPos.y = out.y; rigPos.z = out.z;
    heading = C.wrapDeg(heading + ctl.turnRateDegPerSec * step);
  }
  const head1 = C.rigLocalToWorld(headLocal, rigPos, rigYaw);
  return {
    heading, lastRate, signFlips, rigYaw, extraReachM,
    headDrift: Math.hypot(head1.x - head0.x, head1.z - head0.z),
    radius: C.turnRadiusM(14, lastRate),
  };
}

{
  const left = integrateHeldYaw(-22, 2.0);
  check("hold left, head still: turn rate stays left the whole time", left.lastRate < -40 && left.signFlips === 0, r3(left.lastRate) + " flips=" + left.signFlips);
  check("hold left, head still: yawRight heading rotates left (negative)", left.heading < -60, r3(left.heading));
  check("hold left, head still: three.js Y increases (CCW / left)", left.rigYaw > 0.1 + 0.5, r3(left.rigYaw));
  check("hold left, head still: yaw around head keeps head XZ still", left.headDrift < 1e-6, r3(left.headDrift));
}
{
  const right = integrateHeldYaw(22, 2.0);
  check("hold right, head still: turn rate stays right the whole time", right.lastRate > 40 && right.signFlips === 0, r3(right.lastRate) + " flips=" + right.signFlips);
  check("hold right, head still: yawRight heading rotates right (positive)", right.heading > 60, r3(right.heading));
  check("hold right, head still: three.js Y decreases (CW / right)", right.rigYaw < 0.1 - 0.5, r3(right.rigYaw));
  check("hold right, head still: yaw around head keeps head XZ still", right.headDrift < 1e-6, r3(right.headDrift));
}
{
  const mild = integrateHeldYaw(-14, 0.5, 0.30);
  const hard = integrateHeldYaw(-30, 0.5, 0.30);
  check("larger left deflection -> faster left turn", hard.lastRate < mild.lastRate && mild.lastRate < 0, `mild=${r3(mild.lastRate)} hard=${r3(hard.lastRate)}`);
  check("larger left deflection -> tighter circle (smaller radius)", hard.radius < mild.radius && isFinite(hard.radius) && isFinite(mild.radius), `mildR=${r3(mild.radius)} hardR=${r3(hard.radius)}`);
}
{
  const mild = integrateHeldYaw(14, 0.5, 0.30);
  const hard = integrateHeldYaw(30, 0.5, 0.30);
  check("larger right deflection -> faster right turn", hard.lastRate > mild.lastRate && mild.lastRate > 0, `mild=${r3(mild.lastRate)} hard=${r3(hard.lastRate)}`);
  check("larger right deflection -> tighter circle (smaller radius)", hard.radius < mild.radius, `mildR=${r3(mild.radius)} hardR=${r3(hard.radius)}`);
}

// Path actually curves: hold left at speed, heading change matches an arc.
{
  const grabGrip = dirFromYawPitch(0, 0, 0.55);
  const session = grabAt(grabGrip);
  const grip = dirFromYawPitch(-28, 0, 0.55 + 0.30);
  const step = 1 / 72;
  const seconds = 3;
  const n = Math.round(seconds / step);
  let heading = 0;
  let turned = 0;
  const pos = { x: 0, y: 0, z: 0 };
  let rate = 0;
  let speed = 0;
  for (let i = 0; i < n; i++) {
    C.stepBroomSession(session, {
      gripping: true, headYawDeg: 0, flightYawDeg: 0, dt: step,
    });
    const ctl = C.evaluateBroomControl({
      pivot, grip, session, triggerValue: 0, gripping: true, dt: step,
    });
    rate = ctl.turnRateDegPerSec;
    speed = ctl.speedMps;
    turned += rate * step;
    heading = C.wrapDeg(heading + rate * step);
    const fwd = C.yawRightToForward(heading);
    pos.x += fwd.x * speed * step;
    pos.z += fwd.z * speed * step;
  }
  check("held left + forward speed is flying", speed > 10, r3(speed));
  check("held left + forward speed rotates ~a half-turn in 3 s", turned < -90, r3(turned));
  const dist = Math.hypot(pos.x, pos.z);
  const expectedR = C.turnRadiusM(speed, rate);
  // A 3 s arc at this rate is well past 90°, so chord < 2R and not a straight line.
  check("held left + forward speed leaves a curved path, not a straight line", dist > expectedR * 0.4 && dist < expectedR * 2.2, `dist=${r3(dist)} R=${r3(expectedR)} heading=${r3(heading)}`);
}

// --- Broom look-at: Object3D +Z at target, so target is centre − dir
// for the tip (local -Z) to lead along pivot→grip ---
{
  const grip = { x: 0, y: 1.0, z: -0.55 };
  const { center, dir } = C.broomPlacement(pivot, grip, { x: 0, y: 0, z: -1 });
  const target = C.broomTipLookAt(center, dir);
  const toTarget = { x: target.x - center.x, y: target.y - center.y, z: target.z - center.z };
  const dot = toTarget.x * dir.x + toTarget.y * dir.y + toTarget.z * dir.z;
  check("look-at target is along -dir (Object3D +Z aims backward)", dot < -0.99, r3(dot));
  const inverted = { x: center.x + dir.x, y: center.y + dir.y, z: center.z + dir.z };
  const invDot = (inverted.x - center.x) * dir.x + (inverted.y - center.y) * dir.y + (inverted.z - center.z) * dir.z;
  check("centre+dir look-at would aim bristles forward (the +Z bug)", invDot > 0.99);

  // Direct Three.js proof: dummy is a plain Object3D (not Camera).
  const dummy = new Object3D();
  dummy.position.set(center.x, center.y, center.z);
  dummy.up.set(0, 1, 0);
  dummy.lookAt(target.x, target.y, target.z);
  const tip = new Vector3(0, 0, -1).applyQuaternion(dummy.quaternion);
  const bristles = new Vector3(0, 0, 1).applyQuaternion(dummy.quaternion);
  check("Object3D.lookAt + broomTipLookAt sends local -Z (tip) along +dir",
    near(tip.x, dir.x, 1e-6) && near(tip.y, dir.y, 1e-6) && near(tip.z, dir.z, 1e-6),
    JSON.stringify({ tip: { x: r3(tip.x), y: r3(tip.y), z: r3(tip.z) }, dir: { x: r3(dir.x), y: r3(dir.y), z: r3(dir.z) } }));
  check("bristles (+Z) point opposite dir (behind the rider)",
    near(bristles.x, -dir.x, 1e-6) && near(bristles.z, -dir.z, 1e-6));

  dummy.position.set(0, 0, 0);
  dummy.lookAt(0, 0, -1);
  const plusZ = new Vector3(0, 0, 1).applyQuaternion(dummy.quaternion);
  check("plain Object3D.lookAt aims local +Z at the target (not -Z)",
    near(plusZ.x, 0, 1e-6) && near(plusZ.z, -1, 1e-6),
    JSON.stringify({ x: r3(plusZ.x), z: r3(plusZ.z) }));
}

// --- Round 6: modest downward hand motion must dive on Quest 2 ---
// Typical grab: hip pivot, fist at stomach/chest (~35 cm above hip).
// Lowering 8 cm stays well above the waist/hips and inside tracking
// FOV. The old elevation-angle + 8° + climbRate 5° deadzones ate
// that motion (Δelev ≈ 7° from a +48° grab).
{
  const chestGrab = { x: 0, y: pivot.y + 0.35, z: pivot.z - 0.32 };
  const session = grabAt(chestGrab);
  const still = evaluate(session, chestGrab);
  check("chest grab at rest -> pitch 0", still.pitchDeg === 0, r3(still.pitchDeg));

  const down8 = { x: chestGrab.x, y: chestGrab.y - 0.08, z: chestGrab.z };
  const dive = evaluate(session, down8);
  check("8 cm down from chest grab (still above hips) -> dive pitch", dive.pitchDeg < -15, r3(dive.pitchDeg));
  const vyHover = C.verticalSpeedFromPitch(dive.pitchDeg, 0);
  const vyMod = C.verticalSpeedFromPitch(dive.pitchDeg, 8);
  check("8 cm down at hover -> clear vy < 0 (hover floor)", vyHover < -1.5, r3(vyHover));
  check("8 cm down at moderate speed -> clear vy < 0", vyMod < -2.0, r3(vyMod));
  const vel = C.broomFlightVelocity({ x: 0, y: 0, z: -1 }, dive.pitchDeg, 8);
  check("broomFlightVelocity 8 cm down -> vy < 0, forward speed kept", vel.y < -2.0 && near(vel.z, -8, 1e-9) && vel.x === 0, JSON.stringify({ x: r3(vel.x), y: r3(vel.y), z: r3(vel.z) }));

  const up8 = { x: chestGrab.x, y: chestGrab.y + 0.08, z: chestGrab.z };
  const climb = evaluate(session, up8);
  check("8 cm up from chest grab -> climb pitch", climb.pitchDeg > 15, r3(climb.pitchDeg));
  const vyUp = C.verticalSpeedFromPitch(climb.pitchDeg, 8);
  const vyDown = C.verticalSpeedFromPitch(dive.pitchDeg, 8);
  check("8 cm climb vs dive are symmetric |vy|", near(vyUp, -vyDown, 1e-6), `up=${r3(vyUp)} down=${r3(vyDown)}`);
  check("8 cm down stays above the hip pivot", down8.y > pivot.y + 0.20, r3(down8.y - pivot.y));
}

{
  // Old elevation path: 8 cm down from this grab is only ~7° of
  // elevation — inside the previous 8° deadzone, so vy was 0.
  const chestGrab = { x: 0, y: pivot.y + 0.35, z: pivot.z - 0.32 };
  const down8 = { x: chestGrab.x, y: chestGrab.y - 0.08, z: chestGrab.z };
  const elevGrab = C.elevationDeg({ x: chestGrab.x - pivot.x, y: chestGrab.y - pivot.y, z: chestGrab.z - pivot.z });
  const elevDown = C.elevationDeg({ x: down8.x - pivot.x, y: down8.y - pivot.y, z: down8.z - pivot.z });
  const elevDelta = C.wrapDeg(elevDown - elevGrab);
  check("regression: 8 cm down from chest grab is < 8° of elevation (old deadzone)", Math.abs(elevDelta) < 8, r3(elevDelta));
}

{
  // Push forward to fly fast, then tip the hand down: dive, not
  // a pitch cancellation from extra reach changing asin(y/len).
  const grabGrip = { x: 0, y: pivot.y + 0.35, z: pivot.z - 0.32 };
  const session = grabAt(grabGrip);
  const pushed = { x: grabGrip.x, y: grabGrip.y, z: grabGrip.z - 0.45 };
  const fast = evaluate(session, pushed);
  check("push forward, same height -> speed up, level pitch", fast.speedMps === 14 && fast.pitchDeg === 0, `spd=${r3(fast.speedMps)} pitch=${r3(fast.pitchDeg)}`);
  const pushedDown = { x: grabGrip.x, y: grabGrip.y - 0.08, z: grabGrip.z - 0.45 };
  const fastDive = evaluate(session, pushedDown);
  check("push forward + 8 cm down -> top speed AND dive", fastDive.speedMps === 14 && fastDive.pitchDeg < -15, `spd=${r3(fastDive.speedMps)} pitch=${r3(fastDive.pitchDeg)}`);
  const vy = C.verticalSpeedFromPitch(fastDive.pitchDeg, fastDive.speedMps);
  check("push forward + 8 cm down -> vy < 0 at full speed", vy < -4.0, r3(vy));
  const pushedUp = { x: grabGrip.x, y: grabGrip.y + 0.08, z: grabGrip.z - 0.45 };
  const fastClimb = evaluate(session, pushedUp);
  check("push forward + 8 cm up -> top speed AND climb", fastClimb.speedMps === 14 && fastClimb.pitchDeg > 15, `spd=${r3(fastClimb.speedMps)} pitch=${r3(fastClimb.pitchDeg)}`);
  const vyC = C.verticalSpeedFromPitch(fastClimb.pitchDeg, fastClimb.speedMps);
  check("forward+climb vs forward+dive |vy| match", near(vyC, -vy, 1e-6), `climb=${r3(vyC)} dive=${r3(vy)}`);
}

{
  check("pitchFromDeltaY 0 / inside deadzone is 0", C.pitchFromDeltaY(0) === 0 && C.pitchFromDeltaY(0.03) === 0 && C.pitchFromDeltaY(-0.03) === 0);
  check("pitchFromDeltaY saturates at ±10 cm", C.pitchFromDeltaY(0.10) === 35 && C.pitchFromDeltaY(-0.10) === -35);
  const mid = C.pitchFromDeltaY(0.065);
  const t = (0.065 - 0.03) / (0.10 - 0.03);
  check("pitchFromDeltaY is linear after the metre deadzone", near(mid, 35 * t, 1e-9), r3(mid));
  check("verticalSpeedFromPitch(0) is 0 even with hover floor", C.verticalSpeedFromPitch(0, 0) === 0 && C.verticalSpeedFromPitch(0, 14) === 0);
  const hoverDive = C.verticalSpeedFromPitch(-35, 0);
  const fullDive = C.verticalSpeedFromPitch(-35, 14);
  check("full dive at hover is a fast ~11 m/s, not tan(35°)*5", near(hoverDive, -cfg.diveHoverSpeedMps, 1e-9) && hoverDive <= -8, r3(hoverDive));
  check("full dive at 14 m/s scales up toward 14 m/s", fullDive < hoverDive && near(fullDive, -cfg.diveFullSpeedMps, 1e-9), r3(fullDive));
  const oldCrawl = -5 * Math.tan(35 * Math.PI / 180);
  check("new hover dive is several times the old 3.5 m/s crawl", hoverDive < oldCrawl * 2, `new=${r3(hoverDive)} old=${r3(oldCrawl)}`);
}

// --- Round 7: controller pitch, locked grip Y, genuinely fast dive ---
{
  check("pitchFromCtrlOffset 0 / inside 8° deadzone is 0", C.pitchFromCtrlOffset(0) === 0 && C.pitchFromCtrlOffset(8) === 0 && C.pitchFromCtrlOffset(-8) === 0);
  check("pitchFromCtrlOffset saturates at ±38° to ±35 command", C.pitchFromCtrlOffset(38) === 35 && C.pitchFromCtrlOffset(-38) === -35);
  check("pitchFromCtrlOffset 90° down still saturates", C.pitchFromCtrlOffset(-90) === -35);
  const mid = C.pitchFromCtrlOffset(-20);
  const t = (20 - 8) / (38 - 8);
  check("pitchFromCtrlOffset 20° down is a real command", near(mid, -35 * t, 1e-9) && mid < -10, r3(mid));
  check("dominantPitchDeg same-sign takes larger |mag|", C.dominantPitchDeg(-10, -35) === -35 && C.dominantPitchDeg(12, 4) === 12);
  check("dominantPitchDeg opposite-sign still takes larger |mag|", C.dominantPitchDeg(-35, 5) === -35 && C.dominantPitchDeg(20, -8) === 20);
}

{
  // Pitching the controller toward the floor with ZERO hand ΔY.
  const grabGrip = { x: 0, y: pivot.y + 0.35, z: pivot.z - 0.32 };
  const session = grabAt(grabGrip, { ctrlPitchDeg: 0 });
  const still = evaluate(session, grabGrip, { ctrlPitchDeg: 0 });
  check("controller at grab tilt, still hands -> pitch 0", still.pitchDeg === 0, r3(still.pitchDeg));
  const fullTilt = evaluate(session, grabGrip, { ctrlPitchDeg: -38 });
  check("controller nose at floor, zero ΔY -> full dive command", fullTilt.pitchDeg === -35, r3(fullTilt.pitchDeg));
  const vyHover = C.verticalSpeedFromPitch(fullTilt.pitchDeg, 0);
  check("full controller tilt at hover -> vy <= -8 m/s", vyHover <= -8, r3(vyHover));
  const vy0 = C.broomFlightVelocity({ x: 0, y: 0, z: -1 }, fullTilt.pitchDeg, 0);
  check("broomFlightVelocity full tilt at speed 0 still dives fast", vy0.y <= -8 && vy0.x === 0 && vy0.z === 0, r3(vy0.y));
  const modest = evaluate(session, grabGrip, { ctrlPitchDeg: -20 });
  const vyModest = C.verticalSpeedFromPitch(modest.pitchDeg, 0);
  check("controller pitched 20° down at hover -> brisk ~4–6 m/s", vyModest <= -4 && vyModest >= -7, r3(vyModest));
}

{
  // Lowering the hand 6 cm while hovering — used to be ~-1.3 m/s.
  const grabGrip = { x: 0, y: pivot.y + 0.35, z: pivot.z - 0.32 };
  const session = grabAt(grabGrip);
  const down6 = { x: grabGrip.x, y: grabGrip.y - 0.06, z: grabGrip.z };
  const dive = evaluate(session, down6);
  const vy = C.verticalSpeedFromPitch(dive.pitchDeg, 0);
  const oldSnail = -5 * Math.tan(15 * Math.PI / 180); // ~-1.34
  check("6 cm hand drop while hovering -> dive pitch", dive.pitchDeg < -10, r3(dive.pitchDeg));
  check("6 cm hand drop at hover -> brisk descent, not the old -1.3 m/s", vy <= -4 && vy < oldSnail * 2, `vy=${r3(vy)} old=${r3(oldSnail)}`);
}

{
  // Looking/leaning down drops head.y 10 cm → pivot.y ~5 cm.
  // Old pitch used (grip.y − live pivot.y) − (grip0.y − pivot0.y),
  // so a 8 cm hand drop became 3 cm (deadzone) and vy went to 0.
  const head0 = { x: 0, y: 1.65, z: 0 };
  const fwd = { x: 0, y: 0, z: -1 };
  const pivot0 = C.computePivot(head0, fwd, 0);
  const grip0 = { x: 0, y: pivot0.y + 0.35, z: pivot0.z - 0.32 };
  const session = C.createBroomSession();
  C.stepBroomSession(session, { gripping: true, headYawDeg: 0, flightYawDeg: 0, dt });
  C.evaluateBroomControl({
    pivot: pivot0, grip: grip0, session, triggerValue: 0, gripping: true,
  });
  check("lean-test grab stores rig-local grip Y, not pivot-relative", near(session.neutralGripY, grip0.y, 1e-9), r3(session.neutralGripY));

  const down8 = { x: grip0.x, y: grip0.y - 0.08, z: grip0.z };
  const noLean = C.evaluateBroomControl({
    pivot: pivot0, grip: down8, session, triggerValue: 0, gripping: true,
  });
  const head1 = { x: 0, y: 1.55, z: 0 };
  const pivot1 = C.computePivot(head1, fwd, 0);
  check("looking down 10 cm drops pivot.y by ~5 cm", near(pivot0.y - pivot1.y, 0.05, 1e-6), r3(pivot0.y - pivot1.y));
  const stillLean = C.evaluateBroomControl({
    pivot: pivot1, grip: grip0, session, triggerValue: 0, gripping: true,
  });
  check("looking down with still hands does not start a dive", stillLean.pitchDeg === 0, r3(stillLean.pitchDeg));
  const leaned = C.evaluateBroomControl({
    pivot: pivot1, grip: down8, session, triggerValue: 0, gripping: true,
  });
  check("looking down 10 cm does not cancel or reduce the 8 cm dive", near(leaned.pitchDeg, noLean.pitchDeg, 1e-6) && leaned.pitchDeg < -15, `lean=${r3(leaned.pitchDeg)} nolean=${r3(noLean.pitchDeg)}`);
  const vyLean = C.verticalSpeedFromPitch(leaned.pitchDeg, 0);
  const vyNo = C.verticalSpeedFromPitch(noLean.pitchDeg, 0);
  check("leaning-down dive |vy| matches the no-lean dive", near(vyLean, vyNo, 1e-6) && vyLean <= -4, `vy=${r3(vyLean)}`);
}

{
  // Hand drop and controller tilt: either alone can full-dive;
  // a level wrist with a dropped hand still dives.
  const grabGrip = { x: 0, y: pivot.y + 0.35, z: pivot.z - 0.32 };
  const session = grabAt(grabGrip, { ctrlPitchDeg: 0 });
  const down10 = { x: grabGrip.x, y: grabGrip.y - 0.10, z: grabGrip.z };
  const handOnly = evaluate(session, down10, { ctrlPitchDeg: 0 });
  check("10 cm hand drop, wrist level -> full dive", handOnly.pitchDeg === -35, r3(handOnly.pitchDeg));
  const tiltOnly = evaluate(session, grabGrip, { ctrlPitchDeg: -38 });
  check("full handle tilt, hand unmoved -> full dive", tiltOnly.pitchDeg === -35, r3(tiltOnly.pitchDeg));
  const both = evaluate(session, down10, { ctrlPitchDeg: -38 });
  check("hand drop + handle tilt still full dive (dominant, not cancelled)", both.pitchDeg === -35, r3(both.pitchDeg));
}

// --- VR bidirectional loop curve (pre-quaternion rig-yaw-only flight) ---
{
  check("loop curve config deadzone 8°, max rate 24°/s", cfg.loopCurvePitchDeadzoneDeg === 8 && cfg.loopCurveMaxRateDegPerSec === 24);
  let curve = 0;
  const dt = 1 / 72;
  curve = C.stepPitchCurveDeg(curve, 5, 10, true, dt, cfg);
  check("level pitch +5° (inside deadzone) does not integrate curve", curve === 0, r3(curve));
  curve = C.stepPitchCurveDeg(curve, -5, 10, true, dt, cfg);
  check("level pitch -5° (inside deadzone) does not integrate curve", curve === 0, r3(curve));
  curve = C.stepPitchCurveDeg(curve, -25, 10, true, dt, cfg);
  const pitchDown = -25;
  const signedFracDown = -1 * ((Math.abs(pitchDown) - 8) / (cfg.pitchSaturateDeg - 8));
  const expectedDown = 24 * signedFracDown * (10 / cfg.maxSpeedMps) * dt;
  check("diving pitch <-8° integrates negative curve", curve < 0 && near(curve, expectedDown, 1e-6), r3(curve));
  const velLevel = C.broomFlightVelocity({ x: 0, y: 0, z: -1 }, 0, 10, cfg, undefined, 0);
  check("curve 0 at neutral pitch uses legacy horiz flight", near(velLevel.z, -10, 1e-9) && velLevel.y === 0, JSON.stringify({ y: r3(velLevel.y), z: r3(velLevel.z) }));
}
{
  let curve = 0;
  const dt = 1 / 72;
  const pitchUp = 35;
  const spd = 14;
  curve = C.stepPitchCurveDeg(curve, pitchUp, spd, true, dt, cfg);
  const expectedRate = 24 * ((pitchUp - 8) / (cfg.pitchSaturateDeg - 8)) * (spd / cfg.maxSpeedMps);
  check("full upward aim at full speed ~24°/s integrated", near(curve, expectedRate * dt, 1e-6), `curve=${r3(curve)} rate≈${r3(expectedRate)}`);
  curve = 0;
  for (let i = 0; i < Math.ceil(16 / dt); i++) {
    curve = C.stepPitchCurveDeg(curve, pitchUp, spd, true, dt, cfg);
  }
  check("~16 s full upward hold sweeps past 360°", curve >= 350, r3(curve));
  let prevVy = 0;
  let prevVz = 0;
  for (let deg = 1; deg <= 360; deg += 5) {
    const vel = C.broomFlightVelocity({ x: 0, y: 0, z: -1 }, pitchUp, spd, cfg, undefined, deg);
    check(`arc vel at curve ${deg}° finite`, Number.isFinite(vel.y) && Number.isFinite(vel.z));
    if (deg > 1) {
      const jump = Math.abs(vel.y - prevVy) + Math.abs(vel.z - prevVz);
      check(`arc vel smooth every 5°`, jump < 2.5, `deg=${deg} jump=${r3(jump)}`);
    }
    prevVy = vel.y;
    prevVz = vel.z;
  }
  const vel90 = C.broomFlightVelocity({ x: 0, y: 0, z: -1 }, 0, spd, cfg, undefined, 90);
  check("90° loop curve alone: mostly vertical climb", Math.abs(vel90.z) < 1 && vel90.y > 10, JSON.stringify({ y: r3(vel90.y), z: r3(vel90.z) }));
}
{
  let curve = 0;
  const dt = 1 / 72;
  const pitchDown = -35;
  const spd = 14;
  curve = C.stepPitchCurveDeg(curve, pitchDown, spd, true, dt, cfg);
  const expectedRate = -24 * ((Math.abs(pitchDown) - 8) / (cfg.pitchSaturateDeg - 8)) * (spd / cfg.maxSpeedMps);
  check("full downward aim at full speed integrates negative ~24°/s", near(curve, expectedRate * dt, 1e-6), `curve=${r3(curve)}`);
  curve = 0;
  for (let i = 0; i < Math.ceil(16 / dt); i++) {
    curve = C.stepPitchCurveDeg(curve, pitchDown, spd, true, dt, cfg);
  }
  check("~16 s full downward hold sweeps past -360°", curve <= -350, r3(curve));
  let prevVy = 0;
  let prevVz = 0;
  for (let deg = -1; deg >= -360; deg -= 5) {
    const vel = C.broomFlightVelocity({ x: 0, y: 0, z: -1 }, pitchDown, spd, cfg, undefined, deg);
    check(`downward arc vel at curve ${deg}° finite`, Number.isFinite(vel.y) && Number.isFinite(vel.z));
    if (deg < -1) {
      const jump = Math.abs(vel.y - prevVy) + Math.abs(vel.z - prevVz);
      check(`downward arc vel smooth every 5°`, jump < 2.5, `deg=${deg} jump=${r3(jump)}`);
    }
    prevVy = vel.y;
    prevVz = vel.z;
  }
  const velNeg90 = C.broomFlightVelocity({ x: 0, y: 0, z: -1 }, 0, spd, cfg, undefined, -90);
  check("-90° loop curve alone: mostly vertical dive", Math.abs(velNeg90.z) < 1 && velNeg90.y < -10, JSON.stringify({ y: r3(velNeg90.y), z: r3(velNeg90.z) }));
}
{
  let curve = 50;
  const dt = 0.05;
  for (let i = 0; i < 80; i++) {
    curve = C.stepPitchCurveDeg(curve, 0, 10, false, dt, cfg);
  }
  check("grip released decays positive loop curve toward 0", Math.abs(curve) < 2, r3(curve));
  curve = -50;
  for (let i = 0; i < 80; i++) {
    curve = C.stepPitchCurveDeg(curve, 0, 10, false, dt, cfg);
  }
  check("grip released decays negative loop curve toward 0", Math.abs(curve) < 2, r3(curve));
  curve = 40;
  for (let i = 0; i < 80; i++) {
    curve = C.stepPitchCurveDeg(curve, 5, 10, true, dt, cfg);
  }
  check("pitch leveled (inside deadzone) decays positive curve toward 0", Math.abs(curve) < 2, r3(curve));
  curve = -40;
  for (let i = 0; i < 80; i++) {
    curve = C.stepPitchCurveDeg(curve, -5, 10, true, dt, cfg);
  }
  check("pitch leveled decays negative curve toward 0", Math.abs(curve) < 2, r3(curve));
}
{
  let curve = 0;
  const dt = 1 / 72;
  for (let i = 0; i < 240; i++) {
    curve = C.stepPitchCurveDeg(curve, 35, 0, true, dt, cfg);
  }
  check("hovering at speed 0 does not accumulate curve", curve === 0, r3(curve));
}
{
  const session = C.createBroomSession();
  check("session loopCurveDeg starts at 0", session.loopCurveDeg === 0);
  session.loopCurveDeg = 45;
  C.resetBroomSession(session);
  check("resetBroomSession clears loopCurveDeg", session.loopCurveDeg === 0);
}
{
  const velArc = C.broomFlightVelocity({ x: 0, y: 0, z: -1 }, 20, 10, cfg, undefined, 70);
  const rad = (20 + 70) * Math.PI / 180;
  check("arc mode vHoriz/vVert from effective pitch (+curve)", near(velArc.z, -10 * Math.cos(rad), 1e-6) && near(velArc.y, 10 * Math.sin(rad), 1e-6), JSON.stringify({ y: r3(velArc.y), z: r3(velArc.z) }));
  const velArcDown = C.broomFlightVelocity({ x: 0, y: 0, z: -1 }, -20, 10, cfg, undefined, -70);
  const radDown = (-20 + -70) * Math.PI / 180;
  check("arc mode vHoriz/vVert from effective pitch (-curve)", near(velArcDown.z, -10 * Math.cos(radDown), 1e-6) && near(velArcDown.y, 10 * Math.sin(radDown), 1e-6), JSON.stringify({ y: r3(velArcDown.y), z: r3(velArcDown.z) }));
  const velDive = C.broomFlightVelocity({ x: 0, y: 0, z: -1 }, -35, 0, cfg, undefined, 0);
  check("curve 0 preserves fast hover dive", velDive.y <= -8, r3(velDive.y));
}

console.log("passed " + pass + ", failed " + fail);
if (fail > 0) process.exitCode = 1;
