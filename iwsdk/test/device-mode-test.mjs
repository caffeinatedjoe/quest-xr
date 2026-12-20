// device-mode-test.mjs — unit tests for the flat-page overlay picker
// (src/device-mode.ts): vr, mobile, desktop, and XR check failures.
// Run: node --experimental-strip-types test/device-mode-test.mjs
import { detectDeviceMode } from "../src/device-mode.ts";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => {
  ok ? pass++ : fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? "  [" + detail + "]" : ""));
};

const xr = (result) => ({ isSessionSupported: async () => {
  if (result instanceof Error) throw result;
  return result;
} });
const media = (matching) => (q) => ({ matches: matching.includes(q) });

check("immersive-vr supported -> vr",
  (await detectDeviceMode({ xr: xr(true), matchMedia: media(["(pointer: coarse)"]) })) === "vr");
check("no XR, coarse pointer -> mobile",
  (await detectDeviceMode({ xr: xr(false), matchMedia: media(["(pointer: coarse)"]) })) === "mobile");
check("no XR, hover none -> mobile",
  (await detectDeviceMode({ xr: xr(false), matchMedia: media(["(hover: none)"]) })) === "mobile");
check("no XR, fine pointer with hover -> desktop",
  (await detectDeviceMode({ xr: xr(false), matchMedia: media(["(hover: hover)", "(pointer: fine)"]) })) === "desktop");
check("isSessionSupported rejects -> falls back to mobile check",
  (await detectDeviceMode({ xr: xr(new Error("denied")), matchMedia: media(["(pointer: coarse)"]) })) === "mobile");
check("isSessionSupported rejects, fine pointer -> desktop",
  (await detectDeviceMode({ xr: xr(new Error("denied")), matchMedia: media([]) })) === "desktop");
check("no navigator.xr at all -> desktop",
  (await detectDeviceMode({ matchMedia: media([]) })) === "desktop");
check("xr present without isSessionSupported -> desktop",
  (await detectDeviceMode({ xr: {}, matchMedia: media([]) })) === "desktop");
check("truthy non-true XR result is not vr",
  (await detectDeviceMode({ xr: xr(1), matchMedia: media([]) })) === "desktop");

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
