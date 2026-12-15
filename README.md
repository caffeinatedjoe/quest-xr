# VR Quidditch — Catch the Snitch

A VR Quidditch game for the Meta Quest 2, built with [Three.js](https://threejs.org/)
(WebXR). You stand on a big oval pitch — three golden hoops at each
end, house-colour stands all around — with the broom floating in front of
you, and hunt a golden snitch that wanders,
pauses, and darts away when you get close. Catch it with your hand (or the broom
tip) to stop the timer; the best time is kept between visits.

Plain static files only — no build step and no npm. Three.js is loaded from the
pinned CDN version `three@0.171.0` via an import map in `index.html`. All local
paths are relative, so the folder can be dropped straight into any static host
(e.g. GitHub Pages).

## Controls

The broom floats in front of you at waist height at the start. **Grab it**
with one hand, and that hand becomes the steering hand: wherever it points
next steers the broom, relative to where it pointed when you grabbed. Both
Quest controllers and bare-hand tracking work the same way.

### VR (Quest 2) — controllers or hands

- **Grab:** squeeze a controller grip, or make a fist with hand tracking,
  with that hand near the broom handle (within about 0.4 m). The **first**
  hand to grab is the steering hand; if the other hand also grabs on, it
  just holds on and is ignored for steering. Release is opening the grip /
  opening the hand (a fist or opening must hold for about 100 ms to count,
  so flicker cannot grab or let go for you).
- **Turn:** point the steering hand left or right of where it pointed at
  the grab. Small offsets (inside about 5°) do nothing; the turn saturates
  at about 40° for a full 70°/s. The offset is measured against your body
  heading, so turning your body does not steer for you.
- **Dive/climb:** tilt the steering hand down to dive, up to climb
  (inside about 5° does nothing; saturates around 35°).
- **Speed:** push the steering hand forward from where you grabbed it to
  speed up (full 14 m/s at about 30 cm forward, starting from 0 at the
  grab point). Inside about 4 cm either way the target speed is 0 — a
  hover, not a cruise — and pulling back keeps it at 0. On
  controllers the trigger adds a boost on top (up to +4 m/s, still capped
  at 14 m/s). Speed shows on the HUD on the broom. Letting go decelerates
  smoothly to a hover. Once a hand has grabbed, it keeps holding until
  you release the squeeze or open the hand, even if your hand moves
  beyond the initial grab range while pushing.
- **Catch:** get a hand/controller within about 0.35 m of the snitch (the broom
  tip counts at about 0.6 m). The snitch flees inside 8 m, so approach fast,
  cut corners toward where it will dart, and grab during its occasional pauses.
- **Find it:** listen for its wing-buzz (positional audio) and watch for the
  small gold arrow at the edge of your view when the snitch is off-screen.

### Desktop fallback (preview / testing)

- You start standing still on the pitch. Nothing moves until the first
  movement key press (**W/S/A/D**, the arrow keys, or **Space**); moving
  the mouse alone only rotates your view and never translates you.
- After that first press: click the page to lock the mouse, then move the
  mouse to look and steer the climb/dive (look up = climb, look down = dive).
- **W** raises throttle, **S** lowers it toward 0, **Space** boosts to full
  speed while held, **A/D** or the arrow keys turn, arrow up/down climb/dive.
  Releasing the keys eases to a hover — there is no automatic cruise.
- Outside VR the snitch still flies around. URL options for screenshots:
  `?view=overview` (high above one end, looking down the pitch) and
  `?view=side` (from the stands side).

## Comfort

- The camera horizon **never rolls**: only the rig yaws and translates — the
  camera is never pitched or rolled by flight. Looking around stays yours.
- Motion is exponentially smoothed (no sudden jumps), top speed is capped,
  and the pitch edges and height limits are **soft walls** that slide you
  along them instead of stopping you dead.
- A head-locked **comfort vignette** darkens the edges of your view in
  proportion to speed and turn rate, which eases motion discomfort.
- The broom stays where you leave it when you let go; if you fly away from
  it, it returns to floating in front of you.

## Run locally

From this directory:

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000> in a browser for the desktop preview.
(WebXR needs a secure context: HTTPS, or `http://localhost`.)

## Open on a Meta Quest 2

1. Serve this folder over **HTTPS** (WebXR requires a secure context — a
   plain-HTTP LAN address will not work). GitHub Pages works well.
2. Put your Quest 2 on and open the **Quest Browser** (or Chrome on Quest).
3. Go to the HTTPS link for this page and tap **Enter VR**.
4. You are standing at the pitch with the broom in front of you and the
   how-to panel ahead. Grab the broom (squeeze, or make a fist) and fly.
   Controllers and hand tracking are both supported; translucent stylized
   hands show in either mode.

## How it works / performance

- `index.html` — page shell + pinned `three@0.171.0` import map.
- `main.js` — renderer/session, player rig, XR + desktop input, game loop.
- `flight.js` — pure broom flight math (point-to-steer pitch/turn,
  push-to-speed, smoothing, bounds). No Three.js import, so Node can
  test it. Sign conventions: positive pitch offset = pointing up =
  climb; positive yaw offset = pointing right = turn right; positive
  push = steering hand forward of its grab point.
- `hand-gesture.js` — pure fist/open classification from tracked-hand
  joints (knuckle/tip curl ratios) with a ~100 ms debouncer. No Three.js.
- `hands.js` — translucent Quest-home-style hand material (pale
  fresnel-rim physical material), the tracked-hand mesh setup, a joint
  capsule fallback, and procedural controller grip hands.
- `snitch-ai.js` — pure snitch AI (wander / flee / hover). No Three.js.
- `pitch.js` — oval pitch (procedural canvas grass), hoops, instanced
  stands/banners/towers, gradient sky dome, fog and lights.
- `broom.js` — the broom mesh the player grabs and steers with.
- `snitch.js` — snitch mesh, flapping wings, glow, trail, catch burst.
- `hud.js` — start panel, broom timer/speed HUD, "Caught in NN.N s" panel.
- `audio.js` — synthesised WebAudio chime and positional wing-buzz.

Performance notes for Quest 2 (target 72 fps): opaque sky (no passthrough),
no shadow maps (one cheap blob shadow under the player), no bloom, instanced
stands/banners, preallocated buffers, and no per-frame object allocation in
the hot loop. The scene is well under 150 draw calls (`window.__renderer`
is exposed so you can read `renderer.info.render.calls`).

The snitch tops out around 11–12 m/s against your 14 m/s, so it is catchable
with good flying — especially since it pauses now and then.

## HTTPS note

WebXR requires a secure context: the page must be served over HTTPS, or from
`http://localhost`, which browsers treat as secure. Use the hosted HTTPS link
on the Quest 2 itself.
