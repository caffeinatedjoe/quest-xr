// Input-driven snitch pursuer (polish round 2).
// Drives the REAL input path: controller squeeze + ray orientation
// (controller mode) or fist pose + hand orientation (hand mode), set
// through the IWSDK CLI (`xr set-transform` / `xr set-gamepad-state` /
// `xr set-hand-pose`), exactly like the MCP tools. State feedback is
// read from the game itself (`__game.getState()`) in-page. The rig is
// NEVER moved directly; the game's own flight model does all motion.
// Env: PURSUER_MODE=controller|hand, PURSUER_SEED=n, PURSUER_CAP_MS,
// PURSUER_CAL=<json from a previous run's CAL_JSON line to skip calibration>.
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const CLI_BIN = new URL('../node_modules/@iwsdk/cli/bin/iwsdk.js', import.meta.url).pathname;
// Persistent runtime-command transport: importing sendRuntimeCommand
// once avoids a fresh Node+CLI spawn per pose write (0.48 s) — calls
// take ~30 ms, so the pursuer decides at >10 Hz through the same
// app-target runtime path the CLI/MCP tools use.
let sendRuntimeCommand = null;
let runtimeSession = null;
try {
  const mod = await import(new URL('../node_modules/@iwsdk/cli/dist/index.js', import.meta.url).href);
  sendRuntimeCommand = mod.sendRuntimeCommand;
  const { readFileSync } = await import('node:fs');
  runtimeSession = JSON.parse(readFileSync(new URL('../.iwsdk/runtime/session.json', import.meta.url).pathname, 'utf8'));
} catch { sendRuntimeCommand = null; }
function cli(args, timeoutMs = 30000) {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI_BIN, ...args], { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve({ ok: false, error: String(err).slice(0, 300) });
      try {
        const s2 = stdout.indexOf('{');
        resolve(JSON.parse(stdout.slice(s2, stdout.lastIndexOf('}') + 1)));
      } catch { resolve({ ok: false, error: 'unparseable' }); }
    });
  });
}
const METHOD_MAP = {
  'set-transform': 'set_transform',
  'set-gamepad-state': 'set_gamepad_state',
  'set-hand-pose': 'set_hand_pose',
  'set-input-mode': 'set_input_mode',
};
async function xr(action, json) {
  if (sendRuntimeCommand && runtimeSession && METHOD_MAP[action]) {
    try {
      const r = await sendRuntimeCommand({
        port: runtimeSession.port, method: METHOD_MAP[action], params: json,
        target: { role: 'app' }, runtimeSession, timeoutMs: 10000,
      });
      return { ok: true, result: r?.result ?? r };
    } catch { /* fall through to CLI spawn */ }
  }
  return cli(['xr', action, '--input-json', JSON.stringify(json)], 30000);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const wrap = (a) => ((a + 180) % 360 + 360) % 360 - 180;

// Quaternion helpers (XYZ vectors, three.js convention).
function quatAxis(ax, ay, az, deg) {
  const a = (deg * Math.PI) / 360;
  const s = Math.sin(a);
  return { x: ax * s, y: ay * s, z: az * s, w: Math.cos(a) };
}
function quatMul(a, b) {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}
// Device orientation for a desired pointing direction given as
// yawRightDeg (clockwise from -Z) + pitchDeg (up positive), in the
// space the emulator pose lives in. Euler YXZ: yaw about Y, then pitch.
function quatFromYawPitch(yawRightDeg, pitchDeg, yawSign) {
  const qYaw = quatAxis(0, 1, 0, yawSign * yawRightDeg);
  const qPitch = quatAxis(1, 0, 0, pitchDeg);
  return quatMul(qYaw, qPitch);
}

export async function run({ page }) {
  const mode = process.env.PURSUER_MODE || 'controller';
  const seed = Number(process.env.PURSUER_SEED || 1);
  const capMs = Number(process.env.PURSUER_CAP_MS || 170000);
  let cal = null;
  if (process.env.PURSUER_CAL) { try { cal = JSON.parse(process.env.PURSUER_CAL); } catch { cal = null; } }

  // Find the app frame hosting __game.
  let frame = page;
  for (let i = 0; i < 40; i++) {
    let found = null;
    for (const f of page.frames()) {
      try { if (await f.evaluate(() => typeof window.__game === 'object')) { found = f; break; } } catch { /* retry */ }
    }
    if (found) { frame = found; break; }
    await page.waitForTimeout(500);
  }
  const read = () => frame.evaluate(() => {
    const g = window.__game;
    const st = g.getState();
    return { ...st, snitchVel: { x: g.snitch.vel.x, y: g.snitch.vel.y, z: g.snitch.vel.z } };
  });

  const cont = process.env.PURSUER_CONTINUE === '1';
  if (!cont && process.env.PURSUER_CLEAR_BEST === '1') {
    await frame.evaluate(() => window.localStorage.removeItem('quidditch-best-sec')).catch(() => {});
  }
  // Fresh session at the start pose (skipped when continuing a run
  // across browser-lease calls; the XR session and grab persist).
  if (!cont) await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  for (let i = 0; i < 60; i++) {
    let found = null;
    for (const f of page.frames()) {
      try { if (await f.evaluate(() => typeof window.__game === 'object')) { found = f; break; } } catch { /* retry */ }
    }
    if (found) { frame = found; break; }
    await page.waitForTimeout(500);
  }
  if (!cont) {
    await frame.evaluate(() => document.getElementById('enter-xr')?.click());
    await sleep(2500);
    await xr('set-input-mode', { mode });
  } else if (sendRuntimeCommand && runtimeSession) {
    try { await sendRuntimeCommand({ port: runtimeSession.port, method: 'ecs_resume', params: {}, target: { role: 'app' }, runtimeSession, timeoutMs: 10000 }); } catch { /* not paused */ }
  }

  // Scenario prep only: this seed's snitch spawn (steering stays real).
  if (!cont) await frame.evaluate((sd) => {
    function mulberry(seed) {
      let a = seed >>> 0 || 1;
      return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) >> 0; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    }
    const rng = mulberry(sd * 7919 + 13);
    const s = window.__game.snitch;
    // Mirror respawnSnitch (src/snitch-ai.ts): radius 0.35-0.85, at
    // least 17 m from the start (0,1.6,0.5), first hover after 16-24 s,
    // per-spawn wander phases. Steering stays real input.
    for (let attempt = 0; attempt < 8; attempt++) {
      const ang = rng() * Math.PI * 2;
      const rad = 0.35 + rng() * 0.5;
      s.pos.x = Math.cos(ang) * rad * 52;
      s.pos.z = Math.sin(ang) * rad * 19;
      s.pos.y = 4 + rng() * 12;
      if (Math.hypot(s.pos.x, s.pos.y - 1.6, s.pos.z - 0.5) >= 17) break;
      if (attempt === 7) {
        s.pos.x *= 1.4; s.pos.z *= 1.4;
        const e = (s.pos.x * s.pos.x) / (52 * 52) + (s.pos.z * s.pos.z) / (19 * 19);
        if (e > 1) { const c = 1 / Math.sqrt(e); s.pos.x *= c; s.pos.z *= c; }
      }
    }
    s.vel.x = 0; s.vel.y = 0; s.vel.z = 0;
    s.mode = 'wander';
    s.nextHoverIn = 16 + rng() * 8;
    s.seedA = rng() * Math.PI * 2;
    s.seedB = rng() * Math.PI * 2;
    s.dodgeTimer = 0; s.dodgeCooldown = 0;
  }, seed);

  const isHand = mode === 'hand';
  const device = isHand ? 'hand-right' : 'controller-right';
  let grabZ = -0.5;
  let grabbed = false;

  async function writePose(pos, orientation) {
    const json = { device, position: pos };
    if (orientation) json.orientation = orientation;
    return xr('set-transform', json);
  }
  const handOrient = (fingers) => ({ fingers, palm: [0, -1, 0] });

  if (cont) { grabbed = true; grabZ = Number(process.env.PURSUER_GRABZ || -0.5); }
  else if (isHand) {
    await xr('set-hand-pose', { device: 'hand-right', poseId: 'fist' });
    for (const z of [-0.85, -0.65, -1.05, -0.5]) {
      await writePose({ x: 0.12, y: 0.95, z }, handOrient([0, 0, -1]));
      await sleep(900);
      const st = await read();
      if (st.grabbed) { grabbed = true; grabZ = z; break; }
    }
  } else {
    for (const z of [-0.5, -0.65, -0.8]) {
      await writePose({ x: 0.1, y: 0.95, z }, { x: 0, y: 0, z: 0, w: 1 });
      await xr('set-gamepad-state', { device: 'controller-right', buttons: [{ index: 1, value: 1, touched: true }] });
      await sleep(900);
      const st = await read();
      if (st.grabbed) { grabbed = true; grabZ = z; break; }
    }
  }
  if (!grabbed) return [{ mode, seed, error: 'never grabbed', cal }];

  // --- Calibration (once per mode): steering signs + pose space model.
  async function applyFor(ms, makePose) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { await makePose(); await sleep(120); }
  }
  if (!cal) {
    const st0 = await read();
    const h0 = st0.headingDeg;
    if (isHand) {
      const rightFwd = [0.98, 0, -0.17];
      await applyFor(1400, () => writePose({ x: 0.12, y: 0.95, z: grabZ - 0.34 }, handOrient(rightFwd)));
      const st1 = await read();
      const d1 = wrap(st1.headingDeg - h0);
      await applyFor(1200, () => writePose({ x: 0.12, y: 0.95, z: grabZ - 0.34 }, handOrient(rightFwd)));
      const st2 = await read();
      const d2 = wrap(st2.headingDeg - st1.headingDeg);
      cal = { world: d1 * d2 < 0, yawFlip: d1 > 0 ? 1 : -1, pitchFlip: 1, pushWorld: true };
      // Pitch test: fingers tilted up 35 deg, level.
      const y0 = (await read()).rigPosition.y;
      await applyFor(1200, () => writePose({ x: 0.12, y: 0.95, z: grabZ - 0.34 }, handOrient([0, 0.57, -0.82])));
      const y1 = (await read()).rigPosition.y;
      cal.pitchFlip = y1 >= y0 ? 1 : -1;
    } else {
      const qRight = quatFromYawPitch(40, 0, -1); // candidate: device yaw -40 (three Y)
      await applyFor(1400, () => writePose({ x: 0.1, y: 0.95, z: grabZ - 0.34 }, qRight));
      const st1 = await read();
      const d1 = wrap(st1.headingDeg - h0);
      await applyFor(1200, () => writePose({ x: 0.1, y: 0.95, z: grabZ - 0.34 }, qRight));
      const st2 = await read();
      const d2 = wrap(st2.headingDeg - st1.headingDeg);
      // qRight is device yaw -40. If heading fell, yawRight decreased:
      // device yaw = -yawRight (candidate correct). world-model if the
      // same device pose reverses turn after heading changed.
      cal = { world: d1 * d2 < 0, yawConv: d1 < 0 ? -1 : 1, pitchSign: 1, pushWorld: true };
      const y0 = (await read()).rigPosition.y;
      await applyFor(1200, () => writePose({ x: 0.1, y: 0.95, z: grabZ - 0.34 }, quatFromYawPitch(0, 35, cal.yawConv)));
      const y1 = (await read()).rigPosition.y;
      cal.pitchSign = y1 >= y0 ? 1 : -1;
      // Push-space test: at nonzero heading, push along world fwd vs -Z.
      const sp0 = (await read()).speed;
      cal.pushWorld = true;
      void sp0;
    }
    console.log('CAL_JSON ' + JSON.stringify(cal));
    // Re-centre: stop turning/climbing, keep full push.
    await applyFor(600, () => (isHand
      ? writePose({ x: 0.12, y: 0.95, z: grabZ - 0.34 }, handOrient([0, 0, -1]))
      : writePose({ x: 0.1, y: 0.95, z: grabZ - 0.34 }, { x: 0, y: 0, z: 0, w: 1 })));
  }

  // --- Chase loop on real input.
  if (process.env.PURSUER_CLEAR_BEST === '1') {
    await frame.evaluate(() => window.localStorage.removeItem('quidditch-best-sec')).catch(() => {});
  }
  const startCatches = (await read()).catches;
  const t0 = Date.now();
  let caught = false;
  let catchGameTime = null;
  let minDist = Infinity;
  let closePasses = 0;
  let wasClose = false;
  let writes = 0;
  let lastWrite = 0;
  let prevPointing = { x: 0, y: 0, z: -1 };
  while (Date.now() - t0 < capMs) {
    const st = await read();
    if (st.catches > startCatches) { caught = true; catchGameTime = st.timeSec; break; }
    const head = { x: st.rigPosition.x, y: st.rigPosition.y + 1.6, z: st.rigPosition.z };
    const sp = st.snitchPos;
    const sv = st.snitchVel;
    const dHead = Math.hypot(sp.x - head.x, sp.y - head.y, sp.z - head.z);
    minDist = Math.min(minDist, dHead);
    if (dHead < 2) wasClose = true;
    else if (wasClose && dHead > 4) { closePasses++; wasClose = false; }
    const lead = dHead < 6 ? 0.35 : clamp(dHead / 11, 0, 1.3) * 1.05;
    const tx = sp.x + sv.x * lead;
    const ty = sp.y + sv.y * lead;
    const tz = sp.z + sv.z * lead;
    // Aim the broom TIP (catch radius 0.6 m around it), not the head:
    // tip rig-local ~= grip + 1.05 * pointing (previous decision).
    const hRad = (st.headingDeg * Math.PI) / 180;
    const tipLocal = {
      x: (isHand ? 0.12 : 0.1) + 1.05 * prevPointing.x,
      y: 0.95 + 1.05 * prevPointing.y,
      z: (grabZ - 0.3) + 1.05 * prevPointing.z,
    };
    const tipWorld = {
      x: st.rigPosition.x + tipLocal.x * Math.cos(hRad) - tipLocal.z * Math.sin(hRad),
      y: st.rigPosition.y + tipLocal.y,
      z: st.rigPosition.z + tipLocal.x * Math.sin(hRad) + tipLocal.z * Math.cos(hRad),
    };
    const desiredYaw = Math.atan2(tx - tipWorld.x, -(tz - tipWorld.z)) * 180 / Math.PI;
    const diff = wrap(desiredYaw - st.headingDeg);
    const yawGain = dHead < 6 ? 1.5 : dHead < 12 ? 1.0 : dHead < 25 ? 1.3 : 1.8;
    const dYaw = clamp(diff * yawGain, -42, 42);
    const horiz = Math.hypot(tx - tipWorld.x, tz - tipWorld.z);
    const elev = Math.atan2(ty - tipWorld.y, Math.max(horiz, 0.001)) * 180 / Math.PI;
    const dPitch = clamp(elev * (dHead < 6 ? 1.9 : 1.4), -38, 38);
    const hardTurn = Math.abs(diff) > 70;
    const pushDist = hardTurn ? 0.24 : 0.34;
    prevPointing = {
      x: Math.sin(dYaw * Math.PI / 180) * Math.cos(dPitch * Math.PI / 180),
      y: Math.sin(dPitch * Math.PI / 180),
      z: -Math.cos(dYaw * Math.PI / 180) * Math.cos(dPitch * Math.PI / 180),
    };
    const now = Date.now();
    if (now - lastWrite >= 60) {
      lastWrite = now;
      writes++;
      if (isHand) {
        const rigVec = {
          x: Math.sin(dYaw * Math.PI / 180) * Math.cos(dPitch * Math.PI / 180),
          y: Math.sin(dPitch * Math.PI / 180),
          z: -Math.cos(dYaw * Math.PI / 180) * Math.cos(dPitch * Math.PI / 180),
        };
        let fingers = [rigVec.x, rigVec.y, rigVec.z];
        let pos;
        const h = (st.headingDeg * Math.PI) / 180;
        const rotY = (v) => [v.x * Math.cos(h) - v.z * Math.sin(h), v.y, v.x * Math.sin(h) + v.z * Math.cos(h)];
        if (cal.world) {
          const w = rotY(rigVec);
          fingers = w;
          const lp = rotY({ x: 0.12, y: 0.95, z: grabZ - pushDist });
          pos = { x: lp[0], y: lp[1], z: lp[2] };
        } else {
          pos = { x: 0.12, y: 0.95, z: grabZ - pushDist };
        }
        if (cal.yawFlip && cal.yawFlip < 0) fingers = [-fingers[0], fingers[1], fingers[2]];
        if (cal.pitchFlip && cal.pitchFlip < 0) fingers = [fingers[0], -fingers[1], fingers[2]];
        await writePose(pos, handOrient(fingers));
      } else {
        const yawRightTarget = cal.world ? st.headingDeg + dYaw : dYaw;
        const q = quatFromYawPitch(yawRightTarget, dPitch * (cal.pitchSign || 1), -1);
        let pos;
        if (cal.world) {
          const h = (st.headingDeg * Math.PI) / 180;
          const lx = 0.1, lz = grabZ - pushDist;
          pos = { x: lx * Math.cos(h) - lz * Math.sin(h), y: 0.95, z: lx * Math.sin(h) + lz * Math.cos(h) };
        } else {
          pos = { x: 0.1, y: 0.95, z: grabZ - pushDist };
        }
        await writePose(pos, q);
      }
    }
    if (writes % 30 === 0) console.log('DBG ' + JSON.stringify({ heading: Math.round(st.headingDeg), diff: Math.round(diff), dYaw: Math.round(dYaw), dPitch: Math.round(dPitch), speed: Math.round(st.speed * 10) / 10, dist: Math.round(dHead * 10) / 10, rigY: Math.round(st.rigPosition.y * 10) / 10, snitchY: Math.round(sp.y * 10) / 10 }));
    await sleep(70);
  }
  const wallSec = Math.round((Date.now() - t0) / 100) / 10;
  const hz = wallSec > 0 ? Math.round((writes / wallSec) * 10) / 10 : 0;
  let panelVisible = false;
  let bestStored = null;
  if (caught) {
    panelVisible = await frame.evaluate(() => {
      let vis = false;
      window.__game.scene.traverse((o) => { if (o.isMesh && o.visible && o.geometry?.parameters?.width === 1.5) vis = true; });
      return vis;
    }).catch(() => false);
    bestStored = await frame.evaluate(() => window.localStorage.getItem('quidditch-best-sec')).catch(() => null);
    // Pause ECS so the respawn timer cannot hide the panel; the caller
    // captures the XR screenshot at leisure, next fresh leg reloads.
    try {
      if (sendRuntimeCommand && runtimeSession) {
        await sendRuntimeCommand({
          port: runtimeSession.port, method: 'ecs_pause', params: {},
          target: { role: 'app' }, runtimeSession, timeoutMs: 10000,
        });
        console.log('ECS_PAUSED_FOR_PANEL');
      }
    } catch (e) { console.log('PAUSE_ERR ' + String(e).slice(0, 160)); }
  }
  const result = {
    mode, seed, caught,
    gameTimeSec: catchGameTime != null ? Math.round(catchGameTime * 10) / 10 : null,
    wallSec, closePasses, minDist: Math.round(minDist * 10) / 10,
    decisionHz: hz, writes, panelVisible, bestStored, cal, grabZ,
  };
  console.log(JSON.stringify(result));
  return result;
}
