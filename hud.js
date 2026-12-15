// hud.js — canvas-texture panels: the start/help panel in front of the
// player, the small timer/speed HUD mounted on the broom, and the
// "Caught in NN.N s" panel shown at the catch point. Canvas textures are
// redrawn only when their values change (the broom HUD at most ~10 Hz).

import * as THREE from 'three';

export const START_TEXT_LINES = [
  'Catch the golden snitch!',
  '',
  'Grab the broom: squeeze grip, or make a fist.',
  'Nothing moves until you grab it.',
  'The first hand to grab steers.',
  'Point left or right to turn.',
  'Tilt hand up to climb, down to dive.',
  'Push hand forward: faster. Pull back: slower.',
  'Trigger boosts. Let go to hover.',
  'Catch the snitch with your hand.',
  '',
  'Desktop: press WASD or arrows to move.',
  'Controllers and hand tracking supported.',
];

function roundedPanel(ctx, w, h) {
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

function makePanelMesh(w, h, planeW, planeH) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(planeW, planeH),
    new THREE.MeshBasicMaterial({ map: texture, transparent: true })
  );
  return { canvas, ctx: canvas.getContext('2d'), texture, mesh };
}

export function formatTime(seconds) {
  if (seconds == null || !isFinite(seconds)) return '--.-';
  return seconds.toFixed(1);
}

// Start panel: instructions, placed by the caller in front of the player.
export function createStartPanel() {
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
export function createBroomHud() {
  const { ctx, texture, mesh } = makePanelMesh(512, 256, 0.36, 0.18);
  let lastKey = '';
  function update(timeSec, bestSec, speedMps) {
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
    ctx.fillText(Math.round(speedMps) + ' m/s', 256, 214);
    texture.needsUpdate = true;
  }
  update(0, null, 0);
  return { mesh, update };
}

// Caught panel: shown at the catch point, facing the player, for a few
// seconds. Redrawn only when the result text changes.
export function createCaughtPanel() {
  const { ctx, texture, mesh } = makePanelMesh(1024, 384, 1.5, 0.56);
  let lastKey = '';
  mesh.visible = false;
  function show(caughtSec, bestSec) {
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
