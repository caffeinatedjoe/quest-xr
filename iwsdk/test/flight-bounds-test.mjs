import * as F from "../src/flight.ts";
import { inGameYawDeltaRad, yawRigAroundHead } from "../src/broom-control.ts";

let pass = 0, fail = 0;
const check = (name, ok, detail = "") => {
  ok ? pass++ : fail++;
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? "  [" + detail + "]" : ""));
};
const r3 = v => Math.round(v * 1000) / 1000;

// --- Constants & backward compatibility ---
check("PITCH_RADII preserved at 60 x 22.5", F.PITCH_RADII.x === 60 && F.PITCH_RADII.z === 22.5);
check("FLIGHT_SOFT_RADII expands outside stadium", F.FLIGHT_SOFT_RADII.x === 155 && F.FLIGHT_SOFT_RADII.z === 115);
check("FLIGHT_HARD_RADII wraps outside FLIGHT_SOFT_RADII",
  F.FLIGHT_HARD_RADII.x > F.FLIGHT_SOFT_RADII.x && F.FLIGHT_HARD_RADII.z > F.FLIGHT_SOFT_RADII.z);
check("FLIGHT_BOUNDS raises ceiling to 55 m", F.FLIGHT_BOUNDS.minY === 0 && F.FLIGHT_BOUNDS.maxY === 55);
check("BOUNDARY_MAX_TURN_DEG_PER_SEC exceeds MAX_TURN_DEG_PER_SEC",
  F.BOUNDARY_MAX_TURN_DEG_PER_SEC > F.MAX_TURN_DEG_PER_SEC,
  `${F.BOUNDARY_MAX_TURN_DEG_PER_SEC} > ${F.MAX_TURN_DEG_PER_SEC}`);

// --- Inside soft ellipse: 0 turn-back ---
check("at origin -> 0 turn-back", F.boundaryTurnRateDeg({ x: 0, y: 10, z: 0 }, { x: 0, y: 0, z: -1 }) === 0);
check("outside stadium wall but inside soft ellipse (x=120, z=0) -> 0 turn-back",
  F.boundaryTurnRateDeg({ x: 120, y: 15, z: 0 }, { x: 1, y: 0, z: 0 }) === 0);
check("on soft ellipse boundary (x=155, z=0) -> 0 turn-back",
  F.boundaryTurnRateDeg({ x: 155, y: 15, z: 0 }, { x: 1, y: 0, z: 0 }) === 0);
check("on soft ellipse boundary (x=0, z=115) -> 0 turn-back",
  F.boundaryTurnRateDeg({ x: 0, y: 15, z: 115 }, { x: 0, y: 0, z: 1 }) === 0);

// --- Outside soft ellipse: smooth turn toward center ---
{
  // At +X=175 facing north (-Z): center (-X) is to the LEFT -> negative yaw rate.
  const rateLeft = F.boundaryTurnRateDeg({ x: 175, y: 15, z: 0 }, { x: 0, y: 0, z: -1 });
  check("east of stadium facing north -> turns left (< 0) toward center", rateLeft < -20, r3(rateLeft));

  // At +X=175 facing south (+Z): center (-X) is to the RIGHT -> positive yaw rate.
  const rateRight = F.boundaryTurnRateDeg({ x: 175, y: 15, z: 0 }, { x: 0, y: 0, z: 1 });
  check("east of stadium facing south -> turns right (> 0) toward center", rateRight > 20, r3(rateRight));
  check("symmetric left/right tangential turn magnitudes match",
    Math.abs(Math.abs(rateLeft) - Math.abs(rateRight)) < 1e-6, `${r3(rateLeft)} vs ${r3(rateRight)}`);

  // Progressive ramp with excess: farther outside -> stronger turn, saturating at BOUNDARY_MAX_TURN_DEG_PER_SEC.
  const nearEdge = Math.abs(F.boundaryTurnRateDeg({ x: 160, y: 10, z: 0 }, { x: 0, y: 0, z: -1 }));
  const midZone = Math.abs(F.boundaryTurnRateDeg({ x: 172, y: 10, z: 0 }, { x: 0, y: 0, z: -1 }));
  const fullZone = Math.abs(F.boundaryTurnRateDeg({ x: 190, y: 10, z: 0 }, { x: 0, y: 0, z: -1 }));
  check("turn rate ramps smoothly from edge to full excess",
    nearEdge > 0 && nearEdge < midZone && midZone < fullZone && Math.abs(fullZone - F.BOUNDARY_MAX_TURN_DEG_PER_SEC) < 1e-6,
    `${r3(nearEdge)} < ${r3(midZone)} < ${r3(fullZone)}`);
}

// --- Exact 180 deg radial outward heading: deterministic, no oscillation ---
{
  const radialCases = [
    { name: "+X", pos: { x: 175, y: 15, z: 0 }, fwd: { x: 1, y: 0, z: 0 } },
    { name: "-X", pos: { x: -175, y: 15, z: 0 }, fwd: { x: -1, y: 0, z: 0 } },
    { name: "+Z", pos: { x: 0, y: 15, z: 130 }, fwd: { x: 0, y: 0, z: 1 } },
    { name: "-Z", pos: { x: 0, y: 15, z: -130 }, fwd: { x: 0, y: 0, z: -1 } },
    { name: "diag", pos: { x: 130, y: 15, z: 95 }, fwd: { x: 130, y: 0, z: 95 } },
  ];
  for (const c of radialCases) {
    const r = F.boundaryTurnRateDeg(c.pos, c.fwd);
    check(`exact 180 deg outward (${c.name}) -> deterministic non-zero turn`,
      r > 20, r3(r));
  }
}

// --- Full U-turn arc simulation: zero oscillation, returns inside soft ellipse ---
function simulateOutwardArc(startPos, startYawRad, opposeTurnDeg = 0) {
  const dt = 1 / 72;
  const pos = { ...startPos };
  let yaw = startYawRad;
  const headLocal = { x: 0.2, y: 1.6, z: -0.15 };
  const tmpPivot = { x: 0, y: 0, z: 0 };
  const fwd = { x: -Math.sin(yaw), y: 0, z: -Math.cos(yaw) };
  const vel = { x: 0, y: 0, z: 0 };
  let prevSign = 0;
  let signFlips = 0;
  let hitHard = false;
  let returnedInside = false;

  for (let i = 0; i < 72 * 8; i++) {
    const bTurn = F.boundaryTurnRateDeg(pos, fwd, F.FLIGHT_SOFT_RADII);
    const s = Math.sign(bTurn);
    if (s !== 0) {
      if (prevSign !== 0 && s !== prevSign) signFlips++;
      prevSign = s;
    }
    const dYaw = inGameYawDeltaRad(opposeTurnDeg + bTurn, dt);
    if (dYaw !== 0) {
      yaw = yawRigAroundHead(pos, yaw, headLocal, dYaw, tmpPivot);
      pos.x = tmpPivot.x;
      pos.z = tmpPivot.z;
      fwd.x = -Math.sin(yaw);
      fwd.z = -Math.cos(yaw);
      fwd.y = 0;
    }
    F.flightVelocity(fwd, 0, F.MAX_SPEED, vel);
    pos.x += vel.x * dt;
    pos.y += vel.y * dt;
    pos.z += vel.z * dt;
    if (F.applySoftBounds(pos, vel, F.FLIGHT_HARD_RADII, F.FLIGHT_BOUNDS)) {
      hitHard = true;
    }
    const e = (pos.x / F.FLIGHT_SOFT_RADII.x) ** 2 + (pos.z / F.FLIGHT_SOFT_RADII.z) ** 2;
    if (i > 10 && e < 0.98) {
      returnedInside = true;
      break;
    }
  }
  return { signFlips, hitHard, returnedInside, endPos: pos };
}

{
  // Heading directly outward along +X (yaw = -pi/2 -> fwd = (+1, 0, 0)).
  const simX = simulateOutwardArc({ x: 156, y: 20, z: 0 }, -Math.PI / 2, 0);
  check("direct +X outward flight arcs smoothly back inside with 0 oscillation",
    simX.returnedInside && simX.signFlips === 0 && !simX.hitHard,
    `returned=${simX.returnedInside} flips=${simX.signFlips} hitHard=${simX.hitHard}`);

  // Heading directly outward along +Z (narrow axis, yaw = pi -> fwd = (0, 0, +1)).
  const simZ = simulateOutwardArc({ x: 0, y: 20, z: 116 }, Math.PI, 0);
  check("direct +Z outward flight arcs smoothly back inside without hitting hard wall",
    simZ.returnedInside && simZ.signFlips === 0 && !simZ.hitHard,
    `returned=${simZ.returnedInside} flips=${simZ.signFlips} hitHard=${simZ.hitHard}`);

  // Even when the player holds full opposite turn (-70 deg/s), boundary turn overcomes it.
  const simFight = simulateOutwardArc({ x: 156, y: 20, z: 0 }, -Math.PI / 2, -F.MAX_TURN_DEG_PER_SEC);
  check("full opposing player turn still curves back inside soft ellipse",
    simFight.returnedInside,
    `returned=${simFight.returnedInside} end=(${r3(simFight.endPos.x)},${r3(simFight.endPos.z)})`);
}

// --- Already heading back inward: eases off smoothly to 0 ---
{
  const pos = { x: 185, y: 15, z: 0 }; // inward is (-1, 0)
  const fullSide = Math.abs(F.boundaryTurnRateDeg(pos, { x: 0, y: 0, z: -1 })); // dot = 0
  const at45 = Math.abs(F.boundaryTurnRateDeg(pos, { x: -Math.SQRT1_2, y: 0, z: -Math.SQRT1_2 })); // dot = 0.707
  const at25 = Math.abs(F.boundaryTurnRateDeg(pos, { x: -Math.cos(25 * Math.PI / 180), y: 0, z: -Math.sin(25 * Math.PI / 180) }));
  const straightIn = F.boundaryTurnRateDeg(pos, { x: -1, y: 0, z: 0 }); // dot = 1.0
  check("inward heading eases turn rate smoothly toward 0",
    straightIn === 0 && at25 < at45 && at45 < fullSide,
    `0deg=${r3(straightIn)}, 25deg=${r3(at25)}, 45deg=${r3(at45)}, 90deg=${r3(fullSide)}`);
}

// --- Slow/hover inward drift outside soft ellipse ---
{
  const out = { x: 0, y: 0, z: 0 };
  F.boundaryInwardDrift({ x: 100, y: 10, z: 0 }, 0, F.FLIGHT_SOFT_RADII, out);
  check("hover inside soft ellipse -> 0 inward drift", out.x === 0 && out.z === 0);

  F.boundaryInwardDrift({ x: 180, y: 10, z: 0 }, 0, F.FLIGHT_SOFT_RADII, out);
  check("hover outside soft ellipse -> gentle inward drift toward center", out.x < -1 && Math.abs(out.z) < 1e-9, r3(out.x));

  F.boundaryInwardDrift({ x: 180, y: 10, z: 0 }, 6, F.FLIGHT_SOFT_RADII, out);
  check("flying at normal speed outside -> 0 drift (turn-back arc handles it)", out.x === 0 && out.z === 0);
}

// --- Outer hard-envelope safety + ceiling ease + terrain clearance ---
{
  const p = { x: 230, y: 70, z: 0 };
  const v = { x: 10, y: 5, z: 2 };
  const hit = F.applySoftBounds(p, v, F.FLIGHT_HARD_RADII, F.FLIGHT_BOUNDS);
  check("FLIGHT_HARD_RADII clamps extreme position inside 190 m and 55 m ceiling",
    hit && p.x <= F.FLIGHT_HARD_RADII.x + 1e-9 && p.y === F.FLIGHT_BOUNDS.maxY && v.x <= 1e-9 && v.y === 0,
    `pos=(${r3(p.x)},${r3(p.y)}) vel=(${r3(v.x)},${r3(v.y)})`);

  // Ceiling ease: untouched below 49 m, attenuated between 49..55 m, dive untouched.
  const vLow = { x: 10, y: 6, z: 0 };
  F.applyCeilingEase(40, vLow);
  check("ceiling ease untouched below soft band (40 m)", vLow.y === 6);

  const vMid = { x: 10, y: 6, z: 0 };
  F.applyCeilingEase(52, vMid);
  check("ceiling ease attenuates climb inside top band (52 m)", vMid.y > 0 && vMid.y < 6, r3(vMid.y));

  const vTop = { x: 10, y: 6, z: 0 };
  F.applyCeilingEase(55, vTop);
  check("ceiling ease zeroes climb at maxY (55 m)", Math.abs(vTop.y) < 1e-9, r3(vTop.y));

  const vDive = { x: 10, y: -5, z: 0 };
  F.applyCeilingEase(54, vDive);
  check("ceiling ease does not slow downward dives", vDive.y === -5);

  // Terrain clearance: pitch floor stays 0, outside hills clear terrain + 1.5, depressions clamp to minY.
  check("terrain clearance on pitch (r=0, terrain=-0.45) stays at minY=0",
    F.flightFloorY(0, 0, -0.45, 0) === 0);
  check("terrain clearance on pitch edge (r=60, terrain=-0.45) stays at minY=0",
    F.flightFloorY(60, 0, -0.45, 0) === 0);
  check("terrain clearance on Highlands hill (r=150, terrain=14) -> 15.5 m",
    Math.abs(F.flightFloorY(150, 0, 14, 0) - 15.5) < 1e-9, r3(F.flightFloorY(150, 0, 14, 0)));
  check("terrain clearance over loch depression (r=250, terrain=-3.2) clamps to minY=0",
    F.flightFloorY(200, -150, -3.2, 0) === 0);
}

console.log("passed " + pass + ", failed " + fail);
if (fail > 0) process.exit(1);
