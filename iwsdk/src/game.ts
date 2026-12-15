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
// Comfort rules: only the rig yaws and translates; motion is
// exponentially smoothed; a head-locked vignette darkens with speed.

import {
  createSystem,
  InputComponent,
  Mesh,
  MeshBasicMaterial,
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
  NoToneMapping,
  XROrigin,
  CanvasTexture,
  CircleGeometry,
  DoubleSide,
} from '@iwsdk/core';
import {
  MAX_SPEED,
  SPEED_SMOOTHNESS,
  TURN_SMOOTHNESS,
  INPUT_SMOOTHNESS,
  pitchFromDir,
  yawRightFromDir,
  pitchDiffDeg,
  turnDiffDeg,
  pointingTurnRate,
  pushSpeed,
  smooth,
  flightVelocity,
  applySoftBounds,
  nextGrabLatched,
  isDesktopMovementCode,
  stepDesktopThrottle,
  wrapDeg,
} from './flight.js';
import type { Vec3Like } from './flight.js';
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
import { buildPitch } from './pitch.js';
import { buildBroom, BROOM_TIP_Z } from './broom.js';
import { buildSnitch } from './snitch.js';
import { createStartPanel, createBroomHud, createCaughtPanel } from './hud.js';
import { createAudio } from './audio.js';
import { GameState } from './game-component.js';

const SIDES = ['left', 'right'] as const;
type Side = (typeof SIDES)[number];
const BEST_KEY = 'quidditch-best-sec';
const RIG_BOUNDS = { minY: 0, maxY: 26 };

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
  return new CanvasTexture(canvas);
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
  private startPanel!: Mesh;
  private caughtPanel!: ReturnType<typeof createCaughtPanel>;
  private vignette!: Mesh;
  private vignetteMat!: MeshBasicMaterial;
  private arrow!: Mesh;
  private blobShadow!: Mesh;
  private blobMat!: MeshBasicMaterial;
  private audio!: ReturnType<typeof createAudio>;
  private handMaterial!: ReturnType<typeof createHandMaterial>;
  private stateEntity: import('@iwsdk/core').Entity | null = null;

  // Hands: our translucent grip hands parented to IWSDK grip spaces;
  // tracked-hand visuals are IWSDK's, restyled translucent in place.
  private handFallbacks: ReturnType<typeof createFallbackHand>[] = [];
  private gripHands: Group[] = [];
  private handStyled = [false, false];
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
  private neutralPitchDeg = 0;
  private neutralRelYawDeg = 0;
  private smYawOffsetDeg = 0;
  private smPitchOffsetDeg = 0;
  private smPushM = 0;
  private broomParked = false;
  private hasGrabbed = false;
  private wasPresenting = false;
  private hudTimer = 0;
  private viewSnitchPos: Vec3Like = { x: 10, y: 10, z: 0 };

  // Preallocated temporaries (no per-frame allocation).
  private tmpA = new Vector3();
  private tmpB = new Vector3();
  private tmpC = new Vector3();
  private tmpDir = new Vector3();
  private tmpQuat = new Quaternion();
  private tmpMat = new Matrix4();
  private tmpJointMat = new Matrix4();
  private dummy = new Object3D();
  private broomDirV = new Vector3(0, 0, -1);
  private steeringGrabRigPos = new Vector3();
  private plainPos: Vec3Like = { x: 0, y: 0, z: 0 };
  private plainVel: Vec3Like = { x: 0, y: 0, z: 0 };
  private plainFwd: Vec3Like = { x: 0, y: 0, z: -1 };
  private plainDir: Vec3Like = { x: 0, y: 0, z: -1 };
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
    this.rendererRef.toneMapping = NoToneMapping;
    const params = new URLSearchParams(window.location.search);
    this.viewMode = params.get('view');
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

    buildPitch(this.sceneRef);

    // Broom + its HUD.
    this.broom = buildBroom();
    this.sceneRef.add(this.broom);
    this.broomHud = createBroomHud();
    this.broomHud.mesh.position.set(0, 0.19, -0.25);
    this.broomHud.mesh.rotation.x = -0.6;
    this.broom.add(this.broomHud.mesh);

    // Snitch.
    this.snitchVisual = buildSnitch();
    this.sceneRef.add(this.snitchVisual.group);
    this.sceneRef.add(this.snitchVisual.trail);
    this.sceneRef.add(this.snitchVisual.burst);
    this.snitch = createSnitchAI({ x: 2, y: 4, z: -6 });
    this.snitchVisual.resetTrail(this.snitch.pos);
    this.snitchVisual.group.position.set(this.snitch.pos.x, this.snitch.pos.y, this.snitch.pos.z);

    // Panels.
    this.startPanel = createStartPanel();
    this.startPanel.position.set(0, 1.7, -4);
    this.sceneRef.add(this.startPanel);
    this.caughtPanel = createCaughtPanel();
    this.sceneRef.add(this.caughtPanel.mesh);

    // Comfort vignette (head-locked).
    this.vignetteMat = new MeshBasicMaterial({
      map: makeVignetteTexture(),
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
    });
    this.vignette = new Mesh(new PlaneGeometry(2.6, 2.6), this.vignetteMat);
    this.vignette.position.set(0, 0, -0.7);
    this.vignette.renderOrder = 999;
    this.cameraRef.add(this.vignette);

    // Off-screen snitch arrow (head-locked).
    const arrowShape = new Shape();
    arrowShape.moveTo(0, 0.045);
    arrowShape.lineTo(-0.032, -0.028);
    arrowShape.lineTo(0.032, -0.028);
    arrowShape.closePath();
    this.arrow = new Mesh(
      new ShapeGeometry(arrowShape),
      new MeshBasicMaterial({ color: 0xffd777, depthTest: false, depthWrite: false, side: DoubleSide })
    );
    this.arrow.renderOrder = 998;
    this.arrow.visible = false;
    this.cameraRef.add(this.arrow);

    // Blob shadow under the player.
    this.blobMat = new MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    });
    this.blobShadow = new Mesh(new CircleGeometry(0.7, 20), this.blobMat);
    this.blobShadow.rotation.x = -Math.PI / 2;
    this.blobShadow.position.y = 0.03;
    this.sceneRef.add(this.blobShadow);

    this.audio = createAudio();
    this.handMaterial = createHandMaterial();

    // Our translucent grip hands on IWSDK's grip spaces; capsule
    // fallbacks hang off the rig for tracked hands without a mesh.
    for (let i = 0; i < 2; i++) {
      const side = SIDES[i]!;
      const gripHand = createGripHand(side, this.handMaterial);
      this.rig.gripSpaces[side].add(gripHand);
      this.gripHands.push(gripHand);
      const fb = createFallbackHand(this.handMaterial);
      fb.group.visible = false;
      this.rig.add(fb.group);
      this.handFallbacks.push(fb);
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

    this.broom.position.set(0, this.rig.position.y + 0.95, this.rig.position.z - 1.0);
    this.broomDirV.set(0, 0, -1);
    if (this.viewMode) {
      this.broom.position.set(this.rig.position.x, this.rig.position.y + 1.05, this.rig.position.z);
      this.broom.visible = false;
      this.broomHud.mesh.visible = false;
    }

    // ECS game state (readable via CLI/MCP).
    this.stateEntity = this.world.createEntity();
    this.stateEntity.addComponent(GameState);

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

  private getState(): Record<string, unknown> {
    return {
      rigPosition: { x: this.rig.position.x, y: this.rig.position.y, z: this.rig.position.z },
      headingDeg: wrapDeg(yawRightFromDir(this.plainFwd)),
      speed: this.speedSmooth,
      grabbed: this.held,
      steeringHand: this.steeringHand,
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

  private installDesktopInput(): void {
    const onKeyDown = (ev: KeyboardEvent): void => {
      this.keys.add(ev.code);
      if (isDesktopMovementCode(ev.code)) this.desktopStarted = true;
      if (ev.code === 'Space') ev.preventDefault();
      this.audio.ensure();
    };
    const onKeyUp = (ev: KeyboardEvent): void => {
      this.keys.delete(ev.code);
    };
    const dom = this.rendererRef.domElement;
    const onPointerDown = (ev: PointerEvent): void => {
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
    const onPointerUp = (): void => {
      this.dragging = false;
    };
    const onMouseMove = (ev: MouseEvent): void => {
      if (this.viewMode || this.world.session != null) return;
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
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('mousemove', onMouseMove);
    this.cleanupFuncs.push(() => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('mousemove', onMouseMove);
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
    const half = 0.75;
    const ax = this.broom.position.x + this.broomDirV.x * half;
    const ay = this.broom.position.y + this.broomDirV.y * half;
    const az = this.broom.position.z + this.broomDirV.z * half;
    const bx = this.broom.position.x - this.broomDirV.x * half;
    const by = this.broom.position.y - this.broomDirV.y * half;
    const bz = this.broom.position.z - this.broomDirV.z * half;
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

  private pointingDir(i: number, handMode: boolean, out: Vector3): Vector3 {
    if (handMode) {
      const w = this.plainJoints[i]!['wrist']!;
      const m = this.plainJoints[i]!['middle-finger-phalanx-proximal']!;
      out.set(m.x - w.x, m.y - w.y, m.z - w.z);
      if (out.lengthSq() < 1e-10) {
        const idx = this.plainJoints[i]!['index-finger-phalanx-proximal']!;
        out.set(idx.x - w.x, idx.y - w.y, idx.z - w.z);
      }
    } else {
      // IWSDK ray space: local -Z is the pointing direction. (The
      // source used three's grip -Z; IWSDK's grip space carries a
      // profile offset that couples pitch into yaw here, while the
      // ray space is the documented pointing space.)
      this.rig.raySpaces[this.side(i)].getWorldDirection(out);
      out.multiplyScalar(-1);
    }
    if (out.lengthSq() < 1e-10) out.set(this.plainFwd.x, 0, this.plainFwd.z);
    out.normalize();
    return out;
  }

  private captureSteering(i: number, handMode: boolean): void {
    this.steeringHand = i;
    this.pointingDir(i, handMode, this.tmpDir);
    this.plainDir.x = this.tmpDir.x;
    this.plainDir.y = this.tmpDir.y;
    this.plainDir.z = this.tmpDir.z;
    this.neutralPitchDeg = pitchFromDir(this.plainDir);
    const heading = yawRightFromDir(this.plainFwd);
    this.neutralRelYawDeg = wrapDeg(yawRightFromDir(this.plainDir) - heading);
    this.tmpA.copy(this.sourcePos[i]!);
    this.rig.worldToLocal(this.tmpA);
    this.steeringGrabRigPos.copy(this.tmpA);
    this.smYawOffsetDeg = 0;
    this.smPitchOffsetDeg = 0;
    this.smPushM = 0;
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
    this.caughtPanel.show(elapsed, this.bestSec);
    this.caughtPanel.mesh.position.copy(this.catchPos);
    this.snitchAlive = false;
    this.snitchVisual.group.visible = false;
    this.snitchVisual.trail.visible = false;
    this.respawnIn = 4;
  }

  private placeBroomAtAnchor(dt: number, presenting: boolean): void {
    this.cameraRef.getWorldPosition(this.tmpA);
    this.tmpA.x += this.plainFwd.x * 1.0;
    this.tmpA.z += this.plainFwd.z * 1.0;
    this.tmpA.y -= 0.65;
    const f = 1 - Math.exp(-6 * dt);
    this.broom.position.lerp(this.tmpA, f);
    let pitchRad = 0;
    if (!presenting && !this.viewMode) pitchRad = (this.desktopPitchDeg * Math.PI) / 180;
    this.tmpDir.set(
      this.plainFwd.x * Math.cos(pitchRad),
      Math.sin(pitchRad),
      this.plainFwd.z * Math.cos(pitchRad)
    );
    this.dummy.position.copy(this.broom.position);
    this.dummy.up.set(0, 1, 0);
    this.tmpB.copy(this.broom.position).addScaledVector(this.tmpDir, -1);
    this.dummy.lookAt(this.tmpB);
    this.broom.quaternion.slerp(this.dummy.quaternion, f);
  }

  private updateArrow(): void {
    if (!this.snitchAlive || this.viewMode) {
      this.arrow.visible = false;
      return;
    }
    this.cameraRef.updateMatrixWorld();
    this.tmpMat.copy(this.cameraRef.matrixWorld).invert();
    this.tmpA.set(this.snitch.pos.x, this.snitch.pos.y, this.snitch.pos.z).applyMatrix4(this.tmpMat);
    const horiz = Math.hypot(this.tmpA.x, this.tmpA.y);
    const angle = Math.atan2(horiz, -this.tmpA.z);
    const dist = Math.hypot(this.tmpA.x, this.tmpA.y, this.tmpA.z);
    if (angle < 0.9 || dist < 3 || horiz < 1e-6) {
      this.arrow.visible = false;
      return;
    }
    this.arrow.visible = true;
    const nx = this.tmpA.x / horiz;
    const ny = this.tmpA.y / horiz;
    this.arrow.position.set(nx * 0.3, ny * 0.3, -0.5);
    this.arrow.rotation.set(0, 0, Math.atan2(ny, nx) - Math.PI / 2);
  }

  update(delta: number): void {
    const dt = Math.min(Math.max(delta, 0), 0.05);
    this.simTime += dt;
    const presenting = this.world.session != null;

    // XR session transitions: entering starts stationary (source
    // sessionstart reset); leaving clears grab/steering state.
    if (presenting && !this.wasPresenting) {
      this.audio.ensure();
      this.audio.startBuzz();
      this.startPanel.visible = false;
      this.roundStart = this.simTime;
      this.speedSmooth = 0;
      this.turnSmooth = 0;
      this.held = false;
      this.steeringHand = -1;
      this.grabbingHands = [false, false];
      this.smYawOffsetDeg = 0;
      this.smPitchOffsetDeg = 0;
      this.smPushM = 0;
    } else if (!presenting && this.wasPresenting) {
      this.audio.stopBuzz();
      this.held = false;
      this.steeringHand = -1;
      this.grabbingHands = [false, false];
      for (const d of this.debouncers) d.reset();
      this.stableGesture = ['unknown', 'unknown'];
    }
    this.wasPresenting = presenting;

    const yaw = this.rig.rotation.y;
    this.plainFwd.x = -Math.sin(yaw);
    this.plainFwd.z = -Math.cos(yaw);
    this.plainFwd.y = 0;

    let targetSpeed = 0;
    let targetTurn = 0;
    let pitchInput = 0;
    const handModeNow = [false, false];

    if (this.viewMode) {
      targetSpeed = 0;
    } else if (presenting) {
      const intentGrab = [false, false];
      const nearHandle = [false, false];
      for (let i = 0; i < 2; i++) {
        const side = this.side(i);
        this.rig.gripSpaces[side].getWorldPosition(this.gripPos[i]!);
        const handMode = this.isHandMode(i);
        handModeNow[i] = handMode;
        this.gripHands[i]!.visible = !handMode;
        if (handMode) {
          if (this.refreshHandJoints(i)) {
            const rawState = classifyHandGesture(this.plainJoints[i]!).state;
            this.stableGesture[i] = this.debouncers[i]!.update(rawState, dt);
          }
          this.sourcePos[i]!.copy(this.wristPos[i]!);
          intentGrab[i] = this.stableGesture[i] === 'fist';
        } else {
          this.stableGesture[i] = 'unknown';
          this.sourcePos[i]!.copy(this.gripPos[i]!);
          intentGrab[i] = this.squeeze(i);
          // Our grip hand replaces IWSDK's controller model (source
          // behaviour): keep the built-in model hidden.
          const ctrlModel = this.world.input.xr.visualAdapters.controller[side].visual?.model;
          if (ctrlModel) ctrlModel.visible = false;
        }
        this.updateHandFallback(i, handMode);
        nearHandle[i] = this.distanceToHandle(this.sourcePos[i]!) < 0.4;
      }
      const latchedGrab = [false, false];
      for (let i = 0; i < 2; i++) {
        latchedGrab[i] = nextGrabLatched(this.grabbingHands[i]!, intentGrab[i]!, nearHandle[i]!);
      }

      if (!this.held) {
        let first = -1;
        for (let i = 0; i < 2; i++) {
          if (latchedGrab[i] && !this.grabbingHands[i]) {
            this.grabbingHands[i] = true;
            if (first < 0) first = i;
          }
        }
        if (this.grabbingHands[0] || this.grabbingHands[1]) {
          this.held = true;
          this.hasGrabbed = true;
          this.broomParked = false;
          this.startPanel.visible = false;
          const si = first < 0 ? (this.grabbingHands[0] ? 0 : 1) : first;
          this.captureSteering(si, handModeNow[si]!);
        }
      } else {
        let steeringReleased = false;
        for (let i = 0; i < 2; i++) {
          const wasGrabbing = this.grabbingHands[i]!;
          this.grabbingHands[i] = latchedGrab[i]!;
          if (wasGrabbing && !latchedGrab[i] && i === this.steeringHand) {
            steeringReleased = true;
          }
        }
        if (!this.grabbingHands[0] && !this.grabbingHands[1]) {
          this.held = false;
          this.steeringHand = -1;
          this.broomParked = true;
        } else if (steeringReleased) {
          const si = this.grabbingHands[0] ? 0 : 1;
          this.captureSteering(si, handModeNow[si]!);
        }
      }

      if (this.held && this.steeringHand >= 0) {
        const si = this.steeringHand;
        const handMode = handModeNow[si]!;
        this.pointingDir(si, handMode, this.tmpDir);
        this.tmpA.copy(this.sourcePos[si]!).addScaledVector(this.tmpDir, 0.3);
        const f = 1 - Math.exp(-20 * dt);
        this.broom.position.lerp(this.tmpA, f);
        this.dummy.position.copy(this.broom.position);
        this.dummy.up.set(0, 1, 0);
        this.tmpB.copy(this.broom.position).addScaledVector(this.tmpDir, -1);
        this.dummy.lookAt(this.tmpB);
        this.broom.quaternion.slerp(this.dummy.quaternion, f);

        this.plainDir.x = this.tmpDir.x;
        this.plainDir.y = this.tmpDir.y;
        this.plainDir.z = this.tmpDir.z;
        const rawPitch = pitchDiffDeg(pitchFromDir(this.plainDir), this.neutralPitchDeg);
        const rawYaw = turnDiffDeg(
          yawRightFromDir(this.plainDir),
          yawRightFromDir(this.plainFwd),
          this.neutralRelYawDeg
        );
        this.smPitchOffsetDeg = smooth(this.smPitchOffsetDeg, rawPitch, dt, INPUT_SMOOTHNESS);
        const yawDelta = wrapDeg(rawYaw - this.smYawOffsetDeg);
        this.smYawOffsetDeg += yawDelta * (1 - Math.exp(-INPUT_SMOOTHNESS * Math.max(0, dt)));
        this.tmpA.copy(this.sourcePos[si]!);
        this.rig.worldToLocal(this.tmpA);
        const rawPush = this.steeringGrabRigPos.z - this.tmpA.z;
        this.smPushM = smooth(this.smPushM, rawPush, dt, INPUT_SMOOTHNESS);

        pitchInput = this.smPitchOffsetDeg;
        targetTurn = pointingTurnRate(this.smYawOffsetDeg);
        const trig = handMode ? 0 : this.triggerValue(si);
        targetSpeed = pushSpeed(this.smPushM, trig);
      }
    } else if (this.desktopStarted) {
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
    }

    this.speedSmooth = smooth(this.speedSmooth, targetSpeed, dt, SPEED_SMOOTHNESS);
    this.turnSmooth = smooth(this.turnSmooth, targetTurn, dt, TURN_SMOOTHNESS);
    if (!this.viewMode) {
      this.rig.rotation.y -= ((this.turnSmooth * Math.PI) / 180) * dt;
      flightVelocity(this.plainFwd, pitchInput, this.speedSmooth, this.plainVel);
      this.plainPos.x = this.rig.position.x + this.plainVel.x * dt;
      this.plainPos.y = this.rig.position.y + this.plainVel.y * dt;
      this.plainPos.z = this.rig.position.z + this.plainVel.z * dt;
      applySoftBounds(this.plainPos, this.plainVel, null, RIG_BOUNDS);
      this.rig.position.set(this.plainPos.x, this.plainPos.y, this.plainPos.z);
    }

    if (!this.held && !presenting) {
      this.placeBroomAtAnchor(dt, presenting);
    } else if (!this.held && presenting) {
      this.cameraRef.getWorldPosition(this.tmpA);
      const distToPlayer = this.broom.position.distanceTo(this.tmpA);
      if (!this.broomParked || distToPlayer > 3.5) this.placeBroomAtAnchor(dt, presenting);
    }
    this.broomDirV.set(0, 0, -1).applyQuaternion(this.broom.quaternion);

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
        this.snitchAlive = true;
        this.roundStart = this.simTime;
      }
    }
    if (this.caughtPanel.mesh.visible) {
      this.caughtPanel.mesh.position.copy(this.catchPos);
      this.caughtPanel.mesh.lookAt(this.tmpA.x, this.tmpA.y, this.tmpA.z);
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

    this.blobShadow.position.x = this.rig.position.x;
    this.blobShadow.position.z = this.rig.position.z;
    const shadowScale = 1 + this.rig.position.y * 0.05;
    this.blobShadow.scale.set(shadowScale, shadowScale, 1);
    this.blobMat.opacity = Math.max(0.05, 0.32 - this.rig.position.y * 0.01);

    const vig =
      (this.speedSmooth / MAX_SPEED) * 0.55 + (Math.abs(this.turnSmooth) / 70) * 0.4;
    this.vignetteMat.opacity = Math.max(0, Math.min(0.85, vig));

    this.updateArrow();

    this.hudTimer -= dt;
    if (this.hudTimer <= 0) {
      this.hudTimer = 0.1;
      const t = this.snitchAlive ? this.simTime - this.roundStart : this.lastCatchSec;
      this.broomHud.update(t, this.bestSec, this.speedSmooth);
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
    }
  }
}





