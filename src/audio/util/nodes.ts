// Small WebAudio node factories plus NodeBag, which tears down a persistent group of nodes safely.

import { clamp } from './math';
import { setNow, setTarget } from './params';

export function mkGain(ctx: BaseAudioContext, v = 1): GainNode {
  const g = ctx.createGain();
  g.gain.value = v;
  return g;
}

export function mkFilter(ctx: BaseAudioContext, type: BiquadFilterType, freq: number, q = 0.707, gainDb = 0): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = clamp(freq, 10, ctx.sampleRate * 0.49);
  f.Q.value = q;
  if (gainDb !== 0) f.gain.value = gainDb;
  return f;
}

export type BasicWave = 'sine' | 'square' | 'sawtooth' | 'triangle';

export function mkOsc(ctx: BaseAudioContext, type: BasicWave, freq: number): OscillatorNode {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = clamp(freq, 0, ctx.sampleRate * 0.49);
  return o;
}

export function mkWaveOsc(ctx: BaseAudioContext, wave: PeriodicWave, freq: number): OscillatorNode {
  const o = ctx.createOscillator();
  o.setPeriodicWave(wave);
  o.frequency.value = clamp(freq, 0, ctx.sampleRate * 0.49);
  return o;
}

export function mkSource(ctx: BaseAudioContext, buf: AudioBuffer, loop: boolean, rate = 1): AudioBufferSourceNode {
  const s = ctx.createBufferSource();
  s.buffer = buf;
  s.loop = loop;
  s.playbackRate.value = rate;
  return s;
}

export function mkShaper(ctx: BaseAudioContext, curve: Float32Array<ArrayBuffer>): WaveShaperNode {
  const w = ctx.createWaveShaper();
  w.curve = curve;
  w.oversample = 'none';
  return w;
}

/** StereoPannerNode where available (Safari < 14.1 lacks it), else a pass-through gain. */
export function mkStereo(ctx: BaseAudioContext, pan: number): StereoPannerNode | GainNode {
  if (typeof ctx.createStereoPanner === 'function') {
    const p = ctx.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    return p;
  }
  return mkGain(ctx, 1);
}

export function panParam(node: AudioNode): AudioParam | null {
  const p = (node as Partial<StereoPannerNode>).pan;
  return p ?? null;
}

/** Positional source: cheap equal-power panning with inverse distance attenuation. */
export function mkPanner(ctx: BaseAudioContext, ref: number, rolloff = 1): PannerNode {
  const p = ctx.createPanner();
  p.panningModel = 'equalpower';
  p.distanceModel = 'inverse';
  p.refDistance = ref;
  p.maxDistance = 10000;
  p.rolloffFactor = rolloff;
  p.coneInnerAngle = 360;
  p.coneOuterAngle = 360;
  return p;
}

/** Moves a panner; tc = 0 jumps immediately. Falls back to the legacy setPosition API. */
export function setPannerPos(p: PannerNode, x: number, y: number, z: number, now: number, tc = 0): void {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
  if (p.positionX) {
    if (tc > 0) {
      setTarget(p.positionX, x, now, tc);
      setTarget(p.positionY, y, now, tc);
      setTarget(p.positionZ, z, now, tc);
    } else {
      setNow(p.positionX, x, now);
      setNow(p.positionY, y, now);
      setNow(p.positionZ, z, now);
    }
  } else {
    p.setPosition(x, y, z);
  }
}

export function safeDisconnect(n: AudioNode): void {
  try {
    n.disconnect();
  } catch {
    /* already disconnected */
  }
}

/** Collects the nodes of a persistent voice/layer so it can be stopped and disconnected in one call. */
export class NodeBag {
  private nodes: AudioNode[] = [];
  private srcs: AudioScheduledSourceNode[] = [];

  add<T extends AudioNode>(n: T): T {
    this.nodes.push(n);
    return n;
  }

  /** Registers a source node and starts it at `when` (buffer sources at `offset` seconds into the buffer). */
  start<T extends AudioScheduledSourceNode>(n: T, when: number, offset = 0): T {
    this.nodes.push(n);
    this.srcs.push(n);
    if (offset > 0 && 'buffer' in n) (n as unknown as AudioBufferSourceNode).start(when, offset);
    else n.start(when);
    return n;
  }

  get size(): number {
    return this.nodes.length;
  }

  /** Stops all sources at `when` and disconnects everything once they have ended. */
  release(when: number): void {
    const nodes = this.nodes;
    const srcs = this.srcs;
    this.nodes = [];
    this.srcs = [];
    if (srcs.length === 0) {
      for (const n of nodes) safeDisconnect(n);
      return;
    }
    let left = srcs.length;
    const done = () => {
      left--;
      if (left === 0) for (const n of nodes) safeDisconnect(n);
    };
    for (const s of srcs) {
      s.onended = done;
      try {
        s.stop(Math.max(0, when));
      } catch {
        done();
      }
    }
  }
}
