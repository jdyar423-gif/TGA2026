// Formant voice synthesis for unintelligible human sounds (no words): a sawtooth "glottis" plus breath noise
// through three band-pass formant filters. FormantVoice is persistent (crowd talkers, temple chant);
// speakPhrase() builds a one-shot phrase (hawker calls, pedestrian shouts).

import { VOWEL_FORMANTS, type Vowel } from '../dsp/formants';
import type { AudioEnv } from '../env';
import { mkFilter, mkGain, mkOsc, mkSource, NodeBag } from '../util/nodes';
import { rampTo, setAt, setTarget } from '../util/params';
import type { Shot } from '../util/shots';

/** The narrow formant band-passes keep only ~15% of the source level; this restores a usable level. */
export const FORMANT_MAKEUP = 3;

export class FormantVoice {
  readonly out: GainNode;
  private readonly bag = new NodeBag();
  private readonly osc: OscillatorNode;
  private readonly formants: BiquadFilterNode[];
  private lastEnd = 0;

  constructor(env: AudioEnv, dest: AudioNode, opts: { breath: number; buzz: number }, now: number) {
    const ctx = env.ctx;
    const b = this.bag;
    this.osc = b.add(mkOsc(ctx, 'sawtooth', 140));
    const buzz = b.add(mkGain(ctx, opts.buzz));
    const noise = b.add(mkSource(ctx, env.res.noise('pink'), true));
    const breath = b.add(mkGain(ctx, opts.breath));
    const src = b.add(mkGain(ctx, 1));
    this.osc.connect(buzz);
    buzz.connect(src);
    noise.connect(breath);
    breath.connect(src);
    const f1 = b.add(mkFilter(ctx, 'bandpass', 600, 6));
    const f2 = b.add(mkFilter(ctx, 'bandpass', 1200, 8));
    const f3 = b.add(mkFilter(ctx, 'bandpass', 2500, 10));
    const g2 = b.add(mkGain(ctx, 0.55));
    const g3 = b.add(mkGain(ctx, 0.2));
    this.out = b.add(mkGain(ctx, 0));
    src.connect(f1);
    f1.connect(this.out);
    src.connect(f2);
    f2.connect(g2);
    g2.connect(this.out);
    src.connect(f3);
    f3.connect(g3);
    g3.connect(this.out);
    this.out.connect(dest);
    this.formants = [f1, f2, f3];
    b.start(this.osc, now);
    b.start(noise, now, env.rng.next() * 2);
  }

  /** Schedules one syllable with a 3-point pitch contour; calls must be in increasing time order. */
  syllable(t: number, dur: number, p0: number, p1: number, p2: number, vowel: Vowel, amp: number, fscale: number): number {
    const t0 = Math.max(t, this.lastEnd + 0.005);
    const d = Math.max(0.06, dur);
    const fr = this.osc.frequency;
    setAt(fr, p0, t0);
    rampTo(fr, p1, t0 + d * 0.5);
    rampTo(fr, p2, t0 + d);
    const F = VOWEL_FORMANTS[vowel];
    for (let i = 0; i < 3; i++) setTarget(this.formants[i].frequency, F[i] * fscale, t0, 0.02);
    const g = this.out.gain;
    const att = Math.min(0.03, d * 0.25);
    const rel = Math.min(0.06, d * 0.35);
    const a = amp * FORMANT_MAKEUP;
    setAt(g, 0, t0);
    rampTo(g, a, t0 + att);
    rampTo(g, a * 0.8, t0 + d - rel);
    rampTo(g, 0, t0 + d);
    this.lastEnd = t0 + d;
    return this.lastEnd;
  }

  get busyUntil(): number {
    return this.lastEnd;
  }

  release(now: number): void {
    setTarget(this.out.gain, 0, now, 0.05);
    this.bag.release(now + 0.3);
  }
}

export interface PhraseSeg {
  dur: number;
  vowel: Vowel;
  p0: number;   // pitch at segment start (Hz)
  p1: number;   // pitch at segment end (Hz)
  amp: number;
}

export interface PhraseOpts {
  fscale: number;       // formant scale (1 = adult male, ~1.2 = female)
  breath: number;       // 0..1 noise share
  vibrato: number;      // cents
  vibratoRate: number;  // Hz
}

/** Builds a vocal phrase inside `shot` (caller seals it). Returns the end time. */
export function speakPhrase(shot: Shot, dest: AudioNode, t0: number, segs: readonly PhraseSeg[], o: PhraseOpts): number {
  const osc = shot.osc('sawtooth', segs[0]?.p0 ?? 160);
  const noise = shot.noise('pink');
  const buzz = shot.gain(1 - o.breath * 0.5);
  const ng = shot.gain(o.breath);
  const src = shot.gain(1);
  osc.connect(buzz);
  buzz.connect(src);
  noise.connect(ng);
  ng.connect(src);
  const f1 = shot.filter('bandpass', 700, 5);
  const f2 = shot.filter('bandpass', 1200, 7);
  const f3 = shot.filter('bandpass', 2500, 9);
  const g2 = shot.gain(0.6);
  const g3 = shot.gain(0.25);
  const env = shot.gain(0);
  src.connect(f1);
  f1.connect(env);
  src.connect(f2);
  f2.connect(g2);
  g2.connect(env);
  src.connect(f3);
  f3.connect(g3);
  g3.connect(env);
  env.connect(dest);
  const lfo = shot.osc('sine', o.vibratoRate);
  const vg = shot.gain(0);
  lfo.connect(vg);
  vg.connect(osc.detune);
  setAt(vg.gain, 0, t0);
  rampTo(vg.gain, o.vibrato, t0 + 0.25);
  setAt(env.gain, 0, t0);
  let t = t0;
  segs.forEach((s, i) => {
    const F = VOWEL_FORMANTS[s.vowel];
    if (i === 0) setAt(osc.frequency, s.p0, t);
    else rampTo(osc.frequency, s.p0, t + 0.025);
    rampTo(osc.frequency, s.p1, t + s.dur);
    setTarget(f1.frequency, F[0] * o.fscale, t, 0.03);
    setTarget(f2.frequency, F[1] * o.fscale, t, 0.03);
    setTarget(f3.frequency, F[2] * o.fscale, t, 0.03);
    rampTo(env.gain, s.amp * FORMANT_MAKEUP, t + 0.03);
    rampTo(env.gain, s.amp * FORMANT_MAKEUP * 0.85, t + Math.max(0.04, s.dur - 0.02));
    t += s.dur;
  });
  rampTo(env.gain, 0, t + 0.08);
  const end = t + 0.1;
  shot.play(osc, t0, end);
  shot.playBuffer(noise, t0, end);
  shot.play(lfo, t0, end);
  return end;
}
