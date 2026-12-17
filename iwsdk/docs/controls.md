# Broom controls — grab-relative virtual joystick

XR steering/speed live in `src/broom-control.ts` (pure math, no
three.js; tested by `test/broom-control-test.mjs`). `src/game.ts`
feeds it the smoothed pivot/grip each frame; `src/flight.ts` keeps
the shared velocity, bounds and desktop-throttle math.

## Why the earlier models felt wrong

**Round 1 — point-to-steer (`flight.ts`).** At grab, the *pointing
direction* of the steering hand (controller ray / fist orientation)
became neutral, and speed came from pushing that hand forward of its
grab *position* along rig −Z. Two problems on a Quest 2 with tracked
hands: a fist has no stable “pointing” axis, so the recorded neutral
wandered, and the broom mesh was not attached to the body. You could
also be flying the moment you grabbed if the hand was already ahead
of the grab-point deadzone along −Z — but more often the mismatch
was that orientation and position were two different metaphors.

**Round 2 — absolute pivot→grip (`6413928`).** The broom now draws
from an estimated hip pivot through the grip, which looks right.
Control, though, used the *absolute* pivot→grip vector: reach was
throttle against a fixed `minReachM`, and heading of that vector
against the rig was steering. Grabbing with the arm already out
meant you were already at speed; grabbing with the hand anywhere
but dead ahead of the torso meant you were already turning. The
neutral pose was “tucked and straight ahead,” not “wherever I
grabbed.” Head yaw also pulled the pivot’s back-offset, so a look
around jittered the shaft.

**What was missing:** a clutch. Making a fist / squeezing should
*arm* the broom at the current pose, and that pose should be zero.

## Prior art

Grab-relative / clutch-style / virtual-joystick-from-hand-offset
locomotion is the well-worn answer to “the hand is already
somewhere when I start”:

- **Florian Isikci, *Hand Tracking in WebXR*** (Shed Racer / Maze
  Challenge): pinch anywhere, a 3D joystick appears at the fingers;
  offset from that *anchor* steers and accelerates; release snaps
  back to neutral. “Because the joystick spawns wherever your hand
  happens to be, there is nothing to find.” Dead zone and travel
  are headset-tuned, not emulator-tuned.
  <https://dmnshd.gg/blog/webxr-hand-tracking>
- **Rotu VR, *Hand Tracking in Eolia***: an “OK” pinch drops a HUD
  plane at the pinch origin; a sphere on the index is the stick
  tip; offset of that sphere vs the origin is movement. Speed
  grows with distance from centre; letting go of the pinch stops
  you. Gate + origin + offset.
  <https://medium.com/rotuvr/hand-tracking-in-eolia-a7aecf3abe06>
- **Drag[en]gine `ECBehaviorVRHandLocomotion`**: on finger-to-thumb
  touch, store the hand location relative to the HMD as origin;
  further motion is an imaginary stick (X/Y/Z analog). Dead-zone
  near the origin; *nonlinear* mapping so small motions stay fine
  and large ones still saturate.
  <https://developer.dragondreams.ch/wiki/doku.php/dragengine:modules:dragonscript:behavior_vrhandlocomotion>
- **Meta, *Artificial locomotion input maps***: a **gate** (enter /
  exit locomotion-mode) is required so idle hand pose cannot cause
  Midas-touch motion sickness. Fist / squeeze is our gate; release
  exits.
  <https://developers.meta.com/horizon/design/locomotion-input-maps/>
- **Meta, *Locomotion user preferences***: direction mapping
  options include *initial* head-relative and *initial*
  hand-relative — freeze the reference when the input starts, so
  later head motion does not retarget the stick. We freeze body
  yaw at grab and advance it only by *flight* yaw.
  <https://developers.meta.com/horizon/design/locomotion-user-preferences/>
- **Unity Input System stick deadzone**: radial deadzone, then
  remap the remaining `[min, max]` to `[0, 1]`. Same shape as our
  extra-reach and yaw/pitch maps.
  <https://docs.unity3d.com/Packages/com.unity.inputsystem@1.13/manual/Processors.html>
- **Unity XR Interaction Toolkit locomotion**: Continuous Move
  `Deadzone Min/Max` renormalize after clamp; Grab Move is the
  clutch-to-translate cousin (origin at button-down). Comfort:
  never roll the camera.
  <https://docs.unity3d.com/Packages/com.unity.xr.interaction.toolkit@2.3/manual/locomotion.html>
- **Meta ISDK `ObjectPullProvider`**: speed from how far the
  interactor has moved from its pose *at selection*, with a 2 cm
  dead zone. Same “record at grab, rate from offset” idea.
  <https://developers.meta.com/horizon/documentation/unity/unity-isdk-movement-providers/>

Adopted: fist/squeeze is the gate; the grab-time pivot→hand vector
is the joystick origin; extra reach is throttle; angular offset is
rate-control steering; radial + angular deadzones; body frame that
does not snap to head yaw; no camera roll; existing speed vignette.

## Model

WebXR exposes head pose + hands/controllers only, so the body is
estimated:

1. **Body yaw.** While idle, a low-pass of horizontal head yaw
   (tau `bodyYawSmoothTauSec`) so a glance does not yank the parked
   broom. On grab it **freezes**, then it is advanced by
   `Δ flightYaw` so a held left/right offset keeps turning you and
   does not fight the rig. Looking around never steers.
2. **Body pivot** (hip/crotch). Below the head at a fraction of
   head height above the reference floor, shifted slightly
   backward along *body* forward — not instantaneous head yaw.
   `floorY` is the rig Y, so the pivot stays under the torso at
   altitude.
3. **Grip point.** The gripping hand/controller (wrist for tracked
   hands, grip space for controllers), or the midpoint of both
   when both grip. Grip **intent**: controller squeeze
   (`InputComponent.Squeeze`) or tracked-hand fist (debounced in
   `hand-gesture.ts`), latched via `nextGrabLatched` (initial grab
   must start near the shaft; release is end of intent). Both
   pivot and grip are low-pass smoothed so head bob / hand jitter
   don't shake the broom.
4. **Neutral pose.** Rising edge of the latch: store the current
   pivot→hand vector in the body frame. That pose is hover. A
   re-grab records a new neutral.
5. **Broom mesh** still renders along pivot→grip every frame: shaft
   through the grip at broom-local Z `gripLocalZ`. No grip →
   neutral forward pose pinned at the pivot (also the desktop
   pose). Visual only — it does not drive speed.

## Formulas

All angles/signs follow `flight.ts` (yawRight: forward −Z = 0,
right = +90°; pitch + = climb). `offset = grip − pivot`,
`reach = |offset|`. Body-local: +X right, +Y up, +Z forward.

- **Speed:** `extra = reach − grabReach`. 0 at/below
  `reachDeadzoneM`, smoothstep to `maxSpeedMps` at
  `reachFullExtraM` (default 0.30 m, same as the old push-to-full).
  Pulling back to or inside the grab distance is hover. Trigger
  adds `trigger·boost`, clamped to `maxSpeedMps`.
- **Yaw error** `wrap(bodyYaw(offset) − bodyYaw(neutral))`, **turn
  rate**: 0 inside `yawDeadzoneDeg`, then linear to
  `maxTurnDegPerSec` at `yawSaturateDeg`. Left and right of the
  grab direction give opposite signs.
- **Pitch:** `wrap(elev(offset) − elev(neutral))`; 0 inside
  `pitchDeadzoneDeg`, clamped to ±`pitchSaturateDeg`. Raising the
  hand (or pitching the shaft up) climbs. `flight.ts` `climbRate`
  then applies its matching ±5° deadzone for vertical velocity
  (`vy = speed·tan(effectivePitch)`).
- **Release** (no grip): all targets 0; existing output smoothing
  (`SPEED_SMOOTHNESS`/`TURN_SMOOTHNESS`) coasts to hover.
- **Desktop** (non-XR): unchanged WASD/mouse throttle and pitch;
  the broom rests at the pivot tilted by mouse pitch.

## Grab start / end (fist and squeeze)

Tracked hands (`hand-gesture.ts`): a hand is a **fist** when ≥3 of
index/middle/ring/pinky are curled (tip-to-wrist / knuckle-to-wrist
&lt; 1.05, or proximal-to-tip chord / bone chain &lt; 0.7), **open**
when ≥3 are extended. Thumb is ignored. `createGestureDebouncer`
requires the new fist/open state to persist `GESTURE_HOLD_SEC`
(0.1 s); `unknown` frames (tracking glitch, 2-and-2 fingers) hold
the previous stable value, so a single-frame flicker never grabs
or drops the broom.

Controllers: `InputComponent.Squeeze` pressed is intent; release
ends it. No debounce — the physical button is clean.

Latch (`nextGrabLatched` in `flight.ts`): the *first* grab also
requires the source within 0.4 m of the shaft, so a fist across
the room does nothing. Once held, drifting off the handle (pushing
the stick) does **not** release; only ending intent does.

## Tunables (`BROOM_CONTROL_CONFIG` in `src/broom-control.ts`)

| Key | Default | Meaning |
| --- | --- | --- |
| `pivotHeightRatio` | 0.50 | Pivot height / head height above floor |
| `pivotBackOffsetM` | 0.06 m | Pivot shift backward along body yaw |
| `pivotSmoothTauSec` | 0.12 s | Pivot low-pass |
| `gripSmoothTauSec` | 0.07 s | Grip low-pass |
| `bodyYawSmoothTauSec` | 0.45 s | Idle body-yaw follow of the head |
| `gripLocalZ` | −0.20 m | Grip point on broom local axis (tip −Z) |
| `neutralGripReachM` | 0.35 m | Parked synthetic grip ahead of pivot |
| `reachDeadzoneM` | 0.04 m | Extra reach that still counts as hover |
| `reachFullExtraM` | 0.30 m | Extra reach at full 14 m/s |
| `yawDeadzoneDeg` / `yawSaturateDeg` | 5° / 40° | Turn mapping (matches `flight.ts`) |
| `pitchDeadzoneDeg` / `pitchSaturateDeg` | 5° / 35° | Pitch mapping (matches `flight.ts`) |
| `maxSpeedMps` / `maxTurnDegPerSec` | 14 / 70 | Caps (match `flight.ts`) |
| `triggerBoostMaxMps` | 4 | Controller trigger boost on top of extra-reach speed |

In `game.ts` the shaft direction gets one more short smoothing
(τ≈0.09 s) so grab/release swing instead of snap; the centre stays
anchored on the smoothed grip/pivot.

Tune on Quest 2 playtest (Joe): widen `reachDeadzoneM` if a still
hand creeps forward, lower `reachFullExtraM` if full speed needs
too much arm, widen `yawDeadzoneDeg` if the horizon feels twitchy,
raise `bodyYawSmoothTauSec` if looking around still tugs the
parked broom.

If you grab with the arm already at full extension you cannot add
more reach — tuck and re-grab; the new pose is the new hover.
