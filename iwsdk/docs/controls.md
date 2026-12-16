# Broom controls — pivot→grip model

XR steering/speed live in `src/broom-control.ts` (pure math, no
three.js; tested by `test/broom-control-test.mjs`). `src/game.ts`
feeds it the smoothed pivot/grip each frame; `src/flight.ts` keeps
the shared velocity, bounds and desktop-throttle math.

## Prior art (brief research)

- **BroomsticksVR** — hold trigger to move (fuller = faster), steer
  by pointing the broomstick. Closest to this model.
- **Little Witch Academia VR: Broom Racing** — point the controller
  in the direction of travel; seated play recommended.
- **Ultrawings 2 / Meta Flap Frenzy sample** — hands physically on
  the stick/throttle; arm extension and tuck change speed/posture.
- Comfort consensus (e.g. Virtual Skies, TailSpin VR): stable
  horizon, never roll the camera, ease speed in and out.

Adopted: broom points where pivot→grip points, reach is the
throttle, trigger stays a boost, rig yaws only (no camera roll),
existing speed vignette retained.

## Model

WebXR exposes head pose + hands/controllers only, so the body is
estimated:

1. **Body pivot** (hip/crotch). Below the head at a fraction of
   head height above the reference floor, shifted slightly
   backward along head yaw. `floorY` is the rig Y — the rig-local
   ground plane that travels with flight altitude — so the pivot
   stays under the torso while flying instead of sinking toward
   world y=0.
2. **Grip point**. The gripping hand/controller (wrist for tracked
   hands, grip space for controllers), or the midpoint of both
   when both grip. Grip intent is unchanged: controller squeeze
   (`InputComponent.Squeeze`) or tracked-hand fist (debounced in
   `hand-gesture.ts`), latched via `nextGrabLatched` (initial grab
   must start near the shaft). Both pivot and grip are low-pass
   smoothed so head bob / hand jitter don't shake the broom.
3. **Broom mesh** renders along pivot→grip every frame: shaft
   through the grip at broom-local Z `gripLocalZ`, tip forward past
   the grip, bristles behind the pivot. No grip → neutral forward
   pose pinned at the pivot (also the desktop pose).

## Formulas

All angles/signs follow `flight.ts` (yawRight: forward −Z = 0,
right = +90°; pitch + = climb). `offset = grip − pivot`,
`reach = |offset|`, `dir = offset/reach`.

- **Yaw error** `wrap(yawRight(dir) − headingDeg)`, **turn rate**:
  0 inside `yawDeadzoneDeg`, then linear to `maxTurnDegPerSec` at
  `yawSaturateDeg`. Rig-free: hand and heading rotate together, so
  steering doesn't feed back. Gated to 0 below `minReachM`.
- **Pitch**: `elevation = asin(dir.y)`; 0 inside
  `pitchDeadzoneDeg` or below `minReachM`, clamped to
  ±`pitchSaturateDeg`. `flight.ts` `climbRate` then applies its
  matching ±5° deadzone and 35° saturation for vertical velocity
  (`vy = speed·tan(effectivePitch)`).
- **Speed**: `t = clamp((reach − minReach)/(maxReach − minReach))`,
  smoothstep `t²(3−2t)`, `speed = maxSpeed·shaped + trigger·boost`,
  clamped to `maxSpeedMps`. `maxReach = clamp(0.52·headHeight,
  0.60, 0.95) m`. Hand pulled in → hover; arm extended → fast.
- **Release** (no grip): all targets 0; existing output smoothing
  (`SPEED_SMOOTHNESS`/`TURN_SMOOTHNESS`) coasts to hover.
- **Desktop** (non-XR): unchanged WASD/mouse throttle and pitch;
  the broom just rests at the pivot tilted by mouse pitch.

## Tunables (`BROOM_CONTROL_CONFIG` in `src/broom-control.ts`)

| Key | Default | Meaning |
| --- | --- | --- |
| `pivotHeightRatio` | 0.50 | Pivot height / head height above floor |
| `pivotBackOffsetM` | 0.06 m | Pivot shift backward along head yaw |
| `pivotSmoothTauSec` | 0.12 s | Pivot low-pass |
| `gripSmoothTauSec` | 0.07 s | Grip low-pass |
| `gripLocalZ` | −0.20 m | Grip point on broom local axis (tip −Z) |
| `neutralGripReachM` | 0.35 m | Parked synthetic grip ahead of pivot |
| `minReachM` | 0.30 m | Reach deadzone (hover / no steer) |
| `maxReachHeadFraction` | 0.52 | Full-speed reach / head height |
| `maxReachMinM` / `maxReachMaxM` | 0.60 / 0.95 m | Reach clamp band |
| `yawDeadzoneDeg` / `yawSaturateDeg` | 4° / 45° | Turn mapping |
| `pitchDeadzoneDeg` / `pitchSaturateDeg` | 5° / 40° | Pitch mapping |
| `maxSpeedMps` / `maxTurnDegPerSec` | 14 / 70 | Caps (match `flight.ts`) |
| `triggerBoostMaxMps` | 4 | Controller trigger boost on top of reach speed |

Invariant: `maxReach + gripLocalZ < 0.77` (bristle binding local Z)
keeps the pivot on the wooden shaft and the bristles behind the
body at full reach. In `game.ts` the shaft direction gets one more
short smoothing (τ≈0.09 s) so grab/release swing instead of snap;
the centre stays anchored on the smoothed grip/pivot.

Tune on Quest 2 playtest (Joe): raise `minReachM` if neutral grip
creeps forward, lower `maxReachHeadFraction` if full speed needs
too much arm, widen `yawDeadzoneDeg` if the horizon feels twitchy.

Sources: [BroomsticksVR](https://espii.itch.io/broomsticksvr?ac=3puyjq5TkvG) ·
[Little Witch Academia VR review](https://thisgengaming.com/2021/01/05/little-witch-academia-vr-broom-racing-review/) ·
[Ultrawings 2](https://compoundvr.com/games/ultrawings-2/) ·
[Meta Flap Frenzy sample](https://developers.meta.com/vr/documentation/web/web-sample-flap-frenzy/)
