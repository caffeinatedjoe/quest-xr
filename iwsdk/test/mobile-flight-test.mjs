// mobile-flight-test.mjs — unit tests for pure quaternion mobile touch-to-fly
// arc steering (src/mobile-flight.ts) and its integration with flight bounds.
// Run: node --experimental-strip-types test/mobile-flight-test.mjs
import * as M from "../src/mobile-flight.ts";
import * as F from "../src/flight.ts";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => {
  ok ? pass++ : fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? "  [" + detail + "]" : ""));
};
const r3 = v => Math.round(v * 1000) / 1000;
const qLen = q => Math.hypot(q.x, q.y, q.z, q.w);

// --- Stick radius & deadzone / normalized mapping ---
{
  check("stick radius clamps small viewport to 70 px", M.mobileStickRadiusPx(300, 600) === 70);
  check("stick radius scales with 0.22 * min(vw, vh) in mid range",
    Math.abs(M.mobileStickRadiusPx(390, 844) - 390 * 0.22) < 1e-6,
    r3(M.mobileStickRadiusPx(390, 844)));
  check("stick radius clamps large tablet/desktop viewport to 120 px",
    M.mobileStickRadiusPx(1024, 768) === 120);

  const s = { x: 0, y: 0 };
  M.mapMobileStick(0, 0, M.MOBILE_STICK_DEADZONE_PX, 100, s);
  check("zero drag -> (0, 0)", s.x === 0 && s.y === 0);

  M.mapMobileStick(8, -8, M.MOBILE_STICK_DEADZONE_PX, 100, s); // dist = 11.31 <= 12
  check("drag inside 12 px deadzone -> (0, 0)", s.x === 0 && s.y === 0);

  M.mapMobileStick(0, -100, M.MOBILE_STICK_DEADZONE_PX, 100, s);
  check("drag straight UP (dy < 0) -> stickY = +1 (positive pitch rate)",
    Math.abs(s.x) < 1e-9 && Math.abs(s.y - 1) < 1e-9, `(${r3(s.x)}, ${r3(s.y)})`);

  M.mapMobileStick(0, 100, M.MOBILE_STICK_DEADZONE_PX, 100, s);
  check("drag straight DOWN (dy > 0) -> stickY = -1 (dive pitch rate)",
    Math.abs(s.x) < 1e-9 && Math.abs(s.y + 1) < 1e-9, `(${r3(s.x)}, ${r3(s.y)})`);

  M.mapMobileStick(100, 0, M.MOBILE_STICK_DEADZONE_PX, 100, s);
  check("drag straight RIGHT (dx > 0) -> stickX = +1 (positive yaw rate)",
    Math.abs(s.x - 1) < 1e-9 && Math.abs(s.y) < 1e-9, `(${r3(s.x)}, ${r3(s.y)})`);

  M.mapMobileStick(-100, 0, M.MOBILE_STICK_DEADZONE_PX, 100, s);
  check("drag straight LEFT (dx < 0) -> stickX = -1 (left yaw rate)",
    Math.abs(s.x + 1) < 1e-9 && Math.abs(s.y) < 1e-9, `(${r3(s.x)}, ${r3(s.y)})`);

  M.mapMobileStick(200, -200, M.MOBILE_STICK_DEADZONE_PX, 100, s);
  const mag = Math.hypot(s.x, s.y);
  check("far diagonal drag saturates smoothly on unit circle",
    Math.abs(mag - 1) < 1e-6 && s.x > 0 && s.y > 0, `mag=${r3(mag)}`);
}

// --- Hold without drag: smooth acceleration forward along -Z ---
{
  const st = M.createMobileFlightState();
  const pos = { x: 0, y: 15, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  const fwd = { x: 0, y: 0, z: -1 };
  M.beginMobileTouch(st, 200, 400);
  const dt = 1 / 60;
  for (let i = 0; i < 180; i++) {
    M.stepMobileFlight(st, {
      dt, viewportWidth: 390, viewportHeight: 844,
      pos, floorY: 0, maxY: F.FLIGHT_BOUNDS.maxY, boundaryTurnDeg: 0,
    }, vel, fwd);
  }
  check("touch & hold accelerates smoothly toward MAX_SPEED along forward (-Z)",
    st.speed > 13.5 && st.speed <= M.MOBILE_MAX_SPEED + 1e-6 &&
    Math.abs(vel.z + st.speed) < 1e-4 && Math.abs(vel.x) < 1e-6 && Math.abs(vel.y) < 1e-6,
    `speed=${r3(st.speed)} vel=(${r3(vel.x)},${r3(vel.y)},${r3(vel.z)})`);
}

// --- Full 360° vertical loop on continuous upward drag (zero gimbal lock / NaN) ---
{
  const st = M.createMobileFlightState();
  const pos = { x: 0, y: 20, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  const fwd = { x: 0, y: 0, z: -1 };
  const up = { x: 0, y: 1, z: 0 };
  M.beginMobileTouch(st, 200, 500);
  M.moveMobileTouch(st, 200, 300); // dy = -200 (full upward drag)

  const dt = 1 / 60;
  let sawStraightUp = false;
  let sawInverted = false;
  let sawStraightDown = false;
  let returnedLevel = false;
  let anyNaN = false;
  let maxNormErr = 0;

  // At 70 deg/s, a 360° loop takes ~5.14 s (+ small input smoothing warmup).
  for (let i = 0; i < 60 * 6; i++) {
    M.stepMobileFlight(st, {
      dt, viewportWidth: 390, viewportHeight: 844,
      // Keep pos mid-air so we test pure quaternion loop without floor/ceiling clamp.
      pos, floorY: -100, maxY: 200, boundaryTurnDeg: 0,
    }, vel, fwd);
    M.quatUp(st.quat, up);

    if (!isFinite(fwd.x) || !isFinite(fwd.y) || !isFinite(fwd.z) ||
        !isFinite(st.quat.x) || !isFinite(st.quat.w) || !isFinite(vel.y)) {
      anyNaN = true;
    }
    maxNormErr = Math.max(maxNormErr, Math.abs(qLen(st.quat) - 1));

    if (!sawStraightUp && fwd.y > 0.98) sawStraightUp = true;
    if (sawStraightUp && !sawInverted && fwd.z > 0.98 && up.y < -0.95) sawInverted = true;
    if (sawInverted && !sawStraightDown && fwd.y < -0.98) sawStraightDown = true;
    if (sawStraightDown && !returnedLevel && fwd.z < -0.98 && Math.abs(fwd.y) < 0.15 && up.y > 0.95) {
      returnedLevel = true;
      break;
    }
  }
  check("continuous upward drag completes full 360° vertical loop without gimbal lock or NaN",
    sawStraightUp && sawInverted && sawStraightDown && returnedLevel && !anyNaN && maxNormErr < 1e-5,
    `up=${sawStraightUp} inv=${sawInverted} down=${sawStraightDown} level=${returnedLevel} nan=${anyNaN} normErr=${maxNormErr.toExponential(2)}`);
}

// --- Left/right drag arcs smoothly in a horizontal circle ---
{
  const st = M.createMobileFlightState();
  const pos = { x: 0, y: 18, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  const fwd = { x: 0, y: 0, z: -1 };
  M.beginMobileTouch(st, 200, 400);
  M.moveMobileTouch(st, 360, 400); // dx = +160 (full right drag)

  const dt = 1 / 60;
  let sawEast = false;
  let sawSouth = false;
  let sawWest = false;
  let returnedNorth = false;
  let maxYDrift = 0;
  let minBank = 0;

  // At 75 deg/s, a 360° circle takes ~4.8 s.
  for (let i = 0; i < 60 * 6; i++) {
    M.stepMobileFlight(st, {
      dt, viewportWidth: 390, viewportHeight: 844,
      pos, floorY: 0, maxY: F.FLIGHT_BOUNDS.maxY, boundaryTurnDeg: 0,
    }, vel, fwd);
    pos.x += vel.x * dt;
    pos.y += vel.y * dt;
    pos.z += vel.z * dt;
    maxYDrift = Math.max(maxYDrift, Math.abs(pos.y - 18));
    minBank = Math.min(minBank, st.bankRad);

    if (!sawEast && fwd.x > 0.98) sawEast = true;
    if (sawEast && !sawSouth && fwd.z > 0.98) sawSouth = true;
    if (sawSouth && !sawWest && fwd.x < -0.98) sawWest = true;
    if (sawWest && !returnedNorth && fwd.z < -0.98) {
      returnedNorth = true;
      break;
    }
  }
  check("right drag arcs smoothly in a full horizontal circle with subtle right bank",
    sawEast && sawSouth && sawWest && returnedNorth && maxYDrift < 1e-4 && minBank < -0.2,
    `E=${sawEast} S=${sawSouth} W=${sawWest} N=${returnedNorth} yDrift=${r3(maxYDrift)} bank=${r3(minBank)}`);
}

// --- Release decelerates toward 0 and gently auto-levels roll & inverted pitch ---
{
  const st = M.createMobileFlightState();
  const pos = { x: 0, y: 25, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  const fwd = { x: 0, y: 0, z: -1 };
  const up = { x: 0, y: 1, z: 0 };

  // Fly up into an inverted mid-loop attitude while also banked.
  M.beginMobileTouch(st, 200, 500);
  M.moveMobileTouch(st, 200, 300);
  const dt = 1 / 60;
  for (let i = 0; i < 60 * 2.6; i++) {
    M.stepMobileFlight(st, {
      dt, viewportWidth: 390, viewportHeight: 844,
      pos, floorY: 0, maxY: 100, boundaryTurnDeg: 0,
    }, vel, fwd);
  }
  M.quatUp(st.quat, up);
  const wasInverted = up.y < -0.5;
  const speedBeforeRelease = st.speed;

  // Release finger and simulate 1.5 s.
  M.endMobileTouch(st);
  for (let i = 0; i < 60 * 1.5; i++) {
    M.stepMobileFlight(st, {
      dt, viewportWidth: 390, viewportHeight: 844,
      pos, floorY: 0, maxY: 100, boundaryTurnDeg: 0,
    }, vel, fwd);
  }
  M.quatUp(st.renderQuat, up);
  check("releasing mid-loop decelerates speed toward 0 and gently levels back upright",
    wasInverted && speedBeforeRelease > 12 && st.speed < 0.2 && up.y > 0.95 && Math.abs(fwd.y) < 0.15 && Math.abs(st.bankRad) < 0.02,
    `wasInv=${wasInverted} spd=${r3(speedBeforeRelease)}->${r3(st.speed)} upY=${r3(up.y)} fwdY=${r3(fwd.y)}`);
}

// --- Floor & ceiling smooth pitch-away ---
{
  // Diving toward floor at y=4 m: should smoothly pitch up so nose levels/climbs away from floor.
  const st = M.createMobileFlightState();
  M.resetMobileFlight(st, 0, -35 * Math.PI / 180);
  M.beginMobileTouch(st, 200, 400);
  const pos = { x: 0, y: 4, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  const fwd = { x: 0, y: 0, z: -1 };
  const dt = 1 / 60;
  for (let i = 0; i < 60 * 2; i++) {
    M.stepMobileFlight(st, {
      dt, viewportWidth: 390, viewportHeight: 844,
      pos, floorY: 0, maxY: F.FLIGHT_BOUNDS.maxY, boundaryTurnDeg: 0,
    }, vel, fwd);
    pos.x += vel.x * dt;
    pos.y = Math.max(0, pos.y + vel.y * dt);
    pos.z += vel.z * dt;
  }
  check("diving near terrain floor smoothly curves nose up instead of sticking",
    fwd.y > -0.05 && pos.y >= 0,
    `endFwdY=${r3(fwd.y)} endY=${r3(pos.y)}`);

  // Climbing toward ceiling (55 m) at y=51 m: should smoothly pitch down away from ceiling.
  const stTop = M.createMobileFlightState();
  M.resetMobileFlight(stTop, 0, 35 * Math.PI / 180);
  M.beginMobileTouch(stTop, 200, 400);
  const posTop = { x: 0, y: 51, z: 0 };
  for (let i = 0; i < 60 * 2; i++) {
    M.stepMobileFlight(stTop, {
      dt, viewportWidth: 390, viewportHeight: 844,
      pos: posTop, floorY: 0, maxY: F.FLIGHT_BOUNDS.maxY, boundaryTurnDeg: 0,
    }, vel, fwd);
    F.applyCeilingEase(posTop.y, vel, F.FLIGHT_BOUNDS.maxY);
    posTop.x += vel.x * dt;
    posTop.y = Math.min(F.FLIGHT_BOUNDS.maxY, posTop.y + vel.y * dt);
    posTop.z += vel.z * dt;
  }
  check("climbing near 55 m ceiling smoothly curves nose down away from ceiling",
    fwd.y < 0.05 && posTop.y <= F.FLIGHT_BOUNDS.maxY,
    `endFwdY=${r3(fwd.y)} endY=${r3(posTop.y)}`);
}

// --- Outer stadium turn-back integration on mobile ---
{
  const st = M.createMobileFlightState();
  // Start just outside +X soft boundary (156 m), facing directly outward (+X -> yaw = -pi/2).
  M.resetMobileFlight(st, -Math.PI / 2, 0);
  M.beginMobileTouch(st, 200, 400);
  const pos = { x: 156, y: 20, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  const fwd = { x: 1, y: 0, z: 0 };
  const dt = 1 / 60;
  let returnedInside = false;
  let hitHard = false;

  for (let i = 0; i < 60 * 8; i++) {
    M.quatForward(st.quat, fwd);
    const bTurn = F.boundaryTurnRateDeg(pos, fwd, F.FLIGHT_SOFT_RADII);
    M.stepMobileFlight(st, {
      dt, viewportWidth: 390, viewportHeight: 844,
      pos, floorY: 0, maxY: F.FLIGHT_BOUNDS.maxY, boundaryTurnDeg: bTurn,
    }, vel, fwd);
    pos.x += vel.x * dt;
    pos.y += vel.y * dt;
    pos.z += vel.z * dt;
    if (F.applySoftBounds(pos, vel, F.FLIGHT_HARD_RADII, F.FLIGHT_BOUNDS)) {
      hitHard = true;
    }
    const e = (pos.x / F.FLIGHT_SOFT_RADII.x) ** 2 + (pos.z / F.FLIGHT_SOFT_RADII.z) ** 2;
    if (i > 15 && e < 0.98) {
      returnedInside = true;
      break;
    }
  }
  check("flying outside stadium on mobile curves smoothly back inside FLIGHT_SOFT_RADII",
    returnedInside && !hitHard,
    `returned=${returnedInside} hitHard=${hitHard} end=(${r3(pos.x)},${r3(pos.z)})`);
}

console.log("passed " + pass + ", failed " + fail);
if (fail > 0) process.exit(1);
