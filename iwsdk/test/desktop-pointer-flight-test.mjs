// Desktop uses the same mobile-flight pointer math as touch (click-and-drag).
import * as F from "../src/flight.ts";
import * as M from "../src/mobile-flight.ts";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => {
  ok ? pass++ : fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? "  [" + detail + "]" : ""));
};

check("flight.ts has no desktop WASD helpers",
  !("stepDesktopThrottle" in F) && !("isDesktopMovementCode" in F));

const state = M.createMobileFlightState();
M.beginMobileTouch(state, 200, 300);
M.moveMobileTouch(state, 260, 240);
const vel = { x: 0, y: 0, z: 0 };
const fwd = { x: 0, y: 0, z: -1 };
M.stepMobileFlight(
  state,
  {
    dt: 1 / 72,
    viewportWidth: 1280,
    viewportHeight: 720,
    pos: { x: 0, y: 10, z: 0 },
    floorY: 0,
    maxY: 55,
    boundaryTurnDeg: 0,
  },
  vel,
  fwd,
);
check("pointer hold accelerates forward", state.speed > 0.4, state.speed.toFixed(2));
check("drag right yields positive yaw rate", state.yawRateDeg > 0, state.yawRateDeg.toFixed(2));
check("drag up screen yields pitch-up rate", state.pitchRateDeg > 0, state.pitchRateDeg.toFixed(2));

M.endMobileTouch(state);
for (let i = 0; i < 72 * 3; i++) {
  M.stepMobileFlight(
    state,
    {
      dt: 1 / 72,
      viewportWidth: 1280,
      viewportHeight: 720,
      pos: { x: 0, y: 10, z: 0 },
      floorY: 0,
      maxY: 55,
      boundaryTurnDeg: 0,
    },
    vel,
    fwd,
  );
}
check("release eases speed toward 0", state.speed < 1, state.speed.toFixed(2));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);