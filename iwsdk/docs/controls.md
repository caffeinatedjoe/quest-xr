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

**Round 3 — grab-relative on Quest 2 (`1ff9809`).** The clutch
landed, but two bugs survived playtest:

1. **Float-away.** Pivot and grip were exponentially smoothed in
   *world* space (`tau` 0.12 / 0.07 s). At 14 m/s that is ~1.7 m
   of lag, so the hip trailed the player. The broom was a scene
   child placed from that lagged world pivot, then the shaft
   direction was lerped and re-anchored on the grip, so the mesh
   missed the hip after the rig moved. A one-frame joint dropout
   kept a *stale world wrist* while the origin flew, which parked
   the broom in the room.
2. **Twitch.** Squeeze/fist going false for a single frame cleared
   `hasNeutral` and recaptured mid-flight. Yaw rate had no extra
   smoothing of its own. Deadzones (4 cm / 5°) were inside Quest 2
   hand-tracking noise.

Fixed: every pose is rig-local; the broom is a child of the
origin; the hip is never low-passed; grip uses One Euro + hold
across holes; a `releaseHoldSec` window refuses to recapture;
yaw/pitch errors are exp-smoothed with dt; deadzones widened.

Smoothing was already `1 − exp(−dt/τ)` (not a fixed alpha) — the
lag was the *space*, not the integrator. Re-grab still resets
neutral, but only after a real release, not a dropout.

**Round 4 — physical walking / turning on Quest 2.** Rig-local
poses stopped the float-away, but three frame-of-reference bugs
survived playtest:

1. **Backwards flight.** Speed was already ≥ 0, but velocity was
   applied along the XR origin's −Z (`rig.rotation.y`). Physically
   turning 180° in the room left that axis *behind* the user, so
   "forward" speed flew them backwards. Grab also **froze** body
   yaw in that stale origin frame, so a whole-body turn with the
   hands in front looked like a 180° stick deflection and spun
   the yaw rate into saturation.
2. **Orbital swing.** In-game turning rotated the origin around
   its tracking-space `(0, 0)`. After the user walked a metre in
   the room, that pivot was a metre from their head, so a turn
   swung them sideways/backwards in an arc.
3. **Broom tip vs bristles.** `Object3D.lookAt` (not Camera/Light)
   aims local **+Z** at the target. The broom tip is local −Z
   and the bristles are +Z, so looking at `centre + dir` pointed
   the bristles forward and the tip at the hip. The look-at
   target is `centre − dir` so the tip leads along pivot→grip.

Fixed: the control frame is **headset-tied** (body yaw snaps to
head yaw while grabbing, eases toward it while idle). Flight
heading is `rigYaw + bodyYaw` — the direction the user faces —
never a stale origin −Z. Extra reach behind the torso is hover
(no reverse, no trigger-through). In-game yaw rotates around the
head XZ. The broom look-at is `centre − dir` so Object3D +Z
(bristles) aims backward and the tip (−Z) leads along
pivot→grip. The blob shadow sits under the head, not the
tracking origin.

**Round 5 — left/right broom steering on Quest 2.** Round 4's
headset-tied *flight* frame is kept (Joe: "way better"). The
remaining miss was that **yaw rate used that same 1:1 head snap**.
Moving the broom left while looking slightly into the turn (the
natural motion) kept `yawErr ≈ 0`, so `targetTurn` stayed in the
deadzone and the player had to physically rotate in the room to
fly a circle. `rig.rotation.y` *was* wired (`inGameYawDeltaRad` →
`yawRigAroundHead`); the input was being cancelled, not dropped.

Fixed: flight/pivot still snap to the headset. Yaw rate uses a
**steer frame** that freezes while the broom is left/right of the
gaze and only retargets onto the headset while the broom stays in
front of it (whole-body physical turns still cannot invert).
Turn mapping is more sensitive (5°/32°/120°/s) so a held
left/right deflection unmistakably curves the path: farther
left/right → faster turn → tighter circle. No reverse; walking
and yaw-around-head are unchanged.

**Round 6 — diving on Quest 2.** Climbing and left/right turning
from rounds 4–5 stayed good; **going down was incredibly hard.**
Every cause was in the pitch path, not in gravity, ground clamp,
or knockback:

1. **Elevation angle, not stick Y.** Pitch was
   `elev(grip) − elev(grab)` with `elev = asin(y / |offset|)`. A
   comfortable waist/chest grab above the hip pivot
   (`pivotHeightRatio = 0.50`) already sits at **+25° to +50°**.
   Raising the arm from there is easy (Quest 2 sees it, lots of
   shoulder room). Lowering 8 cm toward the stomach — still well
   above the hips — is only ~7° of elevation, **inside the 8°
   deadzone**. To get a real dive you had to drop the hand toward
   the thighs.
2. **Second deadzone in `climbRate`.** `pitchControlDeg` zeroed
   ±8°, then `flight.ts` subtracted another ±5° and required
   `vy = speed · tan(effectivePitch)`. Combined deadzone ~13° of
   elevation, and at hover / tucked-in reach `speed` was 0 so
   `vy` was 0 even if pitch had made it through.
3. **Throttle coupled into pitch.** Extra reach increases `|offset|`
   and therefore *lowers* `asin(y/len)` — or, when you extend the
   arm from a chest grab, the hand also rises toward the shoulder
   and cancels that. Either way, forward speed and dive fought.
   Lowering the hand also tucks (less extra reach) so the speed
   term in `climbRate` killed the dive you were asking for.
4. **Quest 2 tracking + anatomy.** Pushing the fist down toward
   the hips is cramped and falls off the bottom of the hand
   cameras. `stepGripLocalHold` then **freezes the last higher
   grip** for `releaseHoldSec`, which is an upward bias; a longer
   hole drops the grab. The fix is not to track through the
   floor — it is to treat a modest drop that *stays in view* as
   a full dive.

Fixed: pitch is **body-local ΔY vs the grab pose** (3 cm
deadzone, 10 cm saturate, linear to ±35°). Forward extra-reach
no longer changes pitch. XR vertical speed uses that mapped
angle directly (no second deadzone) with a 5 m/s hover floor, so
8 cm down from a chest grab dives at hover and at speed, matching
the same 8 cm up. Climb, turn, headset flight frame, steer frame,
forward-only, yaw-around-head, and tip-leads are unchanged.

**Round 7 — diving still too slow on Quest 2 (controllers).**
Round 6 made an 8 cm hand drop *register* as a dive, and
left/right / climbing stayed good, but Joe: *"Diving isn't
working any better"* — looking down, lowering the hand, and
pitching the controller straight at the floor still crawled.
Three remaining causes:

1. **Controller pitch was ignored.** `game.ts` only read
   `gripSpaces[side].getWorldPosition()`. Pointing the handle
   nose at the floor did nothing.
2. **Hover dive was still `5 · tan(35°) ≈ −3.5 m/s`.** Tucking
   the hand toward the torso also killed extra-reach, so you
   fell back to that floor. A 6 cm drop mapped to 15° →
   **−1.34 m/s**. Climbing at 10–14 m/s × tan(35°) was 3–7×
   faster, because raising the arm extends reach.
3. **Looking down ate ΔY.** `offset.y = grip.y − pivot.y` and
   `pivot.y = head.y · 0.50` every frame. A 10 cm head dip
   dropped the pivot 5 cm and cancelled half the hand drop
   (an 8 cm drop became 3 cm — the deadzone).

Fixed: pitch ΔY is **rig-local `grip.y − neutralGripY`**
(captured at grab, independent of live `head.y`). Controllers
add grip-space **−Z pitch vs grab** (8° / 38°), combined with
the hand-drop command by whichever has larger |magnitude| — so
a nose-down handle full-dives with a still hand, and a lowered
hand full-dives with a level wrist. XR `vy` is a **direct
mapping** (`diveHoverSpeedMps` 11 at hover, scaling to 14 at
full speed), not `tan()`. A modest 6 cm drop or 20° handle
tilt already descends ~4–6 m/s; full dive at hover is −11 m/s.
Climb, turn, headset flight frame, steer frame, forward-only,
yaw-around-head, and tip-leads are unchanged. Flat-page
desktop pointer flight uses `mobile-flight.ts`. `broom-control.ts`
still has no three.js import.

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
  hand-relative. We record the grab-time pivot→hand vector in
  the headset frame (so a still hand is hover) but **keep that
  frame tied to the headset** while held — a physical turn in
  the room must not invert into backwards flight. In-game yaw
  is applied to the origin, not to the stick, so steering does
  not feed back.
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
is the joystick origin; extra reach is forward-only throttle;
angular offset is rate-control steering; radial + angular
deadzones; headset-tied *flight* frame (smoothed idle, snapped
while grabbing) with a frozen *steer* frame so looking into a
turn cannot cancel yaw rate; yaw the origin around the head; no
camera roll; existing speed vignette.

## Model

WebXR exposes head pose + hands/controllers only, so the body is
estimated:

1. **Body yaw.** Stored **relative to the rig** (horizontal
   headset yaw minus origin yaw). While idle, a low-pass of
   head yaw (tau `bodyYawSmoothTauSec`) so a glance does not
   yank the parked broom. While grabbing it **snaps to the
   headset** — Joe's frame "follows the user around." A
   whole-body turn in the room keeps extra-reach / forward
   flight in front of the rider and cannot invert into
   backwards flight. In-game turning yaws the origin, not
   this value, so steering does not feed back.
2. **Steer yaw.** Separate from body yaw. Captured at grab
   (same as the headset). While the broom stays in front of
   the gaze (`steerRetargetDeadzoneDeg`) it follows body yaw
   so a physical turn cannot invert the stick. While the
   broom is held left or right of the gaze it **freezes**, so
   looking into the turn cannot cancel yaw rate. Holding the
   broom left (even with a still head, and even while looking
   slightly that way) continuously yaws the origin around the
   head XZ; farther left → faster rate → tighter circle.
   Same for right.
3. **Body pivot** (hip/crotch), in **rig-local**. Below the
   **current** head XZ at a fraction of head height above the
   origin floor (`floorY` = 0), shifted slightly backward along
   *body* forward. Follows physical walking; never a room-fixed
   point. **Not smoothed** — a low-pass here is what lagged the
   hip in flight.
4. **Grip point**, in **rig-local**. The gripping
   hand/controller (wrist for tracked hands, grip space for
   controllers). The hand that started the grab is locked
   (`gripHandMask`) so a second hand joining, or one dropping for
   a frame, cannot jump the point to a midpoint. Intent:
   controller squeeze (`InputComponent.Squeeze`) or tracked-hand
   fist (debounced in `hand-gesture.ts`), latched via
   `nextGrabLatched`. The local grip is One Euro filtered; a
   missing sample holds the last good local point for
   `releaseHoldSec` instead of feeding a stale world wrist.
5. **Neutral pose.** Rising edge of the latch: store the current
   pivot→hand vector in the **steer** frame, the **rig-local grip
   Y**, and (controllers) the grip-space −Z elevation. That pose
   is hover. A real re-grab records a new neutral; a one-frame
   dropout does **not**. Live `head.y` / `pivot.y` never shift
   the vertical reference.
6. **Broom mesh** is a **child of the XR origin**, placed along
   pivot→grip in rig-local every frame: shaft through the grip at
   broom-local Z `gripLocalZ`, tip (−Z) along that vector. No
   grip → neutral forward pose pinned at the local hip (also the
   desktop pose). Visual only — it does not drive speed.
7. **Flight heading** is `wrap(rigYawRight + bodyYaw)`: the
   direction the user is facing, not origin −Z. Speed is clamped
   ≥ 0. Extra reach with the broom behind the torso (`body.z ≤
   0`) is hover.
8. **In-game yaw** rotates the origin **around the head XZ**
   (`yawRigAroundHead` / `inGameYawDeltaRad`) so walking off
   the tracking origin cannot produce an orbital swing. A
   held left/right broom is a continuous yaw *rate* in this
   sense, not a one-shot heading offset.

## Formulas

All angles/signs follow `flight.ts` (yawRight: forward −Z = 0,
right = +90°; pitch + = climb). `offset = grip − pivot`,
`reach = |offset|`. Body-local: +X right, +Y up, +Z forward.

- **Speed:** `extra = reach − grabReach`. 0 at/below
  `reachDeadzoneM`, smoothstep to `maxSpeedMps` at
  `reachFullExtraM` (default 0.30 m, same as the old push-to-full).
  Pulling back to or inside the grab distance is hover. If the
  current vector is in the rear hemisphere of the headset frame
  (`body.z ≤ 0`), speed is 0 (no reverse, no trigger boost).
  Otherwise trigger adds `trigger·boost`, clamped to
  `maxSpeedMps`. Flight velocity is along the headset heading,
  never a negative multiple of origin −Z.
- **Yaw error** is measured in the **steer frame**, not the
  headset-snapped body yaw: `wrap(steerYaw(offset) −
  steerYaw(neutral))`, then exp-smoothed with
  `yawInputSmoothTauSec` (`1 − exp(−dt/τ)`, same result at 72
  and 90 Hz). While `|yaw vs headset − yawNeutral| ≤
  steerRetargetDeadzoneDeg` the steer frame copies body yaw
  (physical turn / still hands). Otherwise it freezes, so a
  look into the turn cannot zero the error. **Turn rate**: 0
  inside `yawDeadzoneDeg`, then linear to `maxTurnDegPerSec`
  at `yawSaturateDeg`. Left of the grab direction is a
  negative rate (left / CCW three.js Y); right is positive.
  Farther deflection → faster |rate| → tighter
  `speed / |ω|` circle. Hover (speed 0) still rotates the
  view.
- **Pitch:** two commands, then whichever has larger |magnitude|
  (so they cannot cancel when they agree, and either input can
  full-dive alone):
  1. Rig-local **grip Y vs grab** (`grip.y − neutralGripY`),
     mapped 0 inside `pitchDeadzoneM` (3 cm), linear to
     ±`pitchSaturateDeg` at `pitchSaturateM` (10 cm). **Not**
     `grip.y − live pivot.y` — looking/leaning down must not
     eat the hand drop. Forward extra-reach does not change
     this. Tracked hands use this path only (no stable pointing
     axis).
  2. Controllers: grip-space **−Z elevation vs grab**
     (`ctrlPitch − neutralCtrlPitchDeg`), 0 inside 8°, linear
     to ±`pitchSaturateDeg` at 38°. Pointing the handle at the
     floor is a full dive even if the hand barely lowered.
  Combined command is linearly smoothed with
  `pitchInputSmoothTauSec`. XR `broomFlightVelocity` maps it
  **directly** to `vy` (`n · cap`, `cap` from
  `diveHoverSpeedMps` 11 at hover to `diveFullSpeedMps` 14 at
  full speed) — **no `tan()`, no second angular deadzone**.
  Full dive at hover is −11 m/s; a 6 cm drop or 20° handle
  tilt is already ~4–6 m/s. `RIG_BOUNDS.minY = 0` softly clamps
  a fast dive onto the pitch.
- **Release** (no grip for longer than `releaseHoldSec`): all
  targets 0; existing output smoothing
  (`SPEED_SMOOTHNESS`/`TURN_SMOOTHNESS`) coasts to hover. A
  shorter hole keeps the grab and the last local grip.
- **Desktop** (non-XR): same click-and-drag pointer flight as mobile
  (`mobile-flight.ts`); the broom follows the rider quaternion while
  dragging and rests at the pivot when idle.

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
ends it. A one-frame false squeeze is absorbed by
`releaseHoldSec` (0.18 s) so it cannot recapture the neutral pose
or spike yaw.

Latch (`nextGrabLatched` in `flight.ts`): the *first* grab also
requires the source within 0.4 m of the shaft, so a fist across
the room does nothing. Once held, drifting off the handle (pushing
the stick) does **not** release; only ending intent for longer
than `releaseHoldSec` does.

## Tunables (`BROOM_CONTROL_CONFIG` in `src/broom-control.ts`)

| Key | Default | Meaning |
| --- | --- | --- |
| `pivotHeightRatio` | 0.50 | Pivot height / head height above floor |
| `pivotBackOffsetM` | 0.06 m | Pivot shift backward along body yaw |
| `pivotSmoothTauSec` | 0 s | Unused (hip is rigid in rig-local) |
| `gripOneEuroMinCutoffHz` | 1.2 Hz | One Euro baseline on local grip |
| `gripOneEuroBeta` | 0.03 | One Euro speed coefficient |
| `gripOneEuroDCutoffHz` | 1.0 Hz | One Euro derivative cutoff |
| `gripSmoothTauSec` | 0.08 s | Extra local exp low-pass after One Euro |
| `releaseHoldSec` | 0.18 s | Dropout window before a real release |
| `bodyYawSmoothTauSec` | 0.45 s | Idle body-yaw follow of the head |
| `yawInputSmoothTauSec` | 0.12 s | Yaw-error exp smoothing |
| `pitchInputSmoothTauSec` | 0.12 s | Pitch-error exp smoothing |
| `gripLocalZ` | −0.20 m | Grip point on broom local axis (tip −Z) |
| `neutralGripReachM` | 0.35 m | Parked synthetic grip ahead of pivot |
| `reachDeadzoneM` | 0.06 m | Extra reach that still counts as hover |
| `reachFullExtraM` | 0.30 m | Extra reach at full 14 m/s |
| `yawDeadzoneDeg` / `yawSaturateDeg` | 5° / 32° | Turn mapping (steer frame; modest left/right is already a real rate) |
| `steerRetargetDeadzoneDeg` | 5° | Hands this close to headset forward retarget the steer frame (physical turn) |
| `pitchDeadzoneM` / `pitchSaturateM` | 0.03 / 0.10 m | Vertical stick travel vs grab-time grip Y (3 cm noise floor; 10 cm is full climb/dive, above the hips) |
| `pitchSaturateDeg` | 35° | Mapped pitch command at full ΔY or full handle tilt |
| `ctrlPitchDeadzoneDeg` / `ctrlPitchSaturateDeg` | 8° / 38° | Controller handle tilt vs grab (nose-down is a dive even with zero hand drop) |
| `diveHoverSpeedMps` / `diveFullSpeedMps` | 11 / 14 | Direct |vy| at full dive: 11 m/s hovering, 14 m/s at top speed |
| `maxSpeedMps` / `maxTurnDegPerSec` | 14 / 120 | Speed matches `flight.ts`; XR turn is faster so a held steer is an unmistakable circle |
| `triggerBoostMaxMps` | 4 | Controller trigger boost on top of extra-reach speed |

The broom is parented to the XR origin and placed from the unsmoothed
local hip, so it cannot trail the player. Hand jitter is killed by
One Euro + the yaw/pitch taus above, not by dragging the hip.

Tune on Quest 2 playtest (Joe): widen `reachDeadzoneM` if a still
hand creeps forward, lower `reachFullExtraM` if full speed needs
too much arm, raise `yawInputSmoothTauSec` if the horizon still
twitches, raise `releaseHoldSec` if dropouts still recapture.
Raise `maxTurnDegPerSec` (or lower `yawSaturateDeg`) if a held
left/right still does not feel like a circle; raise
`steerRetargetDeadzoneDeg` only if physical turns invert the
stick, never above a deflection that should already be turning.

If you grab with the arm already at full extension you cannot add
more reach — tuck and re-grab; the new pose is the new hover.

Lower the broom ~6–10 cm from wherever you grabbed (stomach is
enough; you do not need to reach the hips) **or** pitch the
controller nose toward the floor to dive. The same raise / nose
up climbs. Looking down no longer cancels the drop. If a still
hand bobbles altitude, widen `pitchDeadzoneM` a centimetre; if
full dive still needs too much arm, lower `pitchSaturateM`
(never so far that a noise-sized drop saturates). If handle-tilt
dives too eagerly, widen `ctrlPitchDeadzoneDeg`; if a full
nose-down still feels slow, raise `diveHoverSpeedMps`.
