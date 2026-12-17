# VR Quidditch — Catch the Snitch (IWSDK port)

A Quest 2 VR Quidditch game built with IWSDK: you are the Seeker. Grab
your broom, fly the pitch, and catch the Golden Snitch. Two Bludgers hunt
you as you fly; a hit knocks you about but never ends the round. Ambient
Chasers, a Keeper and the Quaffle loop the hoops for atmosphere. See
`docs/research.md` for the rules research and film-look notes, and
`docs/perf.md` for the performance gate.

```sh
npm install
npm run dev        # CLI-managed dev server + managed browser
npm run perf       # scripted Quest-budget benchmark (exits non-zero on overrun)
npm test           # pure-math node tests (flight, snitch, bludger, gestures)
npm run typecheck
npm run build
```

## Controls

XR (Quest controllers):

- **Grab the broom:** squeeze grip when a hand is near the handle. With
  tracked hands, make a fist near the handle. The pose at the moment
  you grab is hover — a still hand does not fly.
- **Steer:** move the gripping hand left/right of that grab pose to
  turn; raise or lower it to climb or dive.
- **Speed:** push the hand farther from your body than the grab
  distance to speed up, pull back to slow to a hover. Trigger adds a
  boost. Let go to coast.
- **Catch:** touch the Snitch with a hand/grip or the broom tip.

Desktop: `W`/`S` throttle, `A`/`D` or `←`/`→` turn, `↑`/`↓` climb/dive,
`Space` full speed, mouse (click-drag or pointer lock) to look. Mouse
look alone never moves you.

## Bludgers

Two black iron Bludgers stalk the pitch. Periodically one locks on — you
hear a descending whistle and see it bank toward you — then dives for a
few seconds. Dodge by turning (its homing turn rate is limited). A hit
gives a sideways knockback, a brief slowdown and a wobble (the horizon
never rolls). Never death, never game over.

## Performance overlay

Open the page with `?perf=1` for a small head-locked panel showing fps,
frame ms, draw calls and triangles — use it on a real Quest 2 to check
the frame rate. `npm run perf` enforces the budgets (≤100 draw calls,
≤250k triangles, ≤64 MB textures) in the emulator and in CI; see
`docs/perf.md`.

## Layout

- `src/index.ts` — `World.create()` + system registration
- `src/game.ts` — the game system (flight, grab, HUD wiring, Bludgers)
- `src/flight.ts`, `src/broom-control.ts`, `src/snitch-ai.ts`,
  `src/bludger-ai.ts`, `src/hand-gesture.ts` — pure math modules
  (node-tested, no three/DOM)
- `src/pitch.ts`, `src/broom.ts`, `src/snitch.ts`, `src/bludger.ts`,
  `src/hands.ts`, `src/ai-players.ts`, `src/hud.ts`, `src/audio.ts` —
  procedural visuals and synthesized audio (no external assets)
- `src/game-component.ts` — `GameState` ECS component (speed, catches,
  snitch/bludger state, render counters; readable via `iwsdk ecs query`)
