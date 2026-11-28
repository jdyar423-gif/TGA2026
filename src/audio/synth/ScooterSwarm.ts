// Non-positional "scooter swarm": the low hum of hundreds of scooters around a Taipei junction, scaled by
// ambience.traffic. Layered single-cylinder pulse trains at idle and cruise rpm, slowly drifting against each
// other (beating), split left/right, band-passed; plus a faint CVT whirr cluster and tyre/road roar.
// Traffic surges like light cycles releasing a wave of scooters.

import { Layer } from '../ambience/Layer';
import type { AudioEnv } from '../env';
import { mkFilter, mkGain, mkOsc, mkSource, mkStereo, mkWaveOsc, NodeBag } from '../util/nodes';
import { ParamDriver, setTarget } from '../util/params';

/** Cycle frequencies (rpm/120): three idling, five cruising (≈1500 rpm and 4500-6800 rpm). */
const BASES = [12, 13.6, 15.1, 38, 43.5, 47.2, 52, 57];
const WHIRS = [930, 1120, 1370];

export class ScooterSwarm extends Layer {
  private bag: NodeBag | null = null;
  private oscs: OscillatorNode[] = [];
  private whirs: OscillatorNode[] = [];
  private master: ParamDriver | null = null;
  private nextDrift = 0;
  private surge = 1;
  private surgeTarget = 1;
  private nextSurge = 0;
  private t = 0;

  constructor(env: AudioEnv) {
    super(env, 1.2, 2);
  }

  protected start(now: number): void {
    const ctx = this.env.ctx;
    const b = (this.bag = new NodeBag());
    const bus = b.add(mkGain(ctx, 1));
    const bp = b.add(mkFilter(ctx, 'bandpass', 230, 0.7));
    const lp = b.add(mkFilter(ctx, 'lowpass', 1500, 0.5));
    const master = b.add(mkGain(ctx, 0));
    bus.connect(bp);
    bp.connect(lp);
    lp.connect(master);
    master.connect(this.env.mix.amb);
    const sides = [-0.55, 0.55].map((p) => {
      const g = b.add(mkGain(ctx, 0.5));
      const pan = b.add(mkStereo(ctx, p));
      g.connect(pan);
      pan.connect(bus);
      return g;
    });
    this.oscs = BASES.map((f, i) => {
      const o = b.add(mkWaveOsc(ctx, this.env.res.engineWaves.single, f));
      o.connect(sides[i % 2]);
      b.start(o, now);
      return o;
    });
    const wg = b.add(mkGain(ctx, 0.012));
    const wbp = b.add(mkFilter(ctx, 'bandpass', 1150, 1.4));
    wg.connect(wbp);
    wbp.connect(lp);
    this.whirs = WHIRS.map((f) => {
      const o = b.add(mkOsc(ctx, 'triangle', f));
      o.connect(wg);
      b.start(o, now);
      return o;
    });
    const road = b.add(mkSource(ctx, this.env.res.noise('pink'), true));
    const rl = b.add(mkFilter(ctx, 'lowpass', 380, 0.7));
    const rg = b.add(mkGain(ctx, 0.5));
    road.connect(rl);
    rl.connect(rg);
    rg.connect(lp);
    b.start(road, now, this.env.rng.next() * 2);
    this.master = new ParamDriver(master.gain, 0.4, 0.002);
  }

  protected stop(now: number): void {
    this.bag?.release(now + 0.1);
    this.bag = null;
    this.oscs = [];
    this.whirs = [];
    this.master = null;
  }

  protected step(now: number, dt: number): void {
    const rng = this.env.rng;
    this.t += dt;
    if (now >= this.nextSurge) {
      this.surgeTarget = 0.75 + rng.next() * 0.5;
      this.nextSurge = now + 2 + rng.next() * 3;
    }
    this.surge += (this.surgeTarget - this.surge) * Math.min(1, dt / 1.5);
    this.master?.set(Math.pow(this.level, 0.8) * 0.4 * this.surge, now);
    if (now >= this.nextDrift) {
      this.nextDrift = now + 0.3;
      this.oscs.forEach((o, i) => {
        const wobble = 1 + 0.05 * Math.sin(this.t * (0.13 + i * 0.07) + i * 1.7) + (rng.next() - 0.5) * 0.02;
        setTarget(o.frequency, BASES[i] * wobble * (i >= 3 ? 0.92 + 0.16 * this.surge * 0.5 : 1), now, 0.5);
      });
      this.whirs.forEach((o, i) => setTarget(o.frequency, WHIRS[i] * (1 + 0.04 * Math.sin(this.t * 0.2 + i)), now, 0.6));
    }
  }
}
