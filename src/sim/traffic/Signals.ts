// Traffic signal controllers: two-phase cycles with yellow + all-red, offsets for green waves (中華路).
import type { Sim, SimSystem } from '../Sim';
import type { SignalSpec } from '../world/types';
import { DT } from '../../core/math';

export const RED = 0, GREEN = 1, YELLOW = 2;

export class SignalSystem implements SimSystem {
  readonly name = 'signals';
  private specs: SignalSpec[];
  private state: Uint8Array;      // per signal * 2 groups
  private phaseIdx: Int8Array;
  private remain: Float32Array;   // seconds left in the current light state per signal/group
  time = 0;

  constructor(sim: Sim) {
    this.specs = sim.world.roads.signals;
    this.state = new Uint8Array(this.specs.length * 2);
    this.phaseIdx = new Int8Array(this.specs.length).fill(-1);
    this.remain = new Float32Array(this.specs.length * 2);
    this.compute(sim, false);
  }

  /** Light state for (signal, group) at absolute time t (pure function — used by tests). */
  static stateAt(spec: SignalSpec, group: number, t: number): { state: number; remain: number; phase: number } {
    const cyc = spec.cycle;
    let local = (((t + spec.offset) % cyc) + cyc) % cyc;
    for (let i = 0; i < spec.phases.length; i++) {
      const ph = spec.phases[i];
      const mine = ph.groups.includes(group);
      if (local < ph.green) return { state: mine ? GREEN : RED, remain: ph.green - local, phase: i };
      local -= ph.green;
      if (local < ph.yellow) return { state: mine ? YELLOW : RED, remain: ph.yellow - local, phase: i };
      local -= ph.yellow;
      if (local < ph.allRed) return { state: RED, remain: ph.allRed - local, phase: i };
      local -= ph.allRed;
    }
    return { state: RED, remain: 0, phase: 0 };
  }

  private compute(sim: Sim | null, emit: boolean): void {
    for (let i = 0; i < this.specs.length; i++) {
      const s = this.specs[i];
      for (let g = 0; g < 2; g++) {
        const r = SignalSystem.stateAt(s, g, this.time);
        this.state[i * 2 + g] = r.state; this.remain[i * 2 + g] = r.remain;
        if (g === 0 && r.phase !== this.phaseIdx[i]) { if (emit && sim && this.phaseIdx[i] >= 0) sim.emit({ type: 'signalChange', signal: i, phase: r.phase }); this.phaseIdx[i] = r.phase; }
      }
    }
  }

  step(sim: Sim): void { this.time += DT; this.compute(sim, true); }

  get(signal: number, group: number): number { return signal < 0 ? GREEN : this.state[signal * 2 + (group & 1)]; }
  remaining(signal: number, group: number): number { return signal < 0 ? 99 : this.remain[signal * 2 + (group & 1)]; }
  /** Pedestrians may start crossing when their group is green with > 4 s left. */
  pedGreen(signal: number, group: number): boolean { return signal < 0 || group < 0 || (this.get(signal, group) === GREEN && this.remaining(signal, group) > 4); }
  serialize(): unknown { return { time: this.time }; }
  /** Restore the cycle clock and the light states it implies (so readers see the right lights before the next step). */
  load(d: unknown): void {
    const t = d && typeof d === 'object' ? (d as { time?: unknown }).time : undefined;
    if (typeof t === 'number' && Number.isFinite(t)) this.time = t;
    this.compute(null, false);
  }
}
