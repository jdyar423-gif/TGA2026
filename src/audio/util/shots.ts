// One-shot sound lifetime management: a Shot builds a short-lived node graph, schedules its sources and
// disconnects everything when the last source has ended. ShotTracker enforces global and per-type voice
// limits so bursts of events can never pile up hundreds of nodes.

import type { SharedResources, NoiseKind } from '../resources';
import type { Random } from './rng';
import { mkFilter, mkGain, mkOsc, mkPanner, mkShaper, mkSource, mkStereo, mkWaveOsc, safeDisconnect, setPannerPos, type BasicWave } from './nodes';

export class ShotTracker {
  active = 0;
  private readonly perType = new Map<string, number>();

  constructor(readonly limit = 64) {}

  allow(type: string, maxOfType: number): boolean {
    if (this.active >= this.limit) return false;
    return (this.perType.get(type) ?? 0) < maxOfType;
  }

  begin(type: string): void {
    this.active++;
    this.perType.set(type, (this.perType.get(type) ?? 0) + 1);
  }

  end(type: string): void {
    this.active = Math.max(0, this.active - 1);
    this.perType.set(type, Math.max(0, (this.perType.get(type) ?? 0) - 1));
  }

  count(type: string): number {
    return this.perType.get(type) ?? 0;
  }
}

export interface ShotEnv {
  readonly ctx: BaseAudioContext;
  readonly shots: ShotTracker;
  readonly res: SharedResources;
  readonly rng: Random;
}

export class Shot {
  readonly ctx: BaseAudioContext;
  private readonly nodes: AudioNode[] = [];
  private readonly sources: AudioScheduledSourceNode[] = [];
  private ended = 0;
  private sealed = false;
  private cleaned = false;

  constructor(private readonly env: ShotEnv, readonly type: string) {
    this.ctx = env.ctx;
    env.shots.begin(type);
  }

  private keep<T extends AudioNode>(n: T): T {
    this.nodes.push(n);
    return n;
  }

  gain(v = 1): GainNode {
    return this.keep(mkGain(this.ctx, v));
  }

  filter(type: BiquadFilterType, freq: number, q = 0.707, gainDb = 0): BiquadFilterNode {
    return this.keep(mkFilter(this.ctx, type, freq, q, gainDb));
  }

  osc(type: BasicWave, freq: number): OscillatorNode {
    return this.keep(mkOsc(this.ctx, type, freq));
  }

  wave(w: PeriodicWave, freq: number): OscillatorNode {
    return this.keep(mkWaveOsc(this.ctx, w, freq));
  }

  /** Looping noise source; started at a random offset by playNoise(). */
  noise(kind: NoiseKind = 'white', rate = 1): AudioBufferSourceNode {
    return this.keep(mkSource(this.ctx, this.env.res.noise(kind), true, rate));
  }

  buffer(buf: AudioBuffer, rate = 1): AudioBufferSourceNode {
    return this.keep(mkSource(this.ctx, buf, false, rate));
  }

  shaper(curve: Float32Array<ArrayBuffer>): WaveShaperNode {
    return this.keep(mkShaper(this.ctx, curve));
  }

  stereo(pan: number): StereoPannerNode | GainNode {
    return this.keep(mkStereo(this.ctx, pan));
  }

  panner(x: number, y: number, z: number, ref: number, rolloff = 1): PannerNode {
    const p = this.keep(mkPanner(this.ctx, ref, rolloff));
    setPannerPos(p, x, y, z, this.ctx.currentTime, 0);
    return p;
  }

  /** Schedules an oscillator or other source from t0 to t1. */
  play(src: AudioScheduledSourceNode, t0: number, t1: number): void {
    this.sources.push(src);
    src.onended = this.onEnded;
    const a = Math.max(0, t0);
    src.start(a);
    src.stop(Math.max(a + 0.001, t1));
  }

  /** Schedules a buffer source; looping noise starts at a random offset so repeated shots differ. */
  playBuffer(src: AudioBufferSourceNode, t0: number, t1: number, offset?: number): void {
    this.sources.push(src);
    src.onended = this.onEnded;
    const a = Math.max(0, t0);
    const dur = src.buffer ? src.buffer.duration : 0;
    const off = offset ?? (src.loop && dur > 0.2 ? this.env.rng.next() * (dur - 0.1) : 0);
    src.start(a, Math.min(Math.max(0, off), Math.max(0, dur - 0.001)));
    src.stop(Math.max(a + 0.001, t1));
  }

  /** Must be called once every source has been scheduled. */
  seal(): void {
    this.sealed = true;
    this.maybeCleanup();
  }

  private readonly onEnded = (): void => {
    this.ended++;
    this.maybeCleanup();
  };

  private maybeCleanup(): void {
    if (!this.sealed || this.cleaned || this.ended < this.sources.length) return;
    this.cleaned = true;
    for (const n of this.nodes) safeDisconnect(n);
    this.env.shots.end(this.type);
  }
}
