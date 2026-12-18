// hud.js — canvas-texture panels: the start/help panel in front of the
// player, the small timer/speed HUD mounted on the broom, and the
// "Caught in NN.N s" panel shown at the catch point. Canvas textures are
// redrawn only when their values change (the broom HUD at most ~10 Hz).

import * as THREE from '@iwsdk/core';
import type { Mesh } from '@iwsdk/core';

export const START_TEXT_LINES = [
  'Catch the golden snitch!',
  '',
  'Grab the broom: squeeze grip, or make a fist.',
  'Grabbing itself is hover — a still hand does not fly.',
  'Reach farther forward to speed up. Never backwards.',
  'Pull back toward your body to slow to a hover.',
  'Tip the broom left or right of the grab pose to turn.',
  'Raise or lower the broom to climb or dive.',
  'Trigger boosts. Let go to coast to a hover.',
  'Catch the snitch with your hand.',
  'Dodge the black Bludgers — a hit only knocks you about.',
  '',
  'Desktop: press WASD or arrows to move.',
  'Controllers and hand tracking supported.',
];

function roundedPanel(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const r = 36;
  ctx.clearRect(0, 0, w, h);
  ctx.beginPath();
  ctx.moveTo(r, 6);
  ctx.lineTo(w - r, 6);
  ctx.quadraticCurveTo(w - 6, 6, w - 6, r);
  ctx.lineTo(w - 6, h - r);
  ctx.quadraticCurveTo(w - 6, h - 6, w - r, h - 6);
  ctx.lineTo(r, h - 6);
  ctx.quadraticCurveTo(6, h - 6, 6, h - r);
  ctx.lineTo(6, r);
  ctx.quadraticCurveTo(6, 6, r, 6);
  ctx.closePath();
  ctx.fillStyle = 'rgba(10, 14, 20, 0.82)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 215, 120, 0.7)';
  ctx.lineWidth = 4;
  ctx.stroke();
}

function makePanelMesh(w: number, h: number, planeW: number, planeH: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; texture: THREE.CanvasTexture; mesh: Mesh } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(planeW, planeH),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true })
  );
  return { canvas, ctx: canvas.getContext('2d')!, texture, mesh };
}

export function formatTime(seconds: number | null | undefined): string {
  if (seconds == null || !isFinite(seconds)) return '--.-';
  return seconds.toFixed(1);
}

// Start panel: instructions, placed by the caller in front of the player.
export function createStartPanel(): Mesh {
  const { ctx, texture, mesh } = makePanelMesh(1024, 640, 1.7, 1.06);
  roundedPanel(ctx, 1024, 640);
  ctx.fillStyle = '#ffd777';
  ctx.textAlign = 'center';
  ctx.font = '700 54px system-ui, sans-serif';
  ctx.fillText('Catch the golden snitch!', 512, 92);
  ctx.fillStyle = '#ffffff';
  ctx.font = '500 40px system-ui, sans-serif';
  const lines = START_TEXT_LINES.slice(2);
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], 512, 160 + i * 42);
  }
  texture.needsUpdate = true;
  return mesh;
}

// Broom HUD: timer, best time and speed on a small panel. Redraws only
// when the displayed string changes; the caller throttles to ~10 Hz.
export function createBroomHud(): { mesh: Mesh; update: (timeSec: number, bestSec: number | null, speedMps: number) => void } {
  const { ctx, texture, mesh } = makePanelMesh(512, 256, 0.36, 0.18);
  let lastKey = '';
  function update(timeSec: number, bestSec: number | null, speedMps: number): void {
    const key =
      formatTime(timeSec) + '|' + formatTime(bestSec) + '|' + Math.round(speedMps);
    if (key === lastKey) return;
    lastKey = key;
    roundedPanel(ctx, 512, 256);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd777';
    ctx.font = '700 72px system-ui, sans-serif';
    ctx.fillText(formatTime(timeSec) + ' s', 256, 92);
    ctx.fillStyle = '#ffffff';
    ctx.font = '500 40px system-ui, sans-serif';
    ctx.fillText('Best ' + formatTime(bestSec) + ' s', 256, 158);
    ctx.fillStyle = '#9fd8ff';
    ctx.fillText(Math.max(0, Math.round(speedMps)) + ' m/s', 256, 214);
    texture.needsUpdate = true;
  }
  update(0, null, 0);
  return { mesh, update };
}

// Caught panel: shown at the catch point, facing the player, for a few
// seconds. Redrawn only when the result text changes.
export function createCaughtPanel(): { mesh: Mesh; show: (caughtSec: number, bestSec: number | null) => void; hide: () => void } {
  const { ctx, texture, mesh } = makePanelMesh(1024, 384, 1.5, 0.56);
  let lastKey = '';
  mesh.visible = false;
  function show(caughtSec: number, bestSec: number | null): void {
    const key = formatTime(caughtSec) + '|' + formatTime(bestSec);
    if (key !== lastKey) {
      lastKey = key;
      roundedPanel(ctx, 1024, 384);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffd777';
      ctx.font = '700 92px system-ui, sans-serif';
      ctx.fillText('Caught in ' + formatTime(caughtSec) + ' s', 512, 168);
      ctx.fillStyle = '#ffffff';
      ctx.font = '500 48px system-ui, sans-serif';
      ctx.fillText('Best ' + formatTime(bestSec) + ' s', 512, 268);
      texture.needsUpdate = true;
    }
    mesh.visible = true;
  }
  function hide() {
    mesh.visible = false;
  }
  return { mesh, show, hide };
}
