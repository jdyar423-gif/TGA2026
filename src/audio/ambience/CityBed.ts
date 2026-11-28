// Always-on low urban rumble plus sporadic distant horns (零星的喇叭聲) whose rate follows traffic density.

import { hornVoice } from '../sfx/vehicle';
import { mkFilter, mkGain, mkSource, NodeBag } from '../util/nodes';
import { ParamDriver } from '../util/params';
import { Shot } from '../util/shots';
import { Layer } from './Layer';

export class CityBed extends Layer {
  private bag: NodeBag | null = null;
  private rumble: ParamDriver | null = null;
  private traffic = 0;
  private nextHorn = 0;

  setTraffic(t: number): void {
    this.traffic = t;
  }

  protected start(now: number): void {
    const ctx = this.env.ctx;
    const b = (this.bag = new NodeBag());
    const n = b.add(mkSource(ctx, this.env.res.noise('brown'), true));
    const lp = b.add(mkFilter(ctx, 'lowpass', 200, 0.7));
    const g = b.add(mkGain(ctx, 0));
    n.connect(lp);
    lp.connect(g);
    g.connect(this.env.mix.amb);
    b.start(n, now, this.env.rng.next() * 2);
    this.rumble = new ParamDriver(g.gain, 1, 0.001);
    this.nextHorn = now + 2 + this.env.rng.next() * 4;
  }

  protected stop(now: number): void {
    this.bag?.release(now + 0.2);
    this.bag = null;
    this.rumble = null;
  }

  protected step(now: number): void {
    this.rumble?.set(this.level * (0.04 + this.traffic * 0.05), now);
    if (now >= this.nextHorn) {
      if (this.traffic > 0.05) this.distantHorn(now + 0.02);
      this.nextHorn = now + this.env.rng.exp(0.06 + this.traffic * 0.22);
    }
  }

  private distantHorn(t: number): void {
    const env = this.env;
    if (!env.shots.allow('farhorn', 2)) return;
    const rng = env.rng;
    const shot = new Shot(env, 'farhorn');
    const pan = shot.stereo((rng.next() * 2 - 1) * 0.9);
    const lp = shot.filter('lowpass', 1200 + rng.next() * 800, 0.6);
    lp.connect(pan);
    pan.connect(env.mix.amb);
    const send = shot.gain(0.5);
    pan.connect(send);
    send.connect(env.mix.ambWet);
    hornVoice(env, shot, lp, t, rng.chance(0.6) ? 'scooter' : 'car', rng.int(0, 99), rng.next() * 0.6, (0.025 + rng.next() * 0.035) * this.level);
    shot.seal();
  }
}
