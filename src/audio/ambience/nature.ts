// Weather and nature beds: cicadas (amplitude-modulated high-band noise in pulsing songs), rain (filtered
// noise, puddle drops, and — under a 騎樓 roof or inside a car — rain drumming on tin / the roof), wind gusts.

import type { AudioEnv } from '../env';
import { approach, clamp01 } from '../util/math';
import { mkFilter, mkGain, mkOsc, mkSource, mkStereo, NodeBag } from '../util/nodes';
import { ParamDriver, rampTo, setAt } from '../util/params';
import { Layer } from './Layer';

interface CicadaVoice {
  env: GainNode;
  singing: boolean;
  until: number;
  rate: number;
  next: number;
  songStart: number;
}

export class CicadaLayer extends Layer {
  private bag: NodeBag | null = null;
  private out: ParamDriver | null = null;
  private voices: CicadaVoice[] = [];

  protected start(now: number): void {
    const ctx = this.env.ctx;
    const rng = this.env.rng;
    const b = (this.bag = new NodeBag());
    const out = b.add(mkGain(ctx, 0));
    out.connect(this.env.mix.amb);
    const noise = b.add(mkSource(ctx, this.env.res.noise('white'), true));
    b.start(noise, now, rng.next() * 1.5);
    const specs: [number, number, number, number][] = [[5200, 4, 46, -0.5], [6700, 6, 59, 0.6]];
    this.voices = specs.map(([f, q, am, p]) => {
      const bp = b.add(mkFilter(ctx, 'bandpass', f, q));
      const amg = b.add(mkGain(ctx, 0.55));
      const lfo = b.add(mkOsc(ctx, 'square', am));
      const depth = b.add(mkGain(ctx, 0.45));
      const env = b.add(mkGain(ctx, 0));
      const pan = b.add(mkStereo(ctx, p));
      noise.connect(bp);
      bp.connect(amg);
      lfo.connect(depth);
      depth.connect(amg.gain);
      amg.connect(env);
      env.connect(pan);
      pan.connect(out);
      b.start(lfo, now);
      return { env, singing: false, until: now + rng.next() * 3, rate: 4, next: now, songStart: now };
    });
    this.out = new ParamDriver(out.gain, 0.6, 0.002);
  }

  protected stop(now: number): void {
    this.bag?.release(now + 0.2);
    this.bag = null;
    this.out = null;
    this.voices = [];
  }

  protected step(now: number): void {
    const rng = this.env.rng;
    this.out?.set(this.level * 0.35, now);
    for (const v of this.voices) {
      if (now >= v.until) {
        v.singing = !v.singing;
        if (v.singing) {
          v.songStart = now;
          v.until = now + 4 + rng.next() * 8;
          v.rate = 3 + rng.next() * 3;
          v.next = now + 0.02;
        } else {
          v.until = now + 1 + rng.next() * 5;
          setAt(v.env.gain, 0, Math.max(now, v.next));
        }
      }
      if (!v.singing) continue;
      if (v.next < now) v.next = now + 0.01;
      while (v.next < now + 0.4 && v.next < v.until) {
        const t = v.next;
        const per = 1 / v.rate;
        const swell = clamp01((t - v.songStart) / 1.5) * clamp01((v.until - t) / 2);
        setAt(v.env.gain, 0.25 * swell, t);
        rampTo(v.env.gain, swell, t + 0.03);
        rampTo(v.env.gain, 0.3 * swell, t + per * 0.8);
        v.next += per;
      }
    }
  }
}

export class RainLayer extends Layer {
  private bag: NodeBag | null = null;
  private d: Record<string, ParamDriver> = {};
  private arcade = 0;
  private interior = 0;
  private wantArcade = false;
  private wantInterior = false;
  private tinRate: AudioParam | null = null;

  constructor(env: AudioEnv) {
    super(env, 1.2, 2.5);
  }

  setContext(underArcade: boolean, interior: boolean): void {
    this.wantArcade = underArcade;
    this.wantInterior = interior;
  }

  protected start(now: number): void {
    const ctx = this.env.ctx;
    const rng = this.env.rng;
    const res = this.env.res;
    const b = (this.bag = new NodeBag());
    const out = b.add(mkGain(ctx, 1));
    out.connect(this.env.mix.amb);
    const send = b.add(mkGain(ctx, 0.1));
    out.connect(send);
    send.connect(this.env.mix.ambWet);
    const D = (k: string, p: AudioParam, tc: number, eps: number, rel = false) => (this.d[k] = new ParamDriver(p, tc, eps, rel));
    // open-air hiss: two decorrelated noise loops, spread left/right
    [-0.6, 0.6].forEach((p, i) => {
      const n = b.add(mkSource(ctx, res.noise('white'), true));
      const lp = b.add(mkFilter(ctx, 'lowpass', 5000, 0.5));
      const hp = b.add(mkFilter(ctx, 'highpass', 350, 0.5));
      const g = b.add(mkGain(ctx, 0));
      const pan = b.add(mkStereo(ctx, p));
      n.connect(lp);
      lp.connect(hp);
      hp.connect(g);
      g.connect(pan);
      pan.connect(out);
      b.start(n, now, 0.3 + i * 0.8 + rng.next() * 0.5);
      D(`hiss${i}`, g.gain, 0.3, 0.001);
      D(`lp${i}`, lp.frequency, 0.3, 0.02, true);
    });
    const roar = b.add(mkSource(ctx, res.noise('brown'), true));
    const rl = b.add(mkFilter(ctx, 'lowpass', 300, 0.7));
    const rg = b.add(mkGain(ctx, 0));
    roar.connect(rl);
    rl.connect(rg);
    rg.connect(out);
    b.start(roar, now, rng.next() * 2);
    D('roar', rg.gain, 0.4, 0.001);
    const drops = b.add(mkSource(ctx, res.texture('drops'), true));
    const db = b.add(mkFilter(ctx, 'bandpass', 2500, 0.7));
    const dg = b.add(mkGain(ctx, 0));
    drops.connect(db);
    db.connect(dg);
    dg.connect(out);
    b.start(drops, now, rng.next() * 2);
    D('drops', dg.gain, 0.3, 0.001);
    // metallic rain-on-tin-roof ticks (騎樓 / awnings) and roof drumming; also used for a car roof (pitched down)
    const tin = b.add(mkSource(ctx, res.texture('tin'), true));
    this.tinRate = tin.playbackRate;
    const pk = b.add(mkFilter(ctx, 'peaking', 3500, 1, 4));
    const tg = b.add(mkGain(ctx, 0));
    tin.connect(pk);
    pk.connect(tg);
    tg.connect(out);
    b.start(tin, now, rng.next() * 2);
    D('tin', tg.gain, 0.25, 0.001);
    D('tinRate', tin.playbackRate, 0.3, 0.01);
    const roof = b.add(mkSource(ctx, res.noise('pink'), true));
    const rb = b.add(mkFilter(ctx, 'bandpass', 900, 1.2));
    const rfg = b.add(mkGain(ctx, 0));
    roof.connect(rb);
    rb.connect(rfg);
    rfg.connect(out);
    b.start(roof, now, rng.next() * 2);
    D('roof', rfg.gain, 0.3, 0.001);
  }

  protected stop(now: number): void {
    this.bag?.release(now + 0.3);
    this.bag = null;
    this.d = {};
    this.tinRate = null;
  }

  protected step(now: number, dt: number): void {
    if (!this.tinRate) return;
    this.arcade = approach(this.arcade, this.wantArcade ? 1 : 0, dt, 0.35);
    this.interior = approach(this.interior, this.wantInterior ? 1 : 0, dt, 0.2);
    const l = this.level;
    const arc = this.arcade;
    const car = this.interior;
    const d = this.d;
    const hiss = Math.pow(l, 1.2) * 0.22 * (1 - 0.45 * arc) * (1 - 0.5 * car);
    const cutoff = (2500 + l * 5000) * (1 - 0.35 * arc);
    for (let i = 0; i < 2; i++) {
      d[`hiss${i}`].set(hiss, now);
      d[`lp${i}`].set(cutoff, now);
    }
    d.roar.set(l * l * 0.18, now);
    d.drops.set(l * 0.16 * (1 - 0.6 * arc) * (1 - car), now);
    d.tin.set(l * 0.3 * Math.max(arc, car * 0.7), now);
    d.tinRate.set(car > 0.5 ? 0.55 : 1, now);
    d.roof.set(l * 0.12 * Math.max(arc, car), now);
  }
}

export class WindLayer extends Layer {
  private bag: NodeBag | null = null;
  private d: Record<string, ParamDriver> = {};
  private gust = 1;
  private center = 500;
  private nextGust = 0;

  protected start(now: number): void {
    const ctx = this.env.ctx;
    const b = (this.bag = new NodeBag());
    const out = b.add(mkGain(ctx, 1));
    out.connect(this.env.mix.amb);
    const pink = b.add(mkSource(ctx, this.env.res.noise('pink'), true));
    const bp = b.add(mkFilter(ctx, 'bandpass', 500, 0.9));
    const g = b.add(mkGain(ctx, 0));
    pink.connect(bp);
    bp.connect(g);
    g.connect(out);
    const white = b.add(mkSource(ctx, this.env.res.noise('white'), true));
    const wb = b.add(mkFilter(ctx, 'bandpass', 1400, 12));
    const wg = b.add(mkGain(ctx, 0));
    white.connect(wb);
    wb.connect(wg);
    wg.connect(out);
    b.start(pink, now, this.env.rng.next() * 2);
    b.start(white, now, this.env.rng.next() * 1.5);
    this.d = {
      g: new ParamDriver(g.gain, 0.8, 0.001),
      f: new ParamDriver(bp.frequency, 0.8, 0.02, true),
      wg: new ParamDriver(wg.gain, 0.8, 0.0005),
      wf: new ParamDriver(wb.frequency, 0.8, 0.02, true),
    };
  }

  protected stop(now: number): void {
    this.bag?.release(now + 0.3);
    this.bag = null;
    this.d = {};
  }

  protected step(now: number): void {
    const rng = this.env.rng;
    if (now >= this.nextGust) {
      this.gust = 0.5 + rng.next() * 0.8;
      this.center = 350 + rng.next() * 550;
      this.nextGust = now + 0.4 + rng.next() * 1.2;
    }
    const l = this.level;
    this.d.g?.set(Math.pow(l, 1.4) * 0.2 * this.gust, now);
    this.d.f?.set(this.center, now);
    this.d.wg?.set(l * l * 0.035 * this.gust, now);
    this.d.wf?.set(this.center * 2.6, now);
  }
}
