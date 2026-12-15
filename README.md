# VR Quidditch — Catch the Snitch

A VR Quidditch game for the Meta Quest 2, built with [Three.js](https://threejs.org/)
(WebXR). You hover on a broom over a big oval pitch — three golden hoops at each
end, house-colour stands all around — and hunt a golden snitch that wanders,
pauses, and darts away when you get close. Catch it with your hand (or the broom
tip) to stop the timer; the best time is kept between visits.

Plain static files only — no build step and no npm. Three.js is loaded from the
pinned CDN version `three@0.171.0` via an import map in `index.html`. All local
paths are relative, so the folder can be dropped straight into any static host
(e.g. GitHub Pages).

## Controls

The broom floats in front of you at waist height at the start. **Grab it** and
steer by moving it — the pose at the moment you grab becomes the neutral pose.

### VR (Quest 2)

- **Grab:** squeeze the grip(s) with your hands near the broom handle. Both
  hands work best; one hand also works (then the broom follows that
  controller's pointing direction and the other hand is free to catch).
- **Dive/climb:** tip the broom nose down to dive, up to climb. Small tilts
  (inside about 5°) do nothing; the effect saturates around 35°.
- **Turn:** twist the broom left/right (rotate your hands) to turn. Leaning
  your head sideways also turns you, so lean into a turn.
- **Speed:** pull the front hand's trigger to throttle up (to about 14 m/s).
  With no trigger you still cruise gently at about 3 m/s while holding the
  broom, so you never feel stuck. Letting go hovers you in place.
- **Catch:** get a hand/controller within about 0.35 m of the snitch (the broom
  tip counts at about 0.6 m). The snitch flees inside 8 m, so approach fast,
  cut corners toward where it will dart, and grab during its occasional pauses.
- **Find it:** listen for its wing-buzz (positional audio) and watch for the
  small gold arrow at the edge of your view when the snitch is off-screen.

### Desktop fallback (preview / testing)

- Click the page to lock the mouse, then move the mouse to look and steer
  the climb/dive (look up = climb, look down = dive).
- **W/S** raise/lower throttle, **Space** boosts to full speed, **A/D** or the
  arrow keys turn, arrow up/down climb/dive. The broom flies automatically.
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
   how-to panel ahead. Grab the broom with both grips and fly.

## How it works / performance

- `index.html` — page shell + pinned `three@0.171.0` import map.
- `main.js` — renderer/session, player rig, XR + desktop input, game loop.
- `flight.js` — pure broom flight math (pitch/turn/throttle/bounds).
  No Three.js import, so Node can test it. Sign conventions: positive
  pitch = nose up = climb; positive turn = turn right.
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
