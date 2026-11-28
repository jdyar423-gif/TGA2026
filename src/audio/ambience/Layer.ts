// Base class for continuous beds. A layer builds its nodes only while audible and tears them down after
// a few silent seconds, so beds you are not near (temple, market, cicadas at night...) cost no CPU.

import type { AudioEnv } from '../env';
import { approach, clamp01, finite } from '../util/math';

export abstract class Layer {
  /** Smoothed level 0..1. */
  level = 0;
  private running = false;
  private quiet = 0;

  constructor(protected readonly env: AudioEnv, private readonly riseTau = 0.8, private readonly fallTau = 1.5) {}

  tick(target: number, now: number, dt: number): void {
    const t = clamp01(finite(target, 0));
    this.level = approach(this.level, t, dt, t > this.level ? this.riseTau : this.fallTau);
    if (t > 0.004 || this.level > 0.004) {
      this.quiet = 0;
      if (!this.running) {
        this.running = true;
        this.start(now);
      }
    } else if (this.running) {
      this.quiet += dt;
      if (this.quiet > 2.5) {
        this.running = false;
        this.stop(now);
      }
    }
    if (this.running) this.step(now, dt);
  }

  get active(): boolean {
    return this.running;
  }

  dispose(now: number): void {
    if (this.running) {
      this.running = false;
      this.stop(now);
    }
  }

  protected abstract start(now: number): void;
  protected abstract stop(now: number): void;
  protected abstract step(now: number, dt: number): void;
}
