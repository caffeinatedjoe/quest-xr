// Perf gate: scripted fixed-path benchmark in the IWER emulator.
//
// Path: reload -> enter XR (controller mode) -> sample at start ->
// grab broom (squeeze) -> push to full speed -> sample flying ->
// release. Samples render-stats (renderer.info as reported in XR,
// both eyes) plus the GameState ECS counters (heap via
// performance.memory where the browser exposes it).
//
// Budgets (docs/perf.md): <=100 draw calls, <=250k triangles,
// <=64 MB estimated texture memory. Exits non-zero on overrun and
// writes perf-results.json.
//
// CI: on a headless ubuntu runner this script starts the dev server
// itself (`iwsdk dev up --ai-mode agent`) if none is running and
// stops only the server it started. Chromium comes from the repo's
// Playwright install (`npx playwright install chromium`).

import { execFile } from 'node:child_process';
import { spawn } from 'node:child_process';
import { writeFileSync, readdirSync, existsSync } from 'node:fs';

const BUDGETS = { drawCalls: 100, triangles: 250000, textureMemMb: 64 };
// Procedural canvas textures in the app (w x h). Texture memory is
// estimated at RGBA8 + full mip chain (x4/3); render-stats reports
// only the texture count, not sizes.
const CANVAS_TEXTURES = [
  [2048, 768], // pitch grass (stripes/markings/baked AO+shadows)
  [512, 512], // heraldic house-banner atlas (Pass 3, 2×2 houses)
  [512, 256], // broom HUD
  [1024, 384], // caught panel
  [256, 256], // comfort vignette
  [512, 128], // broom wood grain (hero ash/mahogany)
  [1024, 1024], // terrain macro Highlands bake (Pass 4)
  [2048, 512], // cyclorama panorama atlas (Pass 4)
  [512, 512], // conifer canopy for forest mounds (Pass 4)
  [128, 128], // tileable FBM flame noise (tower braziers + dragon breath)
  // Removed in visual overhaul: stand wood / tower stone / castle stone /
  // highland backdrop canvas textures — replaced by CC0 image PBR below.
];
// Image textures in public/assets/ (Pass 5: KTX2 UASTC + full mips).
// Disk files are scanned so the estimate cannot drift from what ships.
// .ktx2 estimates at 1.0 byte/px (ASTC 4x4 on Quest 2 Adreno 650 /
// BC7 on desktop); uncompressed webp/png/jpg at 4.0 bytes/px; both
// with the x4/3 mip-chain factor. Canvas textures stay at 4.0 bpp.
const IMAGE_TEXTURES = []; // [w, h, bytesPerPixel]
{
  const dir = 'public/assets';
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /\.(ktx2|webp|jpe?g|png)$/i.test(f)) : [];
  for (const f of files) {
    // Grass albedo is never uploaded (terrain uses the baked macro
    // canvas + tiled grass detail normal since Pass 4) and the file
    // no longer ships; skip defensively if it ever reappears.
    if (f.startsWith('grass_albedo_512.')) continue;
    const sky = f.includes('2048x1024');
    const bpp = /\.ktx2$/i.test(f) ? 1.0 : 4.0;
    IMAGE_TEXTURES.push(sky ? [2048, 1024, bpp] : [512, 512, bpp]);
  }
}
const textureMemMb =
  CANVAS_TEXTURES.reduce((a, [w, h]) => a + w * h * 4 * (4 / 3), 0) / 1048576 +
  IMAGE_TEXTURES.reduce((a, [w, h, bpp]) => a + w * h * bpp * (4 / 3), 0) / 1048576;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cli(args, timeoutMs = 90000) {
  return new Promise((resolve) => {
    execFile('npx', ['@iwsdk/cli', ...args], { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err) return resolve({ ok: false, error: String(err).slice(0, 400) });
      try {
        const start = stdout.indexOf('{');
        const end = stdout.lastIndexOf('}');
        resolve(JSON.parse(stdout.slice(start, end + 1)));
      } catch {
        resolve({ ok: false, error: 'unparseable CLI output' });
      }
    });
  });
}

async function devReady() {
  const r = await cli(['dev', 'status'], 30000);
  return r?.data?.state?.browserCommandReady === true;
}

async function ensureServer() {
  if (await devReady()) return false;
  console.log('perf: no dev server ready — starting `iwsdk dev up --ai-mode agent`');
  execFile('npx', ['@iwsdk/cli', 'dev', 'up', '--ai-mode', 'agent', '--timeout', '120000'], { timeout: 150000 }, () => {});
  for (let i = 0; i < 36; i++) {
    await sleep(5000);
    if (await devReady()) return true;
  }
  throw new Error('dev server did not become browserCommandReady');
}

let startedByScript = false;

async function gameStateEntity() {
  const r = await cli(['ecs', 'find', '--input-json', JSON.stringify({ withComponents: ['GameState'], limit: 5 })]);
  return r?.data?.result?.entities?.[0]?.entityIndex ?? null;
}

async function sample(name, entity) {
  await cli(['browser', 'screenshot', '--input-json', '{}', '--output-file', 'screenshots/perf-sample.png'], 60000);
  const stats = await cli(['scene', 'render-stats', '--input-json', '{}']);
  const gsRes = entity != null
    ? await cli(['ecs', 'query', '--input-json', JSON.stringify({ entityIndex: entity, components: ['GameState'] })])
    : null;
  const gs = gsRes?.data?.result?.components?.[0]?.values ?? {};
  const s = stats?.data?.result ?? {};
  return {
    name,
    calls: s.calls ?? null,
    triangles: s.triangles ?? null,
    geometries: s.geometries ?? null,
    textures: s.textures ?? null,
    programs: s.programs ?? null,
    meshCount: s.meshCount ?? null,
    jsHeapMb: typeof gs.heapMb === 'number' && gs.heapMb > 0 ? Math.round(gs.heapMb * 10) / 10 : null,
    speed: gs.speed ?? null,
    grabbed: gs.grabbed ?? null,
  };
}

async function main() {
  startedByScript = await ensureServer();
  const results = { budgets: BUDGETS, textureMemMbEstimate: Math.round(textureMemMb * 10) / 10, samples: [], startedByScript };

  await cli(['browser', 'reload', '--input-json', '{}'], 60000).catch(() => {});
  await sleep(4000);
  const entity = await gameStateEntity();
  // Set controller mode BEFORE entering XR so the session never
  // renders hand-mode frames (whose GLB/fallback programs would
  // compile into the cumulative program count even though the
  // measured steady state is controller mode).
  await cli(['xr', 'set-input-mode', '--input-json', JSON.stringify({ mode: 'controller' })]);
  await cli(['xr', 'enter', '--input-json', '{}']);
  await sleep(2000);
  results.samples.push(await sample('xr-start', entity));

  // Grab-relative: the pose at squeeze is hover, so we must actually
  // latch (near the shaft) THEN push extra −Z past reachDeadzoneM or
  // the 'flying-full-speed' sample is just another parked frame.
  async function gs() {
    if (entity == null) return {};
    const r = await cli(['ecs', 'query', '--input-json', JSON.stringify({ entityIndex: entity, components: ['GameState'] })]);
    return r?.data?.result?.components?.[0]?.values ?? {};
  }
  const grabZs = [-0.5, -0.35, -0.65, -0.2, -0.8];
  let grabbed = false;
  for (const z of grabZs) {
    await cli(['xr', 'set-transform', '--input-json', JSON.stringify({ device: 'controller-right', position: { x: 0.1, y: 0.95, z } })]);
    await cli(['xr', 'set-gamepad-state', '--input-json', JSON.stringify({ device: 'controller-right', buttons: [{ index: 1, value: 1, touched: true }] })]);
    await sleep(900);
    const st = await gs();
    if (st.grabbed) { grabbed = true; break; }
  }
  if (!grabbed) console.log('perf: WARN never latched a grab (latch/path broken?)');
  // Extra ~0.35 m of reach → saturates at 14 m/s (deadzone 6 cm, full 30 cm).
  await cli(['xr', 'set-transform', '--input-json', JSON.stringify({ device: 'controller-right', position: { x: 0.1, y: 0.95, z: -0.95 } })]);
  let flyingState = {};
  for (let i = 0; i < 16; i++) {
    await sleep(250);
    flyingState = await gs();
    if ((flyingState.speed ?? 0) > 2 && flyingState.grabbed) break;
  }
  const flying = await sample('flying-full-speed', entity);
  flying.speed = flying.speed ?? flyingState.speed ?? null;
  flying.grabbed = flying.grabbed ?? flyingState.grabbed ?? null;
  results.samples.push(flying);
  if (!flying.grabbed) console.log('perf: WARN flying sample was not grabbed (path broken?)');
  else if (!(flying.speed > 1)) console.log('perf: WARN flying sample had speed ' + flying.speed + ' (stick never left hover)');

  await cli(['xr', 'set-gamepad-state', '--input-json', JSON.stringify({ device: 'controller-right', buttons: [{ index: 1, value: 0, touched: false }] })]).catch(() => {});

  console.log('\n| sample | draw calls | triangles | geometries | textures | programs | JS heap MB |');
  console.log('| --- | --- | --- | --- | --- | --- | --- |');
  for (const s of results.samples) {
    console.log(`| ${s.name} | ${s.calls} | ${s.triangles} | ${s.geometries} | ${s.textures} | ${s.programs} | ${s.jsHeapMb ?? 'n/a'} |`);
  }
  console.log(`| texture memory (est.) | ${textureMemMb.toFixed(1)} MB | budget ${BUDGETS.textureMemMb} MB |`);

  const maxCalls = Math.max(...results.samples.map((s) => s.calls ?? 0));
  const maxTris = Math.max(...results.samples.map((s) => s.triangles ?? 0));
  const failures = [];
  if (maxCalls > BUDGETS.drawCalls) failures.push(`draw calls ${maxCalls} > ${BUDGETS.drawCalls}`);
  if (maxTris > BUDGETS.triangles) failures.push(`triangles ${maxTris} > ${BUDGETS.triangles}`);
  if (textureMemMb > BUDGETS.textureMemMb) failures.push(`texture memory ${textureMemMb.toFixed(1)} MB > ${BUDGETS.textureMemMb} MB`);

  results.failures = failures;
  writeFileSync('perf-results.json', JSON.stringify(results, null, 2));
  console.log('perf: wrote perf-results.json');
  if (failures.length) {
    console.log('perf: BUDGET OVERRUN: ' + failures.join('; '));
    process.exitCode = 1;
  } else {
    console.log('perf: within budget');
  }
}

try {
  await main();
} finally {
  if (startedByScript) {
    console.log('perf: stopping dev server started by this script');
    await cli(['dev', 'down'], 60000).catch(() => {});
  }
}
