// audio.ts — WebAudio sounds, all synthesised (no external assets):
// a catch chime, a positional snitch wing-buzz, speed-reactive wind
// rush, and a distant stadium crowd murmur. The context is created/
// resumed on a user gesture by the caller (session start / pointer
// down). Safe in headless/non-WebAudio environments.

export function windRushHz(speedMps: number): number {
  const s = speedMps > 0 ? speedMps : 0;
  const k = s > 14 ? 1 : s / 14;
  return 380 + k * 2400;
}

export function windRushGain(speedMps: number, active: boolean): number {
  if (!active) return 0;
  const s = speedMps > 0 ? speedMps : 0;
  const k = s > 14 ? 1 : s / 14;
  return k * k * 0.14;
}

export function crowdMurmurGain(excitement: number, active: boolean): number {
  if (!active) return 0;
  const e = excitement < 0 ? 0 : excitement > 1 ? 1 : excitement;
  return 0.016 + e * 0.09;
}

function makeNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * 1.5));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

export function createAudio(): {
  ensure: () => boolean;
  startBuzz: () => void;
  stopBuzz: () => void;
  setBuzzPosition: (x: number, y: number, z: number) => void;
  updateListener: (position: {x:number;y:number;z:number}, forward: {x:number;y:number;z:number}, up: {x:number;y:number;z:number}) => void;
  chime: () => void;
  bludgerCue: () => void;
  bludgerThud: () => void;
  startAmbience: () => void;
  stopAmbience: () => void;
  setSpeed: (speedMps: number) => void;
  setCrowdExcitement: (excitement: number) => void;
  setActive: (active: boolean) => void;
} {
  let ctx: AudioContext | null = null;
  let buzzOsc: OscillatorNode | null = null;
  let buzzGain: GainNode | null = null;
  let buzzLfo: OscillatorNode | null = null;
  let panner: PannerNode | null = null;
  let noiseBuf: AudioBuffer | null = null;
  let windSrc: AudioBufferSourceNode | null = null;
  let windFilter: BiquadFilterNode | null = null;
  let windGain: GainNode | null = null;
  let crowdSrc: AudioBufferSourceNode | null = null;
  let crowdFilter: BiquadFilterNode | null = null;
  let crowdGain: GainNode | null = null;
  let active = false;
  let lastSpeed = 0;
  let lastExcitement = 0;

  function ensure(): boolean {
    try {
      if (!ctx) {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AC) return false;
        ctx = new AC();
      }
      if (ctx.state === 'suspended') ctx.resume();
      return true;
    } catch {
      return false;
    }
  }

  function running(): boolean {
    return !!ctx && ctx.state === 'running' && active;
  }

  function rampGain(node: GainNode | null, value: number, tau = 0.08): void {
    if (!node || !ctx) return;
    try {
      node.gain.setTargetAtTime(value, ctx.currentTime, tau);
    } catch {
      /* ignore */
    }
  }

  function applyWind(): void {
    if (!windFilter || !windGain || !ctx) return;
    try {
      const hz = windRushHz(lastSpeed);
      windFilter.frequency.setTargetAtTime(hz, ctx.currentTime, 0.08);
      rampGain(windGain, windRushGain(lastSpeed, running()), 0.1);
    } catch {
      /* ignore */
    }
  }

  function applyCrowd(): void {
    if (!crowdGain) return;
    rampGain(crowdGain, crowdMurmurGain(lastExcitement, running()), 0.18);
  }

  function startBuzz(): void {
    if (!ensure() || buzzOsc || !ctx) return;
    try {
      panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 3;
      panner.maxDistance = 60;
      buzzGain = ctx.createGain();
      buzzGain.gain.value = 0.0;
      buzzLfo = ctx.createOscillator();
      buzzLfo.type = 'square';
      buzzLfo.frequency.value = 23;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 0.035;
      buzzOsc = ctx.createOscillator();
      buzzOsc.type = 'sawtooth';
      buzzOsc.frequency.value = 185;
      buzzLfo.connect(lfoGain);
      lfoGain.connect(buzzGain.gain);
      buzzOsc.connect(panner);
      panner.connect(buzzGain);
      buzzGain.connect(ctx.destination);
      buzzOsc.start();
      buzzLfo.start();
      buzzGain.gain.setTargetAtTime(0.05, ctx.currentTime, 0.4);
    } catch {
      buzzOsc = null;
    }
  }

  function stopBuzz(): void {
    if (!ctx || !buzzOsc) return;
    try {
      buzzGain?.gain.setTargetAtTime(0.0, ctx.currentTime, 0.1);
      const osc = buzzOsc;
      const lfo = buzzLfo;
      setTimeout(() => {
        try {
          osc.stop();
          lfo?.stop();
        } catch {
          /* already stopped */
        }
      }, 400);
    } catch {
      /* ignore */
    }
    buzzOsc = null;
    buzzLfo = null;
    panner = null;
    buzzGain = null;
  }

  function updateListener(position: {x:number;y:number;z:number}, forward: {x:number;y:number;z:number}, up: {x:number;y:number;z:number}): void {
    if (!ctx || !position || !forward || !up) return;
    try {
      const listener = ctx.listener;
      if (!listener) return;
      if (listener.positionX) {
        listener.positionX.value = position.x;
        listener.positionY.value = position.y;
        listener.positionZ.value = position.z;
        listener.forwardX.value = forward.x;
        listener.forwardY.value = forward.y;
        listener.forwardZ.value = forward.z;
        listener.upX.value = up.x;
        listener.upY.value = up.y;
        listener.upZ.value = up.z;
      } else if (listener.setPosition && listener.setOrientation) {
        listener.setPosition(position.x, position.y, position.z);
        listener.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
      }
    } catch {
      /* ignore */
    }
  }

  function setBuzzPosition(x: number, y: number, z: number): void {
    if (!panner || !ctx) return;
    try {
      if (panner.positionX) {
        panner.positionX.value = x;
        panner.positionY.value = y;
        panner.positionZ.value = z;
      } else if (panner.setPosition) {
        panner.setPosition(x, y, z);
      }
    } catch {
      /* ignore */
    }
  }

  function chime(): void {
    if (!ensure() || !ctx) return;
    try {
      const t0 = ctx.currentTime;
      const notes = [1318.5, 1975.5];
      for (let i = 0; i < notes.length; i++) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = notes[i];
        const start = t0 + i * 0.12;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.22, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.7);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.8);
      }
    } catch {
      /* ignore */
    }
  }

  function bludgerCue(): void {
    if (!ensure() || !ctx) return;
    try {
      const t0 = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1900, t0);
      osc.frequency.exponentialRampToValueAtTime(700, t0 + 0.55);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.16, t0 + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.65);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.7);
    } catch {
      /* ignore */
    }
  }

  function bludgerThud(): void {
    if (!ensure() || !ctx) return;
    try {
      const t0 = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(160, t0);
      osc.frequency.exponentialRampToValueAtTime(55, t0 + 0.22);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.3, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.3);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.35);
    } catch {
      /* ignore */
    }
  }

  function startAmbience(): void {
    if (!ensure() || !ctx || windSrc) return;
    try {
      if (!noiseBuf) noiseBuf = makeNoiseBuffer(ctx);
      windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = windRushHz(0);
      windFilter.Q.value = 0.8;
      windGain = ctx.createGain();
      windGain.gain.value = 0;
      windSrc = ctx.createBufferSource();
      windSrc.buffer = noiseBuf;
      windSrc.loop = true;
      windSrc.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(ctx.destination);
      windSrc.start();

      crowdFilter = ctx.createBiquadFilter();
      crowdFilter.type = 'lowpass';
      crowdFilter.frequency.value = 880;
      crowdFilter.Q.value = 0.5;
      crowdGain = ctx.createGain();
      crowdGain.gain.value = 0;
      crowdSrc = ctx.createBufferSource();
      crowdSrc.buffer = noiseBuf;
      crowdSrc.loop = true;
      crowdSrc.connect(crowdFilter);
      crowdFilter.connect(crowdGain);
      crowdGain.connect(ctx.destination);
      crowdSrc.start();

      active = true;
      applyWind();
      applyCrowd();
    } catch {
      windSrc = null;
      crowdSrc = null;
    }
  }

  function stopAmbience(): void {
    active = false;
    lastSpeed = 0;
    lastExcitement = 0;
    applyWind();
    applyCrowd();
    const w = windSrc;
    const c = crowdSrc;
    const wf = windFilter;
    const cf = crowdFilter;
    const wg = windGain;
    const cg = crowdGain;
    windSrc = null;
    crowdSrc = null;
    windFilter = null;
    crowdFilter = null;
    windGain = null;
    crowdGain = null;
    if (!ctx) return;
    try {
      setTimeout(() => {
        try {
          w?.stop();
          c?.stop();
          w?.disconnect();
          c?.disconnect();
          wf?.disconnect();
          cf?.disconnect();
          wg?.disconnect();
          cg?.disconnect();
        } catch {
          /* already stopped */
        }
      }, 250);
    } catch {
      /* ignore */
    }
  }

  function setSpeed(speedMps: number): void {
    lastSpeed = speedMps;
    applyWind();
  }

  function setCrowdExcitement(excitement: number): void {
    lastExcitement = excitement;
    applyCrowd();
  }

  function setActive(on: boolean): void {
    if (on) startAmbience();
    active = on;
    applyWind();
    applyCrowd();
  }

  return {
    ensure, startBuzz, stopBuzz, setBuzzPosition, updateListener,
    chime, bludgerCue, bludgerThud,
    startAmbience, stopAmbience, setSpeed, setCrowdExcitement, setActive,
  };
}
