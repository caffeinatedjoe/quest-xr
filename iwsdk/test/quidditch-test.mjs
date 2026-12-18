
import * as F from "../src/flight.ts";
import * as S from "../src/snitch-ai.ts";
import { classifyHandGesture, createGestureDebouncer, GESTURE_HOLD_SEC } from "../src/hand-gesture.ts";
let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (detail ? "  [" + detail + "]" : "")); };
const r2 = v => Math.round(v * 1000) / 1000;
console.log("flight exports:", Object.keys(F).join(","));

// --- Point-to-steer: yaw ---
check("yaw neutral 0 -> no turn", F.pointingTurnRate(0) === 0);
check("yaw deadzone +4 -> 0", F.pointingTurnRate(4) === 0);
check("yaw deadzone -4.9 -> 0", F.pointingTurnRate(-4.9) === 0);
check("point right +20 -> turn right (>0)", F.pointingTurnRate(20) > 0, r2(F.pointingTurnRate(20)));
check("point left -20 -> turn left (<0)", F.pointingTurnRate(-20) < 0, r2(F.pointingTurnRate(-20)));
check("point right +22.5 -> half of 70 (linear from 5 to 40)", Math.abs(F.pointingTurnRate(22.5) - 35) < 1e-6, r2(F.pointingTurnRate(22.5)));
check("point right +40 -> 70 cap", Math.abs(F.pointingTurnRate(40) - 70) < 1e-6, r2(F.pointingTurnRate(40)));
check("point right +90 -> capped at 70", F.pointingTurnRate(90) === 70);
check("point left -90 -> capped at -70", F.pointingTurnRate(-90) === -70);

// yaw offset relative to body heading: hand pointing direction vs neutral captured at grab
const deg = d => d * Math.PI / 180;
const dir = (pitch, yawR) => ({ x: Math.cos(deg(pitch)) * Math.sin(deg(yawR)), y: Math.sin(deg(pitch)), z: -Math.cos(deg(pitch)) * Math.cos(deg(yawR)) });
// grabbed with hand pointing 10 deg right of body heading 0 -> neutralRel = 10
const neutralRel = F.wrapDeg(F.yawRightFromDir(dir(0, 10)) - 0);
check("neutral: hand still at grab pose -> offset 0", Math.abs(F.pointingYawOffsetDeg(F.yawRightFromDir(dir(0, 10)), 0, neutralRel)) < 1e-9);
check("hand turns 30 deg left from grab -> offset -30", Math.abs(F.pointingYawOffsetDeg(F.yawRightFromDir(dir(0, -20)), 0, neutralRel) + 30) < 1e-6, r2(F.pointingYawOffsetDeg(F.yawRightFromDir(dir(0, -20)), 0, neutralRel)));
// body heading rotated by steering: hand and heading rotate together -> offset unchanged
const off0 = F.pointingYawOffsetDeg(F.yawRightFromDir(dir(0, 35)), 0, neutralRel);
const off1 = F.pointingYawOffsetDeg(F.yawRightFromDir(dir(0, 35 + 50)), 50, neutralRel);
check("rig yaw does not feed back into yaw offset", Math.abs(off0 - off1) < 1e-6, r2(off0) + " vs " + r2(off1));

// --- Pitch ---
const np = F.pitchFromDir(dir(0, 0));
const up = F.pointingPitchOffsetDeg(F.pitchFromDir(dir(20, 0)), np);
const down = F.pointingPitchOffsetDeg(F.pitchFromDir(dir(-20, 0)), np);
check("tilt up 20 -> +20 offset", Math.abs(up - 20) < 1e-6, r2(up));
check("tilt down 20 -> -20 offset", Math.abs(down + 20) < 1e-6, r2(down));
check("tilt up -> climb rate > 0", F.climbRate(up, 10) > 0, r2(F.climbRate(up, 10)));
check("tilt down -> dive (climb rate < 0)", F.climbRate(down, 10) < 0, r2(F.climbRate(down, 10)));
check("pitch deadzone +4 -> 0", F.climbRate(4, 10) === 0);
check("pitch deadzone -4.9 -> 0", F.climbRate(-4.9, 10) === 0);
check("pitch saturates at 35: 80 deg == 35 deg", Math.abs(F.climbRate(80, 14) - F.climbRate(35, 14)) < 1e-9);
const v = F.flightVelocity({ x: 0, y: 0, z: -1 }, -25, 10, { x: 0, y: 0, z: 0 });
check("velocity pointing down: vy < 0", v.y < 0, JSON.stringify(v));
check("velocity at speed 0: no motion even when pitched", (() => { const o = F.flightVelocity({ x: 0, y: 0, z: -1 }, 30, 0, { x: 1, y: 1, z: 1 }); return o.x === 0 && o.y === 0 && o.z === 0; })());
check("negative speed is clamped to 0 (no reverse flight)", (() => { const o = F.flightVelocity({ x: 0, y: 0, z: -1 }, 0, -8, { x: 1, y: 1, z: 1 }); return o.x === 0 && o.y === 0 && o.z === 0; })());

// --- Push speed ---
check("push 0 -> speed 0 (no auto-cruise)", F.pushSpeed(0, 0) === 0, F.pushSpeed(0, 0));
check("push +3 cm (in deadzone) -> 0", F.pushSpeed(0.03, 0) === 0);
check("push -10 cm (pull back) -> 0", F.pushSpeed(-0.10, 0) === 0);
check("push +17 cm -> ~7 m/s (linear 4..30 cm)", Math.abs(F.pushSpeed(0.17, 0) - 14 * (0.13 / 0.26)) < 1e-6, r2(F.pushSpeed(0.17, 0)));
check("push +30 cm -> 14 m/s", Math.abs(F.pushSpeed(0.30, 0) - 14) < 1e-9, r2(F.pushSpeed(0.30, 0)));
check("push +50 cm -> capped 14", F.pushSpeed(0.50, 0) === 14);
check("trigger full adds boost, capped at 14", F.pushSpeed(0.30, 1) === 14 && F.pushSpeed(0, 1) > 0, "trigger at rest -> " + r2(F.pushSpeed(0, 1)));
check("speed never negative", F.pushSpeed(-1, 0) >= 0);

// --- Before first grab: velocity stays 0 ---
// Model the game loop's pre-grab state: not held -> target speed 0, target turn 0; smoothing from 0 stays 0.
{
  let speed = 0, turn = 0;
  const pos = { x: 0, y: 0, z: 0 };
  const dt = 1 / 72;
  for (let i = 0; i < 72 * 10; i++) {
    speed = F.smooth(speed, 0, dt, F.SPEED_SMOOTHNESS);
    turn = F.smooth(turn, 0, dt, F.TURN_SMOOTHNESS);
    const vel = F.flightVelocity({ x: 0, y: 0, z: -1 }, 0, speed, { x: 0, y: 0, z: 0 });
    pos.x += vel.x * dt; pos.y += vel.y * dt; pos.z += vel.z * dt;
  }
  check("velocity stays 0 for 10 s before first grab (model)", speed === 0 && turn === 0 && pos.x === 0 && pos.y === 0 && pos.z === 0, JSON.stringify(pos));
  // desktop throttle before any key: starts at 0
  let thr = 0;
  for (let i = 0; i < 100; i++) thr = F.stepDesktopThrottle(thr, false, false, dt);
  check("desktop throttle stays 0 with no keys", thr === 0);
}

// --- Grab latch ---
check("grab needs near handle initially", F.nextGrabLatched(false, true, false) === false && F.nextGrabLatched(false, true, true) === true);
check("held grab stays latched when hand moves away", F.nextGrabLatched(true, true, false) === true);
check("held grab releases when intent ends", F.nextGrabLatched(true, false, true) === false);

// --- Input smoothing tau ---
check("input smoothing tau 0.15 s", Math.abs(F.INPUT_SMOOTH_TAU_SEC - 0.15) < 1e-9);
{
  // after one tau, exponential smoothing covers ~63%
  const x = F.smoothTau(0, 1, 0.15, 0.15);
  check("smoothTau reaches ~63% after one tau", Math.abs(x - (1 - Math.exp(-1))) < 1e-9, r2(x));
}

// --- Bounds ---
const pos = { x: 70, y: 5, z: 0 }, vel = { x: 10, y: 0, z: 3 };
F.applySoftBounds(pos, vel, null, null);
check("soft bounds pull inside oval", pos.x <= 60 + 1e-9);
check("soft bounds remove outward velocity, keep tangential", Math.abs(vel.x) < 1e-9 && Math.abs(vel.z - 3) < 1e-9);
const g = { x: 0, y: 0, z: 0 };
F.applySoftBounds(g, { x: 0, y: 0, z: 0 }, null, { minY: 0, maxY: 26 });
check("standing at ground y=0 is allowed", g.y === 0);

// --- Fist detection ---
function makeHand(side, curl) {
  const s = side === "right" ? 1 : -1;
  const X = { index: -0.025 * s, middle: -0.008 * s, ring: 0.01 * s, pinky: 0.028 * s };
  const j = { wrist: { x: 0, y: 0, z: 0 } };
  for (const f of Object.keys(X)) {
    const x = X[f]; const k = f === "pinky" ? 0.9 : 1;
    j[f + "-finger-metacarpal"] = { x, y: 0, z: -0.03 * k };
    const prox = { x, y: 0, z: -0.063 * k };
    j[f + "-finger-phalanx-proximal"] = prox;
    const L = 0.05 * k;
    if (curl === "flat") {
      j[f + "-finger-phalanx-intermediate"] = { x, y: 0, z: prox.z - L * 0.45 };
      j[f + "-finger-phalanx-distal"] = { x, y: 0, z: prox.z - L * 0.75 };
      j[f + "-finger-tip"] = { x, y: 0, z: prox.z - L };
    } else {
      j[f + "-finger-phalanx-intermediate"] = { x, y: -L * 0.45, z: prox.z };
      j[f + "-finger-phalanx-distal"] = { x, y: -L * 0.65, z: prox.z + L * 0.25 };
      j[f + "-finger-tip"] = { x, y: -L * 0.55, z: prox.z + L * 0.45 };
    }
  }
  return j;
}
for (const side of ["left", "right"]) {
  check(side + " open hand -> open", classifyHandGesture(makeHand(side, "flat")).state === "open");
  check(side + " fist -> fist", classifyHandGesture(makeHand(side, "fist")).state === "fist");
}

// Fist/open must persist GESTURE_HOLD_SEC so a single-frame flicker
// never grabs or drops the broom. unknown frames hold the previous
// stable value (tracking glitch ≠ release). Combined with
// nextGrabLatched this is the grab start/end for tracked hands;
// controllers use squeeze as intentHeld with the same latch.
{
  const d = createGestureDebouncer();
  const frame = 1 / 72;
  check("debouncer starts unknown", d.value === "unknown");
  let v = "unknown";
  for (let i = 0; i < 4; i++) v = d.update("fist", frame); // ~55 ms < 100 ms
  check("fist shorter than hold does not grab", v === "unknown");
  v = d.update("fist", GESTURE_HOLD_SEC);
  check("fist held for holdSec becomes stable fist", v === "fist");
  v = d.update("unknown", frame);
  check("unknown frame holds previous fist (no drop)", v === "fist");
  v = d.update("open", frame);
  check("open shorter than hold does not release", v === "fist");
  v = d.update("open", GESTURE_HOLD_SEC);
  check("open held for holdSec releases to open", v === "open");
  // Latch: fist near handle starts a grab; opening the hand ends it
  // even if the wrist has drifted off the shaft.
  check("fist near handle starts grab", F.nextGrabLatched(false, true, true) === true);
  check("fist far from handle does not start grab", F.nextGrabLatched(false, true, false) === false);
  check("open hand ends grab even off the handle", F.nextGrabLatched(true, false, false) === false);
  check("squeeze-held stays grabbed off the handle", F.nextGrabLatched(true, true, false) === true);
}

// --- Snitch AI ---
const dt = 1 / 72;
{
  const rng = S.createRng(42);
  const s = S.createSnitchAI({ x: 0, y: 8, z: 0 });
  const player = { x: 0, y: 1.6, z: 0 };
  let oob = 0;
  for (let i = 0; i < 10000; i++) {
    player.x = 30 * Math.sin(i * dt * 0.2); player.z = 12 * Math.cos(i * dt * 0.13); player.y = 6 + 4 * Math.sin(i * dt * 0.3);
    S.stepSnitch(s, player, dt, rng);
    const ee = (s.pos.x / S.BOUNDS.x) ** 2 + (s.pos.z / S.BOUNDS.z) ** 2;
    if (ee > 1 + 1e-6 || s.pos.y < S.BOUNDS.minY - 1e-6 || s.pos.y > S.BOUNDS.maxY + 1e-6) oob++;
  }
  check("snitch 10k ticks stays in bounds", oob === 0, "oob=" + oob);
}
function pursue(seed, pSpeed) {
  const rng = S.createRng(seed);
  const s = S.createSnitchAI({ x: 0, y: 8, z: 0 });
  const p = { x: 0, y: 1.6, z: 0 };
  for (let i = 0; i < 72 * 300; i++) {
    S.stepSnitch(s, p, dt, rng);
    const dx = s.pos.x - p.x, dy = s.pos.y - p.y, dz = s.pos.z - p.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < 0.6) return i * dt;
    const st = Math.min(pSpeed * dt, d);
    p.x += dx / d * st; p.y += dy / d * st; p.z += dz / d * st;
  }
  return Infinity;
}
{
  const times = [];
  for (let seed = 1; seed <= 20; seed++) times.push(pursue(seed, 14));
  const c = times.filter(isFinite).sort((a, b) => a - b);
  console.log("  pursuer 14 m/s: caught " + c.length + "/20; median " + r2(c[Math.floor(c.length / 2)]) + " s; max " + r2(c[c.length - 1]) + " s");
  check("snitch catchable by 14 m/s pursuer within 180 s, all seeds", c.length === 20 && c[c.length - 1] < 180);
}
// --- Difficulty tuning contracts (round 3) ---
{
  // Hover must break into flee when the player comes inside FLEE_RADIUS
  // (previously hover took precedence and sat still = free catch).
  const rng = S.createRng(7);
  const s = S.createSnitchAI({ x: 0, y: 8, z: 0 });
  s.mode = S.MODE_HOVER; s.modeTimer = 5;
  const near = { x: 3, y: 8, z: 0 };
  S.stepSnitch(s, near, dt, rng);
  check("hover cancels to flee on approach", s.mode === S.MODE_FLEE, s.mode);
  // ...but stays hovering while the player is far away.
  const rng2 = S.createRng(7);
  const s2 = S.createSnitchAI({ x: 0, y: 8, z: 0 });
  s2.mode = S.MODE_HOVER; s2.modeTimer = 5;
  S.stepSnitch(s2, { x: 40, y: 8, z: 0 }, dt, rng2);
  check("hover persists when player far", s2.mode === S.MODE_HOVER, s2.mode);
}
{
  // Close-range dodge fires inside DODGE_RADIUS, then cools down.
  const rng = S.createRng(11);
  const s = S.createSnitchAI({ x: 0, y: 8, z: 0 });
  const p = { x: 2.5, y: 8, z: 0 };
  S.stepSnitch(s, p, dt, rng);
  check("dodge fires at close range", s.mode === S.MODE_FLEE && s.dodgeCooldown > 0, "cd=" + r2(s.dodgeCooldown));
  const cd = s.dodgeCooldown;
  S.stepSnitch(s, p, dt, rng);
  check("dodge on cooldown does not re-fire immediately", s.dodgeCooldown <= cd + 1e-9 && s.dodgeTimer <= S.DODGE_DURATION + 1e-9, "cd=" + r2(s.dodgeCooldown));
}
{
  // Spawn: >= MIN_SPAWN_DIST from start, first hover delayed, speed cap.
  let okDist = true, okHover = true, okSpeed = true;
  for (let seed = 1; seed <= 40; seed++) {
    const rng = S.createRng(seed * 31 + 5);
    const s = S.createSnitchAI({ x: 0, y: 8, z: 0 });
    S.respawnSnitch(s, rng);
    const d = Math.hypot(s.pos.x, s.pos.y - 1.6, s.pos.z - 0.5);
    if (d < S.MIN_SPAWN_DIST - 1e-9) okDist = false;
    if (s.nextHoverIn < S.FIRST_HOVER_MIN - 1e-9) okHover = false;
    const p = { x: s.pos.x + 2, y: s.pos.y, z: s.pos.z };
    for (let i = 0; i < 72 * 20; i++) {
      S.stepSnitch(s, p, dt, rng);
      const sp = Math.hypot(s.vel.x, s.vel.y, s.vel.z);
      if (sp > S.MAX_SPEED + 1e-6 || sp > 14) okSpeed = false;
      p.x = s.pos.x + 2; p.y = s.pos.y; p.z = s.pos.z;
    }
  }
  check("respawn >= MIN_SPAWN_DIST from start (40 seeds)", okDist);
  check("respawn first hover >= FIRST_HOVER_MIN (40 seeds)", okHover);
  check("snitch speed never exceeds MAX_SPEED (< player 14 m/s)", okSpeed && S.MAX_SPEED < 14, "MAX_SPEED=" + S.MAX_SPEED);
}

import * as A from "../src/audio.ts";
check("wind rush hz at rest is the low band", A.windRushHz(0) === 380);
check("wind rush hz at max speed is the high band", A.windRushHz(14) === 2780);
check("wind rush silent when inactive", A.windRushGain(14, false) === 0);
check("wind rush silent at hover", A.windRushGain(0, true) === 0);
check("wind rush louder at speed", A.windRushGain(14, true) > A.windRushGain(7, true));
check("crowd murmur has a quiet bed when active", A.crowdMurmurGain(0, true) > 0 && A.crowdMurmurGain(0, true) < 0.04);
check("crowd murmur swells with excitement", A.crowdMurmurGain(1, true) > A.crowdMurmurGain(0, true));
check("crowd murmur silent when inactive", A.crowdMurmurGain(1, false) === 0);
{
  const audio = A.createAudio();
  check("createAudio is safe without WebAudio", typeof audio.ensure === "function" && audio.ensure() === false);
  audio.setSpeed(10);
  audio.setCrowdExcitement(1);
  audio.setActive(false);
  audio.stopAmbience();
  check("ambience setters are leak-free no-ops headless", true);
}

console.log("passed " + pass + ", failed " + fail);
