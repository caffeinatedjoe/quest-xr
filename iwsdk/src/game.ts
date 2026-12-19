// QuidditchSystem — IWSDK port of the source main.js game loop.
//
// IWSDK replacements: World owns renderer/scene/camera and the player
// rig (world.player, an XROrigin); XR input comes from
// world.input.xr (gamepads for squeeze/trigger, grip spaces for poses,
// hand visual adapters for joint transforms). Locomotion and grabbing
// features are disabled in iwsdk.config.json so this system owns rig
// motion (yaw + translation only, camera never pitched/rolled by
// flight) and grab intent (controller squeeze / tracked-hand fist via
// hand-gesture.js, NOT IWSDK's pinch grab).
//
// Comfort rules: only the rig yaws and translates; the broom is a
// child of the origin (hip pinned in rig-local); a head-locked
// vignette darkens with speed.

import {
  createSystem,
  InputComponent,
  Mesh,
  MeshBasicMaterial,
  InstancedMesh,
  Euler,
  Object3D,
  PlaneGeometry,
  Quaternion,
  Scene,
  Shape,
  ShapeGeometry,
  Vector3,
  PerspectiveCamera,
  Matrix4,
  Group,
  WebGLRenderer,
  ACESFilmicToneMapping,
  XROrigin,
  CanvasTexture,
  BufferGeometry,
  BufferAttribute,
  CircleGeometry,
  DoubleSide,
  SRGBColorSpace,
  LinearMipmapLinearFilter,
  LinearFilter,
  DynamicDrawUsage,
  Color,
  ShaderMaterial,
} from '@iwsdk/core';
import {
  MAX_SPEED,
  SPEED_SMOOTHNESS,
  TURN_SMOOTHNESS,
  yawRightFromDir,
  smooth,
  flightVelocity,
  applySoftBounds,
  nextGrabLatched,
  isDesktopMovementCode,
  stepDesktopThrottle,
  wrapDeg,
  PITCH_RADII,
  FLIGHT_SOFT_RADII,
  FLIGHT_HARD_RADII,
  FLIGHT_BOUNDS,
  boundaryTurnRateDeg,
  boundaryInwardDrift,
  applyCeilingEase,
  flightFloorY,
} from './flight.js';
import type { Vec3Like } from './flight.js';
import {
  createMobileFlightState,
  resetMobileFlight,
  beginMobileTouch,
  moveMobileTouch,
  endMobileTouch,
  stepMobileFlight,
  mobileStickRadiusPx,
  quatForward,
} from './mobile-flight.js';
import type { MobileFlightState, MobileFlightStepInput } from './mobile-flight.js';
import {
  createVrFlightState,
  resetVrFlight,
  stepVrFlight,
  vrFlightForward,
  extractUprightYawRad,
  quatRotateVec,
} from './vr-flight.js';
import type { VrFlightState, VrFlightStepInput } from './vr-flight.js';
import {
  BROOM_CONTROL_CONFIG,
  computePivot,
  gripPointFromHands,
  gripMaskFromFlags,
  applyGripHandMask,
  evaluateBroomControl,
  broomPlacement,
  smoothVec3Into,
  createBroomSession,
  resetBroomSession,
  stepBroomSession,
  yawRightToForward,
  yawRigAroundHead,
  inGameYawDeltaRad,
  broomTipLookAt,
  createOneEuro3,
  resetOneEuro3,
  stepGripLocalHold,
  elevationDeg,
} from './broom-control.js';
import type { BroomControlResult, BroomSession } from './broom-control.js';
import { classifyHandGesture, createGestureDebouncer } from './hand-gesture.js';
import {
  createHandMaterial,
  applyHandMaterial,
  createFallbackHand,
  createGripHand,
  FALLBACK_JOINTS,
  HAND_MESH_TIMEOUT_SEC,
} from './hands.js';
import {
  createSnitchAI,
  stepSnitch,
  respawnSnitch,
  createRng,
} from './snitch-ai.js';
import type { SnitchState } from './snitch-ai.js';
import { buildPitch, hoopPass, SUN_DIR } from './pitch.js';
import type { PitchVisual } from './pitch.js';
import { terrainHeight } from './terrain.js';
import { EXCITEMENT_DECAY_SEC } from './crowd.js';
import { buildAtmosphere } from './atmosphere.js';
import type { AtmosphereVisual } from './atmosphere.js';
import { buildBroom, BROOM_TIP_Z } from './broom.js';
import { buildSnitch } from './snitch.js';
import { createStartPanel, createBroomHud, createCaughtPanel } from './hud.js';
import {
  createBludgerAI,
  stepBludger,
  registerHit,
  knockbackVelocity,
  HIT_RADIUS,
  MODE_TELEGRAPH,
} from './bludger-ai.js';
import type { BludgerState } from './bludger-ai.js';
import { buildBludgerPair } from './bludger.js';
import { buildAiPlayers } from './ai-players.js';
import { createAudio } from './audio.js';
import { GameState } from './game-component.js';

const SIDES = ['left', 'right'] as const;
type Side = (typeof SIDES)[number];
const BEST_KEY = 'quidditch-best-sec';
const RIG_BOUNDS = { minY: FLIGHT_BOUNDS.minY, maxY: FLIGHT_BOUNDS.maxY };

function makeVignetteTexture(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 128, 60, 128, 128, 128);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.72, 'rgba(0,0,0,0.25)');
  g.addColorStop(1, 'rgba(0,0,0,0.92)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.anisotropy = 4;
  return tex;
}

export class QuidditchSystem extends createSystem({}) {
  // Scene/world handles, bound in init().
  private rig!: XROrigin;
  private cameraRef!: PerspectiveCamera;
  private sceneRef!: Scene;
  private rendererRef!: WebGLRenderer;
  private viewMode: string | null = null;

  // World objects built in init().
  private broom!: Group;
  private broomHud!: ReturnType<typeof createBroomHud>;
  private snitchVisual!: ReturnType<typeof buildSnitch>;
  private snitch!: SnitchState;
  private snitchRng: () => number = createRng(1337);
  private caughtPanel!: ReturnType<typeof createCaughtPanel>;
  private fxUniforms!: Record<string, { value: unknown }>;
  private caughtAnchor = new Object3D();
  private hudAnchor = new Object3D();
  private caughtShown = false;
  private audio!: ReturnType<typeof createAudio>;
  private handMaterial!: ReturnType<typeof createHandMaterial>;
  private stateEntity: import('@iwsdk/core').Entity | null = null;

  // Bludgers + hit reaction (knockback, slowdown, yaw wobble).
  private bludgers: BludgerState[] = [];
  private bludgerMesh: InstancedMesh | null = null;
  private bludgerSpin = [0, 0];
  private bludgerSpinZ = [0, 0];
  private bludgerEuler = new Euler();
  private bludgerRng: () => number = createRng(4242);
  private knockVel = new Vector3();
  private slowTimer = 0;
  private wobbleTimer = 0;
  private bludgerHitCount = 0;
  private aiPlayers: ReturnType<typeof buildAiPlayers> | null = null;
  private pitchVisual: PitchVisual | null = null;
  private atmosphere: AtmosphereVisual | null = null;

  // ?perf=1 head-locked FPS overlay (off unless requested).
  private perfEnabled = false;
  private perfPanel: Mesh | null = null;
  private perfCtx: CanvasRenderingContext2D | null = null;
  private perfTexture: CanvasTexture | null = null;
  private perfTimer = 0;
  private fpsEmaMs = 16.7;

  // Hands: our translucent grip hands parented to IWSDK grip spaces;
  // tracked-hand visuals are IWSDK's, restyled translucent in place.
  private handFallbacks: ReturnType<typeof createFallbackHand>[] = [];
  private gripFists: InstancedMesh | null = null;
  private tmpInvMat = new Matrix4();
  private fistMirrorMat = new Matrix4().makeScale(-1, 1, 1);
  private handStyled = [false, false];
  private handVisualDelay = [0, 0];
  private handConnectedAt = [-1e9, -1e9];
  private handMeshLoaded = [false, false];
  private debouncers = [createGestureDebouncer(), createGestureDebouncer()];
  private stableGesture = ['unknown', 'unknown'];

  // Desktop input.
  private keys = new Set<string>();
  private dragging = false;
  private lastPointer = { x: 0, y: 0 };
  private desktopStarted = false;
  private desktopPitchDeg = 0;
  private desktopThrottle = 0;

  // Mobile touch-to-fly state (non-XR touch devices only).
  private mobileFlight: MobileFlightState = createMobileFlightState();
  private mobileActive = false;
  private mobileTouchId: number | null = null;
  private mobileHintEl: HTMLDivElement | null = null;
  private mobileStickEl: HTMLDivElement | null = null;
  private mobileNubEl: HTMLDivElement | null = null;
  private mobileStepInput: MobileFlightStepInput = {
    dt: 0,
    viewportWidth: 390,
    viewportHeight: 844,
    pos: { x: 0, y: 0, z: 0 },
    floorY: 0,
    maxY: RIG_BOUNDS.maxY,
    boundaryTurnDeg: 0,
    speedScale: 1,
    maxSpeed: MAX_SPEED,
  };

  // VR 3D quaternion arcing flight state (WebXR presenting mode).
  private vrFlight: VrFlightState = createVrFlightState();
  private vrStepInput: VrFlightStepInput = {
    dt: 0,
    gripping: false,
    speedMps: 0,
    pitchInputDeg: 0,
    pitchSaturateDeg: BROOM_CONTROL_CONFIG.pitchSaturateDeg,
    turnRateDeg: 0,
    boundaryTurnDeg: 0,
    wobbleYawDeg: 0,
    bodyYawDeg: 0,
    rigPos: { x: 0, y: 0, z: 0 },
    headLocal: { x: 0, y: 1.6, z: 0 },
    floorY: 0,
    maxY: RIG_BOUNDS.maxY,
  };
  private tmpRigQuat = new Quaternion();
  private tmpHeadWorldOffset: Vec3Like = { x: 0, y: 1.6, z: 0 };

  // Flight/game state (source main.js equivalents).
  private simTime = 0;
  private roundStart = 0;
  private snitchAlive = true;
  private respawnIn = -1;
  private lastCatchSec = 0;
  private catches = 0;
  private bestSec: number | null = null;
  private speedSmooth = 0;
  private turnSmooth = 0;
  private held = false;
  private grabbingHands = [false, false];
  private steeringHand = -1;
  // Grab-relative broom control (broom-control.ts). Pivot and grip
  // live in rig-local space so the hip stays pinned under the head
  // (follows walking). The control frame is headset-tied; flight
  // is along that heading, never a stale origin -Z. The broom is a
  // child of the rig.
  private pivotSmoothV = new Vector3();
  private gripSmoothV = new Vector3();
  private broomDirSmooth = new Vector3(0, 0, -1);
  private pivotReady = false;
  private gripReady = false;
  private heldGrip = false;
  private gripEuro = createOneEuro3();
  private gripLost = { v: 0 };
  private handSampleOk = [false, false];
  private headHeightM = 1.6;
  private reachM = 0;
  private extraReachM = 0;
  private broomSession: BroomSession = createBroomSession();
  private tmpPivot: Vec3Like = { x: 0, y: 0, z: 0 };
  private tmpGrip: Vec3Like = { x: 0, y: 0, z: 0 };
  private tmpBodyFwd: Vec3Like = { x: 0, y: 0, z: -1 };
  private placementCenter: Vec3Like = { x: 0, y: 0, z: 0 };
  private placementDir: Vec3Like = { x: 0, y: 0, z: -1 };
  private plainFallbackDir: Vec3Like = { x: 0, y: 0, z: -1 };
  private controlOut: BroomControlResult = {
    gripping: false, reachM: 0, extraReachM: 0, dir: { x: 0, y: 0, z: -1 },
    yawErrorDeg: 0, turnRateDegPerSec: 0, pitchDeg: 0, speedMps: 0,
  };
  private hasGrabbed = false;
  private wasPresenting = false;
  private hudTimer = 0;
  private viewSnitchPos: Vec3Like = { x: 10, y: 10, z: 0 };

  // Stadium crowd GPU cheer (0..1), spiked on catch / hoop / low dive.
  private excitement = 0;
  private prevHead = { x: 0, y: 1.6, z: 0.5 };
  private headReady = false;
  private standDiveCool = 0;

  // Preallocated temporaries (no per-frame allocation).
  private tmpA = new Vector3();
  private tmpB = new Vector3();
  private tmpC = new Vector3();
  private tmpDir = new Vector3();
  private tmpQuat = new Quaternion();
  private tmpMat = new Matrix4();
  private tmpJointMat = new Matrix4();
  // Hides IWSDK controller ray cylinders (ShaderMaterial + cylinder
  // geometry under the rig; our own rig children never match both).
  // Preallocated callback: zero per-frame allocation.
  private hideRayCb = (o: Object3D): void => {
    const m = o as Mesh;
    if (m.isMesh && m.material && (m.material as { isShaderMaterial?: boolean }).isShaderMaterial && m.geometry?.type === 'CylinderGeometry') {
      m.visible = false;
      // Also hide the dedicated ray-space parent so IWSDK re-showing
      // the mesh cannot draw (and compile) it for even one frame.
      if (m.parent) m.parent.visible = false;
    }
  };
  private dummy = new Object3D();
  private broomDirV = new Vector3(0, 0, -1);
  private plainKnock: Vec3Like = { x: 0, y: 0, z: 0 };
  private plainPos: Vec3Like = { x: 0, y: 0, z: 0 };
  private plainVel: Vec3Like = { x: 0, y: 0, z: 0 };
  private plainFwd: Vec3Like = { x: 0, y: 0, z: -1 };
  private plainDrift: Vec3Like = { x: 0, y: 0, z: 0 };
  private scratchBounds = { minY: FLIGHT_BOUNDS.minY, maxY: FLIGHT_BOUNDS.maxY };
  private plainHead: Vec3Like = { x: 0, y: 1.6, z: 0 };
  private plainCamFwd: Vec3Like = { x: 0, y: 0, z: -1 };
  private plainCamUp: Vec3Like = { x: 0, y: 1, z: 0 };
  private catchPos = new Vector3();
  private gripPos = [new Vector3(), new Vector3()];
  private wristPos = [new Vector3(), new Vector3()];
  private sourcePos = [new Vector3(), new Vector3()];
  private plainJoints: Record<string, Vec3Like>[] = [{}, {}];
  private rigJoints: Record<string, Vector3>[] = [{}, {}];

  init(): void {
    this.rig = this.world.player;
    this.cameraRef = this.world.camera;
    this.sceneRef = this.world.scene;
    this.rendererRef = this.world.renderer;
    this.rendererRef.toneMapping = ACESFilmicToneMapping;
    this.rendererRef.toneMappingExposure = 1.05;
    this.rendererRef.outputColorSpace = SRGBColorSpace;
    this.rendererRef.shadowMap.enabled = false;
    // Quest 2 render tuning (must be set before a session starts):
    // native framebuffer, foveation 0.75 (crisp center, GPU margin).
    // World.create already enables 4x MSAA (`antialias: true`) and
    // `multiviewStereo: true`. No post-process, no shadow maps.
    try {
      this.rendererRef.xr.setFramebufferScaleFactor(1.0);
      this.rendererRef.xr.setFoveation(0.75);
    } catch {
      /* emulator without XR framebuffer control */
    }
    const params = new URLSearchParams(window.location.search);
    this.viewMode = params.get('view');
    this.perfEnabled = params.get('perf') === '1';
    this.cameraRef.rotation.order = 'YXZ';

    for (let i = 0; i < 2; i++) {
      for (const name of FALLBACK_JOINTS) {
        this.plainJoints[i]![name] = { x: 0, y: 0, z: 0 };
        this.rigJoints[i]![name] = new Vector3();
      }
    }

    try {
      const raw = window.localStorage.getItem(BEST_KEY);
      if (raw) {
        const v = parseFloat(raw);
        if (isFinite(v) && v > 0) this.bestSec = v;
      }
    } catch {
      /* storage unavailable */
    }

    this.pitchVisual = buildPitch(this.sceneRef, this.rendererRef);
    this.atmosphere = buildAtmosphere(SUN_DIR);
    this.atmosphere.attach(this.cameraRef);

    // Broom + its HUD. Parent to the rig so a local hip placement
    // stays pinned under the player at any translation/yaw; a scene
    // child placed from a lagged world pivot is what floated away.
    this.broom = buildBroom();
    this.rig.add(this.broom);
    this.broomHud = createBroomHud();
    this.hudAnchor.position.set(0, 0.19, -0.25);
    this.hudAnchor.rotation.x = -0.6;
    this.broom.add(this.hudAnchor);

    // Snitch.
    this.snitchVisual = buildSnitch();
    this.sceneRef.add(this.snitchVisual.group);
    this.sceneRef.add(this.snitchVisual.trail);
    this.sceneRef.add(this.snitchVisual.burst);
    // Far random spawn (was a fixed point 5 m from the player, which
    // made the first catch a 2 s formality — see docs/perf.md tuning).
    this.snitch = createSnitchAI({ x: 2, y: 4, z: -6 });
    respawnSnitch(this.snitch, this.snitchRng);
    this.snitchVisual.resetTrail(this.snitch.pos);
    this.snitchVisual.group.position.set(this.snitch.pos.x, this.snitch.pos.y, this.snitch.pos.z);

    // Two Bludgers, staggered first locks (pure math in bludger-ai.ts).
    this.bludgers = [
      createBludgerAI({ x: -22, y: 11, z: 9 }, 12, 0.3),
      createBludgerAI({ x: 24, y: 9, z: -10 }, 20, 2.1),
    ];
    this.bludgerMesh = buildBludgerPair();
    this.bludgerMesh.visible = !this.viewMode;
    this.sceneRef.add(this.bludgerMesh);
    for (let bi = 0; bi < this.bludgers.length; bi++) {
      const b = this.bludgers[bi]!;
      this.tmpA.set(b.pos.x, b.pos.y, b.pos.z);
      this.tmpMat.compose(this.tmpA, this.tmpQuat.identity(), this.tmpB.set(1, 1, 1));
      this.bludgerMesh.setMatrixAt(bi, this.tmpMat);
    }
    this.bludgerMesh.instanceMatrix.needsUpdate = true;

    // Atmosphere flyers (chasers/keeper/quaffle): 2 draw calls.
    this.aiPlayers = buildAiPlayers();
    this.aiPlayers.group.visible = !this.viewMode;
    this.sceneRef.add(this.aiPlayers.group);

    // Panels (meshes extracted into the unified camera-FX mesh below).
    const startPanelMesh = createStartPanel();
    startPanelMesh.position.set(0, 1.7, -4);
    startPanelMesh.updateMatrix();
    this.caughtPanel = createCaughtPanel();
    this.sceneRef.add(this.caughtAnchor);

    // Pass 5: camera FX unified into ONE mesh/draw (was 6 draws):
    // vignette (0), snitch arrow (1), wind streaks (2, baked
    // instances), start panel (3, world-baked), caught panel (4,
    // anchor-matrix uniform), broom HUD (5, anchor-matrix uniform).
    {
      const vigTex = makeVignetteTexture();
      const startTex = (startPanelMesh.material as MeshBasicMaterial).map!;
      const caughtTex = (this.caughtPanel.mesh.material as MeshBasicMaterial).map!;
      const hudTex = (this.broomHud.mesh.material as MeshBasicMaterial).map!;
      const fxUniforms: Record<string, { value: unknown }> = {
        uTime: { value: 0 },
        uSpeed: { value: 0 },
        uVigOpacity: { value: 0 },
        uArrowAlpha: { value: 0 },
        uArrowPos: { value: new Vector3() },
        uArrowRot: { value: 0 },
        uArrowColor: { value: new Color(0xffd777) },
        uStartAlpha: { value: 1 },
        uCaughtAlpha: { value: 0 },
        uHudAlpha: { value: this.viewMode ? 0 : 1 },
        uCaughtMatrix: { value: this.caughtAnchor.matrixWorld },
        uHudMatrix: { value: this.hudAnchor.matrixWorld },
        uVigTex: { value: vigTex },
        uStartTex: { value: startTex },
        uCaughtTex: { value: caughtTex },
        uHudTex: { value: hudTex },
      };
      this.fxUniforms = fxUniforms;
      const fxPos: number[] = [];
      const fxUv: number[] = [];
      const fxCol: number[] = [];
      const fxMode: number[] = [];
      const fxOrg: number[] = [];
      const fxAxX: number[] = [];
      const fxAxY: number[] = [];
      const fxLocal: number[] = [];
      const fxPhase: number[] = [];
      const fxIdx: number[] = [];
      const tmpV = new Vector3();
      const pushGeo = (geo: BufferGeometry, mode: number, matrix?: Matrix4) => {
        const flat = geo.index ? geo.toNonIndexed() : geo;
        const pa = flat.attributes.position as BufferAttribute;
        const ua = flat.attributes.uv as BufferAttribute | undefined;
        const ca = flat.attributes.color as BufferAttribute | undefined;
        const base = fxPos.length / 3;
        for (let i = 0; i < pa.count; i++) {
          tmpV.set(pa.getX(i), pa.getY(i), pa.getZ(i));
          if (matrix) tmpV.applyMatrix4(matrix);
          fxPos.push(tmpV.x, tmpV.y, tmpV.z);
          fxUv.push(ua ? ua.getX(i) : 0, ua ? ua.getY(i) : 0);
          fxCol.push(ca ? ca.getX(i) : 1, ca ? ca.getY(i) : 1, ca ? ca.getZ(i) : 1);
          fxMode.push(mode);
          fxOrg.push(0, 0, 0);
          fxAxX.push(0, 0, 0);
          fxAxY.push(0, 0, 0);
          fxLocal.push(0, 0);
          fxPhase.push(0);
        }
        for (let i = 0; i < pa.count; i++) fxIdx.push(base + i);
      };
      const vigGeo = new PlaneGeometry(2.6, 2.6);
      vigGeo.translate(0, 0, -0.7);
      pushGeo(vigGeo, 0);
      const arrowShape = new Shape();
      arrowShape.moveTo(0, 0.045);
      arrowShape.lineTo(-0.032, -0.028);
      arrowShape.lineTo(0.032, -0.028);
      arrowShape.closePath();
      pushGeo(new ShapeGeometry(arrowShape), 1);
      // Wind streaks baked from the atmosphere instanced quads.
      if (this.atmosphere) {
        const streaks = this.atmosphere.streaks;
        const sGeo = streaks.geometry as BufferGeometry;
        const sFlat = sGeo.index ? sGeo.toNonIndexed() : sGeo;
        const sPos = sFlat.attributes.position as BufferAttribute;
        const sUv = sFlat.attributes.uv as BufferAttribute;
        const sCol = sFlat.attributes.color as BufferAttribute;
        const instArr = streaks.instanceMatrix.array as Float32Array;
        for (let inst = 0; inst < streaks.count; inst++) {
          const e = instArr.subarray(inst * 16, inst * 16 + 16);
          const ox = e[12]!;
          const oy = e[13]!;
          const raw = Math.sin(ox * 12.9898 + oy * 78.233) * 43758.5453;
          const phase = raw - Math.floor(raw);
          const base = fxPos.length / 3;
          for (let i = 0; i < sPos.count; i++) {
            fxPos.push(0, 0, 0);
            fxUv.push(sUv.getX(i), sUv.getY(i));
            fxCol.push(sCol.getX(i), sCol.getY(i), sCol.getZ(i));
            fxMode.push(2);
            fxOrg.push(ox, oy, e[14]!);
            fxAxX.push(e[0]!, e[1]!, e[2]!);
            fxAxY.push(e[4]!, e[5]!, e[6]!);
            fxLocal.push(sPos.getX(i), sPos.getY(i));
            fxPhase.push(phase);
          }
          for (let i = 0; i < sPos.count; i++) fxIdx.push(base + i);
        }
        this.cameraRef.remove(streaks);
      }
      pushGeo(startPanelMesh.geometry, 3, startPanelMesh.matrix);
      pushGeo(this.caughtPanel.mesh.geometry, 4);
      pushGeo(this.broomHud.mesh.geometry, 5);
      const fxGeo = new BufferGeometry();
      fxGeo.setAttribute('position', new BufferAttribute(new Float32Array(fxPos), 3));
      fxGeo.setAttribute('uv', new BufferAttribute(new Float32Array(fxUv), 2));
      fxGeo.setAttribute('color', new BufferAttribute(new Float32Array(fxCol), 3));
      fxGeo.setAttribute('aMode', new BufferAttribute(new Float32Array(fxMode), 1));
      fxGeo.setAttribute('aOrg', new BufferAttribute(new Float32Array(fxOrg), 3));
      fxGeo.setAttribute('aAxX', new BufferAttribute(new Float32Array(fxAxX), 3));
      fxGeo.setAttribute('aAxY', new BufferAttribute(new Float32Array(fxAxY), 3));
      fxGeo.setAttribute('aLocal', new BufferAttribute(new Float32Array(fxLocal), 2));
      fxGeo.setAttribute('aPhase', new BufferAttribute(new Float32Array(fxPhase), 1));
      fxGeo.setIndex(fxIdx);
      const fxMat = new ShaderMaterial({
        uniforms: fxUniforms,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        side: DoubleSide,
        vertexColors: true,
        vertexShader: [
          'uniform float uTime;',
          'uniform float uSpeed;',
          'uniform float uArrowRot;',
          'uniform vec3 uArrowPos;',
          'uniform mat4 uCaughtMatrix;',
          'uniform mat4 uHudMatrix;',
          'attribute float aMode;',
          'attribute vec3 aOrg;',
          'attribute vec3 aAxX;',
          'attribute vec3 aAxY;',
          'attribute vec2 aLocal;',
          'attribute float aPhase;',
          'varying vec2 vUv;',
          'varying float vMode;',
          'varying float vFade;',
          'varying float vK;',
          'void main() {',
          '  vUv = uv;',
          '  vMode = aMode;',
          '  vFade = color.r;',
          '  vK = 1.0;',
          '  vec3 transformed = position;',
          '  if (aMode > 4.5) {',
          '    transformed = (inverse(modelMatrix) * (uHudMatrix * vec4(position, 1.0))).xyz;',
          '  } else if (aMode > 3.5) {',
          '    transformed = (inverse(modelMatrix) * (uCaughtMatrix * vec4(position, 1.0))).xyz;',
          '  } else if (aMode > 2.5) {',
          '    transformed = (inverse(modelMatrix) * vec4(position, 1.0)).xyz;',
          '  } else if (aMode > 1.5) {',
          '    float k = smoothstep(5.5, 13.0, uSpeed);',
          '    k *= k;',
          '    vK = k;',
          '    float yAdj = aLocal.y * mix(0.05, 1.2, k) + (fract(uTime * mix(0.15, 1.7, k) + aPhase) - 0.5) * 0.22;',
          '    transformed = aOrg + aAxX * aLocal.x + aAxY * yAdj;',
          '  } else if (aMode > 0.5) {',
          '    float ca = cos(uArrowRot);',
          '    float sa = sin(uArrowRot);',
          '    transformed = vec3(position.x * ca - position.y * sa, position.x * sa + position.y * ca, position.z) + uArrowPos;',
          '  }',
          '  gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);',
          '}',
        ].join('\n'),
        fragmentShader: [
          'uniform sampler2D uVigTex;',
          'uniform sampler2D uStartTex;',
          'uniform sampler2D uCaughtTex;',
          'uniform sampler2D uHudTex;',
          'uniform float uVigOpacity;',
          'uniform float uArrowAlpha;',
          'uniform vec3 uArrowColor;',
          'uniform float uStartAlpha;',
          'uniform float uCaughtAlpha;',
          'uniform float uHudAlpha;',
          'varying vec2 vUv;',
          'varying float vMode;',
          'varying float vFade;',
          'varying float vK;',
          'void main() {',
          '  vec4 col = vec4(0.0);',
          '  if (vMode < 0.5) {',
          '    col = texture2D(uVigTex, vUv) * uVigOpacity;',
          '  } else if (vMode < 1.5) {',
          '    if (uArrowAlpha < 0.5) discard;',
          '    col = vec4(uArrowColor, 1.0);',
          '  } else if (vMode < 2.5) {',
          '    col = vec4(vec3(1.0, 0.902, 0.769), vFade * 0.7 * vK);',
          '  } else if (vMode < 3.5) {',
          '    if (!gl_FrontFacing) discard;',
          '    col = texture2D(uStartTex, vUv);',
          '    col.a *= uStartAlpha;',
          '  } else if (vMode < 4.5) {',
          '    if (!gl_FrontFacing) discard;',
          '    col = texture2D(uCaughtTex, vUv);',
          '    col.a *= uCaughtAlpha;',
          '  } else {',
          '    if (!gl_FrontFacing) discard;',
          '    col = texture2D(uHudTex, vUv);',
          '    col.a *= uHudAlpha;',
          '  }',
          '  if (col.a < 0.003) discard;',
          '  gl_FragColor = col;',
          '  #include <tonemapping_fragment>',
          '  #include <colorspace_fragment>',
          '}',
        ].join('\n'),
      });
      const fxMesh = new Mesh(fxGeo, fxMat);
      fxMesh.frustumCulled = false;
      fxMesh.renderOrder = 999;
      fxMesh.name = 'CameraFX';
      this.cameraRef.add(fxMesh);
    }

    // Pass 5: blob shadow deleted (fixed-height disc under the
    // player, near-invisible in play; saves one draw).

    // ?perf=1 overlay: small head-locked panel, bottom of view.
    if (this.perfEnabled) {
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 170;
      this.perfCtx = canvas.getContext('2d')!;
      this.perfTexture = new CanvasTexture(canvas);
      this.perfTexture.colorSpace = SRGBColorSpace;
      this.perfTexture.generateMipmaps = true;
      this.perfTexture.minFilter = LinearMipmapLinearFilter;
      this.perfTexture.magFilter = LinearFilter;
      this.perfTexture.anisotropy = 4;
      this.perfPanel = new Mesh(
        new PlaneGeometry(0.54, 0.18),
        new MeshBasicMaterial({ map: this.perfTexture, transparent: true, depthTest: false, depthWrite: false })
      );
      this.perfPanel.position.set(0, -0.42, -0.85);
      this.perfPanel.renderOrder = 997;
      this.cameraRef.add(this.perfPanel);
    }

    this.audio = createAudio();
    this.handMaterial = createHandMaterial();

    // Our translucent grip hands on IWSDK's grip spaces; capsule
    // fallbacks hang off the rig for tracked hands without a mesh.
    for (let i = 0; i < 2; i++) {
      const side = SIDES[i]!;
      const adapters = this.world.input.xr.visualAdapters as unknown as {
        controller: Record<string, { visualsEnabled: boolean }>;
        hand: Record<string, { visualsEnabled: boolean }>;
      };
      adapters.controller[side]!.visualsEnabled = false;
      adapters.hand[side]!.visualsEnabled = false;
      const fb = createFallbackHand(this.handMaterial);
      fb.group.visible = false;
      this.rig.add(fb.group);
      this.handFallbacks.push(fb);
    }
    // Pass 5: both grip fists as ONE InstancedMesh under the rig
    // (right-fist geometry; left instance mirrored — the hand
    // material is DoubleSide). Per-frame matrices come from the
    // grip spaces, so desktop poses work too.
    {
      const rightHand = createGripHand('right', this.handMaterial);
      const fistGeo = (rightHand.children[0] as Mesh).geometry;
      this.gripFists = new InstancedMesh(fistGeo, this.handMaterial, 2);
      this.gripFists.instanceMatrix.setUsage(DynamicDrawUsage);
      this.gripFists.frustumCulled = false;
      this.gripFists.name = 'GripFists';
      this.rig.add(this.gripFists);
    }

    // Start pose: pitch centre offset z=0.5 (see task: rig ~0.5 m off
    // exact centre so camera world z is not exactly 0). Stationary
    // until the first grab (VR) or movement key (desktop).
    this.rig.position.set(0, 0, 0.5);
    this.rig.rotation.set(0, 0, 0);
    this.cameraRef.position.set(0, 1.6, 0);
    this.cameraRef.rotation.set(0, 0, 0);

    if (this.viewMode === 'overview') {
      this.rig.position.set(85, 26, 0.5);
      this.rig.rotation.y = Math.PI / 2;
      this.cameraRef.position.set(0, 0, 0);
      this.cameraRef.rotation.set(-0.26, 0, 0);
      this.viewSnitchPos = { x: 10, y: 10, z: 0 };
      this.snitch.pos.x = 10; this.snitch.pos.y = 10; this.snitch.pos.z = 0;
      this.snitchVisual.resetTrail(this.snitch.pos);
    } else if (this.viewMode === 'side') {
      this.rig.position.set(0, 20, 78);
      this.rig.rotation.y = 0;
      this.cameraRef.position.set(0, 0, 0);
      this.cameraRef.rotation.set(-0.2, 0, 0);
      this.viewSnitchPos = { x: -8, y: 7, z: 8 };
      this.snitch.pos.x = -8; this.snitch.pos.y = 7; this.snitch.pos.z = 8;
      this.snitchVisual.resetTrail(this.snitch.pos);
    }

    // Neutral parked pose at the estimated pivot (hip ~0.8 m above
    // the rig floor, shaft forward) — local, because the broom is a
    // rig child. Per-frame placement takes over from the first update.
    this.broom.position.set(0, 0.8, -0.09);
    this.broomDirV.set(0, 0, -1);
    this.broomDirSmooth.set(0, 0, -1);
    if (this.viewMode) {
      this.broom.position.set(0, 1.05, 0);
      this.broom.visible = false;
      this.fxUniforms['uHudAlpha']!.value = 0;
    }

    // ECS game state (readable via CLI/MCP).
    this.stateEntity = this.world.createEntity();
    this.stateEntity.addComponent(GameState);

    this.lockColorTextures();
    this.installDesktopInput();

    const w = window as unknown as Record<string, unknown>;
    w['__renderer'] = this.rendererRef;
    w['__game'] = {
      getState: () => this.getState(),
      renderer: this.rendererRef,
      scene: this.sceneRef,
      rig: this.rig,
      camera: this.cameraRef,
      snitch: this.snitch,
    };
  }

  // Trilinear mips + anisotropy 4, clamped to the GPU cap (Quest 2 is 16).
  private lockColorTextures(): void {
    const maxA = Math.min(4, this.rendererRef.capabilities.getMaxAnisotropy() || 4);
    const lock = (tex: {
      generateMipmaps: boolean;
      minFilter: number;
      magFilter: number;
      anisotropy: number;
    } | null | undefined): void => {
      if (!tex) return;
      tex.generateMipmaps = true;
      tex.minFilter = LinearMipmapLinearFilter;
      tex.magFilter = LinearFilter;
      tex.anisotropy = Math.min(4, maxA);
    };
    const walk = (root: Object3D): void => {
      root.traverse((obj) => {
        const raw = (obj as Mesh).material;
        if (!raw) return;
        const list = Array.isArray(raw) ? raw : [raw];
        for (const mat of list) {
          lock((mat as { map?: Parameters<typeof lock>[0] }).map);
        }
      });
    };
    walk(this.sceneRef);
    walk(this.cameraRef);
    walk(this.rig);
  }

  private getState(): Record<string, unknown> {
    return {
      rigPosition: { x: this.rig.position.x, y: this.rig.position.y, z: this.rig.position.z },
      headingDeg: wrapDeg(yawRightFromDir(this.plainFwd)),
      speed: this.speedSmooth,
      grabbed: this.held,
      steeringHand: this.steeringHand,
      pivot: { x: this.pivotSmoothV.x, y: this.pivotSmoothV.y, z: this.pivotSmoothV.z },
      grip: this.heldGrip ? { x: this.gripSmoothV.x, y: this.gripSmoothV.y, z: this.gripSmoothV.z } : null,
      reachM: this.reachM,
      extraReachM: this.extraReachM,
      bodyYawDeg: this.broomSession.bodyYawDeg,
      headHeightM: this.headHeightM,
      catches: this.catches,
      drawCalls: this.rendererRef.info.render.calls,
      triangles: this.rendererRef.info.render.triangles,
      snitchPos: { x: this.snitch.pos.x, y: this.snitch.pos.y, z: this.snitch.pos.z },
      snitchAlive: this.snitchAlive,
      timeSec: this.snitchAlive ? this.simTime - this.roundStart : this.lastCatchSec,
      bestSec: this.bestSec,
      presenting: this.world.session != null,
    };
  }

  private hideMobileOverlay(): void {
    if (this.mobileStickEl) this.mobileStickEl.style.display = 'none';
    if (this.mobileHintEl) this.mobileHintEl.style.opacity = '0';
  }

  private exitMobileToDesktop(): void {
    if (!this.mobileActive) return;
    quatForward(this.mobileFlight.quat, this.plainFwd);
    const horiz = Math.hypot(this.plainFwd.x, this.plainFwd.z);
    if (horiz > 1e-4) {
      this.rig.rotation.y = Math.atan2(-this.plainFwd.x, -this.plainFwd.z);
    }
    this.desktopPitchDeg = Math.max(-45, Math.min(45, Math.asin(Math.max(-1, Math.min(1, this.plainFwd.y))) * (180 / Math.PI)));
    this.cameraRef.quaternion.identity();
    this.cameraRef.rotation.set((this.desktopPitchDeg * Math.PI) / 180, 0, 0);
    this.mobileActive = false;
    this.mobileTouchId = null;
    endMobileTouch(this.mobileFlight);
    if (this.mobileStickEl) this.mobileStickEl.style.display = 'none';
  }

  private installDesktopInput(): void {
    const dom = this.rendererRef.domElement;
    dom.style.touchAction = 'none';

    // Lightweight DOM-only mobile hint & virtual thumb-stick ring (zero WebGL draws).
    if (!this.viewMode && typeof document !== 'undefined') {
      const isTouchCapable =
        'ontouchstart' in window || (navigator.maxTouchPoints ?? 0) > 0;
      if (isTouchCapable) {
        const hint = document.createElement('div');
        hint.textContent = 'Hold & drag to fly';
        hint.style.cssText = [
          'position:fixed',
          'bottom:28px',
          'left:50%',
          'transform:translateX(-50%)',
          'z-index:10',
          'pointer-events:none',
          'padding:8px 16px',
          'border-radius:999px',
          'background:rgba(16,20,24,0.68)',
          'border:1px solid rgba(255,215,119,0.45)',
          'color:#ffd777',
          'font:600 14px/1.2 system-ui,-apple-system,sans-serif',
          'letter-spacing:0.02em',
          'transition:opacity 0.35s ease',
          'opacity:1',
        ].join(';');
        document.body.appendChild(hint);
        this.mobileHintEl = hint;
      }

      const stick = document.createElement('div');
      stick.style.cssText = [
        'position:fixed',
        'left:0',
        'top:0',
        'width:112px',
        'height:112px',
        'margin-left:-56px',
        'margin-top:-56px',
        'border-radius:50%',
        'border:2px solid rgba(255,215,119,0.38)',
        'background:rgba(16,20,24,0.18)',
        'pointer-events:none',
        'z-index:10',
        'display:none',
        'box-sizing:border-box',
      ].join(';');
      const nub = document.createElement('div');
      nub.style.cssText = [
        'position:absolute',
        'left:50%',
        'top:50%',
        'width:34px',
        'height:34px',
        'margin-left:-17px',
        'margin-top:-17px',
        'border-radius:50%',
        'background:rgba(255,215,119,0.55)',
        'border:1px solid rgba(255,244,210,0.75)',
        'box-sizing:border-box',
      ].join(';');
      stick.appendChild(nub);
      document.body.appendChild(stick);
      this.mobileStickEl = stick;
      this.mobileNubEl = nub;
    }

    const updateStickVisual = (anchorX: number, anchorY: number, curX: number, curY: number): void => {
      if (!this.mobileStickEl || !this.mobileNubEl) return;
      const radius = mobileStickRadiusPx(window.innerWidth || 390, window.innerHeight || 844);
      const visualR = Math.min(56, radius * 0.55);
      const dx = curX - anchorX;
      const dy = curY - anchorY;
      const dist = Math.hypot(dx, dy);
      const scale = dist > radius && dist > 1e-6 ? visualR / dist : visualR / Math.max(1, radius);
      const ox = dist > 1e-6 ? dx * scale : 0;
      const oy = dist > 1e-6 ? dy * scale : 0;
      this.mobileStickEl.style.display = 'block';
      this.mobileStickEl.style.transform = `translate3d(${anchorX}px, ${anchorY}px, 0)`;
      this.mobileNubEl.style.transform = `translate3d(${ox}px, ${oy}px, 0)`;
    };

    const onKeyDown = (ev: KeyboardEvent): void => {
      this.keys.add(ev.code);
      if (isDesktopMovementCode(ev.code)) {
        this.exitMobileToDesktop();
        this.desktopStarted = true;
      }
      if (ev.code === 'Space') ev.preventDefault();
      this.audio.ensure();
    };
    const onKeyUp = (ev: KeyboardEvent): void => {
      this.keys.delete(ev.code);
    };
    const onPointerDown = (ev: PointerEvent): void => {
      if (ev.pointerType === 'touch') {
        if (this.viewMode || this.world.session != null) return;
        if (ev.target !== dom) return;
        if (this.mobileTouchId !== null) return;
        ev.preventDefault();
        this.audio.ensure();
        if (!this.mobileActive) {
          resetMobileFlight(
            this.mobileFlight,
            this.rig.rotation.y,
            (this.desktopPitchDeg * Math.PI) / 180,
          );
          this.rig.rotation.set(0, 0, 0);
          this.mobileActive = true;
          this.desktopStarted = false;
          this.desktopThrottle = 0;
          this.fxUniforms['uStartAlpha']!.value = 0;
        }
        this.mobileTouchId = ev.pointerId;
        beginMobileTouch(this.mobileFlight, ev.clientX, ev.clientY);
        if (this.mobileHintEl) this.mobileHintEl.style.opacity = '0';
        updateStickVisual(ev.clientX, ev.clientY, ev.clientX, ev.clientY);
        try {
          dom.setPointerCapture(ev.pointerId);
        } catch {
          /* pointer capture unavailable */
        }
        return;
      }
      this.exitMobileToDesktop();
      this.audio.ensure();
      if (!this.viewMode && this.world.session == null) {
        try {
          dom.requestPointerLock();
        } catch {
          /* pointer lock unavailable */
        }
      }
      this.dragging = true;
      this.lastPointer.x = ev.clientX;
      this.lastPointer.y = ev.clientY;
    };
    const onPointerMove = (ev: PointerEvent): void => {
      if (ev.pointerType !== 'touch' || ev.pointerId !== this.mobileTouchId) return;
      if (this.viewMode || this.world.session != null) return;
      moveMobileTouch(this.mobileFlight, ev.clientX, ev.clientY);
      updateStickVisual(
        this.mobileFlight.anchorX,
        this.mobileFlight.anchorY,
        ev.clientX,
        ev.clientY,
      );
    };
    const endTouchIfMatch = (ev: PointerEvent): boolean => {
      if (ev.pointerType !== 'touch') return false;
      if (ev.pointerId === this.mobileTouchId) {
        this.mobileTouchId = null;
        endMobileTouch(this.mobileFlight);
        if (this.mobileStickEl) this.mobileStickEl.style.display = 'none';
      }
      return true;
    };
    const onPointerUp = (ev: PointerEvent): void => {
      if (endTouchIfMatch(ev)) return;
      this.dragging = false;
    };
    const onPointerCancel = (ev: PointerEvent): void => {
      endTouchIfMatch(ev);
    };
    const onMouseMove = (ev: MouseEvent): void => {
      if (this.viewMode || this.world.session != null || this.mobileActive) return;
      const locked = document.pointerLockElement === dom;
      let dx = 0;
      let dy = 0;
      if (locked) {
        dx = ev.movementX || 0;
        dy = ev.movementY || 0;
      } else if (this.dragging) {
        dx = ev.clientX - this.lastPointer.x;
        dy = ev.clientY - this.lastPointer.y;
        this.lastPointer.x = ev.clientX;
        this.lastPointer.y = ev.clientY;
      } else {
        return;
      }
      this.rig.rotation.y -= dx * 0.0022;
      this.desktopPitchDeg = Math.max(-45, Math.min(45, this.desktopPitchDeg - dy * 0.12));
      this.cameraRef.rotation.y = 0;
      this.cameraRef.rotation.x = (this.desktopPitchDeg * Math.PI) / 180;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    dom.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    window.addEventListener('mousemove', onMouseMove);
    this.cleanupFuncs.push(() => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      window.removeEventListener('mousemove', onMouseMove);
      this.mobileHintEl?.remove();
      this.mobileStickEl?.remove();
      this.mobileHintEl = null;
      this.mobileStickEl = null;
      this.mobileNubEl = null;
    });
  }

  private side(i: number): Side {
    return SIDES[i]!;
  }

  private isHandMode(i: number): boolean {
    const xr = this.world.input.xr;
    if (xr.isPrimary('hand', this.side(i))) return true;
    const jt = xr.visualAdapters.hand[this.side(i)].jointTransforms;
    return jt != null && jt.length > 0 && !xr.isPrimary('controller', this.side(i));
  }

  private squeeze(i: number): boolean {
    const pad = this.world.input.xr.gamepads[this.side(i)];
    return pad?.getButtonPressed(InputComponent.Squeeze) ?? false;
  }

  private triggerValue(i: number): number {
    const pad = this.world.input.xr.gamepads[this.side(i)];
    return pad?.getButtonValue(InputComponent.Trigger) ?? 0;
  }

  // Grip-space −Z elevation of the active controller(s) in rig-local
  // space, in degrees (positive = nose up). Measured relative to the
  // rig (not world) so pitching the XR rig in 3D never feeds back
  // into controller pitch. Tracked hands have no stable pointing
  // axis and return null so pitch stays on ΔY. Two squeezed
  // controllers average. Writes tmpRigQuat / tmpQuat / tmpDir.
  private sampleControllerPitchDeg(
    leftUse: boolean, rightUse: boolean, handModeNow: boolean[],
  ): number | null {
    let sum = 0;
    let n = 0;
    this.rig.getWorldQuaternion(this.tmpRigQuat).invert();
    for (let i = 0; i < 2; i++) {
      const use = i === 0 ? leftUse : rightUse;
      if (!use || handModeNow[i]) continue;
      const grip = this.rig.gripSpaces[this.side(i)];
      grip.getWorldQuaternion(this.tmpQuat);
      this.tmpQuat.premultiply(this.tmpRigQuat);
      this.tmpDir.set(0, 0, -1).applyQuaternion(this.tmpQuat);
      sum += elevationDeg(this.tmpDir);
      n++;
    }
    return n > 0 ? sum / n : null;
  }

  // Refresh tracked-hand joints (world) from the IWSDK hand adapter's
  // jointTransforms (poses relative to the grip space).
  private refreshHandJoints(i: number): boolean {
    const xr = this.world.input.xr;
    const adapter = xr.visualAdapters.hand[this.side(i)];
    const jt = adapter.jointTransforms;
    const spaces = adapter.jointSpaces;
    if (!jt || !spaces || spaces.length === 0) return false;
    const grip = this.rig.gripSpaces[this.side(i)];
    grip.updateWorldMatrix(true, false);
    let any = false;
    for (let idx = 0; idx < spaces.length; idx++) {
      const name = spaces[idx]!.jointName;
      if (!FALLBACK_JOINTS.includes(name)) continue;
      this.tmpJointMat.fromArray(jt, idx * 16);
      this.tmpMat.multiplyMatrices(grip.matrixWorld, this.tmpJointMat);
      const e = this.tmpMat.elements;
      const p = this.plainJoints[i]![name]!;
      p.x = e[12]!; p.y = e[13]!; p.z = e[14]!;
      any = true;
    }
    if (any) {
      const w = this.plainJoints[i]!['wrist']!;
      this.wristPos[i]!.set(w.x, w.y, w.z);
      if (!this.handMeshLoaded[i] && this.handConnectedAt[i] < -1e8) {
        this.handConnectedAt[i] = this.simTime;
      }
      // Restyle IWSDK's built-in hand model translucent, once loaded.
      const model = adapter.visual?.model;
      if (model && !this.handStyled[i]) {
        applyHandMaterial(model, this.handMaterial);
        this.handStyled[i] = true;
        this.handMeshLoaded[i] = true;
      }
    } else {
      this.handStyled[i] = false;
    }
    return any;
  }

  private updateHandFallback(i: number, handMode: boolean): void {
    const show =
      handMode &&
      !this.handMeshLoaded[i] &&
      this.simTime - this.handConnectedAt[i] > HAND_MESH_TIMEOUT_SEC &&
      this.handConnectedAt[i] > -1e8;
    const fb = this.handFallbacks[i]!;
    if (!show) {
      fb.group.visible = false;
      return;
    }
    for (const name of FALLBACK_JOINTS) {
      const p = this.plainJoints[i]![name]!;
      const v = this.rigJoints[i]![name]!;
      v.set(p.x, p.y, p.z);
      this.rig.worldToLocal(v);
    }
    fb.update(this.rigJoints[i]!);
  }

  private distanceToHandle(p: Vector3): number {
    // Shaft in world: broom is a rig child, so local position/dir
    // must be converted. Using the actual tip/rear keeps the latch
    // volume on the mesh even when the origin has yawed.
    this.broom.updateWorldMatrix(true, false);
    this.tmpC.set(0, 0, BROOM_TIP_Z);
    this.broom.localToWorld(this.tmpC);
    this.tmpB.set(0, 0, -BROOM_TIP_Z);
    this.broom.localToWorld(this.tmpB);
    const ax = this.tmpC.x;
    const ay = this.tmpC.y;
    const az = this.tmpC.z;
    const bx = this.tmpB.x;
    const by = this.tmpB.y;
    const bz = this.tmpB.z;
    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const len2 = abx * abx + aby * aby + abz * abz || 1e-9;
    let t = ((p.x - ax) * abx + (p.y - ay) * aby + (p.z - az) * abz) / len2;
    t = Math.max(0, Math.min(1, t));
    const qx = ax + abx * t;
    const qy = ay + aby * t;
    const qz = az + abz * t;
    return Math.hypot(p.x - qx, p.y - qy, p.z - qz);
  }

  // Hip pivot in rig-local space. Never smoothed: a world-space (or
  // even local) low-pass on the pivot is what lagged ~v·τ behind the
  // player in flight. floorY is 0 (the origin's ground plane), head
  // is the camera in origin space, back-offset uses body yaw which
  // game.ts stores relative to the rig.
  private updatePivotSmooth(_dt: number): void {
    this.cameraRef.getWorldPosition(this.tmpA);
    this.rig.worldToLocal(this.tmpA);
    yawRightToForward(this.broomSession.bodyYawDeg, this.tmpBodyFwd);
    this.headHeightM = Math.max(0, this.tmpA.y);
    computePivot(this.tmpA, this.tmpBodyFwd, 0, BROOM_CONTROL_CONFIG, this.tmpPivot);
    this.pivotSmoothV.set(this.tmpPivot.x, this.tmpPivot.y, this.tmpPivot.z);
    this.pivotReady = true;
  }

  // Render the broom along the pivot->grip line in rig-local space.
  // Placement is exact (shaft through the grip / through the hip when
  // parked). Direction is NOT independently lerped and then
  // re-anchored on the grip — that combo left the shaft off the hip
  // while the origin moved. Grip One Euro already damps hand jitter.
  private applyBroomTransform(_dt: number, presenting: boolean): void {
    if (this.viewMode) return;
    if (!presenting && this.mobileActive) {
      const rq = this.mobileFlight.renderQuat;
      this.tmpQuat.set(rq.x, rq.y, rq.z, rq.w);
      // 0.8 m below and 0.09 m forward of the camera in rider-local space
      // (matches neutral desktop pose (0, 0.8, -0.09) when level at camera (0, 1.6, 0)).
      this.tmpC.set(0, -0.8, -0.09).applyQuaternion(this.tmpQuat).add(this.cameraRef.position);
      this.broom.position.copy(this.tmpC);
      this.broom.quaternion.copy(this.tmpQuat);
      this.broomDirV.set(0, 0, -1).applyQuaternion(this.tmpQuat);
      this.broomDirSmooth.copy(this.broomDirV);
      return;
    }
    if (!presenting) {
      const pitchRad = (this.desktopPitchDeg * Math.PI) / 180;
      this.plainFallbackDir.x = 0;
      this.plainFallbackDir.y = Math.sin(pitchRad);
      this.plainFallbackDir.z = -Math.cos(pitchRad);
    } else {
      yawRightToForward(this.broomSession.bodyYawDeg, this.plainFallbackDir);
    }
    broomPlacement(
      this.pivotSmoothV,
      this.heldGrip ? this.gripSmoothV : null,
      this.plainFallbackDir,
      BROOM_CONTROL_CONFIG,
      this.placementCenter,
      this.placementDir,
    );
    this.tmpDir.set(this.placementDir.x, this.placementDir.y, this.placementDir.z);
    if (this.tmpDir.lengthSq() < 1e-9) this.tmpDir.set(0, 0, -1);
    this.tmpDir.normalize();
    this.broomDirSmooth.copy(this.tmpDir);
    this.tmpC.set(this.placementCenter.x, this.placementCenter.y, this.placementCenter.z);
    this.broom.position.copy(this.tmpC);
    this.dummy.position.copy(this.tmpC);
    this.dummy.up.set(0, 1, 0);
    // dummy is a plain Object3D: lookAt aims local +Z at the target.
    // Broom tip is local -Z, so look at centre − dir (pivot→grip).
    broomTipLookAt(this.tmpC, this.tmpDir, this.tmpB);
    this.dummy.lookAt(this.tmpB);
    this.broom.quaternion.copy(this.dummy.quaternion);
    this.broomDirV.copy(this.tmpDir);
  }

  private saveBest(): void {
    try {
      if (this.bestSec != null) window.localStorage.setItem(BEST_KEY, String(this.bestSec));
    } catch {
      /* ignore */
    }
  }

  private onCatch(): void {
    const elapsed = this.simTime - this.roundStart;
    this.lastCatchSec = elapsed;
    this.catches++;
    if (this.bestSec == null || elapsed < this.bestSec) {
      this.bestSec = elapsed;
      this.saveBest();
    }
    this.catchPos.set(this.snitch.pos.x, this.snitch.pos.y, this.snitch.pos.z);
    this.snitchVisual.triggerBurst(this.snitch.pos);
    this.audio.chime();
    this.excitement = 1;
    this.pitchVisual?.crowd.setExcitement(this.excitement);
    this.caughtPanel.show(elapsed, this.bestSec);
    this.caughtShown = true;
    this.fxUniforms['uCaughtAlpha']!.value = 1;
    this.caughtAnchor.position.copy(this.catchPos);
    this.snitchAlive = false;
    this.snitchVisual.group.visible = false;
    this.snitchVisual.trail.visible = false;
    this.respawnIn = 4;
  }

  private updateArrow(): void {
    if (!this.snitchAlive || this.viewMode) {
      this.fxUniforms['uArrowAlpha']!.value = 0;
      return;
    }
    this.cameraRef.updateMatrixWorld();
    this.tmpMat.copy(this.cameraRef.matrixWorld).invert();
    this.tmpA.set(this.snitch.pos.x, this.snitch.pos.y, this.snitch.pos.z).applyMatrix4(this.tmpMat);
    const horiz = Math.hypot(this.tmpA.x, this.tmpA.y);
    const angle = Math.atan2(horiz, -this.tmpA.z);
    const dist = Math.hypot(this.tmpA.x, this.tmpA.y, this.tmpA.z);
    if (angle < 0.9 || dist < 3 || horiz < 1e-6) {
      this.fxUniforms['uArrowAlpha']!.value = 0;
      return;
    }
    this.fxUniforms['uArrowAlpha']!.value = 1;
    const nx = this.tmpA.x / horiz;
    const ny = this.tmpA.y / horiz;
    (this.fxUniforms['uArrowPos']!.value as Vector3).set(nx * 0.3, ny * 0.3, -0.5);
    this.fxUniforms['uArrowRot']!.value = Math.atan2(ny, nx) - Math.PI / 2;
  }

  private updateFistInstance(i: number, side: 'left' | 'right', handMode: boolean): void {
    if (!this.gripFists) return;
    if (handMode) {
      this.tmpMat.makeScale(0, 0, 0);
      this.gripFists.setMatrixAt(i, this.tmpMat);
      this.gripFists.instanceMatrix.needsUpdate = true;
      return;
    }
    const grip = this.rig.gripSpaces[side];
    grip.updateWorldMatrix(true, false);
    this.rig.updateWorldMatrix(true, false);
    this.tmpInvMat.copy(this.rig.matrixWorld).invert();
    this.tmpMat.multiplyMatrices(this.tmpInvMat, grip.matrixWorld);
    if (side === 'left') this.tmpMat.multiply(this.fistMirrorMat);
    this.gripFists.setMatrixAt(i, this.tmpMat);
    this.gripFists.instanceMatrix.needsUpdate = true;
  }

  update(delta: number): void {
    const dt = Math.min(Math.max(delta, 0), 0.05);
    this.simTime += dt;
    this.pitchVisual?.update(this.simTime);
    if (dt > 0) this.fpsEmaMs += (dt * 1000 - this.fpsEmaMs) * 0.05;
    if (this.slowTimer > 0) this.slowTimer -= dt;
    const presenting = this.world.session != null;
    // Hide IWSDK ray cylinders every frame (desktop pointer ray
    // included) before they can draw/compile their shader.
    this.rig.traverse(this.hideRayCb);

    // XR session transitions: entering starts stationary (source
    // sessionstart reset); leaving clears grab/steering state.
    if (presenting && !this.wasPresenting) {
      this.audio.ensure();
      this.audio.startBuzz();
      this.audio.startAmbience();
      this.audio.setActive(true);
      this.fxUniforms['uStartAlpha']!.value = 0;
      this.roundStart = this.simTime;
      this.speedSmooth = 0;
      this.turnSmooth = 0;
      this.held = false;
      this.steeringHand = -1;
      this.grabbingHands = [false, false];
      this.pivotReady = false;
      this.gripReady = false;
      this.heldGrip = false;
      this.reachM = 0;
      this.extraReachM = 0;
      resetBroomSession(this.broomSession);
      resetOneEuro3(this.gripEuro);
      this.gripLost.v = 0;
      this.handSampleOk = [false, false];
      this.broomDirSmooth.set(0, 0, -1);
      // Cleanly reset mobile touch-flight state and camera orientation,
      // and initialize VR 3D quaternion flight from the current rig yaw.
      if (this.mobileActive || this.mobileTouchId !== null) {
        this.mobileActive = false;
        this.mobileTouchId = null;
        resetMobileFlight(this.mobileFlight);
        this.cameraRef.quaternion.identity();
        this.cameraRef.rotation.set(0, 0, 0);
      }
      resetVrFlight(this.vrFlight, this.rig.rotation.y);
      this.rig.quaternion.set(
        this.vrFlight.quat.x,
        this.vrFlight.quat.y,
        this.vrFlight.quat.z,
        this.vrFlight.quat.w,
      );
      this.hideMobileOverlay();
    } else if (!presenting && this.wasPresenting) {
      this.audio.stopBuzz();
      this.audio.setActive(false);
      this.audio.stopAmbience();
      this.held = false;
      this.steeringHand = -1;
      this.grabbingHands = [false, false];
      this.heldGrip = false;
      this.gripReady = false;
      this.reachM = 0;
      this.extraReachM = 0;
      resetBroomSession(this.broomSession);
      resetOneEuro3(this.gripEuro);
      this.gripLost.v = 0;
      this.handSampleOk = [false, false];
      for (const d of this.debouncers) d.reset();
      this.stableGesture = ['unknown', 'unknown'];
      // Return rig to level upright yaw when leaving XR so desktop resumes flat.
      const exitYaw = extractUprightYawRad(this.vrFlight.quat);
      this.rig.quaternion.identity();
      this.rig.rotation.set(0, exitYaw, 0);
      resetVrFlight(this.vrFlight, exitYaw);
    }
    this.wasPresenting = presenting;

    // Current forward vector this frame.
    if (presenting) {
      vrFlightForward(this.vrFlight.quat, this.broomSession.bodyYawDeg, this.plainFwd);
    } else {
      const yaw = this.rig.rotation.y;
      this.plainFwd.x = -Math.sin(yaw);
      this.plainFwd.z = -Math.cos(yaw);
      this.plainFwd.y = 0;
    }

    let targetSpeed = 0;
    let targetTurn = 0;
    let pitchInput = 0;
    const handModeNow = [false, false];

    if (this.viewMode) {
      targetSpeed = 0;
    } else {
      // Desktop: grip fists follow the grip spaces' default pose.
      this.updateFistInstance(0, this.side(0), false);
      this.updateFistInstance(1, this.side(1), false);
    }
    if (presenting) {
      const intentGrab = [false, false];
      const nearHandle = [false, false];
      for (let i = 0; i < 2; i++) {
        const side = this.side(i);
        this.rig.gripSpaces[side].getWorldPosition(this.gripPos[i]!);
        const handMode = this.isHandMode(i);
        handModeNow[i] = handMode;
        this.updateFistInstance(i, side, handMode);
        if (handMode) {
          // Enable GLB hand visuals only after 1.5 s of sustained
          // hand mode: brief mode transients (e.g. emulator boot in
          // hand mode before switching to controllers) then never
          // create/compile the GLB hand meshes. Real hand-tracking
          // sessions see the GLB at 1.5 s (fallback at 4 s if absent).
          this.handVisualDelay[i] = (this.handVisualDelay[i] ?? 0) + dt;
          const had = this.world.input.xr.visualAdapters.hand[side] as unknown as { visualsEnabled: boolean };
          if (!had.visualsEnabled && this.handVisualDelay[i]! > 1.5) had.visualsEnabled = true;
          this.handSampleOk[i] = this.refreshHandJoints(i);
          if (this.handSampleOk[i]) {
            const rawState = classifyHandGesture(this.plainJoints[i]!).state;
            this.stableGesture[i] = this.debouncers[i]!.update(rawState, dt);
            this.sourcePos[i]!.copy(this.wristPos[i]!);
          }
          // Dropout: keep last sourcePos for latch distance, but do
          // not feed a stale WORLD wrist into the grip (that is what
          // left the broom stuck in the room while the player flew).
          intentGrab[i] = this.stableGesture[i] === 'fist';
        } else {
          this.stableGesture[i] = 'unknown';
          this.handSampleOk[i] = true;
          this.sourcePos[i]!.copy(this.gripPos[i]!);
          intentGrab[i] = this.squeeze(i);
          // Our grip hand replaces IWSDK's controller model (source
          // behaviour): keep the built-in model hidden.
          this.handVisualDelay[i] = 0;
          const ctrlModel = this.world.input.xr.visualAdapters.controller[side].visual?.model;
          if (ctrlModel) ctrlModel.visible = false;
          const handModel = this.world.input.xr.visualAdapters.hand[side].visual?.model;
          if (handModel) handModel.visible = false;
        }
        this.updateHandFallback(i, handMode);
        nearHandle[i] = this.distanceToHandle(this.sourcePos[i]!) < 0.4;
      }
      const latchedGrab = [false, false];
      for (let i = 0; i < 2; i++) {
        latchedGrab[i] = nextGrabLatched(this.grabbingHands[i]!, intentGrab[i]!, nearHandle[i]!);
      }
      const anyGrab = latchedGrab[0]! || latchedGrab[1]!;
      if (anyGrab && !this.held) {
        this.hasGrabbed = true;
        this.fxUniforms['uStartAlpha']!.value = 0;
      }
      this.grabbingHands[0] = latchedGrab[0]!;
      this.grabbingHands[1] = latchedGrab[1]!;
      if (anyGrab && this.broomSession.gripHandMask === 0) {
        this.broomSession.gripHandMask = gripMaskFromFlags(
          this.grabbingHands[0]!, this.grabbingHands[1]!,
        );
      }
      const masked = applyGripHandMask(
        this.grabbingHands[0]!, this.grabbingHands[1]!,
        this.broomSession.gripHandMask,
      );
      const leftUse = masked.left && !!this.handSampleOk[0];
      const rightUse = masked.right && !!this.handSampleOk[1];
      // Leading-hand telemetry (grip point itself is the midpoint
      // when both hands hold — see gripPointFromHands).
      this.steeringHand = !anyGrab ? -1 : masked.left ? 0 : 1;

      // Body yaw is stored *relative to the rig* (headset forward in
      // rig-local space). Measuring in rig-local space (not world)
      // avoids gimbal jumps when looping 90°/180° and ensures pitching
      // the rig never feeds back into the broom control frame.
      this.rig.getWorldQuaternion(this.tmpRigQuat).invert();
      this.cameraRef.getWorldQuaternion(this.tmpQuat).premultiply(this.tmpRigQuat);
      this.tmpB.set(0, 0, -1).applyQuaternion(this.tmpQuat);
      const horiz = Math.hypot(this.tmpB.x, this.tmpB.z);
      const headYawLocal = horiz > 0.15
        ? yawRightFromDir(this.tmpB)
        : this.broomSession.bodyYawDeg;
      const gripWorld = gripPointFromHands(
        this.sourcePos[0]!, this.sourcePos[1]!,
        leftUse, rightUse,
        this.tmpGrip,
      );
      let gripSample: { x: number; y: number; z: number } | null = null;
      if (gripWorld) {
        this.tmpA.set(gripWorld.x, gripWorld.y, gripWorld.z);
        this.rig.worldToLocal(this.tmpA);
        this.tmpGrip.x = this.tmpA.x;
        this.tmpGrip.y = this.tmpA.y;
        this.tmpGrip.z = this.tmpA.z;
        gripSample = this.tmpGrip;
      }
      const gripLocal = stepGripLocalHold(
        this.gripEuro, gripSample, dt, this.gripLost, BROOM_CONTROL_CONFIG,
      );
      stepBroomSession(this.broomSession, {
        gripping: anyGrab,
        headYawDeg: headYawLocal,
        flightYawDeg: 0,
        dt,
      }, BROOM_CONTROL_CONFIG);
      this.held = this.broomSession.gripping;
      if (gripLocal && this.broomSession.gripping) {
        if (!this.gripReady || !this.broomSession.hasNeutral) {
          this.gripSmoothV.set(gripLocal.x, gripLocal.y, gripLocal.z);
          this.gripReady = true;
        } else {
          smoothVec3Into(
            this.gripSmoothV, gripLocal.x, gripLocal.y, gripLocal.z,
            dt, BROOM_CONTROL_CONFIG.gripSmoothTauSec,
          );
        }
        this.heldGrip = true;
      } else if (!this.broomSession.gripping) {
        this.heldGrip = false;
        this.gripReady = false;
        resetOneEuro3(this.gripEuro);
        this.gripLost.v = 0;
      }
      this.updatePivotSmooth(dt);
      let trig = 0;
      for (let i = 0; i < 2; i++) {
        if (this.grabbingHands[i] && !handModeNow[i]) {
          trig = Math.max(trig, this.triggerValue(i));
        }
      }
      const ctrlPitchDeg = this.sampleControllerPitchDeg(
        leftUse, rightUse, handModeNow,
      );
      const ctl = evaluateBroomControl(
        {
          pivot: this.pivotSmoothV,
          grip: this.heldGrip ? this.gripSmoothV : null,
          session: this.broomSession,
          triggerValue: trig,
          gripping: this.heldGrip,
          dt,
          ctrlPitchDeg,
        },
        BROOM_CONTROL_CONFIG,
        this.controlOut,
      );
      this.reachM = ctl.reachM;
      this.extraReachM = ctl.extraReachM;
      pitchInput = ctl.pitchDeg;
      targetTurn = ctl.turnRateDegPerSec;
      targetSpeed = ctl.speedMps;
    } else if (this.desktopStarted) {
      this.heldGrip = false;
      stepBroomSession(this.broomSession, {
        gripping: false,
        headYawDeg: 0,
        flightYawDeg: 0,
        dt,
      }, BROOM_CONTROL_CONFIG);
      this.updatePivotSmooth(dt);
      this.desktopThrottle = stepDesktopThrottle(
        this.desktopThrottle,
        this.keys.has('KeyW'),
        this.keys.has('KeyS'),
        dt
      );
      targetSpeed = this.keys.has('Space') ? MAX_SPEED : this.desktopThrottle;
      pitchInput = this.desktopPitchDeg;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) targetTurn -= 45;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) targetTurn += 45;
      if (this.keys.has('ArrowUp')) pitchInput = 30;
      if (this.keys.has('ArrowDown')) pitchInput = -30;
    } else if (!this.viewMode) {
      // Flat-page idle (no XR, no desktop input yet): still track
      // the pivot so the parked broom rests at the body, not origin.
      this.heldGrip = false;
      stepBroomSession(this.broomSession, {
        gripping: false,
        headYawDeg: 0,
        flightYawDeg: 0,
        dt,
      }, BROOM_CONTROL_CONFIG);
      this.updatePivotSmooth(dt);
    }

    if (!this.viewMode && !presenting && this.mobileActive) {
      this.heldGrip = false;
      this.held = this.mobileFlight.holding;
      quatForward(this.mobileFlight.quat, this.plainFwd);
      const curFloorY = flightFloorY(
        this.rig.position.x,
        this.rig.position.z,
        terrainHeight(this.rig.position.x, this.rig.position.z),
        RIG_BOUNDS.minY,
      );
      let boundaryTurnDeg = boundaryTurnRateDeg(
        this.rig.position, this.plainFwd, FLIGHT_SOFT_RADII,
      );
      if (this.wobbleTimer > 0) {
        this.wobbleTimer -= dt;
        const wobDeg = Math.sin(this.simTime * 9) * 32 * Math.max(0, this.wobbleTimer / 0.9);
        boundaryTurnDeg += wobDeg;
      }
      const mi = this.mobileStepInput;
      mi.dt = dt;
      mi.viewportWidth = window.innerWidth || 390;
      mi.viewportHeight = window.innerHeight || 844;
      mi.pos.x = this.rig.position.x;
      mi.pos.y = this.rig.position.y;
      mi.pos.z = this.rig.position.z;
      mi.floorY = curFloorY;
      mi.maxY = RIG_BOUNDS.maxY;
      mi.boundaryTurnDeg = boundaryTurnDeg;
      mi.speedScale = this.slowTimer > 0 ? 0.45 : 1;
      mi.maxSpeed = MAX_SPEED;
      stepMobileFlight(this.mobileFlight, mi, this.plainVel, this.plainFwd);
      this.speedSmooth = this.mobileFlight.speed;
      this.turnSmooth = this.mobileFlight.yawRateDeg;
      applyCeilingEase(this.rig.position.y, this.plainVel, RIG_BOUNDS.maxY);
      boundaryInwardDrift(
        this.rig.position, this.speedSmooth, FLIGHT_SOFT_RADII, this.plainDrift,
      );
      this.plainPos.x = this.rig.position.x + (this.plainVel.x + this.plainDrift.x + this.knockVel.x) * dt;
      this.plainPos.y = this.rig.position.y + (this.plainVel.y + this.knockVel.y) * dt;
      this.plainPos.z = this.rig.position.z + (this.plainVel.z + this.plainDrift.z + this.knockVel.z) * dt;
      this.scratchBounds.minY = flightFloorY(
        this.plainPos.x,
        this.plainPos.z,
        terrainHeight(this.plainPos.x, this.plainPos.z),
        RIG_BOUNDS.minY,
      );
      this.scratchBounds.maxY = RIG_BOUNDS.maxY;
      applySoftBounds(this.plainPos, this.plainVel, FLIGHT_HARD_RADII, this.scratchBounds);
      this.rig.position.set(this.plainPos.x, this.plainPos.y, this.plainPos.z);
      this.rig.rotation.set(0, 0, 0);
      const rq = this.mobileFlight.renderQuat;
      this.cameraRef.quaternion.set(rq.x, rq.y, rq.z, rq.w);
      const knockDecay = Math.exp(-3.2 * dt);
      this.knockVel.multiplyScalar(knockDecay);
    } else if (!this.viewMode && presenting) {
      // VR 3D quaternion arcing flight (matches mobile-flight.ts vertical arcs & 360° loops).
      if (this.slowTimer > 0) targetSpeed *= 0.45;
      this.speedSmooth = Math.max(0, smooth(this.speedSmooth, targetSpeed, dt, SPEED_SMOOTHNESS));
      this.turnSmooth = smooth(this.turnSmooth, targetTurn, dt, TURN_SMOOTHNESS);
      vrFlightForward(this.vrFlight.quat, this.broomSession.bodyYawDeg, this.plainFwd);
      this.cameraRef.getWorldPosition(this.tmpA);
      this.rig.worldToLocal(this.tmpA);
      const curFloorY = flightFloorY(
        this.rig.position.x,
        this.rig.position.z,
        terrainHeight(this.rig.position.x, this.rig.position.z),
        RIG_BOUNDS.minY,
      );
      const boundaryTurnDeg = boundaryTurnRateDeg(
        this.rig.position, this.plainFwd, FLIGHT_SOFT_RADII,
      );
      let wobbleYawDeg = 0;
      if (this.wobbleTimer > 0) {
        this.wobbleTimer -= dt;
        wobbleYawDeg = Math.sin(this.simTime * 9) * 32 * Math.max(0, this.wobbleTimer / 0.9);
      }
      const vi = this.vrStepInput;
      vi.dt = dt;
      vi.gripping = this.held;
      vi.speedMps = this.speedSmooth;
      vi.pitchInputDeg = pitchInput;
      vi.pitchSaturateDeg = BROOM_CONTROL_CONFIG.pitchSaturateDeg;
      vi.turnRateDeg = this.turnSmooth;
      vi.boundaryTurnDeg = boundaryTurnDeg;
      vi.wobbleYawDeg = wobbleYawDeg;
      vi.bodyYawDeg = this.broomSession.bodyYawDeg;
      vi.rigPos.x = this.rig.position.x;
      vi.rigPos.y = this.rig.position.y;
      vi.rigPos.z = this.rig.position.z;
      vi.headLocal.x = this.tmpA.x;
      vi.headLocal.y = this.tmpA.y;
      vi.headLocal.z = this.tmpA.z;
      vi.floorY = curFloorY;
      vi.maxY = RIG_BOUNDS.maxY;
      stepVrFlight(this.vrFlight, vi, this.tmpPivot, this.plainVel, this.plainFwd);
      applyCeilingEase(this.tmpPivot.y, this.plainVel, RIG_BOUNDS.maxY);
      boundaryInwardDrift(
        this.tmpPivot, this.speedSmooth, FLIGHT_SOFT_RADII, this.plainDrift,
      );
      this.plainPos.x = this.tmpPivot.x + (this.plainVel.x + this.plainDrift.x + this.knockVel.x) * dt;
      this.plainPos.y = this.tmpPivot.y + (this.plainVel.y + this.knockVel.y) * dt;
      this.plainPos.z = this.tmpPivot.z + (this.plainVel.z + this.plainDrift.z + this.knockVel.z) * dt;
      const floorAtNext = flightFloorY(
        this.plainPos.x,
        this.plainPos.z,
        terrainHeight(this.plainPos.x, this.plainPos.z),
        RIG_BOUNDS.minY,
      );
      quatRotateVec(this.vrFlight.quat, this.tmpA, this.tmpHeadWorldOffset);
      this.scratchBounds.minY = Math.max(floorAtNext, floorAtNext + 0.35 - this.tmpHeadWorldOffset.y);
      this.scratchBounds.maxY = RIG_BOUNDS.maxY;
      applySoftBounds(this.plainPos, this.plainVel, FLIGHT_HARD_RADII, this.scratchBounds);
      this.rig.position.set(this.plainPos.x, this.plainPos.y, this.plainPos.z);
      const rq = this.vrFlight.quat;
      this.rig.quaternion.set(rq.x, rq.y, rq.z, rq.w);
      const knockDecay = Math.exp(-3.2 * dt);
      this.knockVel.multiplyScalar(knockDecay);
    } else if (!this.viewMode) {
      // Desktop mouse+WASD flight (unchanged).
      if (this.slowTimer > 0) targetSpeed *= 0.45;
      this.speedSmooth = Math.max(0, smooth(this.speedSmooth, targetSpeed, dt, SPEED_SMOOTHNESS));
      this.turnSmooth = smooth(this.turnSmooth, targetTurn, dt, TURN_SMOOTHNESS);
      this.cameraRef.getWorldPosition(this.tmpA);
      this.rig.worldToLocal(this.tmpA);
      // Smooth progressive turn-back yaw when flying past the outer soft ellipse.
      const boundaryTurnDeg = boundaryTurnRateDeg(
        this.rig.position, this.plainFwd, FLIGHT_SOFT_RADII,
      );
      let deltaYaw = inGameYawDeltaRad(this.turnSmooth + boundaryTurnDeg, dt);
      // Hit wobble: yaw oscillation only — the horizon never rolls.
      if (this.wobbleTimer > 0) {
        this.wobbleTimer -= dt;
        const wob = Math.sin(this.simTime * 9) * 0.55 * Math.max(0, this.wobbleTimer / 0.9);
        deltaYaw += wob * dt;
      }
      if (deltaYaw !== 0) {
        const newYaw = yawRigAroundHead(
          this.rig.position, this.rig.rotation.y, this.tmpA, deltaYaw, this.tmpPivot,
        );
        this.rig.rotation.y = newYaw;
        this.rig.position.x = this.tmpPivot.x;
        this.rig.position.z = this.tmpPivot.z;
        this.plainFwd.x = -Math.sin(newYaw);
        this.plainFwd.z = -Math.cos(newYaw);
        this.plainFwd.y = 0;
      }
      flightVelocity(this.plainFwd, pitchInput, this.speedSmooth, this.plainVel);
      applyCeilingEase(this.rig.position.y, this.plainVel, RIG_BOUNDS.maxY);
      boundaryInwardDrift(
        this.rig.position, this.speedSmooth, FLIGHT_SOFT_RADII, this.plainDrift,
      );
      this.plainPos.x = this.rig.position.x + (this.plainVel.x + this.plainDrift.x + this.knockVel.x) * dt;
      this.plainPos.y = this.rig.position.y + (this.plainVel.y + this.knockVel.y) * dt;
      this.plainPos.z = this.rig.position.z + (this.plainVel.z + this.plainDrift.z + this.knockVel.z) * dt;
      this.scratchBounds.minY = flightFloorY(
        this.plainPos.x,
        this.plainPos.z,
        terrainHeight(this.plainPos.x, this.plainPos.z),
        RIG_BOUNDS.minY,
      );
      this.scratchBounds.maxY = RIG_BOUNDS.maxY;
      applySoftBounds(this.plainPos, this.plainVel, FLIGHT_HARD_RADII, this.scratchBounds);
      this.rig.position.set(this.plainPos.x, this.plainPos.y, this.plainPos.z);
      // Knockback decays exponentially (no per-frame allocation).
      const knockDecay = Math.exp(-3.2 * dt);
      this.knockVel.multiplyScalar(knockDecay);
    }

    // Broom mesh rides the pivot->grip line every frame (neutral
    // forward pose at the pivot when nothing is held, incl. desktop).
    this.applyBroomTransform(dt, presenting);

    this.cameraRef.getWorldPosition(this.tmpA);
    this.plainHead.x = this.tmpA.x;
    this.plainHead.y = this.tmpA.y;
    this.plainHead.z = this.tmpA.z;
    this.cameraRef.getWorldDirection(this.tmpB);
    this.plainCamFwd.x = this.tmpB.x;
    this.plainCamFwd.y = this.tmpB.y;
    this.plainCamFwd.z = this.tmpB.z;
    this.cameraRef.getWorldQuaternion(this.tmpQuat);
    this.tmpC.set(0, 1, 0).applyQuaternion(this.tmpQuat);
    this.plainCamUp.x = this.tmpC.x;
    this.plainCamUp.y = this.tmpC.y;
    this.plainCamUp.z = this.tmpC.z;
    this.audio.updateListener(this.plainHead, this.plainCamFwd, this.plainCamUp);

    if (this.standDiveCool > 0) this.standDiveCool -= dt;
    this.excitement = Math.max(0, this.excitement - dt / EXCITEMENT_DECAY_SEC);
    if (!this.viewMode && this.headReady) {
      if (hoopPass(this.prevHead, this.plainHead)) {
        this.excitement = Math.min(1, this.excitement + 0.55);
      }
      const ex = this.plainHead.x / PITCH_RADII.x;
      const ez = this.plainHead.z / PITCH_RADII.z;
      const e2 = ex * ex + ez * ez;
      const nearBowl = e2 > 0.62 && e2 < 1.25;
      const lowDive = this.plainHead.y < 7.5 && this.plainVel.y < -2.4 && this.speedSmooth > 8.5;
      if (nearBowl && lowDive && this.standDiveCool <= 0) {
        this.excitement = Math.min(1, this.excitement + 0.4);
        this.standDiveCool = 1.6;
      }
    }
    this.prevHead.x = this.plainHead.x;
    this.prevHead.y = this.plainHead.y;
    this.prevHead.z = this.plainHead.z;
    this.headReady = true;
    this.pitchVisual?.crowd.setExcitement(this.excitement);
    this.atmosphere?.update(this.simTime, this.speedSmooth);
    this.fxUniforms['uTime']!.value = this.simTime;
    this.fxUniforms['uSpeed']!.value = this.speedSmooth;
    this.audio.setActive(presenting || this.desktopStarted || this.mobileActive);
    this.audio.setSpeed(this.speedSmooth);
    this.audio.setCrowdExcitement(this.excitement);

    if (this.viewMode) {
      this.snitch.pos.x = this.viewSnitchPos.x;
      this.snitch.pos.y = this.viewSnitchPos.y;
      this.snitch.pos.z = this.viewSnitchPos.z;
      this.snitch.vel.x = 0; this.snitch.vel.y = 0; this.snitch.vel.z = 0;
      this.snitchVisual.group.visible = true;
      this.snitchVisual.trail.visible = true;
      this.snitchVisual.update(this.snitch.pos, dt, this.simTime, this.plainHead);
    } else if (this.snitchAlive) {
      stepSnitch(this.snitch, this.plainHead, dt, this.snitchRng);
      this.snitchVisual.update(this.snitch.pos, dt, this.simTime, this.plainHead);
      this.audio.setBuzzPosition(this.snitch.pos.x, this.snitch.pos.y, this.snitch.pos.z);
      const sp2 =
        this.snitch.vel.x * this.snitch.vel.x +
        this.snitch.vel.y * this.snitch.vel.y +
        this.snitch.vel.z * this.snitch.vel.z;
      if (sp2 > 0.25) {
        this.tmpB.set(
          this.snitch.pos.x + this.snitch.vel.x,
          this.snitch.pos.y + this.snitch.vel.y,
          this.snitch.pos.z + this.snitch.vel.z
        );
        this.snitchVisual.group.lookAt(this.tmpB);
      }
    } else {
      this.snitchVisual.update(this.snitch.pos, dt, this.simTime, this.plainHead);
      this.respawnIn -= dt;
      if (this.respawnIn <= 0) {
        respawnSnitch(this.snitch, this.snitchRng);
        this.snitchVisual.resetTrail(this.snitch.pos);
        this.snitchVisual.group.visible = true;
        this.snitchVisual.trail.visible = true;
        this.caughtPanel.hide();
        this.caughtShown = false;
        this.fxUniforms['uCaughtAlpha']!.value = 0;
        this.snitchAlive = true;
        this.roundStart = this.simTime;
      }
    }
    if (this.caughtShown) {
      this.caughtAnchor.position.copy(this.catchPos);
      this.caughtAnchor.lookAt(this.tmpA.x, this.tmpA.y, this.tmpA.z);
    }

    if (this.snitchAlive && !this.viewMode) {
      let caught = false;
      this.tmpB.set(this.snitch.pos.x, this.snitch.pos.y, this.snitch.pos.z);
      if (presenting) {
        for (let i = 0; i < 2; i++) {
          if (this.tmpB.distanceTo(this.gripPos[i]!) < 0.35) caught = true;
          if (handModeNow[i] && this.tmpB.distanceTo(this.wristPos[i]!) < 0.35) caught = true;
        }
      }
      this.tmpC.set(0, 0, BROOM_TIP_Z);
      this.broom.localToWorld(this.tmpC);
      if (this.tmpB.distanceTo(this.tmpC) < 0.6) caught = true;
      if (caught) this.onCatch();
    }

    // Bludgers: stalk, telegraph (sound cue + visible bank-in), chase,
    // cooldown. A hit is a knockback + slowdown + yaw wobble only.
    if (!this.viewMode) {
      this.plainVel.x += this.knockVel.x;
      this.plainVel.y += this.knockVel.y;
      this.plainVel.z += this.knockVel.z;
      for (let bi = 0; bi < this.bludgers.length; bi++) {
        const b = this.bludgers[bi]!;
        stepBludger(b, this.plainHead, this.plainVel, dt, this.bludgerRng);
        if (b.justLocked) this.audio.bludgerCue();
        this.bludgerSpin[bi] = (this.bludgerSpin[bi] ?? 0) + dt * 2.5;
        this.bludgerSpinZ[bi] = (this.bludgerSpinZ[bi] ?? 0) + dt * 1.7;
        const pulse = b.mode === MODE_TELEGRAPH ? 1 + 0.22 * Math.sin(this.simTime * 18) : 1;
        this.tmpA.set(b.pos.x, b.pos.y, b.pos.z);
        this.bludgerEuler.set(this.bludgerSpin[bi]!, 0, this.bludgerSpinZ[bi]!);
        this.tmpQuat.setFromEuler(this.bludgerEuler);
        this.tmpMat.compose(this.tmpA, this.tmpQuat, this.tmpB.set(pulse, pulse, pulse));
        this.bludgerMesh!.setMatrixAt(bi, this.tmpMat);
        const dx = b.pos.x - this.plainHead.x;
        const dy = b.pos.y - this.plainHead.y;
        const dz = b.pos.z - this.plainHead.z;
        // Only a telegraphed/chasing dive can hit: a stalking ball that
        // happens to cross the player, or one already cooling down after
        // a hit, never counts again.
        if ((b.mode === MODE_TELEGRAPH || b.mode === 'chase') && dx * dx + dy * dy + dz * dz < HIT_RADIUS * HIT_RADIUS) {
          registerHit(b, this.bludgerRng);
          const kv = knockbackVelocity(b.vel, this.plainKnock);
          this.knockVel.set(kv.x, kv.y, kv.z);
          this.slowTimer = 1.2;
          this.wobbleTimer = 0.9;
          this.bludgerHitCount++;
          this.audio.bludgerThud();
        }
      }
      if (this.bludgerMesh) this.bludgerMesh.instanceMatrix.needsUpdate = true;
    }

    if (this.aiPlayers && !this.viewMode) this.aiPlayers.update(this.simTime);


    const vig =
      (this.speedSmooth / MAX_SPEED) * 0.55 + (Math.abs(this.turnSmooth) / BROOM_CONTROL_CONFIG.maxTurnDegPerSec) * 0.4;
    this.fxUniforms['uVigOpacity']!.value = Math.max(0, Math.min(0.85, vig));

    this.updateArrow();

    this.hudTimer -= dt;
    if (this.hudTimer <= 0) {
      this.hudTimer = 0.1;
      const t = this.snitchAlive ? this.simTime - this.roundStart : this.lastCatchSec;
      this.broomHud.update(t, this.bestSec, this.speedSmooth);
    }

    if (this.perfEnabled && this.perfCtx && this.perfTexture) {
      this.perfTimer -= dt;
      if (this.perfTimer <= 0) {
        this.perfTimer = 0.25;
        const ctx = this.perfCtx;
        ctx.clearRect(0, 0, 512, 170);
        ctx.fillStyle = 'rgba(8,10,14,0.78)';
        ctx.beginPath();
        ctx.roundRect(6, 6, 500, 158, 24);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,215,120,0.8)';
        ctx.lineWidth = 4;
        ctx.stroke();
        const fps = this.fpsEmaMs > 0 ? 1000 / this.fpsEmaMs : 0;
        ctx.textAlign = 'left';
        ctx.fillStyle = '#ffd777';
        ctx.font = '700 52px system-ui, sans-serif';
        ctx.fillText(fps.toFixed(0) + ' fps', 28, 66);
        ctx.fillStyle = '#ffffff';
        ctx.font = '500 40px system-ui, sans-serif';
        ctx.fillText(this.fpsEmaMs.toFixed(1) + ' ms/frame', 28, 118);
        ctx.font = '500 34px system-ui, sans-serif';
        ctx.fillStyle = '#9fd8ff';
        ctx.fillText(
          this.rendererRef.info.render.calls + ' calls · ' + Math.round(this.rendererRef.info.render.triangles / 1000) + 'k tris',
          28, 156,
        );
        this.perfTexture.needsUpdate = true;
      }
    }

    if (this.stateEntity) {
      this.stateEntity.setValue(GameState, 'speed', this.speedSmooth);
      this.stateEntity.setValue(GameState, 'grabbed', this.held);
      this.stateEntity.setValue(GameState, 'steeringHand', this.steeringHand);
      this.stateEntity.setValue(GameState, 'catches', this.catches);
      this.stateEntity.setValue(GameState, 'headingDeg', wrapDeg(yawRightFromDir(this.plainFwd)));
      this.stateEntity.setValue(GameState, 'rigPosX', this.rig.position.x);
      this.stateEntity.setValue(GameState, 'rigPosY', this.rig.position.y);
      this.stateEntity.setValue(GameState, 'rigPosZ', this.rig.position.z);
      this.stateEntity.setValue(GameState, 'drawCalls', this.rendererRef.info.render.calls);
      this.stateEntity.setValue(GameState, 'triangles', this.rendererRef.info.render.triangles);
      this.stateEntity.setValue(GameState, 'geometries', this.rendererRef.info.memory.geometries);
      this.stateEntity.setValue(GameState, 'textures', this.rendererRef.info.memory.textures);
      const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      this.stateEntity.setValue(GameState, 'heapMb', mem ? mem.usedJSHeapSize / 1048576 : 0);
      this.stateEntity.setValue(GameState, 'snitchX', this.snitch.pos.x);
      this.stateEntity.setValue(GameState, 'snitchY', this.snitch.pos.y);
      this.stateEntity.setValue(GameState, 'snitchZ', this.snitch.pos.z);
      this.stateEntity.setValue(GameState, 'snitchAlive', this.snitchAlive);
      this.stateEntity.setValue(GameState, 'roundTime', this.snitchAlive ? this.simTime - this.roundStart : this.lastCatchSec);
      this.stateEntity.setValue(GameState, 'bludgerHits', this.bludgerHitCount);
      const bm = this.bludgers[0]?.mode === 'chase' || this.bludgers[1]?.mode === 'chase' ? 2
        : this.bludgers[0]?.mode === MODE_TELEGRAPH || this.bludgers[1]?.mode === MODE_TELEGRAPH ? 1 : 0;
      this.stateEntity.setValue(GameState, 'bludgerMode', bm);
      const bb = this.bludgers.find((b) => b.mode === 'chase') ?? this.bludgers[0];
      if (bb) {
        this.stateEntity.setValue(GameState, 'bludgerX', bb.pos.x);
        this.stateEntity.setValue(GameState, 'bludgerY', bb.pos.y);
        this.stateEntity.setValue(GameState, 'bludgerZ', bb.pos.z);
      }
    }
  }
}





