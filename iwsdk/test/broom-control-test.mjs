// broom-control-test.mjs — grab-relative (virtual joystick) broom math.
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
check("config grab-relative extras (deadzone 6 cm, full 30 cm)", cfg.reachDeadzoneM === 0.06 && cfg.reachFullExtraM === 0.30);
check("config yaw/pitch deadzones widened for Quest 2 hand noise", cfg.yawDeadzoneDeg === 8 && cfg.pitchDeadzoneDeg === 8);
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
    pivot, grip, session, triggerValue: 0, gripping: true,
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
  check("large yaw offset saturates at 70 deg/s", sat.turnRateDegPerSec === 70, r3(sat.turnRateDegPerSec));
}

// --- Up / down of grab pose: pitch ---
{
  const grabGrip = dirFromYawPitch(0, 8, 0.55);
  const session = grabAt(grabGrip);
  const up = evaluate(session, dirFromYawPitch(0, 8 + 20, 0.55));
  const down = evaluate(session, dirFromYawPitch(0, 8 - 20, 0.55));
  check("raising hand vs grab pose -> climb pitch", up.pitchDeg > 0 && near(up.pitchDeg, 20, 1e-6), r3(up.pitchDeg));
  check("lowering hand vs grab pose -> dive pitch", down.pitchDeg < 0 && near(down.pitchDeg, -20, 1e-6), r3(down.pitchDeg));
  const steep = evaluate(session, dirFromYawPitch(0, 8 + 70, 0.55));
  check("pitch offset clamps at saturation", steep.pitchDeg === cfg.pitchSaturateDeg, r3(steep.pitchDeg));
}

// --- Deadzone ---
{
  const grabGrip = dirFromYawPitch(0, 0, 0.55);
  const session = grabAt(grabGrip);
  const smallYaw = evaluate(session, dirFromYawPitch(4, 0, 0.55));
  check("yaw offset inside deadzone -> no turn", smallYaw.turnRateDegPerSec === 0, r3(smallYaw.yawErrorDeg));
  const justOut = evaluate(session, dirFromYawPitch(10, 0, 0.55));
  check("yaw just outside deadzone -> gentle proportional turn", justOut.turnRateDegPerSec > 0 && justOut.turnRateDegPerSec < 20, r3(justOut.turnRateDegPerSec));
  const smallPitch = evaluate(session, dirFromYawPitch(0, 4, 0.55));
  check("pitch offset inside deadzone -> 0", smallPitch.pitchDeg === 0, r3(smallPitch.pitchDeg));
  const smallReach = evaluate(session, dirFromYawPitch(0, 0, 0.55 + 0.03));
  check("extra reach inside deadzone -> hover", smallReach.speedMps === 0, r3(smallReach.extraReachM));
}

// --- Head turn alone does not steer ---
{
  const grip = dirFromYawPitch(10, 0, 0.55);
  const session = grabAt(grip, { headYawDeg: 0, flightYawDeg: 0 });
  // Player looks 40° right: head yaw changes, flight yaw does not,
  // grip stays put, pivot is still computed from body forward.
  C.stepBroomSession(session, {
    gripping: true, headYawDeg: 40, flightYawDeg: 0, dt,
  });
  const looked = evaluate(session, grip);
  check("head turn alone does not change body yaw", near(session.bodyYawDeg, 0, 1e-9), r3(session.bodyYawDeg));
  check("head turn alone does not steer", looked.turnRateDegPerSec === 0 && near(looked.yawErrorDeg, 0, 1e-6), r3(looked.yawErrorDeg));
  check("head turn alone does not add speed", looked.speedMps === 0);
}

// --- Flight yaw advances body yaw so a held offset does not cancel ---
{
  const grip0 = dirFromYawPitch(0, 0, 0.55);
  const session = grabAt(grip0);
  // Rig has yawed 30° right; the physical hand rotated with the origin
  // so the world pivot→grip is now 30° right of world -Z.
  const pivotTurned = { x: 0, y: 0.8, z: 0 };
  const gripTurned = dirFromYawPitch(30, 0, 0.55);
  C.stepBroomSession(session, {
    gripping: true, headYawDeg: 30, flightYawDeg: 30, dt,
  });
  const held = C.evaluateBroomControl({
    pivot: pivotTurned, grip: gripTurned, session, triggerValue: 0, gripping: true,
  });
  check("flight yaw updates body yaw", near(session.bodyYawDeg, 30, 1e-6), r3(session.bodyYawDeg));
  check("hand that rotated with the rig stays at grab pose (no feedback)", held.turnRateDegPerSec === 0 && near(held.yawErrorDeg, 0, 1e-6), r3(held.yawErrorDeg));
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

console.log("passed " + pass + ", failed " + fail);
if (fail > 0) process.exitCode = 1;
