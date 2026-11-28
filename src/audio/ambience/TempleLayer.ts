// Temple bed (Longfu Temple area): a low group-chant hum in syllables kept in time by the wooden fish (木魚),
// with breaths between phrases, the occasional bowl bell at a phrase start, the big bell (more often in the
// morning: 晨鐘) and drum rolls (more often in the evening: 暮鼓). Presented calmly and respectfully.

import type { Vowel } from '../dsp/formants';
import { VOWEL_FORMANTS } from '../dsp/formants';
import type { AudioEnv } from '../env';
import { bigBellInto, bowlBellInto, drumInto, woodfishInto } from '../sfx/temple';
import { mkFilter, mkGain, mkOsc, NodeBag } from '../util/nodes';
import { ParamDriver, rampTo, setAt, setTarget } from '../util/params';
import { Shot } from '../util/shots';
import { Layer } from './Layer';

const CHANT_VOWELS: readonly Vowel[] = ['a', 'o', 'u', 'o', 'e', 'o'];

export class TempleLayer extends Layer {
  private bag: NodeBag | null = null;
  private out: GainNode | null = null;
  private outDrv: ParamDriver | null = null;
  private chantEnv: GainNode | null = null;
  private f1: BiquadFilterNode | null = null;
  private f2: BiquadFilterNode | null = null;
  private beat = 60 / 104;
  private nextBeat = 0;
  private left = 0;
  private syl = 0;
  private nextBell = 0;
  private nextDrum = 0;
  private hours = 12;

  constructor(env: AudioEnv) {
    super(env, 1.5, 2);
  }

  setHours(h: number): void {
    this.hours = h;
  }

  protected start(now: number): void {
    const ctx = this.env.ctx;
    const rng = this.env.rng;
    const b = (this.bag = new NodeBag());
    const out = (this.out = b.add(mkGain(ctx, 0)));
    out.connect(this.env.mix.amb);
    const send = b.add(mkGain(ctx, 0.45));
    out.connect(send);
    send.connect(this.env.mix.ambWet);
    const base = rng.chance(0.5) ? 110 : 98;
    const src = b.add(mkGain(ctx, 1));
    for (const [r, g] of [[1, 0.5], [1.004, 0.4], [2.002, 0.15]] as const) {
      const o = b.add(mkOsc(ctx, 'sawtooth', base * r));
      const og = b.add(mkGain(ctx, g));
      o.connect(og);
      og.connect(src);
      b.start(o, now);
    }
    this.f1 = b.add(mkFilter(ctx, 'bandpass', 450, 5));
    this.f2 = b.add(mkFilter(ctx, 'bandpass', 800, 7));
    const g2 = b.add(mkGain(ctx, 0.5));
    this.chantEnv = b.add(mkGain(ctx, 0));
    const lp = b.add(mkFilter(ctx, 'lowpass', 1800, 0.6));
    const chantLevel = b.add(mkGain(ctx, 0.55));
    src.connect(this.f1);
    src.connect(this.f2);
    this.f1.connect(this.chantEnv);
    this.f2.connect(g2);
    g2.connect(this.chantEnv);
    this.chantEnv.connect(lp);
    lp.connect(chantLevel);
    chantLevel.connect(out);
    this.outDrv = new ParamDriver(out.gain, 0.8, 0.002);
    this.beat = 60 / (96 + rng.next() * 16);
    this.nextBeat = now + 0.6;
    this.left = 12 + rng.int(0, 10);
    this.nextBell = now + 4 + rng.next() * 10;
    this.nextDrum = now + 10 + rng.next() * 20;
  }

  protected stop(now: number): void {
    this.bag?.release(now + 0.3);
    this.bag = null;
    this.out = null;
    this.outDrv = null;
    this.chantEnv = null;
    this.f1 = null;
    this.f2 = null;
  }

  protected step(now: number): void {
    const out = this.out;
    if (!out || !this.chantEnv || !this.f1 || !this.f2) return;
    const rng = this.env.rng;
    this.outDrv?.set(this.level * 0.8, now);
    if (this.nextBeat < now) this.nextBeat = now + 0.05;
    while (this.nextBeat < now + 0.4) {
      const t = this.nextBeat;
      const d = this.beat * 0.85;
      const v = CHANT_VOWELS[this.syl++ % CHANT_VOWELS.length];
      const F = VOWEL_FORMANTS[v];
      setTarget(this.f1.frequency, F[0] * 0.95, t, 0.04);
      setTarget(this.f2.frequency, F[1] * 0.95, t, 0.04);
      const g = this.chantEnv.gain;
      setAt(g, 0, t);
      rampTo(g, 1.2, t + 0.06);
      rampTo(g, 0.95, t + d - 0.08);
      rampTo(g, 0, t + d);
      if (this.level > 0.25) this.oneShot('woodfish', 4, (s, input) => woodfishInto(s, input, t, 0.16));
      this.left--;
      this.nextBeat += this.beat;
      if (this.left <= 0) {
        this.nextBeat += 1.2 + rng.next();
        this.left = 12 + rng.int(0, 12);
        if (rng.chance(0.3)) {
          const at = this.nextBeat - 0.3;
          this.oneShot('bowl', 2, (s, input) => bowlBellInto(s, input, at, 0.05, 1180 + rng.next() * 240));
        }
      }
    }
    const h = this.hours;
    if (now >= this.nextBell) {
      if (this.level > 0.15) this.oneShot('bell', 2, (s, input) => bigBellInto(s, input, now + 0.05, 0.7, 128 + rng.next() * 30));
      this.nextBell = now + (h >= 5 && h < 8 ? 10 + rng.next() * 10 : 22 + rng.next() * 23);
    }
    if (now >= this.nextDrum) {
      if (this.level > 0.15) {
        const hits = 4 + rng.int(0, 5);
        this.oneShot('drum', 2, (s, input) => {
          let t = now + 0.05;
          for (let i = 0; i < hits; i++) {
            drumInto(s, input, t, 0.4 * (i === hits - 1 ? 1 : 0.75), 74);
            t += Math.max(0.14, 0.55 - i * 0.06);
          }
          return t;
        });
      }
      this.nextDrum = now + (h >= 17 && h < 20 ? 15 + rng.next() * 15 : 50 + rng.next() * 60);
    }
  }

  private oneShot(type: string, max: number, build: (s: Shot, input: AudioNode) => number): void {
    const out = this.out;
    if (!out || !this.env.shots.allow(type, max)) return;
    const s = new Shot(this.env, type);
    const input = s.gain(1);
    input.connect(out);
    build(s, input);
    s.seal();
  }
}
