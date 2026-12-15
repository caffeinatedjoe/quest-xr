// In-emulator scripted pursuer (lower-latency harness for step 4).
// Runs inside the managed browser via `iwsdk browser run`: steers the
// player rig toward the Snitch at 10 Hz under broom flight limits
// (turn <=70 deg/s, climb from pitch, smoothed speed <=14 m/s), so the
// game's own Snitch AI, catch check, caught panel, round timer and
// localStorage best all execute for real. Input mode (controller/hand)
// is set by the caller via the CLI before this runs; seed variation is
// the Snitch spawn point. Env: PURSUER_MODE, PURSUER_SEEDS (csv).

function mulberry(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export async function run({ page }) {
  // The app runs in a child frame of the managed page; find it.
  let target = page;
  for (let i = 0; i < 40; i++) {
    const frames = page.frames();
    let found = null;
    for (const f of frames) {
      try { if (await f.evaluate(() => typeof window.__game === 'object')) { found = f; break; } } catch { /* retry */ }
    }
    if (found) { target = found; break; }
    await page.waitForTimeout(500);
  }
  page = target;
  const mode = process.env.PURSUER_MODE || 'controller';
  const seeds = (process.env.PURSUER_SEEDS || '1,2,3,4').split(',').map(Number);
  const results = await page.evaluate(async ({ mode, seeds }) => {
    function mulberry(seed) {
      let a = seed >>> 0 || 1;
      return () => {
        a |= 0; a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const wrap = (a) => ((a + 180) % 360 + 360) % 360 - 180;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const g = window.__game;
    if (!g) return [{ error: 'no __game' }];
    document.getElementById('enter-xr')?.click();
    await sleep(2500);
    const out = [];
    for (const seed of seeds) {
      // Wait for a live snitch, then place this seed's spawn.
      for (let w = 0; w < 80 && !g.getState().snitchAlive; w++) await sleep(250);
      const rng = mulberry(seed * 7919 + 13);
      const s = g.snitch;
      const ang = rng() * Math.PI * 2;
      const rad = 0.3 + rng() * 0.45;
      s.pos.x = Math.cos(ang) * rad * 52;
      s.pos.z = Math.sin(ang) * rad * 19;
      s.pos.y = 5 + rng() * 11;
      s.vel.x = 0; s.vel.y = 0; s.vel.z = 0;
      s.mode = 'wander';
      g.rig.position.set(0, 0, 0.5);
      g.rig.rotation.set(0, 0, 0);
      const startCatches = g.getState().catches;
      const t0 = performance.now();
      let speed = 0;
      let last = performance.now();
      let closePasses = 0, wasClose = false, minDist = Infinity, caught = false, catchGameTime = null;
      while (performance.now() - t0 < 90000) {
        const now = performance.now();
        const dt = clamp((now - last) / 1000, 0.001, 0.1);
        last = now;
        const st = g.getState();
        if (st.catches > startCatches) { caught = true; catchGameTime = st.timeSec; break; }
        if (!st.snitchAlive && st.catches > startCatches) { caught = true; catchGameTime = st.timeSec; break; }
        const ry = g.rig.rotation.y;
        const fwd = { x: -Math.sin(ry), z: -Math.cos(ry) };
        const head = { x: g.rig.position.x, y: g.rig.position.y + 1.6, z: g.rig.position.z };
        const tip = { x: head.x + fwd.x * 1.75, y: head.y - 0.65, z: head.z + fwd.z * 1.75 };
        const sp = g.snitch.pos, sv = g.snitch.vel;
        const dHead = Math.hypot(sp.x - head.x, sp.y - head.y, sp.z - head.z);
        minDist = Math.min(minDist, dHead);
        if (dHead < 2) wasClose = true;
        else if (wasClose && dHead > 4) { closePasses++; wasClose = false; }
        const lead = clamp(dHead / 14, 0, 1.0) * 0.8;
        const tx = sp.x + sv.x * lead, ty = sp.y + sv.y * lead, tz = sp.z + sv.z * lead;
        const dx = tx - tip.x, dy = ty - tip.y, dz = tz - tip.z;
        const desiredYaw = Math.atan2(dx, -dz) * 180 / Math.PI;
        const curYaw = Math.atan2(fwd.x, -fwd.z) * 180 / Math.PI;
        const diff = wrap(desiredYaw - curYaw);
        const turn = clamp(diff, -70 * dt, 70 * dt);
        g.rig.rotation.y -= turn * Math.PI / 180;
        const targetSpeed = Math.abs(diff) > 60 ? 8 : 14;
        speed += (targetSpeed - speed) * (1 - Math.exp(-2.5 * dt));
        const elev = clamp(Math.atan2(dy, Math.hypot(dx, dz)) * 180 / Math.PI, -30, 30);
        const vy = speed * Math.tan(elev * Math.PI / 180);
        const nry = g.rig.rotation.y;
        const nf = { x: -Math.sin(nry), z: -Math.cos(nry) };
        g.rig.position.x += nf.x * speed * dt;
        g.rig.position.z += nf.z * speed * dt;
        g.rig.position.y += vy * dt;
        // Soft bounds (same ellipse/height as flight.ts applySoftBounds).
        const px = g.rig.position.x, pz = g.rig.position.z;
        const e = (px * px) / (60 * 60) + (pz * pz) / (22.5 * 22.5);
        if (e > 1) { const sc = 1 / Math.sqrt(e); g.rig.position.x *= sc; g.rig.position.z *= sc; }
        g.rig.position.y = clamp(g.rig.position.y, 0, 26);
        await sleep(100);
      }
      let panelVisible = false;
      if (caught) {
        await sleep(400);
        g.scene.traverse((o) => {
          if (o.isMesh && o.visible && o.geometry?.parameters?.width === 1.5) panelVisible = true;
        });
      }
      out.push({
        mode, seed,
        caught,
        gameTimeSec: catchGameTime != null ? Math.round(catchGameTime * 10) / 10 : null,
        wallSec: Math.round((performance.now() - t0) / 100) / 10,
        closePasses, minDist: Math.round(minDist * 10) / 10,
        catchesTotal: g.getState().catches,
        panelVisible,
        bestSec: g.getState().bestSec,
        bestStored: window.localStorage.getItem('quidditch-best-sec'),
      });
      await sleep(500);
    }
    return out;
  }, { mode, seeds });
  console.log(JSON.stringify(results, null, 2));
  return results;
}
