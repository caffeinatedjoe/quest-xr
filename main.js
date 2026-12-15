import * as THREE from 'three';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x101418);

const camera = new THREE.PerspectiveCamera(
  75,
  window.innerWidth / window.innerHeight,
  0.1,
  100
);
camera.position.set(0, 1.6, 0);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
document.body.appendChild(renderer.domElement);

document.body.appendChild(VRButton.createButton(renderer));

// Lighting
const hemisphereLight = new THREE.HemisphereLight(0xffffff, 0x444444, 1.2);
scene.add(hemisphereLight);

const directionalLight = new THREE.DirectionalLight(0xffffff, 2);
directionalLight.position.set(2, 4, 2);
scene.add(directionalLight);

// Floor
const grid = new THREE.GridHelper(20, 20, 0x888888, 0x444444);
grid.position.y = 0;
scene.add(grid);

// Spinning cube, about 1.2 m above the floor and 2 m in front.
const cube = new THREE.Mesh(
  new THREE.BoxGeometry(0.4, 0.4, 0.4),
  new THREE.MeshStandardMaterial({ color: 0x2f80ed, roughness: 0.4, metalness: 0.1 })
);
cube.position.set(0, 1.2, -2);
scene.add(cube);

// "Hello, Quest!" text panel drawn on a canvas (no external font files).
function makeTextPanelTexture(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const radius = 48;
  const x = 24;
  const y = 24;
  const width = canvas.width - x * 2;
  const height = canvas.height - y * 2;
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
  ctx.fillStyle = 'rgba(12, 16, 20, 0.85)';
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = '600 96px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, canvas.height / 2);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

const textPanel = new THREE.Mesh(
  new THREE.PlaneGeometry(1.8, 0.9),
  new THREE.MeshBasicMaterial({ map: makeTextPanelTexture('Hello, Quest!'), transparent: true })
);
textPanel.position.set(0, 1.9, -2);
scene.add(textPanel);

// XR controllers: a ray line on each controller, plus a controller model on each grip.
const controllerModelFactory = new XRControllerModelFactory();

for (let i = 0; i < 2; i++) {
  const controller = renderer.xr.getController(i);
  const rayGeometry = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, -5)
  ]);
  const rayLine = new THREE.Line(
    rayGeometry,
    new THREE.LineBasicMaterial({ color: 0xffffff })
  );
  controller.add(rayLine);
  scene.add(controller);

  const controllerGrip = renderer.xr.getControllerGrip(i);
  controllerGrip.add(controllerModelFactory.createControllerModel(controllerGrip));
  scene.add(controllerGrip);
}

// Resize handling
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Outside-VR support note (any failure just shows the unsupported message).
const statusEl = document.getElementById('status');
const unsupportedMessage =
  'WebXR immersive-vr is not supported in this browser. On a Meta Quest 2, open this page over HTTPS in the Quest Browser and tap Enter VR.';

if (!navigator.xr) {
  if (statusEl) statusEl.textContent = unsupportedMessage;
} else {
  navigator.xr
    .isSessionSupported('immersive-vr')
    .then((supported) => {
      if (!statusEl) return;
      statusEl.textContent = supported
        ? 'WebXR immersive-vr is supported. Tap Enter VR to enter VR.'
        : unsupportedMessage;
    })
    .catch(() => {
      if (statusEl) statusEl.textContent = unsupportedMessage;
    });
}

// Render loop (setAnimationLoop so it works in XR).
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const delta = clock.getDelta();
  cube.rotation.x += delta * 0.6;
  cube.rotation.y += delta * 0.8;
  renderer.render(scene, camera);
});
