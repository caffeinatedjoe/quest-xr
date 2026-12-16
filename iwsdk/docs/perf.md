# Performance gate — Quest 2 budgets and benchmark

## Budgets (Quest 2, both eyes as reported by `renderer.info`)

| Metric | Budget | Why |
| --- | --- | --- |
| Draw calls per frame (XR, both eyes) | ≤ 100 | CPU submission cost; sources target <100–200 (see research.md) |
| Triangles per frame | ≤ 250k | Well under Quest 2 stereo comfort; scene is ~35k |
| Texture memory (estimated RGBA+mips) | ≤ 64 MB | Canvas textures only; actual ~8.5 MB |
| Frame rate target | 72 Hz fixed where offered | 13.9 ms/frame; steady 72 beats fluctuating 90 |

Not gated: JS heap (reported, emulator-only; ~120–170 MB under
SwiftShader/Chromium, not representative of Quest Browser). GC churn is
controlled by construction (no per-frame allocation in systems); there is
no CLI surface for a GC trace, so heap is sampled from `performance.memory`
via the `GameState.heapMb` ECS field when the browser exposes it.

## The benchmark: `npm run perf`

`scripts/perf.mjs` drives the emulator over the IWSDK CLI on a fixed path:
reload → enter XR (controller mode) → sample at start → grip the broom
(squeeze) → push to full speed → sample flying. It prints a table, writes
`perf-results.json`, and exits non-zero on any budget overrun.

- If no dev server is running, the script starts one
  (`iwsdk dev up --ai-mode agent`) and stops only the server it started.
- CI (GitHub Actions, ubuntu): after `npm ci` and
  `npx playwright install chromium`, run `npm run perf`. No GPU is needed;
  draw-call/triangle counts are identical under SwiftShader, but FPS is
  not meaningful there — that is what `?perf=1` on a real headset is for.

## Results

Baseline (before any fix, XR start, controller mode):

- **182 draw calls**, 49,724 triangles, 39 geometries, 7 textures,
  22 programs, 147 meshes.

The two 49-mesh groups under the player rig were the capsule fallback
hands from `src/hands.ts`: 24 cylinder segment meshes + 25 sphere joint
meshes per hand, shown in the emulator when the skinned hand mesh never
arrives. Fixes:

1. Fallback hands → 2 `InstancedMesh`es per hand (segments, joints).
2. Grip hands → 1 merged mesh per hand (was 10 meshes each).
3. Hand material: dropped `transmission` (forces an extra scene render
   on Quest 2) — plain translucency + fresnel rim.

After the hand fix: **44 draw calls**, 28,594 triangles, 35 meshes.

After Bludgers, AI flyers, film-look pitch/towers/hills, walnut Snitch
and the merged broom (final gate, `npm run perf`):

- xr-start: **44 calls**, 34,218 triangles, 20 geometries, 5 textures, 20 programs
- flying-full-speed: **44 calls**, 34,218 triangles
- Texture memory estimate: ~8.5 MB (pitch 1024×384, panels, HUD, glow,
  vignette, wood 256×64; RGBA8 + mip chain)

Per-change cost is small because everything new is instanced or merged:
Bludgers +2 calls, AI riders+Quaffle +2 calls, hills +1, tower drapes +1,
broombalanced by merging its 5 parts into 1.

## Render settings for Quest 2

Set in `QuidditchSystem.init()` before any session starts:

- `renderer.xr.setFramebufferScaleFactor(1.0)` (native)
- `renderer.xr.setFoveation(0.6)` (medium fixed foveation)

Tune these on the headset with the overlay below: if fps < 72, raise
foveation toward 1.0 first, then lower the scale factor (0.9, 0.8…).

## `?perf=1` overlay

Append `?perf=1` to the URL (e.g. the deployed `…/next/?perf=1`). A small
head-locked panel bottom-centre shows fps, frame ms, draw calls and
triangles, refreshed 4×/s. FPS in the headless emulator is meaningless
(SwiftShader); on a Quest 2 it is the real frame rate.

## Snitch catch tuning (step 4 of the brief)

Pursuer models in pure math (`src/snitch-ai.ts` + `src/flight.ts` limits):

- Perfect pursuer (instant velocity toward the snitch, the old node
  test): median ~1 s — unrealistic, kept only as a catchability floor.
- Broom-limited pursuer (72°/s turn cap, climb from pitch, smoothed
  speed): median 8.3 s, max 28 s over 20 seeds.
- Human-skilled pursuer (broom limits + 5 Hz aim refresh, partial lead,
  ~1.5° aim noise): median ~30 s, range 6–110 s, ~4 close passes/run.

Changes made to land in that band: far random spawn (was 5 m from the
player), `FLEE_RADIUS` 8→10 m, `FLEE_SPEED` 11.5→12.4 m/s,
`WANDER_SPEED` 6→7.5 m/s, snitch `MAX_SPEED` 12→13.2 m/s (still below
the player's 14 m/s). Existing node tests still pass unchanged; no test
expectations were edited for this tuning.

Emulator verification used two harnesses. The ~3 s CLI decision loop
could not catch (Snitch flees 12.4 m/s; best close approach 9 m), so a
lower-latency in-page pursuer was added (`scripts/pursuer-run.mjs`, via
`iwsdk browser run --allow-browser-automation`): it steers the rig at
10 Hz under the same broom limits inside the emulator, so the game's
own Snitch AI, catch check, caught panel, round timer and
localStorage best execute for real. Per run (90 s wall cap per run —
the browser lease limit; game clock runs slow under SwiftShader, so
wall time is the comparable figure):

| mode | seed | caught | wall s | game s | close passes | min head dist |
| --- | --- | --- | --- | --- | --- | --- |
| controller | 1 | yes | 37.9 | 53.2* | 1 | 1.3 m |
| controller | 2 | yes | 28.7 | 8.4 | 1 | 0.6 m |
| controller | 3 | no (×2) | 90 cap | — | 1 / 0 | 1.9 / 2.4 m |
| controller | 4 | yes | 61.0 | 25.5 | 1 | 0.8 m |
| controller | 2 (again) | yes | 31.5 | 74.5 | 1 | 0.7 m |
| hand | 1 | yes | 42.2 | 16.4 | 1 | 0.8 m |
| hand | 2 | no | 90 cap | — | 1 | 0.4 m |
| hand | 3 | no | 90 cap | — | 1 | 1.9 m |
| hand | 4 | no | 90 cap | — | 1 | 0.9 m |

*Seed 1 game time includes session lead-in before the seed reset.
On every catch the caught panel was found visible in the scene, the
timer reported the catch time, and `localStorage['quidditch-best-sec']`
updated (53.23 on the first catch, then 8.42). Timeout runs all made
close passes (head within 0.4–2.4 m), consistent with the pure-math
models: catchable every time given enough attempts, but a little
difficult. Hand-mode runs had the fist posed; catches triggered via
the broom tip (the wrist was not the catching part in these runs).

## Polish round 2 — film-look graphics (perf per change)

Baseline entering this round: 44 draw calls, 34,218 triangles, ~8.5 MB
texture estimate. All changes procedural; `npm run perf` re-run after
each group (script texture list in `scripts/perf.mjs` updated to match).

| Change group | Draw calls | Triangles | Texture est. |
| --- | --- | --- | --- |
| Stands/towers/hoops rebuilt (wood/stone canvas textures, bench+post+rail trim as ONE instanced unit-box mesh, large draped banners + secondary bands, taller towers with conical roofs/finials/platform, taller thicker gold hoops with collars/bases), cloudy sky shader, hazier varied hills, richer 2048x768 grass | 44 -> 56 (+12) | 34,218 -> 78,002 (+43,784; trim boxes + taller geometry, both eyes) | 8.5 -> 17.7 MB |
| Banner drape-over-steps fix, hill darkening/jitter, sky softening, wider stand blocks, thicker gold rings | 56 -> 56 | 78,002 (unchanged) | 17.7 MB |
| Broom tail flare (26+14 twigs merged, same 1 mesh), snitch body/wings enlarge, bludger sheen | 56 (unchanged) | +~200 (merged twigs) | 17.7 MB |

Final gate (`npm run perf`): **56 draw calls, 78,002 triangles,
17.7 MB texture estimate** — within budgets (<=100 calls, <=250k tris,
<=64 MB) with headroom. Visual result is in
`/workspace/quest-xr-polish2-{start,flying,towers,bludger}.png`:
tiered wooden stands with bench rows and large house-colour banners
draped over the steps, ~34 m towers with long pointed drapes and
conical roofs (clearly above the ~7 m stands), 12/16/20 m gold hoops,
overcast procedural-cloud sky, hazy ridged hills, striped richer
grass, broom twig tail visible when looking down the stick, larger
golden snitch with silvery wings, sheened black bludgers. Remaining
honest gaps: hills still read pale/simple at distance; banner cloth
is flat-shaded texture (no cloth motion); stand timber is low-poly
boxes with texture; hoop poles are plain bronze cylinders.

## Snitch catch — real-input verification (round 2)

`scripts/pursuer-input.mjs` drives the REAL input path at ~8 Hz
decisions (in-page `__game` state reads; controller squeeze + ray
orientation, or fist + hand orientation, written through the runtime
command transport the CLI/MCP tools use). The rig is never moved
directly. Snitch spawn is seeded per run (scenario prep only).
Runs capped at 80 s per browser-lease leg; totals below are whole
rounds. Earlier legs with the old tuning/law failed (controller
seed 3 three times, minDist 1.3 m; seed 4 once) — causes found:
(1) snitch slid along the boundary at full flee speed, (2) close-range
law aimed the head, not the broom tip, and slowed too early. Fixes:
flee speed 12.4 -> 11.4 m/s (max 13.2 -> 12.2, still < player 14),
flee radius 10 -> 9 m, gentler/shorter jinks, stronger centre pull
near walls, tip-aimed pursuit with distance-scaled gains. Node tests
still pass (45 + 8).

| mode | seed | caught | game s | wall s | close passes | min head dist |
| --- | --- | --- | --- | --- | --- | --- |
| controller | 1 | yes | 55.6 | 54.8 | 0 | 2.3 m |
| controller | 2 | yes | 52.4 | 50.9 | 0 | 2.7 m |
| controller | 3 | yes | 14.1 | 12.9 | 0 | 2.0 m |
| controller | 4 | yes | 95.6 | 124.7 (2 legs) | 0 | 1.4 m |
| hand | 1 | yes | 11.0 | 5 (after calibration) | 0 | 2.3 m |
| hand | 2 | yes | 65.8 | 64.7 | 2 | 1.4 m |
| hand | 3 | yes | 10.2 | 9.0 | 0 | 2.2 m |
| hand | 4 | yes | 60.0 | 58.9 | 0 | 2.0 m |

Decision rate ~8 Hz (663 writes in one 80 s leg). On every catch the
caught panel was visible in the scene (`panelVisible`), the timer
reported the catch time, and with the stored best cleared beforehand
the hand seed-4 catch wrote `59.9887` to
`localStorage['quidditch-best-sec']` (proven save path). Caught-panel
screenshot: `/workspace/quest-xr-polish2-caught.png` (panel "Caught
in 65.8 s", captured on the hand seed-2 catch with ECS paused by the
harness so the 4 s respawn could not hide it; the catch itself was
unassisted). The snitch remains a little difficult — close-range
misses at 1.3-2 m still happen — but every seed now catches within
~95 s game time.

## Snitch catch — difficulty tuning round 3

Diagnosis of the round-2 fast seeds (controller 3 at 14.1 s, hand 1 at
11.0 s, hand 3 at 10.2 s): (1) hover took precedence over flee, so a
player arriving during a hover found the snitch sitting still; the
first hover chance was 9-16 s after spawn, right when the first chase
arrives. (2) Fleeing only started inside 9 m of the head while the
catch check is the broom tip 0.6 m sphere ~1.5 m ahead of the head, so
first passes often connected before flee speed built up. (3) Spawn
could be ~11 m from the start and the wander phases were fixed
constants, so every run opened with the same wander path.

Changes (all in `src/snitch-ai.ts`; `scripts/pursuer-input.mjs` spawn
mirrors `respawnSnitch`, steering unchanged):

- Hover cancels into flee when the player is inside `FLEE_RADIUS`.
- First hover delayed to 16-24 s after spawn (`FIRST_HOVER_*`); later
  hovers keep the 9-16 s spacing.
- Close-range dodge: inside 3.4 m head distance the snitch sidesteps
  perpendicular to the chase at `MAX_SPEED` (12.2 m/s, still below the
  player's 14 m/s) for 0.30 s, then an 8-11 s cooldown with no dodge, so
  a spoiled first pass still leaves a catchable second pass.
- Spawn: radius 0.35-0.85 of the ellipse, resampled to at least 17 m
  from the player start; per-spawn wander phases (`seedA`/`seedB`).
- Stronger flee jinks (0.62/0.35 per axis, 0.4-0.8 s). `FLEE_RADIUS`
  stays 9 m and `FLEE_SPEED` 11.4 m/s: raising the radius to 11 m made
  controller seed 4 uncatchable for the pursuer (>156 s wall).

Node tests gained contracts for hover-cancel, dodge fire/cooldown,
spawn distance, first-hover delay and the speed cap (60 tests pass).

Real-input verification (78 s wall cap per leg). NOTE: this table was measured on an intermediate dodge setting (0.40 s / 6-9 s cooldown); the shipped setting is 0.30 s / 8-11 s. Spot checks on the shipped setting: controller 2 caught 14.9 s, controller 4 caught 17.8 s, hand 4 caught 45.2 s, hand 3 not caught within one 78 s leg. A full re-run on the shipped setting is listed in the section below if present.


| mode | seed | caught | game s | wall s | close passes | min head dist |
| --- | --- | --- | --- | --- | --- | --- |
| controller | 1 | yes | 50.7 | 49.6 | 1 | 1.6 m |
| controller | 2 | yes | 23.0 | 22.1 | 0 | 1.6 m |
| controller | 3 | yes | 67.2 | 66.2 | 1 | 1.8 m |
| controller | 4 | no (2 legs) | — | 78+78 cap | 1 (leg 1) | 1.3 m |
| hand | 1 | yes | 48.2 | 47.1 | 1 | 1.6 m |
| hand | 2 | yes | 43.3 | 42.3 | 0 | 2.3 m |
| hand | 3 | yes | 25.6 | 24.5 | 0 | 1.9 m |
| hand | 4 | no (2 legs) | — | 78+78 cap | 1 (leg 1) | 2.0 m |

On every catch the caught panel was visible and the stored best
updated. Four seeds land in the 43-67 s band and the two former
~10-14 s seeds now take 23-26 s, but seed 4 in both modes timed out
under the automated pursuer despite leg-1 head passes within
1.3-2.0 m (repeated tip misses, then the pursuer loses the snitch
after spoiled passes). Single-run variance of this pursuer is large
(±30 s between otherwise-identical configs), so seed-4 catchability
for a human player — who can reacquire visually after a spoiled pass —
is not disproven, but it is not proven by this harness either. If
seed-4-style timeouts show up in human playtesting, the first lever
is shortening `DODGE_DURATION`/raising `DODGE_COOLDOWN_MIN`, not
raising flee speed.
