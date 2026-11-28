// Reads every sim event exactly once from inside a SimSystem's step, including the ones emitted AFTER that system
// ran in the previous tick (physics contacts -> `crash`, contact-driven `wanted.commit` -> `crime`/`pedFilm`,
// `thunder`). Sim.step() replaces `sim.events` with a fresh array at the start of every tick; the previous array
// object keeps whatever was pushed into it later, so a cursor over (array, index) sees those late events next tick.
import type { Sim } from './Sim';
import type { SimEvent } from './events';

export class EventCursor {
  private arr: SimEvent[] | null = null;
  private i = 0;

  /** Start reading at the current end of sim.events (call from the system constructor), so events emitted before
   *  the first step (e.g. by UI actions or tests right after Sim.create) are not lost. */
  attach(sim: Sim): void { this.arr = sim.events; this.i = sim.events.length; }

  /** Feed every event not seen yet to fn (late events of the previous tick first). Events that fn itself emits are
   *  delivered on the next call. */
  take(sim: Sim, fn: (e: SimEvent) => void): void {
    const cur = sim.events;
    const n = cur.length;
    if (this.arr !== cur) {
      const old = this.arr, from = this.i;
      this.arr = cur; this.i = 0;
      if (old) for (let k = from; k < old.length; k++) fn(old[k]);
    }
    while (this.i < n) fn(cur[this.i++]);
  }
}
