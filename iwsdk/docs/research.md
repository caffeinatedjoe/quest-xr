# Research notes — VR Quidditch (IWSDK port)

Short notes gathered 2026-12-15. Web sources plus the installed IWSDK
reference corpus (`npx @iwsdk/cli reference search`). No copyrighted film
assets were used; the film-look section describes the look in words only.

## Quidditch rules and roles

A match is two teams of seven on a large oval pitch (about 500 ft × 180 ft
in the books; the films use a wider oval). Each end has three hoops of
different heights on tall poles.

- **Chasers (3):** carry the scarlet Quaffle (10 points) and throw it
  through the opponent's hoops. The Quaffle is a soft red ball, roughly
  football-sized.
- **Keeper (1):** guards the three hoops, like a goalkeeper.
- **Beaters (2):** carry short bats and hit the two Bludgers (heavy black
  iron balls, about 10 inches across) away from teammates and toward
  opponents. Bludgers fly on their own and try to knock players off their
  brooms; getting hit is temporary and never ends the match by itself.
- **Seeker (1):** hunts the Golden Snitch, a walnut-sized golden ball with
  thin silvery wings. Catching it is worth 150 points and ends the match.
- Two Bludgers per match. No points are scored with them; they are a hazard
  and a defensive weapon.

Sources:

- Wikipedia, "Quidditch" — teams, roles, scoring:
  https://en.wikipedia.org/wiki/Quidditch
- Wizard Harbor, "Quidditch rules explained":
  https://wizardharbor.com/lore/quidditch-rules-explained
- Hogwarts Universe, "Quidditch":
  https://www.hogwarts-universe.info/quidditch/

Game implication for this port: the player is the Seeker. Bludgers should
threaten the player periodically, be dodgeable, and never kill or end the
round. Chasers/Keeper/Quaffle are atmosphere only in this port.

## WebXR + three.js performance on Quest 2 (standalone)

Key points, in the order they usually matter:

1. **Frame budget.** At 72 Hz a frame must finish in about 13.9 ms (11.1 ms
   at 90 Hz). Everything — JS, scene submission, GPU — fits in that budget,
   and the scene is drawn twice, once per eye.
2. **Draw calls first.** Too many draw calls is the most common CPU-side
   failure. Batch repeated objects into `InstancedMesh`, merge static
   geometry, and keep the both-eyes total low (working targets in the
   sources: under 100–200 calls).
3. **Pixels second.** If GPU-bound, lower the render scale with
   `renderer.xr.setFramebufferScaleFactor()` (must be set before the XR
   session starts) — e.g. 0.75–0.9 — and/or use fixed foveation with
   `renderer.xr.setFoveation(1)` (0 = full resolution, 1 = maximum
   foveation; edges render at lower resolution). Measure first: if frames
   are cheap at tiny render scale, the app is CPU/draw-call bound; if a
   small scale increase breaks the frame rate, it is pixel-bound.
4. **Frame rate.** Read `session.frameRate` / `supportedFrameRates` on
   device and request 72 Hz with `updateTargetFrameRate(72)` if offered: a
   steady 72 fps beats a fluctuating 90 fps. (Meta's WebXR docs currently
   describe a 90 fps default on Quest 2; verify on the owner's headset with
   the `?perf=1` overlay.)
5. **Triangles and overdraw.** Keep stereo triangles modest (working
   ceiling around 250–300k; this scene is far below). Transparent,
   full-screen or large overlapping surfaces cost fill rate on tile-based
   GPUs; keep transparencies small and depth-write off where possible.
6. **Shadows are expensive.** Real-time shadow maps are a poor fit for the
   Quest 2 budget here; prefer baked/cheap lighting, hemisphere +
   directional light without shadows, and contact/blob shadows.
7. **Textures.** Compressed textures (KTX2/Basis) cut memory and bandwidth
   on Quest, but this app's textures are a handful of small procedural
   canvases (a few MB total), so compression is not worth the pipeline
   cost. Keep canvas textures modest, mipmapped, and few.
8. **GC churn.** No allocation in the per-frame loop: preallocate vectors
   and buffers in `init()`, reuse plain-object scratch state, avoid
   closures and array building per frame. This app already follows that
   pattern; new systems must too.
9. **LOD/instancing.** One `InstancedMesh` per repeated part (stands,
   banners, poles) instead of hundreds of meshes. Level-of-detail is
   unnecessary at this triangle count.

Sources:

- Turbl, "WebXR performance on Meta Quest: how to hit 72 fps":
  https://turbl.dev/blog/webxr-performance-on-meta-quest
- Quest WebXR performance & draw-call instancing (three.js technique):
  https://gamecrew.ai/techniques/three/webxr-quest-performance-instancing
- three.js `XRManager.setFoveation` / `setFramebufferScaleFactor`
  (installed `@iwsdk/reference` corpus, `@types/three` XRManager):
  `npx @iwsdk/cli reference search '{"query":"setFoveation framebuffer scale Quest performance"}'`

Budgets adopted for this port (see `docs/perf.md`): ≤100 draw calls per
frame as reported by `renderer.info`/render-stats in XR (both eyes), ≤250k
triangles, ≤64 MB estimated texture memory, fixed 72 Hz target where the
headset offers it.

## Film look (descriptions only; no film assets)

Owner's aesthetic direction: match the look of Quidditch in the Harry
Potter films, re-created procedurally. Evoke, don't copy: no film stills,
logos, crests, or trademarks.

- **Pitch and setting.** A lush green oval pitch set in open Scottish
  Highlands terrain: rolling hills and distant mountains under a heavy,
  overcast sky. The books' pitch is 500 × 180 ft with a small centre
  circle; the films widen the oval and enlarge the centre circle, with
  three goal hoops of varied heights at each end on golden poles about
  50 ft up.
- **Stands and towers.** Raised spectator stands wrap the pitch, and tall
  towers (notably at the corners/ends) are draped in house-colour fabric;
  a spectator/coach box sits on top of the main tower. In the films the
  whole ground is decorated in all four house colours: scarlet/gold,
  green/silver, blue/bronze, yellow/black (plain colours only — no crests).
- **Hoops.** Three golden rings per end, each on its own very tall pole,
  at three different heights (low, middle, high).
- **Sky and light.** Overcast and moody: soft grey-blue sky, diffused
  daylight, muted greens. Flat, shadow-light look — fine for a no-shadow
  Quest budget.
- **Balls.** The Snitch is walnut-like (small, squashed-sphere, golden)
  with thin, silvery, fast-flapping wings. Bludgers are plain black iron
  balls. The Quaffle (if shown) is a plain scarlet ball.
- **Broom.** A classic twig-bristle broom: straight wooden handle, a
  bundled fan of twigs/bristles at the rear bound with cord — not a
  modern moulded-stick look.

Sources (descriptions and stills pages; no assets taken):

- Harry Potter Wiki (Fandom), "Hogwarts Quidditch pitch":
  https://harrypotter.fandom.com/wiki/Hogwarts_Quidditch_pitch
- Quidditch Questions, "What is Quidditch?":
  https://www.quidditchquestions.com/what-is-quidditch/
- Wikipedia, "Quidditch" (pitch dimensions, hoop heights):
  https://en.wikipedia.org/wiki/Quidditch

How the film look maps to the perf gate: towers, draped banners, hoops,
hills and sky are all cheap instanced/merged geometry and one sky dome, so
they fit the budget. No shadow maps (overcast light justifies soft blob
shadows). Textures stay procedural canvas (grass, wood) or vertex colours.
