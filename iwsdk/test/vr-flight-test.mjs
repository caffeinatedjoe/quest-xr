// vr-flight-test.mjs — unit tests for pure 3D quaternion VR broom flight
// arcing math (src/vr-flight.ts) and its integration with broom-control.ts
// and flight.ts bounds.
// Run: node --experimental-strip-types test/vr-flight-test.mjs
import * as V from "../src/vr-flight.ts";
import * as C from "../src/broom-control.ts";
import * as F from "../src/flight.ts";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => {
  ok ? pass++ : fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? "  [" + detail + "]" : ""));
};
const r3 = v => Math.round(v * 1000) / 1000;
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const qLen = q => Math.hypot(q.x, q.y, q.z, q.w);

function worldHeadPos(rigPos, rigQuat, headLocal) {
  const off = { x: 0, y: 0, z: 0 };
  V.quatRotateVec(rigQuat, headLocal, off);
  return { x: rigPos.x + off.x, y: rigPos.y + off.y, z: rigPos.z + off.z };
}

// --- Pitch rate mapping ---
{
  check("vrPitchRateFromInput(0) === 0", V.vrPitchRateFromInput(0) === 0);
  check("vrPitchRateFromInput(+35) === +70 deg/s",
    near(V.vrPitchRateFromInput(35), V.VR_MAX_PITCH_DEG_PER_SEC),
    r3(V.vrPitchRateFromInput(35)));
  check("vrPitchRateFromInput(-35) === -70 deg/s",
    near(V.vrPitchRateFromInput(-35), -V.VR_MAX_PITCH_DEG_PER_SEC),
    r3(V.vrPitchRateFromInput(-35)));
  check("vrPitchRateFromInput clamps past saturate and handles NaN",
    V.vrPitchRateFromInput(99) === V.VR_MAX_PITCH_DEG_PER_SEC &&
    V.vrPitchRateFromInput(-99) === -V.VR_MAX_PITCH_DEG_PER_SEC &&
    V.vrPitchRateFromInput(NaN) === 0);
}

// --- 3D head-pivot rotation keeps world head position fixed ---
{
  const headLocal = { x: 1.5, y: 1.65, z: -0.6 };
  const rigPos = { x: 10, y: 12, z: -4 };
  const q0 = { x: 0, y: 0, z: 0, w: 1 };
  V.quatFromYawPitch(0.35, 0.25, q0);
  const head0 = worldHeadPos(rigPos, q0, headLocal);

  // Pitch +90 deg around local X
  const qPitch90 = { x: 0, y: 0, z: 0, w: 1 };
  V.quatFromAxisAngle(1, 0, 0, Math.PI / 2, qPitch90);
  const q1 = { x: 0, y: 0, z: 0, w: 1 };
  V.quatMultiply(q0, qPitch90, q1);
  V.quatNormalize(q1, q1);
  const outPos = { x: 0, y: 0, z: 0 };
  V.rotateRigAroundHead(rigPos, q0, q1, headLocal, outPos);
  const head1 = worldHeadPos(outPos, q1, headLocal);
  const errPitch = Math.hypot(head1.x - head0.x, head1.y - head0.y, head1.z - head0.z);
  check("3D head-pivot rotation keeps world head fixed on 90° pitch",
    errPitch < 1e-9, `err=${errPitch.toExponential(2)}`);

  // Combined 3D pitch + yaw + roll (arbitrary rotation, including inverted)
  const qArb = { x: 0, y: 0, z: 0, w: 1 };
  V.quatFromAxisAngle(0.4, -0.7, 0.6, 2.3, qArb);
  V.rotateRigAroundHead(rigPos, q0, qArb, headLocal, outPos);
  const head2 = worldHeadPos(outPos, qArb, headLocal);
  const errArb = Math.hypot(head2.x - head0.x, head2.y - head0.y, head2.z - head0.z);
  check("3D head-pivot rotation keeps world head fixed on arbitrary 3D orientation",
    errArb < 1e-9, `err=${errArb.toExponential(2)}`);

  // Pure Y-rotation matches yawRigAroundHead bit-for-bit
  const qYaw0 = { x: 0, y: 0, z: 0, w: 1 };
  const qYaw1 = { x: 0, y: 0, z: 0, w: 1 };
  V.quatFromYawPitch(0.3, 0, qYaw0);
  V.quatFromYawPitch(0.3 + Math.PI / 2, 0, qYaw1);
  const out3D = { x: 0, y: 0, z: 0 };
  const out2D = { x: 0, y: 0, z: 0 };
  V.rotateRigAroundHead(rigPos, qYaw0, qYaw1, headLocal, out3D);
  C.yawRigAroundHead(rigPos, 0.3, headLocal, Math.PI / 2, out2D);
  check("rotateRigAroundHead matches yawRigAroundHead for pure yaw",
    near(out3D.x, out2D.x, 1e-9) && near(out3D.y, out2D.y, 1e-9) && near(out3D.z, out2D.z, 1e-9));
}

// --- Continuous upward pitch completes a full 360° vertical loop (zero gimbal lock / NaN) ---
{
  const st = V.createVrFlightState();
  const rigPos = { x: 0, y: 20, z: 0 };
  const headLocal = { x: 0.4, y: 1.65, z: -0.25 };
  const outPos = { x: 0, y: 0, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  const fwd = { x: 0, y: 0, z: -1 };
  const up = { x: 0, y: 1, z: 0 };
  const dt = 1 / 72;

  let sawStraightUp = false;
  let sawInverted = false;
  let sawStraightDown = false;
  let returnedLevel = false;
  let anyNaN = false;
  let maxNormErr = 0;
  let maxHeadPivotErr = 0;

  // At 70 deg/s, a 360° vertical loop takes ~5.14 s.
  for (let i = 0; i < 72 * 6; i++) {
    const headBefore = worldHeadPos(rigPos, st.quat, headLocal);
    V.stepVrFlight(st, {
      dt,
      gripping: true,
      speedMps: 14,
      pitchInputDeg: 35,
      turnRateDeg: 0,
      boundaryTurnDeg: 0,
      bodyYawDeg: 0,
      rigPos,
      headLocal,
      floorY: -100,
      maxY: 200,
    }, outPos, vel, fwd);

    // Head world position before translation must stay fixed by head-pivot.
    const headAfterPivot = worldHeadPos(outPos, st.quat, headLocal);
    maxHeadPivotErr = Math.max(
      maxHeadPivotErr,
      Math.hypot(headAfterPivot.x - headBefore.x, headAfterPivot.y - headBefore.y, headAfterPivot.z - headBefore.z),
    );

    V.quatUp(st.quat, up);
    if (!isFinite(fwd.x) || !isFinite(fwd.y) || !isFinite(fwd.z) ||
        !isFinite(st.quat.x) || !isFinite(st.quat.w) || !isFinite(vel.y)) {
      anyNaN = true;
    }
    maxNormErr = Math.max(maxNormErr, Math.abs(qLen(st.quat) - 1));

    // Verify 3D velocity matches speed * forward3D.
    if (Math.hypot(vel.x - fwd.x * 14, vel.y - fwd.y * 14, vel.z - fwd.z * 14) > 1e-6) {
      anyNaN = true;
    }

    if (!sawStraightUp && fwd.y > 0.98) sawStraightUp = true;
    if (sawStraightUp && !sawInverted && fwd.z > 0.98 && up.y < -0.95) sawInverted = true;
    if (sawInverted && !sawStraightDown && fwd.y < -0.98) sawStraightDown = true;
    if (sawStraightDown && !returnedLevel && fwd.z < -0.98 && Math.abs(fwd.y) < 0.15 && up.y > 0.95) {
      returnedLevel = true;
      break;
    }
  }
  check("continuous upward pitch completes full 360° vertical loop without gimbal lock or NaN",
    sawStraightUp && sawInverted && sawStraightDown && returnedLevel && !anyNaN && maxNormErr < 1e-5,
    `up=${sawStraightUp} inv=${sawInverted} down=${sawStraightDown} level=${returnedLevel} nan=${anyNaN} normErr=${maxNormErr.toExponential(2)}`);
  check("head world position stays fixed during 360° loop rotation pivot",
    maxHeadPivotErr < 1e-6, `maxErr=${maxHeadPivotErr.toExponential(2)}`);
}

// --- Physical room turn (bodyYawDeg = 90°) pitches cleanly along body forward ---
{
  const st = V.createVrFlightState();
  const rigPos = { x: 0, y: 20, z: 0 };
  const headLocal = { x: 0, y: 1.65, z: 0 };
  const outPos = { x: 0, y: 0, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  const fwd = { x: 1, y: 0, z: 0 };
  const dt = 1 / 72;

  // Player physically facing +X (bodyYawDeg = +90), holding broom up (+35 deg) for 0.65 s (~45° pitch).
  for (let i = 0; i < Math.round(0.65 / dt); i++) {
    V.stepVrFlight(st, {
      dt, gripping: true, speedMps: 10, pitchInputDeg: 35,
      turnRateDeg: 0, boundaryTurnDeg: 0, bodyYawDeg: 90,
      rigPos, headLocal, floorY: -100, maxY: 200,
    }, outPos, vel, fwd);
    rigPos.x = outPos.x; rigPos.y = outPos.y; rigPos.z = outPos.z;
  }
  check("bodyYawDeg=+90° upward pitch curves forward along +X/+Y (no sideways Z drift)",
    fwd.x > 0.6 && fwd.y > 0.6 && Math.abs(fwd.z) < 1e-6 && vel.x > 6 && vel.y > 6 && Math.abs(vel.z) < 1e-5,
    `fwd=(${r3(fwd.x)},${r3(fwd.y)},${r3(fwd.z)})`);
}

// --- Zero pitch feedback loop: rig-local grip stays invariant while rig pitches ---
{
  const pivotLocal = { x: 0, y: 0.8, z: 0 };
  const grabGripLocal = { x: 0, y: 1.15, z: -0.35 };
  const session = C.createBroomSession();
  const dt = 1 / 72;
  C.stepBroomSession(session, { gripping: true, headYawDeg: 0, flightYawDeg: 0, dt });
  C.evaluateBroomControl({ pivot: pivotLocal, grip: grabGripLocal, session, triggerValue: 0, gripping: true, ctrlPitchDeg: 0 });

  // Raise hand 6 cm in rig-local space (moderate pitch up, NOT saturated).
  const raisedGripLocal = { x: 0, y: 1.21, z: -0.35 };
  const st = V.createVrFlightState();
  const rigPos = { x: 0, y: 20, z: 0 };
  const headLocal = { x: 0, y: 1.65, z: 0 };
  const outPos = { x: 0, y: 0, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  const fwd = { x: 0, y: 0, z: -1 };

  const pitchRates = [];
  for (let i = 0; i < 72 * 2; i++) {
    C.stepBroomSession(session, { gripping: true, headYawDeg: 0, flightYawDeg: 0, dt });
    const ctl = C.evaluateBroomControl({
      pivot: pivotLocal, grip: raisedGripLocal, session, triggerValue: 0, gripping: true, dt, ctrlPitchDeg: 0,
    });
    V.stepVrFlight(st, {
      dt, gripping: true, speedMps: 10, pitchInputDeg: ctl.pitchDeg,
      turnRateDeg: ctl.turnRateDegPerSec, boundaryTurnDeg: 0, bodyYawDeg: session.bodyYawDeg,
      rigPos, headLocal, floorY: -100, maxY: 200,
    }, outPos, vel, fwd);
    rigPos.x = outPos.x; rigPos.y = outPos.y; rigPos.z = outPos.z;
    if (i > 40) pitchRates.push(st.pitchRateDeg);
  }
  const minR = Math.min(...pitchRates);
  const maxR = Math.max(...pitchRates);
  check("rig-local broom input stays steady during 3D pitching (zero runaway pitch feedback)",
    maxR - minR < 0.5 && maxR < V.VR_MAX_PITCH_DEG_PER_SEC - 10 && minR > 15,
    `pitchRate=${r3(minR)}..${r3(maxR)} deg/s`);
}

// --- Release auto-leveling: levels roll & pitch over ~1.2 s while preserving yaw & head pivot ---
{
  const st = V.createVrFlightState();
  // Start facing yaw = +40 deg (CCW), then pitch 160 deg up (nearly inverted) + 25 deg roll.
  const startYawRad = 40 * Math.PI / 180;
  V.resetVrFlight(st, startYawRad, 0);
  const qPitch = { x: 0, y: 0, z: 0, w: 1 };
  const qRoll = { x: 0, y: 0, z: 0, w: 1 };
  V.quatFromAxisAngle(1, 0, 0, 160 * Math.PI / 180, qPitch);
  V.quatFromAxisAngle(0, 0, 1, 25 * Math.PI / 180, qRoll);
  V.quatMultiply(st.quat, qPitch, st.quat);
  V.quatMultiply(st.quat, qRoll, st.quat);
  V.quatNormalize(st.quat, st.quat);

  const yawBeforeRelease = V.extractUprightYawRad(st.quat);
  const rigPos = { x: 5, y: 25, z: -3 };
  const headLocal = { x: 0.8, y: 1.65, z: -0.4 };
  const headBeforeRelease = worldHeadPos(rigPos, st.quat, headLocal);
  const outPos = { x: 0, y: 0, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  const fwd = { x: 0, y: 0, z: -1 };
  const up = { x: 0, y: 1, z: 0 };
  const right = { x: 1, y: 0, z: 0 };
  const dt = 1 / 72;

  // Simulate 1.3 s after release at speed = 0 (pure auto-leveling).
  for (let i = 0; i < Math.round(1.3 / dt); i++) {
    V.stepVrFlight(st, {
      dt, gripping: false, speedMps: 0, pitchInputDeg: 0,
      turnRateDeg: 0, boundaryTurnDeg: 0, bodyYawDeg: 0,
      rigPos, headLocal, floorY: 0, maxY: 100,
    }, outPos, vel, fwd);
    rigPos.x = outPos.x; rigPos.y = outPos.y; rigPos.z = outPos.z;
  }

  V.quatUp(st.quat, up);
  V.quatRight(st.quat, right);
  const yawAfter = V.extractUprightYawRad(st.quat);
  const yawDiffDeg = Math.abs(F.wrapDeg((yawAfter - yawBeforeRelease) * 180 / Math.PI));
  const headAfter = worldHeadPos(rigPos, st.quat, headLocal);
  const headDrift = Math.hypot(
    headAfter.x - headBeforeRelease.x,
    headAfter.y - headBeforeRelease.y,
    headAfter.z - headBeforeRelease.z,
  );
  check("releasing mid-loop auto-levels pitch & roll back upright over ~1.2 s",
    up.y > 0.98 && Math.abs(fwd.y) < 0.15 && Math.abs(right.y) < 0.15,
    `upY=${r3(up.y)} fwdY=${r3(fwd.y)} rightY=${r3(right.y)}`);
  check("release auto-leveling preserves horizontal yaw heading",
    yawDiffDeg < 2.0, `yawDiff=${r3(yawDiffDeg)} deg`);
  check("release auto-leveling keeps head world position fixed",
    headDrift < 1e-6, `headDrift=${headDrift.toExponential(2)}`);
}

// --- Hover near 0 speed auto-levels when tilted/inverted ---
{
  const st = V.createVrFlightState();
  V.resetVrFlight(st, 0, 50 * Math.PI / 180);
  const rigPos = { x: 0, y: 20, z: 0 };
  const headLocal = { x: 0, y: 1.65, z: 0 };
  const outPos = { x: 0, y: 0, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  const fwd = { x: 0, y: 0, z: -1 };
  const up = { x: 0, y: 1, z: 0 };
  const dt = 1 / 72;

  for (let i = 0; i < Math.round(1.5 / dt); i++) {
    V.stepVrFlight(st, {
      dt, gripping: true, speedMps: 0.1, pitchInputDeg: 0,
      turnRateDeg: 0, boundaryTurnDeg: 0, bodyYawDeg: 0,
      rigPos, headLocal, floorY: 0, maxY: 100,
    }, outPos, vel, fwd);
    rigPos.x = outPos.x; rigPos.y = outPos.y; rigPos.z = outPos.z;
  }
  V.quatUp(st.quat, up);
  check("hovering near 0 speed with neutral stick gently auto-levels back upright",
    up.y > 0.99 && Math.abs(fwd.y) < 0.08, `upY=${r3(up.y)} fwdY=${r3(fwd.y)}`);
}

// --- Floor & ceiling smooth pitch-away ---
{
  // Diving toward terrain floor at y=4 m: smoothly curves nose up instead of sticking.
  const st = V.createVrFlightState();
  V.resetVrFlight(st, 0, -35 * Math.PI / 180);
  const rigPos = { x: 0, y: 4, z: 0 };
  const headLocal = { x: 0, y: 1.65, z: 0 };
  const outPos = { x: 0, y: 0, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  const fwd = { x: 0, y: 0, z: -1 };
  const dt = 1 / 72;

  for (let i = 0; i < 72 * 2; i++) {
    V.stepVrFlight(st, {
      dt, gripping: true, speedMps: 14, pitchInputDeg: 0,
      turnRateDeg: 0, boundaryTurnDeg: 0, bodyYawDeg: 0,
      rigPos, headLocal, floorY: 0, maxY: F.FLIGHT_BOUNDS.maxY,
    }, outPos, vel, fwd);
    rigPos.x = outPos.x + vel.x * dt;
    rigPos.y = Math.max(0, outPos.y + vel.y * dt);
    rigPos.z = outPos.z + vel.z * dt;
  }
  check("diving near terrain floor smoothly pitches nose up away from floor",
    fwd.y > -0.05 && rigPos.y >= 0, `endFwdY=${r3(fwd.y)} endY=${r3(rigPos.y)}`);

  // Climbing toward 55 m ceiling at y=51 m: smoothly curves nose down away from ceiling.
  const stTop = V.createVrFlightState();
  V.resetVrFlight(stTop, 0, 35 * Math.PI / 180);
  const posTop = { x: 0, y: 51, z: 0 };
  for (let i = 0; i < 72 * 2; i++) {
    V.stepVrFlight(stTop, {
      dt, gripping: true, speedMps: 14, pitchInputDeg: 0,
      turnRateDeg: 0, boundaryTurnDeg: 0, bodyYawDeg: 0,
      rigPos: posTop, headLocal, floorY: 0, maxY: F.FLIGHT_BOUNDS.maxY,
    }, outPos, vel, fwd);
    F.applyCeilingEase(outPos.y, vel, F.FLIGHT_BOUNDS.maxY);
    posTop.x = outPos.x + vel.x * dt;
    posTop.y = Math.min(F.FLIGHT_BOUNDS.maxY, outPos.y + vel.y * dt);
    posTop.z = outPos.z + vel.z * dt;
  }
  check("climbing near 55 m ceiling smoothly pitches nose down away from ceiling",
    fwd.y < 0.05 && posTop.y <= F.FLIGHT_BOUNDS.maxY, `endFwdY=${r3(fwd.y)} endY=${r3(posTop.y)}`);
}

// --- Outer stadium turn-back integration in VR 3D mode ---
{
  const st = V.createVrFlightState();
  V.resetVrFlight(st, -Math.PI / 2, 0); // Facing +X directly outward
  const rigPos = { x: 156, y: 20, z: 0 };
  const headLocal = { x: 0.2, y: 1.65, z: -0.1 };
  const outPos = { x: 0, y: 0, z: 0 };
  const vel = { x: 0, y: 0, z: 0 };
  const fwd = { x: 1, y: 0, z: 0 };
  const dt = 1 / 72;
  let returnedInside = false;
  let hitHard = false;

  for (let i = 0; i < 72 * 8; i++) {
    V.vrFlightForward(st.quat, 0, fwd);
    const bTurn = F.boundaryTurnRateDeg(rigPos, fwd, F.FLIGHT_SOFT_RADII);
    V.stepVrFlight(st, {
      dt, gripping: true, speedMps: 14, pitchInputDeg: 0,
      turnRateDeg: 0, boundaryTurnDeg: bTurn, bodyYawDeg: 0,
      rigPos, headLocal, floorY: 0, maxY: F.FLIGHT_BOUNDS.maxY,
    }, outPos, vel, fwd);
    rigPos.x = outPos.x + vel.x * dt;
    rigPos.y = outPos.y + vel.y * dt;
    rigPos.z = outPos.z + vel.z * dt;
    if (F.applySoftBounds(rigPos, vel, F.FLIGHT_HARD_RADII, F.FLIGHT_BOUNDS)) {
      hitHard = true;
    }
    const e = (rigPos.x / F.FLIGHT_SOFT_RADII.x) ** 2 + (rigPos.z / F.FLIGHT_SOFT_RADII.z) ** 2;
    if (i > 15 && e < 0.98) {
      returnedInside = true;
      break;
    }
  }
  check("flying outside stadium in VR 3D mode curves smoothly back inside FLIGHT_SOFT_RADII",
    returnedInside && !hitHard,
    `returned=${returnedInside} hitHard=${hitHard} end=(${r3(rigPos.x)},${r3(rigPos.z)})`);
}

console.log("passed " + pass + ", failed " + fail);
if (fail > 0) process.exit(1);
