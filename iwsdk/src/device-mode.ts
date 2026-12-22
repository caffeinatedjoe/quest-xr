// device-mode.ts — which flat-page overlay to show: VR headset browser,
// touch phone/tablet, or desktop with click-and-drag pointer flight.

export type DeviceMode = 'vr' | 'mobile' | 'desktop';

export interface DeviceModeEnv {
  xr?: { isSessionSupported?: (mode: XRSessionMode) => Promise<boolean> };
  matchMedia?: (query: string) => { matches: boolean };
}

function browserEnv(): DeviceModeEnv {
  return {
    xr: typeof navigator !== 'undefined' ? navigator.xr : undefined,
    matchMedia:
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? (q) => window.matchMedia(q)
        : undefined,
  };
}

export async function detectDeviceMode(env: DeviceModeEnv = browserEnv()): Promise<DeviceMode> {
  let vr = false;
  try {
    vr = (await env.xr?.isSessionSupported?.('immersive-vr')) === true;
  } catch {
    vr = false;
  }
  if (vr) return 'vr';
  try {
    if (env.matchMedia?.('(pointer: coarse)').matches || env.matchMedia?.('(hover: none)').matches) {
      return 'mobile';
    }
  } catch {
    // fall through to desktop
  }
  return 'desktop';
}
