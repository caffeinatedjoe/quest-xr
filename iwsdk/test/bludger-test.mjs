import * as B from "../src/bludger-ai.ts";
import * as S from "../src/snitch-ai.ts";
let pass = 0, fail = 0;
const check = (name, ok, detail = "") => { ok ? pass++ : fail++; console.log((ok ? "PASS " : "FAIL ") + name + (detail ? "  [" + detail + "]" : "")); };
const r2 = v => Math.round(v * 1000) / 1000;
const dt = 1 / 72;
const still = { x: 0, y: 0, z: 0 };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

check("starts in stalk", B.createBludgerAI({ x: 0, y: 5, z: 0 }, 5, 0).mode === "stalk");

// Telegraph comes before chase, and justLocked fires exactly once.
{
  const rng = S.createRng(7);
  const b = B.createBludgerAI({ x: 20, y: 8, z: 0 }, 0.5, 0.3);
  let locks = 0, sawTelegraph = false, sawChase = false;
  for (let i = 0; i < 72 * 20; i++) {
    B.stepBludger(b, still, still, dt, rng);
    if (b.justLocked) locks++;
    if (b.mode === "telegraph") sawTelegraph = true;
    if (b.mode === "chase") { sawChase = true; break; }
  }
  check("telegraph precedes chase; lock cue fires once", locks === 1 && sawTelegraph && sawChase, "locks=" + locks);
}

// Stationary player gets hit during chase (dodgeable != harmless).
{
  const rng = S.createRng(11);
  const b = B.createBludgerAI({ x: -18, y: 8, z: 0 }, 0.2, 0.1);
  const target = { x: 0, y: 8, z: 0 }; // a flying player's head height
  let hitAt = -1;
  for (let i = 0; i < 72 * 30; i++) {
    B.stepBludger(b, target, still, dt, rng);
    if (dist(b.pos, target) < B.HIT_RADIUS) { hitAt = i * dt; break; }
  }
  check("stationary player is hit within 30 s", hitAt > 0 && hitAt < 30, "hitAt=" + r2(hitAt));
}

// Sidestepping player dodges: a player who strafes perpendicular at
// 8 m/s when the chase starts is not hit in the first 3 s of chase.
{
  const rng = S.createRng(3);
  const b = B.createBludgerAI({ x: 15, y: 0, z: 25 }, 0.2, 0.1);
  const p = { x: 0, y: 0, z: 0 };
  let hit = false, chaseT = 0;
  for (let i = 0; i < 72 * 40 && !hit; i++) {
    const pv = b.mode === "chase" ? { x: 8, y: 0, z: 0 } : still;
    B.stepBludger(b, p, pv, dt, rng);
    if (b.mode === "chase") {
      chaseT += dt;
      p.x += 8 * dt;
      if (dist(b.pos, p) < B.HIT_RADIUS && chaseT > 0.5) hit = true;
    }
    if (chaseT > 3) break;
  }
  check("strafing player dodges first 3 s of chase", !hit, "chaseT=" + r2(chaseT));
}

// Chase gives up after CHASE_MAX_SEC; registerHit forces cooldown.
{
  const rng = S.createRng(5);
  const b = B.createBludgerAI({ x: 30, y: 6, z: 0 }, 0.1, 0.2);
  let leftChase = false;
  for (let i = 0; i < 72 * 30; i++) {
    B.stepBludger(b, still, still, dt, rng);
    if (b.mode === "chase") { B.registerHit(b, rng); check("registerHit -> cooldown", b.mode === "cooldown"); leftChase = true; break; }
  }
  check("reached chase to test hit", leftChase);
}

// Bounds + speed cap over a long run with a moving player.
{
  const rng = S.createRng(9);
  const b = B.createBludgerAI({ x: 0, y: 10, z: 0 }, 1, 0.7);
  const p = { x: 0, y: 8, z: 0 };
  let oob = 0, tooFast = 0;
  for (let i = 0; i < 72 * 120; i++) {
    p.x = 40 * Math.sin(i * dt * 0.11); p.z = 14 * Math.cos(i * dt * 0.17); p.y = 9 + 3 * Math.sin(i * dt * 0.23);
    const pv = { x: 4 * Math.cos(i * dt * 0.11), y: 0, z: -2 * Math.sin(i * dt * 0.17) };
    B.stepBludger(b, p, pv, dt, rng);
    const e = (b.pos.x / B.BOUNDS.x) ** 2 + (b.pos.z / B.BOUNDS.z) ** 2;
    if (e > 1 + 1e-6 || b.pos.y < B.BOUNDS.minY - 1e-6 || b.pos.y > B.BOUNDS.maxY + 1e-6) oob++;
    if (Math.hypot(b.vel.x, b.vel.y, b.vel.z) > B.CHASE_SPEED + 0.6) tooFast++;
  }
  check("120 s: stays in bounds, speed capped", oob === 0 && tooFast === 0, "oob=" + oob + " fast=" + tooFast);
}

// Knockback: sideways-dominant, finite, pushes away from straight-on.
{
  const out = { x: 0, y: 0, z: 0 };
  B.knockbackVelocity({ x: 0, y: 0, z: -15 }, out);
  check("knockback finite & sideways", isFinite(out.x + out.y + out.z) && Math.abs(out.x) > 2 && out.y > 0, JSON.stringify(out));
}

console.log("passed " + pass + ", failed " + fail);
if (fail) process.exit(1);
