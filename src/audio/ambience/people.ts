// Human ambience without words: crowd chatter (formant voices speaking random vowel syllables with
// Mandarin-like tone contours over a band-passed murmur) and the night market (frying sizzle, wok clangs,
// melismatic hawker-style vowel calls).

import { TONE_CONTOURS, VOWELS, type Vowel } from '../dsp/formants';
import { FormantVoice, speakPhrase, type PhraseSeg } from '../synth/FormantVoice';
import { mkFilter, mkGain, mkSource, mkStereo, NodeBag } from '../util/nodes';
import { ParamDriver, envAD } from '../util/params';
import { Shot } from '../util/shots';
import { Layer } from './Layer';

interface Talker {
  voice: FormantVoice;
  nextAt: number;
  base: number;
  fscale: number;
}

const TALKER_PANS = [-0.6, 0.45, -0.2, 0.7];

export class CrowdLayer extends Layer {
  private bag: NodeBag | null = null;
  private talkers: Talker[] = [];
  private out: ParamDriver | null = null;
  private murmur: ParamDriver | null = null;
  private nextMurmur = 0;

  protected start(now: number): void {
    const ctx = this.env.ctx;
    const rng = this.env.rng;
    const b = (this.bag = new NodeBag());
    const out = b.add(mkGain(ctx, 0));
    out.connect(this.env.mix.amb);
    const send = b.add(mkGain(ctx, 0.2));
    out.connect(send);
    send.connect(this.env.mix.ambWet);
    const pink = b.add(mkSource(ctx, this.env.res.noise('pink'), true));
    const bp = b.add(mkFilter(ctx, 'bandpass', 520, 0.6));
    const mg = b.add(mkGain(ctx, 0.4));
    pink.connect(bp);
    bp.connect(mg);
    mg.connect(out);
    b.start(pink, now, rng.next() * 2);
    this.talkers = TALKER_PANS.map((p, i) => {
      const lp = b.add(mkFilter(ctx, 'lowpass', 1400 + i * 500, 0.6));
      const pan = b.add(mkStereo(ctx, p));
      lp.connect(pan);
      pan.connect(out);
      const male = i % 2 === 0;
      return {
        voice: new FormantVoice(this.env, lp, { breath: 0.3, buzz: 0.7 }, now),
        nextAt: now + rng.next() * 1.5,
        base: male ? 95 + rng.next() * 45 : 180 + rng.next() * 70,
        fscale: male ? 1 : 1.18,
      };
    });
    this.out = new ParamDriver(out.gain, 0.5, 0.002);
    this.murmur = new ParamDriver(mg.gain, 0.6, 0.01);
  }

  protected stop(now: number): void {
    for (const t of this.talkers) t.voice.release(now);
    this.talkers = [];
    this.bag?.release(now + 0.4);
    this.bag = null;
    this.out = null;
    this.murmur = null;
  }

  protected step(now: number): void {
    const rng = this.env.rng;
    this.out?.set(this.level * 0.5, now);
    if (now >= this.nextMurmur) {
      this.nextMurmur = now + 0.4;
      this.murmur?.set(0.6 + 0.3 * rng.next(), now);
    }
    const active = Math.ceil(this.level * this.talkers.length);
    for (let i = 0; i < active; i++) {
      const t = this.talkers[i];
      if (t.nextAt < now + 0.5) this.utter(t, Math.max(t.nextAt, now + 0.03));
    }
  }

  private utter(t: Talker, start: number): void {
    const rng = this.env.rng;
    const laugh = rng.chance(0.05);
    let tt = start;
    let decl = 1;
    const n = laugh ? rng.int(4, 6) : rng.int(2, 8);
    for (let i = 0; i < n; i++) {
      if (laugh) {
        const p = t.base * 1.5 * decl;
        tt = t.voice.syllable(tt, 0.1, p * 1.1, p, p * 0.9, 'a', 0.5, t.fscale) + 0.03;
        decl *= 0.95;
        continue;
      }
      const tone = rng.pick(TONE_CONTOURS);
      const p = t.base * decl * (0.95 + rng.next() * 0.13);
      tt = t.voice.syllable(tt, 0.12 + rng.next() * 0.1, p * tone[0], p * tone[1], p * tone[2], rng.pick(VOWELS), 0.35 + rng.next() * 0.25, t.fscale);
      tt += 0.015 + rng.next() * 0.035;
      decl *= 0.985;
    }
    t.nextAt = tt + (0.35 + rng.next() * 1.85) * (1.4 - this.level);
  }
}

const CALL_VOWELS: readonly Vowel[] = ['a', 'e', 'i', 'o'];

export class MarketLayer extends Layer {
  private bag: NodeBag | null = null;
  private out: ParamDriver | null = null;
  private nextCall = 0;
  private nextClang = 0;

  protected start(now: number): void {
    const ctx = this.env.ctx;
    const b = (this.bag = new NodeBag());
    const out = b.add(mkGain(ctx, 0));
    out.connect(this.env.mix.amb);
    const send = b.add(mkGain(ctx, 0.15));
    out.connect(send);
    send.connect(this.env.mix.ambWet);
    const sizzle = b.add(mkSource(ctx, this.env.res.texture('sizzle'), true));
    const hp = b.add(mkFilter(ctx, 'highpass', 1800, 0.7));
    const sg = b.add(mkGain(ctx, 0.16));
    const pan = b.add(mkStereo(ctx, 0.3));
    sizzle.connect(hp);
    hp.connect(sg);
    sg.connect(pan);
    pan.connect(out);
    b.start(sizzle, now, this.env.rng.next() * 2);
    this.out = new ParamDriver(out.gain, 0.5, 0.002);
    this.nextCall = now + 1 + this.env.rng.next() * 3;
    this.nextClang = now + 2 + this.env.rng.next() * 4;
  }

  protected stop(now: number): void {
    this.bag?.release(now + 0.2);
    this.bag = null;
    this.out = null;
  }

  protected step(now: number): void {
    const rng = this.env.rng;
    this.out?.set(this.level * 0.6, now);
    if (now >= this.nextCall) {
      if (this.level > 0.12) this.hawkerCall(now + 0.05);
      this.nextCall = now + (3 + rng.next() * 6) / (0.4 + this.level);
    }
    if (now >= this.nextClang) {
      if (this.level > 0.2) this.wokClang(now + 0.02);
      this.nextClang = now + 2.5 + rng.next() * 5.5;
    }
  }

  /** A stall-keeper's sung call: vowel melisma with a falling tail (no words). */
  private hawkerCall(t: number): void {
    const env = this.env;
    if (!env.shots.allow('hawker', 2)) return;
    const rng = env.rng;
    const female = rng.chance(0.45);
    const f = female ? 270 + rng.next() * 90 : 165 + rng.next() * 55;
    const a = 0.55 + 0.35 * this.level;
    let segs: PhraseSeg[];
    switch (rng.int(0, 2)) {
      case 0:
        segs = [
          { dur: 0.2, vowel: 'a', p0: f * 1.05, p1: f * 1.15, amp: a * 0.8 },
          { dur: 0.55, vowel: 'o', p0: f * 1.15, p1: f * 1.1, amp: a },
          { dur: 0.45, vowel: 'o', p0: f * 1.05, p1: f * 0.72, amp: a * 0.75 },
        ];
        break;
      case 1:
        segs = [
          { dur: 0.16, vowel: 'e', p0: f, p1: f * 1.12, amp: a * 0.75 },
          { dur: 0.3, vowel: 'a', p0: f * 1.25, p1: f * 1.2, amp: a },
          { dur: 0.5, vowel: 'a', p0: f * 1.1, p1: f * 0.8, amp: a * 0.85 },
        ];
        break;
      default:
        segs = [];
        for (let i = 0; i < 4; i++) segs.push({ dur: 0.11, vowel: rng.pick(CALL_VOWELS), p0: f * (1.1 + rng.next() * 0.1), p1: f * 1.12, amp: a * 0.7 });
        segs.push({ dur: 0.5, vowel: 'a', p0: f * 1.2, p1: f * 0.85, amp: a });
    }
    const shot = new Shot(env, 'hawker');
    const pan = shot.stereo((rng.next() * 2 - 1) * 0.7);
    pan.connect(env.mix.voiceNear);
    const send = shot.gain(0.25);
    pan.connect(send);
    send.connect(env.mix.voiceWet);
    const lvl = shot.gain(0.55);
    lvl.connect(pan);
    speakPhrase(shot, lvl, t, segs, { fscale: female ? 1.2 : 1, breath: 0.25, vibrato: 28, vibratoRate: 5.5 });
    shot.seal();
  }

  private wokClang(t: number): void {
    const env = this.env;
    if (!env.shots.allow('clang', 2)) return;
    const shot = new Shot(env, 'clang');
    const pan = shot.stereo((env.rng.next() * 2 - 1) * 0.8);
    pan.connect(env.mix.amb);
    const send = shot.gain(0.2);
    pan.connect(send);
    send.connect(env.mix.ambWet);
    const f = 700 + env.rng.next() * 250;
    for (const [r, a] of [[1, 1], [2.03, 0.5], [3.1, 0.3]] as const) {
      const o = shot.osc('sine', f * r);
      const g = shot.gain(0);
      envAD(g.gain, t, 0.035 * a, 0.002, 0.35);
      o.connect(g);
      g.connect(pan);
      shot.play(o, t, t + 0.4);
    }
    shot.seal();
  }
}
