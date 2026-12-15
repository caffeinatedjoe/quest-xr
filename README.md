# Quest XR Hello World

A static WebXR "hello world" page built with [Three.js](https://threejs.org/).
It shows a spinning cube and a floating "Hello, Quest!" panel in VR, with
controller rays and controller models.

Plain static files only — no build step and no npm. Three.js is loaded from
the pinned CDN version `three@0.171.0` via an import map in `index.html`.
All local paths are relative, so the folder can be dropped straight into a
GitHub Pages site.

## Open on a Meta Quest 2

1. Put your Quest 2 on and open the **Quest Browser**.
2. Go to the HTTPS link for this page (for example, your GitHub Pages URL).
3. Tap **Enter VR**.
4. Look around with the headset, and use the controllers to see the ray lines
   and controller models. Press the menu button on a controller (or use the
   in-headset exit option) to leave VR.

## Run locally

From this directory:

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000> in a browser.

## HTTPS note

WebXR requires a secure context: the page must be served over HTTPS, or from
`http://localhost`, which browsers treat as secure. On a headset or another
device, use an HTTPS URL (such as GitHub Pages) — plain HTTP on a LAN address
will not allow WebXR.
