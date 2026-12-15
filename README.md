# Quest Passthrough XR Hello World

A static WebXR "hello world" page built with [Three.js](https://threejs.org/).
It is a passthrough (mixed reality) demo: on a Meta Quest 2 it opens an
`immersive-ar` session, so the Quest passthrough camera view shows your real
room around a spinning cube and a floating "Hello, Quest!" panel, with
controller rays and controller models. There is no opaque background and no
floor grid while in AR — only the cube and the panel float in the room.

Plain static files only — no build step and no npm. Three.js is loaded from
the pinned CDN version `three@0.171.0` via an import map in `index.html`.
All local paths are relative, so the folder can be dropped straight into a
GitHub Pages site.

How it works:

- The renderer is created with `alpha: true` and a transparent clear color
  (`setClearColor(0x000000, 0)`), and `scene.background` is set to `null`
  while in AR, so passthrough shows through.
- The entry button is Three.js `ARButton` with `optionalFeatures:
  ['local-floor']`, which requests an `immersive-ar` session.
- On `sessionstart` the floor grid is hidden and a class is added to `body`
  so the page background is transparent; on `sessionend` the dark
  background and grid are restored.
- Outside XR the page still renders the scene with the dark background and
  grid. If `immersive-ar` is not supported but `immersive-vr` is, the VR
  button is shown instead as a fallback, with the normal dark background
  and grid. If neither is supported, `#status` explains what to do.

## Open on a Meta Quest 2

1. Put your Quest 2 on and open the **Quest Browser**.
2. Go to the HTTPS link for this page (for example, your GitHub Pages URL).
3. Tap **START AR** (the AR / Enter button).
4. Look around: you will see your real room through passthrough, with the
   cube and the "Hello, Quest!" panel floating in it. Use the controllers
   to see the ray lines and controller models. Press the menu button on a
   controller (or use the in-headset exit option) to leave AR.

## Run locally

From this directory:

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000> in a browser. The scene renders outside
XR (dark background and grid). WebXR passthrough needs a headset browser
over HTTPS, so use the hosted HTTPS link on the Quest 2 itself.

## HTTPS note

WebXR requires a secure context: the page must be served over HTTPS, or from
`http://localhost`, which browsers treat as secure. On a headset or another
device, use an HTTPS URL (such as GitHub Pages) — plain HTTP on a LAN address
will not allow WebXR.
