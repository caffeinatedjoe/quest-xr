# Quest Passthrough XR Hello World

A static WebXR demo built with [Three.js](https://threejs.org/).
It is a passthrough (mixed reality) demo: on a Meta Quest 2 it opens an
`immersive-ar` session, so the Quest passthrough camera view shows your real
room around a glowing orb of light and a floating hint panel. There is no
opaque background and no floor grid while in AR — only the orb and the panel
float in the room.

Plain static files only — no build step and no npm. Three.js is loaded from
the pinned CDN version `three@0.171.0` via an import map in `index.html`.
All local paths are relative, so the folder can be dropped straight into a
GitHub Pages site.

## The orb

The floating cube is gone. In its place is a small glowing sphere of light
(about 6 cm across: a warm emissive core, an additive glow sprite, and one
PointLight attached to it — no bloom postprocessing, which would be too
heavy for a Quest 2). It gently pulses and, by default, drifts around you
at roughly 1–2.5 m distance and 0.8–2.2 m height.

Call it to your hand and send it away again:

- **Palm up, flat, to call it.** Hold one hand flat, palm facing up, fingers
  extended, for about a quarter of a second. The orb flies over and hovers
  about 8 cm above your palm. It stays with your hand even if you relax the
  pose — it will not drift off until you push it away (or your hand tracking
  is lost for about 1.5 seconds).
- **Push to send it away.** With the orb hovering over your hand, turn that
  open hand so the palm faces away from you and push it forward quickly.
  The orb launches off in the direction of the push, slows, curves around,
  and settles back into drifting around the room.

No Quest handy (or no hand tracking)? The controller trigger does the same
job: press the trigger once and the orb flies to just above that controller;
press it again and the orb is thrown away along the direction the
controller points. The controller rays and models still work as before.

Outside XR (desktop preview) the orb simply wanders around the desktop
camera, so the preview is not empty.

### Hand tracking on the Quest

The gestures need hand tracking, which must be enabled on the headset:

1. Put your Quest 2 on and open **Settings → Movement → Hand tracking** and
   turn it on (so the headset tracks your hands instead of the controllers).
2. Open this page over HTTPS in the Quest Browser and tap **START AR**.
   The page requests the `hand-tracking` WebXR feature.
3. Put your hands in view of the headset cameras and hold one palm up flat.

If hand tracking is off, the orb still wanders and the controller trigger
fallback (above) still works.

How it works:

- The renderer is created with `alpha: true` and a transparent clear color
  (`setClearColor(0x000000, 0)`), and `scene.background` is set to `null`
  while in AR, so passthrough shows through.
- The entry button is Three.js `ARButton` with `optionalFeatures:
  ['local-floor', 'hand-tracking']`, which requests an `immersive-ar`
  session.
- On `sessionstart` the floor grid is hidden and a class is added to `body`
  so the page background is transparent; on `sessionend` the dark
  background and grid are restored.
- Outside XR the page still renders the scene with the dark background and
  grid. If `immersive-ar` is not supported but `immersive-vr` is, the VR
  button is shown instead as a fallback, with the normal dark background
  and grid. If neither is supported, `#status` explains what to do.
- The pure gesture math lives in `gestures.js` (no Three.js imports, plain
  `{x, y, z}` points), so it can be unit-tested with Node.

## Open on a Meta Quest 2

1. Put your Quest 2 on and open the **Quest Browser**.
2. Go to the HTTPS link for this page (for example, your GitHub Pages URL).
3. Tap **START AR** (the AR / Enter button).
4. Look around: you will see your real room through passthrough, with the
   glowing orb and the "Palm up to call the light. Push to send it away."
   panel floating in it. Hold a hand palm-up and flat to call the orb over,
   then push it away. Or use the controller triggers, and the controller
   rays and models, as described above. Press the menu button on a
   controller (or use the in-headset exit option) to leave AR.

## Run locally

From this directory:

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000> in a browser. The scene renders outside
XR (dark background and grid, with the orb wandering). WebXR passthrough
needs a headset browser over HTTPS, so use the hosted HTTPS link on the
Quest 2 itself.

## HTTPS note

WebXR requires a secure context: the page must be served over HTTPS, or from
`http://localhost`, which browsers treat as secure. On a headset or another
device, use an HTTPS URL (such as GitHub Pages) — plain HTTP on a LAN address
will not allow WebXR.
