// audio.js — WebAudio sounds, all synthesised (no external assets):
// a catch chime, and a subtle positional wing-buzz whose PannerNode
// follows the snitch. The context is created/resumed on a user gesture
// by the caller (session start / pointer down).

export function createAudio(): { ensure: () => boolean; startBuzz: () => void; stopBuzz: () => void; setBuzzPosition: (x: number, y: number, z: number) => void; updateListener: (position: {x:number;y:number;z:number}, forward: {x:number;y:number;z:number}, up: {x:number;y:number;z:number}) => void; chime: () => void; bludgerCue: () => void; bludgerThud: () => void } {
  let ctx: AudioContext | null = null;
  let buzzOsc: OscillatorNode | null = null;
  let buzzGain: GainNode | null = null;
  let buzzLfo: OscillatorNode | null = null;
  let panner: PannerNode | null = null;

  // Create (once) and resume the AudioContext. Safe to call repeatedly.
  function ensure(): boolean {
    try {
      if (!ctx) {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AC) return false;
        ctx = new AC();
      }
      if (ctx.state === 'suspended') ctx.resume();
      return true;
    } catch (err) {
      return false;
    }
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
      buzzLfo.frequency.value = 23; // wing-beat pulsing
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
    } catch (err) {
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
        } catch (err) {
          /* already stopped */
        }
      }, 400);
    } catch (err) {
      /* ignore */
    }
    buzzOsc = null;
    buzzLfo = null;
    panner = null;
    buzzGain = null;
  }

  // Point the listener at the active camera's world pose. `position`,
  // `forward` and `up` are plain {x,y,z} objects the caller refills each
  // frame — no allocation here. Without this the HRTF panner positions
  // the buzz relative to the origin, not the player. No-op until the
  // context exists (first user gesture).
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
    } catch (err) {
      /* ignore */
    }
  }

  // Move the buzz source to the snitch position (world space).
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
    } catch (err) {
      /* ignore */
    }
  }

  // Two-note golden chime (E6 then B6) with a soft decay.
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
    } catch (err) {
      /* ignore */
    }
  }

  // Bludger lock-on cue: a descending two-note whistle so the player
  // hears the dive coming before (or as) the ball visibly banks in.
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
    } catch (err) {
      /* ignore */
    }
  }

  // Bludger hit: a short low thump.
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
    } catch (err) {
      /* ignore */
    }
  }

  return { ensure, startBuzz, stopBuzz, setBuzzPosition, updateListener, chime, bludgerCue, bludgerThud };
}
