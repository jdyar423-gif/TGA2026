// Shared, generated-once audio resources: noise loops, engine PeriodicWaves, waveshaper curves, the reverb
// impulse and pre-rendered textures. Heavier textures are rendered progressively (one per frame) after the
// context starts so the user-gesture handler stays fast.

import { safetyCurve, softClipCurve, speakerCurve, hardClipCurve } from './dsp/curves';
import { generateImpulse } from './dsp/impulse';
import { brownNoise, pinkNoise, seamlessLoop, whiteNoise, type F32 } from './dsp/noise';
import {
  renderCrashDebris, renderFirecrackers, renderRainDrops, renderSizzle, renderThunder, renderTinRain, renderVinyl,
} from './dsp/textures';
import { engineWaveCoefficients, pulseCoefficients, type EngineWaveKind } from './dsp/waves';
import { hash32 } from './util/rng';

export type NoiseKind = 'white' | 'pink' | 'brown';
export type TextureId = 'sizzle' | 'tin' | 'drops' | 'vinyl';

export interface Curves {
  soft: F32;
  drive: F32;
  speaker: F32;
  hard: F32;
  safety: F32;
}

export class SharedResources {
  readonly sampleRate: number;
  /**
   * Textures are rendered at half rate (24 kHz at 48 kHz): their content stays below ~11 kHz, buffers are
   * resampled on playback, and it halves the JS rendering time.
   */
  readonly textureRate: number;
  readonly engineWaves: Readonly<Record<EngineWaveKind, PeriodicWave>>;
  readonly pulse25: PeriodicWave;
  readonly curves: Curves;
  private readonly noises: Record<NoiseKind, AudioBuffer>;
  private readonly cache = new Map<string, AudioBuffer>();
  private readonly pending: (() => void)[];

  constructor(private readonly ctx: BaseAudioContext, private readonly seed: number) {
    const sr = ctx.sampleRate;
    this.sampleRate = sr;
    this.textureRate = sr >= 44100 ? Math.round(sr / 2) : sr;
    this.noises = {
      white: this.toBuffer(whiteNoise(sr * 2, hash32(seed, 1))),
      pink: this.toBuffer(seamlessLoop(pinkNoise(sr * 3, hash32(seed, 2)), sr * 0.05)),
      brown: this.toBuffer(seamlessLoop(brownNoise(sr * 3, hash32(seed, 3)), sr * 0.05)),
    };
    const wave = (kind: EngineWaveKind) => {
      const c = engineWaveCoefficients(kind, 160);
      return ctx.createPeriodicWave(c.real, c.imag);
    };
    this.engineWaves = { single: wave('single'), inline4: wave('inline4'), diesel6: wave('diesel6') };
    const p = pulseCoefficients(0.25, 48);
    this.pulse25 = ctx.createPeriodicWave(p.real, p.imag);
    this.curves = {
      soft: softClipCurve(2048, 1.5),
      drive: softClipCurve(2048, 3),
      speaker: speakerCurve(2048, 2.4, 0.22),
      hard: hardClipCurve(1024, 0.55),
      safety: safetyCurve(4096, 0.82),
    };
    this.pending = [
      () => this.texture('sizzle'),
      () => this.texture('tin'),
      () => this.texture('drops'),
      () => this.texture('vinyl'),
      () => this.crash(0),
      () => this.firecracker(0),
      () => this.thunder(true, 0),
      () => this.thunder(false, 0),
    ];
  }

  noise(kind: NoiseKind): AudioBuffer {
    return this.noises[kind];
  }

  texture(id: TextureId): AudioBuffer {
    const tr = this.textureRate;
    return this.cached(`tex:${id}`, tr, () => {
      switch (id) {
        case 'sizzle': return renderSizzle(tr, 2.5, hash32(this.seed, 10));
        case 'tin': return renderTinRain(tr, 2.5, hash32(this.seed, 11));
        case 'drops': return renderRainDrops(tr, 3, hash32(this.seed, 12));
        case 'vinyl': return renderVinyl(tr, 4, hash32(this.seed, 13));
      }
    });
  }

  firecracker(variant: number): AudioBuffer {
    const v = Math.abs(Math.floor(variant)) % 3;
    const tr = this.textureRate;
    return this.cached(`fire:${v}`, tr, () => renderFirecrackers(tr, hash32(this.seed, 20, v), 0.55 + v * 0.22));
  }

  thunder(near: boolean, variant: number): AudioBuffer {
    const v = Math.abs(Math.floor(variant)) % 2;
    const tr = this.textureRate;
    return this.cached(`thunder:${near ? 1 : 0}:${v}`, tr, () => renderThunder(tr, hash32(this.seed, 30, v, near ? 1 : 0), near));
  }

  crash(variant: number): AudioBuffer {
    const v = Math.abs(Math.floor(variant)) % 3;
    const tr = this.textureRate;
    return this.cached(`crash:${v}`, tr, () => renderCrashDebris(tr, hash32(this.seed, 40, v)));
  }

  impulse(): AudioBuffer {
    // the convolver requires the context sample rate
    return this.cached('impulse', this.sampleRate, () =>
      generateImpulse({ sampleRate: this.sampleRate, seconds: 1.6, rt60: 1.25, preDelay: 0.012, damping: 0.65, seed: hash32(this.seed, 50), streetWidth: 13 }),
    );
  }

  /** Renders one pending texture; returns true while more remain. Call once per frame. */
  warmup(): boolean {
    const job = this.pending.shift();
    if (job) job();
    return this.pending.length > 0;
  }

  private cached(key: string, rate: number, make: () => F32 | [F32, F32]): AudioBuffer {
    const hit = this.cache.get(key);
    if (hit) return hit;
    const buf = this.toBuffer(make(), rate);
    this.cache.set(key, buf);
    return buf;
  }

  private toBuffer(data: F32 | [F32, F32], rate = this.sampleRate): AudioBuffer {
    const chans = Array.isArray(data) ? data : [data];
    const buf = this.ctx.createBuffer(chans.length, chans[0].length, rate);
    chans.forEach((c, i) => buf.copyToChannel(c, i));
    return buf;
  }
}
