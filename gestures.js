// Pure gesture math for the orb demo. No three.js imports: every point is a
// plain { x, y, z } object, so this file can be unit-tested with plain node.
// Joints are expected to be world-space positions keyed by WebXR joint name
// ('wrist', 'index-finger-metacarpal', 'index-finger-phalanx-proximal',
// 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal',
// 'index-finger-tip', ...).

export const THRESHOLDS = {
  // Palm-up-flat (summon).
  palmUpDot: 0.7, // palm normal . world-up must exceed this
  // Finger extension, per finger (both must hold; see allFingersExtended).
  // NOTE: '*-finger-metacarpal' is the BASE of the metacarpal, close to the
  // wrist, so the old tip-vs-metacarpal rule fired even for a fist. The
  // knuckle is '*-finger-phalanx-proximal', roughly twice as far out.
  tipVsProximalRatio: 1.25, // dist(tip, wrist) > ratio * dist(proximal, wrist)
  fingerStraightness: 0.8, // dist(proximal, tip) > ratio * (bone lengths proximal->tip)
  // Push (send away).
  palmAwayDot: 0.5, // palm normal . head-forward must exceed this
  pushSpeed: 1.0, // m/s, palm-center speed must exceed this
  pushAlignDot: 0.5, // velocity direction . palm normal (or head forward)
};

const FINGERS = ['index', 'middle', 'ring', 'pinky'];

// Module scratch vectors so palmNormal allocates nothing per call. Safe
// because use is sequential (no re-entrant palmNormal calls).
const _across = { x: 0, y: 0, z: 0 };
const _along = { x: 0, y: 0, z: 0 };

function sub(a, b, out) {
  out.x = a.x - b.x;
  out.y = a.y - b.y;
  out.z = a.z - b.z;
  return out;
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function cross(a, b, out) {
  out.x = a.y * b.z - a.z * b.y;
  out.y = a.z * b.x - a.x * b.z;
  out.z = a.x * b.y - a.y * b.x;
  return out;
}

function length(v) {
  return Math.hypot(v.x, v.y, v.z);
}

function normalize(v, out) {
  const len = length(v);
  if (!(len > 1e-9)) return null;
  out.x = v.x / len;
  out.y = v.y / len;
  out.z = v.z / len;
  return out;
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function hasJoints(joints, names) {
  if (!joints) return false;
  for (const name of names) {
    const p = joints[name];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) {
      return false;
    }
  }
  return true;
}

// Raw (unsigned) palm normal: cross(indexMC - pinkyMC, middleMC - wrist).
//
// Sign reasoning, with fingers pointing away from the viewer (-Z), X right,
// Y up (right-handed world):
// - Right hand, palm down: index is on the left, pinky on the right, so
//   indexMC - pinkyMC points in -X. middleMC - wrist points in -Z.
//   cross(-X, -Z) = -Y, which is exactly the palm side when palm-down.
//   So for a right hand the raw cross already points out of the palm.
// - Left hand, palm down: index and pinky swap sides, so
//   indexMC - pinkyMC points in +X and cross(+X, -Z) = +Y, i.e. the back
//   of the hand. The left-handed normal must therefore be negated.
// With unknown handedness the sign is ambiguous; callers that need a
// direction check should fall back to the absolute dot product (see
// palmUpDotValue below) and accept either sign.
//
// out is an optional plain {x,y,z} to write into (avoids allocation in the
// render loop). Returns out, or null if the needed joints are missing or
// the vectors are degenerate (collinear).
export function palmNormal(joints, handedness, out = { x: 0, y: 0, z: 0 }) {
  if (!hasJoints(joints, ['wrist', 'index-finger-metacarpal', 'middle-finger-metacarpal', 'pinky-finger-metacarpal'])) {
    return null;
  }
  const across = sub(joints['index-finger-metacarpal'], joints['pinky-finger-metacarpal'], _across);
  const along = sub(joints['middle-finger-metacarpal'], joints.wrist, _along);
  if (!normalize(cross(across, along, out), out)) return null;
  if (handedness === 'left') {
    out.x = -out.x;
    out.y = -out.y;
    out.z = -out.z;
  }
  // 'right' keeps the raw sign (see above); anything else leaves the raw
  // sign, which callers must treat as unsigned.
  return out;
}

// Palm normal dotted with `direction`, correcting for unknown handedness:
// for 'left'/'right' this is the signed dot against the palm-side normal;
// otherwise it is the absolute value, so either orientation can pass.
export function palmNormalDot(joints, handedness, direction, out) {
  const n = palmNormal(joints, handedness, out);
  if (!n) return null;
  const d = dot(n, direction);
  return handedness === 'left' || handedness === 'right' ? d : Math.abs(d);
}

// Palm center: average of the four metacarpals. Returns out or null.
export function palmCenter(joints, out = { x: 0, y: 0, z: 0 }) {
  const names = FINGERS.map((f) => `${f}-finger-metacarpal`);
  if (!hasJoints(joints, names)) return null;
  out.x = 0;
  out.y = 0;
  out.z = 0;
  for (const name of names) {
    out.x += joints[name].x;
    out.y += joints[name].y;
    out.z += joints[name].z;
  }
  out.x /= names.length;
  out.y /= names.length;
  out.z /= names.length;
  return out;
}

// One finger extended? Both conditions must hold:
//
// 1) Reach past the knuckle: the tip is clearly farther from the wrist
//    than the proximal phalanx (knuckle) joint is. On a flat open hand
//    the tip is roughly 2x the knuckle distance. In a fist the
//    fingertips curl down toward the palm, ending up around or inside
//    the knuckle distance from the wrist, so this fails.
// 2) Straightness: the proximal-to-tip chord is most of the summed
//    bone lengths (proximal->intermediate->distal->tip). A curled
//    finger folds that chain, so the chord is much shorter than the
//    bone sum. Only checked when the intermediate and distal joints
//    are present; the reach test alone still rejects a fist.
//
// The metacarpal joint is deliberately not used here: it sits at the
// base of the metacarpal near the wrist (WebXR Hand Input layout), so
// tip-vs-metacarpal passes even for a fist.
function isFingerExtended(joints, finger, opts) {
  const tipRatio = opts.tipVsProximalRatio ?? THRESHOLDS.tipVsProximalRatio;
  const straightness = opts.fingerStraightness ?? THRESHOLDS.fingerStraightness;
  const wrist = joints.wrist;
  const tip = joints[`${finger}-finger-tip`];
  const proximal = joints[`${finger}-finger-phalanx-proximal`];
  if (!hasJoints(joints, ['wrist']) || !tip || !proximal) return false;
  if (!Number.isFinite(tip.x + tip.y + tip.z) || !Number.isFinite(proximal.x + proximal.y + proximal.z)) {
    return false;
  }
  if (!(distance(tip, wrist) > distance(proximal, wrist) * tipRatio)) return false;
  const intermediate = joints[`${finger}-finger-phalanx-intermediate`];
  const distal = joints[`${finger}-finger-phalanx-distal`];
  if (intermediate && distal &&
      Number.isFinite(intermediate.x + intermediate.y + intermediate.z) &&
      Number.isFinite(distal.x + distal.y + distal.z)) {
    const boneSum =
      distance(proximal, intermediate) + distance(intermediate, distal) + distance(distal, tip);
    if (!(boneSum > 1e-9)) return false;
    if (!(distance(proximal, tip) > boneSum * straightness)) return false;
  }
  return true;
}

// All four fingers extended (reach + straightness per finger).
export function allFingersExtended(joints, opts = {}) {
  if (!joints || !joints.wrist) return false;
  for (const finger of FINGERS) {
    if (!isFingerExtended(joints, finger, opts)) return false;
  }
  return true;
}

// Hand open = all four fingers extended (same test as the summon pose,
// minus the palm orientation).
export function isOpenPalm(joints, handedness, opts = {}) {
  void handedness; // orientation is checked separately by isPush
  return allFingersExtended(joints, opts);
}

// Palm-up-flat summon pose: palm normal pointing up (dot with world up
// above threshold) with all fingers extended. Sustained-duration
// debouncing (250 ms) is the caller's job; see main.js.
export function isPalmUpFlat(joints, handedness, opts = {}) {
  const threshold = opts.palmUpDot ?? THRESHOLDS.palmUpDot;
  const d = palmNormalDot(joints, handedness, { x: 0, y: 1, z: 0 }, opts._normal);
  if (d === null || !(d > threshold)) return false;
  return allFingersExtended(joints, opts);
}

// Push-to-send-away pose:
// - hand open (fingers extended),
// - palm facing away from the head (normal . headForward > threshold;
//   unsigned when handedness is unknown),
// - palm-center velocity faster than pushSpeed and directed roughly along
//   the palm normal or the head forward (dot > threshold).
// palmVelocity and headForward are plain {x,y,z} (a three.js Vector3 also
// satisfies this shape). The >= 500 ms since-summon guard is the caller's
// job; see main.js.
export function isPush(joints, handedness, palmVelocity, headForward, opts = {}) {
  if (!allFingersExtended(joints, opts)) return false;

  const awayThreshold = opts.palmAwayDot ?? THRESHOLDS.palmAwayDot;
  const away = palmNormalDot(joints, handedness, headForward, opts._normal);
  if (away === null || !(away > awayThreshold)) return false;

  if (!palmVelocity || !headForward) return false;
  const speed = length(palmVelocity);
  if (!(speed > (opts.pushSpeed ?? THRESHOLDS.pushSpeed))) return false;

  const dir = normalize(palmVelocity, opts._dir ?? { x: 0, y: 0, z: 0 });
  if (!dir) return false;
  const alignThreshold = opts.pushAlignDot ?? THRESHOLDS.pushAlignDot;
  const n = palmNormal(joints, handedness, opts._normal);
  const alongNormal = n ? dot(dir, n) : Math.abs(dot(dir, headForward));
  const alongForward = dot(dir, headForward);
  // For unknown handedness, alignment with the (unsigned) normal counts too.
  const normalScore = handedness === 'left' || handedness === 'right' ? alongNormal : Math.abs(alongNormal);
  return normalScore > alignThreshold || alongForward > alignThreshold;
}
