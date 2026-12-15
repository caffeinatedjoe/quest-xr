// hand-gesture.js — pure fist/open classification for tracked hands.
// NO three.js import: joints are plain {x,y,z} objects keyed by WebXR
// joint name (e.g. 'index-finger-phalanx-proximal'), so Node can test it.
//
// Curl rule per finger (index..pinky): a finger counts as CURLED when
// the tip is not much farther from the wrist than the knuckle
// (tip-to-wrist / knuckle-to-wrist < CURLED_RATIO) OR when the
// proximal-to-tip chord is much shorter than the bone chain
// (chord / chain < CURLED_CHORD_RATIO). Extended fingers have
// tip-to-wrist roughly twice knuckle-to-wrist. The hand is a FIST
// when at least 3 of the 4 fingers are curled, OPEN when at least 3
// are extended, otherwise UNKNOWN (thumb is ignored: it varies too
// much between poses to help here).

export interface Vec3Like { x: number; y: number; z: number }
export type JointMap = Record<string, Vec3Like | undefined>;
export const GESTURE_FINGERS = ['index', 'middle', 'ring', 'pinky'];
export const CURLED_RATIO = 1.05;
export const CURLED_CHORD_RATIO = 0.7;
export const EXTENDED_RATIO = 1.3;
export const EXTENDED_CHORD_RATIO = 0.8;
export const GESTURE_HOLD_SEC = 0.1; // state must persist this long

function dist(a: Vec3Like, b: Vec3Like): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function joint(joints: JointMap, name: string): Vec3Like | null {
  const j = joints && joints[name];
  return j && isFinite(j.x) && isFinite(j.y) && isFinite(j.z) ? j : null;
}

// Per-finger curl info for one finger, or null when its joints are
// missing. chain uses intermediate/distal joints when present.
export function fingerCurl(joints: JointMap, finger: string): { finger: string; ratio: number; chordRatio: number | null; curled: boolean; extended: boolean } | null {
  const wrist = joint(joints, 'wrist');
  const proximal = joint(joints, finger + '-finger-phalanx-proximal');
  const tip = joint(joints, finger + '-finger-tip');
  if (!wrist || !proximal || !tip) return null;
  const knuckleToWrist = dist(proximal, wrist);
  const tipToWrist = dist(tip, wrist);
  const ratio = knuckleToWrist > 1e-6 ? tipToWrist / knuckleToWrist : 0;
  const intermediate = joint(joints, finger + '-finger-phalanx-intermediate');
  const distal = joint(joints, finger + '-finger-phalanx-distal');
  let chordRatio = null;
  if (intermediate && distal) {
    const chain =
      dist(proximal, intermediate) + dist(intermediate, distal) + dist(distal, tip);
    if (chain > 1e-6) chordRatio = dist(proximal, tip) / chain;
  }
  const curled =
    ratio < CURLED_RATIO || (chordRatio !== null && chordRatio < CURLED_CHORD_RATIO);
  const extended =
    ratio > EXTENDED_RATIO &&
    (chordRatio === null || chordRatio > EXTENDED_CHORD_RATIO);
  return { finger, ratio, chordRatio, curled, extended };
}

// Classify a hand pose: { state: 'fist'|'open'|'unknown', fingers,
// curledCount, extendedCount, measured }.
export function classifyHandGesture(joints: JointMap): { state: string; fingers: NonNullable<ReturnType<typeof fingerCurl>>[]; curledCount: number; extendedCount: number; measured: number } {
  const fingers = [];
  let curledCount = 0;
  let extendedCount = 0;
  for (const finger of GESTURE_FINGERS) {
    const info = fingerCurl(joints, finger);
    if (!info) continue;
    fingers.push(info);
    if (info.curled) curledCount++;
    if (info.extended) extendedCount++;
  }
  let state = 'unknown';
  if (fingers.length >= 3) {
    if (curledCount >= 3) state = 'fist';
    else if (extendedCount >= 3) state = 'open';
  }
  return { state, fingers, curledCount, extendedCount, measured: fingers.length };
}

export function isFist(joints: JointMap): boolean {
  return classifyHandGesture(joints).state === 'fist';
}

export function isOpenHand(joints: JointMap): boolean {
  return classifyHandGesture(joints).state === 'open';
}

// Debouncer: a new fist/open state must persist for holdSec before it
// becomes the stable value, so single-frame flicker never grabs or
// releases the broom. 'unknown' frames hold the previous state.
// Usage: const d = createGestureDebouncer(); d.update(rawState, dt);
export function createGestureDebouncer(holdSec?: number) {
  const hold = holdSec != null ? holdSec : GESTURE_HOLD_SEC;
  let stable = 'unknown';
  let candidate: string | null = null;
  let candidateTime = 0;
  return {
    update(rawState: string, dt: number): string {
      if (rawState !== 'fist' && rawState !== 'open') {
        candidate = null;
        candidateTime = 0;
        return stable;
      }
      if (rawState === stable) {
        candidate = null;
        candidateTime = 0;
        return stable;
      }
      if (rawState === candidate) {
        candidateTime += Math.max(0, dt || 0);
      } else {
        candidate = rawState;
        candidateTime = Math.max(0, dt || 0);
      }
      if (candidateTime >= hold) {
        stable = candidate;
        candidate = null;
        candidateTime = 0;
      }
      return stable;
    },
    reset() {
      stable = 'unknown';
      candidate = null;
      candidateTime = 0;
    },
    get value() {
      return stable;
    },
  };
}
