/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import { World } from '@iwsdk/core';
import projectOptions from 'virtual:iwsdk-project';
import { detectDeviceMode } from './device-mode.js';
import { QuidditchSystem } from './game.js';

// Pick the device overlay right away; #hud-ui stays hidden until then.
void detectDeviceMode()
  .catch(() => 'desktop' as const)
  .then((mode) => {
    const hud = document.getElementById('hud-ui');
    if (hud) hud.dataset.device = mode;
  });

World.create(
  document.getElementById('scene-container') as HTMLDivElement,
  projectOptions,
).then((world) => {
  world.registerSystem(QuidditchSystem);
  // Flat-page Enter XR control (kept on the page in every XR app).
  const btn = document.getElementById('enter-xr');
  btn?.addEventListener('click', () => {
    void world.launchXR();
  });
});
