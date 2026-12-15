import * as THREE from 'three';
import { ARButton } from 'three/addons/webxr/ARButton.js';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { XRControllerModelFactory } from 'three/addons/webxr/XRControllerModelFactory.js';

// Dark background used outside XR and in the immersive-vr fallback.
// In immersive-ar it is set to null so Quest passthrough shows through.
const darkBackground = new THREE.Color(0x101418);

const scene = new THREE.Scene();
scene.background = darkBackground;

const camera = new THREE.PerspectiveCamera(
  75,
  window.innerWidth / window.innerHeight,
  0.1,
  100
);
camera.position.set(0, 1.6, 0);

// alpha: true plus a transparent clear color lets the Quest passthrough
// camera show through behind the cube and panel in immersive-ar.
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
document.body.appendChild(renderer.domElement);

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

// Which XR mode the visible button will start. Set when the button is
// created below ('immersive-ar' normally, 'immersive-vr' as fallback),
// so the session handlers know whether to show passthrough.
let xrMode = null;

renderer.xr.addEventListener('sessionstart', () => {
  if (xrMode === 'immersive-ar') {
    // Passthrough / mixed reality: nothing opaque behind the cube,
    // and no floor grid floating in the real room.
    scene.background = null;
    grid.visible = false;
    renderer.setClearColor(0x000000, 0);
    document.body.classList.add('in-ar');
  } else {
    scene.background = darkBackground;
    grid.visible = true;
    document.body.classList.remove('in-ar');
  }
});

renderer.xr.addEventListener('sessionend', () => {
  scene.background = darkBackground;
  grid.visible = true;
  renderer.setClearColor(0x000000, 0);
  document.body.classList.remove('in-ar');
});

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

// Outside-XR support note and entry button. immersive-ar (Quest
// passthrough) is preferred; immersive-vr (VRButton) is the fallback
// when only that is supported. Exactly one button is shown. Any
// failure (no navigator.xr, rejected promise) just shows the
// unsupported message, with no console errors.
const statusEl = document.getElementById('status');
const unsupportedMessage =
  'Neither immersive-ar (passthrough) nor immersive-vr is supported in this browser. On a Meta Quest 2, open this page over HTTPS in the Quest Browser and tap START AR.';

async function sessionSupported(mode) {
  try {
    return await navigator.xr.isSessionSupported(mode);
  } catch {
    return false;
  }
}

async function setupXRButton() {
  if (!navigator.xr) {
    if (statusEl) statusEl.textContent = unsupportedMessage;
    return;
  }

  if (await sessionSupported('immersive-ar')) {
    xrMode = 'immersive-ar';
    const button = ARButton.createButton(renderer, {
      optionalFeatures: ['local-floor']
    });
    button.addEventListener('click', () => {
      xrMode = 'immersive-ar';
    });
    document.body.appendChild(button);
    if (statusEl) {
      statusEl.textContent =
        'Passthrough (immersive-ar) is supported. Tap START AR to float the cube in your room.';
    }
    return;
  }

  if (await sessionSupported('immersive-vr')) {
    xrMode = 'immersive-vr';
    const button = VRButton.createButton(renderer);
    button.addEventListener('click', () => {
      xrMode = 'immersive-vr';
    });
    document.body.appendChild(button);
    if (statusEl) {
      statusEl.textContent =
        'immersive-ar is not supported here, but immersive-vr is. Tap Enter VR to enter VR.';
    }
    return;
  }

  if (statusEl) statusEl.textContent = unsupportedMessage;
}

setupXRButton().catch(() => {
  if (statusEl) statusEl.textContent = unsupportedMessage;
});

// Render loop (setAnimationLoop so it works in XR).
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const delta = clock.getDelta();
  cube.rotation.x += delta * 0.6;
  cube.rotation.y += delta * 0.8;
  renderer.render(scene, camera);
});
