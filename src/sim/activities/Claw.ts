// 夾娃娃機 claw machine (M1-ACT-006): pay NT$10, steer the claw over the prize pile for a few seconds, drop.
// A grab succeeds when the claw is close to a prize AND the (tunable) grip roll passes — never 0 % or 100 %.
import type { Sim, SimSystem } from '../Sim';
import type { InputFrame } from '../input';
import { DT, clamp } from '../../core/math';

export type ClawCmd = 'left' | 'right' | 'up' | 'down' | 'drop';
export const PRIZES = ['prize.bobaBear', 'prize.cutletCat', 'prize.guavaBunny', 'prize.scooterDuck', 'prize.templeLion', 'prize.mrtDino'];

export interface ClawRun { x: number; y: number; t: number; phase: 'aim' | 'drop' | 'result'; prizes: { x: number; y: number; kind: number }[]; won: number; result: string }

export class ClawSystem implements SimSystem {
  readonly name = 'claw';
  readonly cost = 10;
  /** chance the claw holds a prize it is well placed over (tunable; clamped to (0.05, 0.95)) */
  gripChance = 0.45;
  active: ClawRun | null = null;
  won: string[] = [];
  plays = 0;
  private held: Partial<Record<ClawCmd, number>> = {};

  constructor(private sim: Sim) {}

  /** The arcade with the machines (place 'claw'). */
  spot(): [number, number] { const p = this.sim.world.manifest.places.find((q) => q.id === 'claw'); return p ? [p.x, p.z] : [0, 0]; }
  canPlay(): boolean {
    const p = this.sim.player, [x, z] = this.spot();
    return !this.active && p.mode === 'foot' && Math.hypot(p.pos.x - x, p.pos.z - z) < 8 && p.chars[p.active].money >= this.cost;
  }

  start(): boolean {
    if (!this.canPlay()) return false;
    const sim = this.sim, ch = sim.player.chars[sim.player.active];
    ch.money -= this.cost; sim.emit({ type: 'money', delta: -this.cost, reason: 'claw' });
    const prizes = Array.from({ length: 7 }, () => ({ x: sim.rng.range(0.15, 0.85), y: sim.rng.range(0.2, 0.85), kind: sim.rng.int(0, PRIZES.length - 1) }));
    this.active = { x: 0.1, y: 0.1, t: 12, phase: 'aim', prizes, won: -1, result: '' };
    this.plays++;
    sim.emit({ type: 'activity', kind: 'claw', state: 'start' });
    return true;
  }

  /** Commands arrive from the UI (keys/buttons) or bots; movement commands nudge the claw, 'drop' commits. */
  input(cmd: ClawCmd): void {
    const r = this.active; if (!r || r.phase !== 'aim') return;
    const k = 0.045;
    if (cmd === 'left') r.x -= k; else if (cmd === 'right') r.x += k; else if (cmd === 'up') r.y -= k; else if (cmd === 'down') r.y += k;
    else if (cmd === 'drop') { r.phase = 'drop'; r.t = 1.6; this.sim.emit({ type: 'activity', kind: 'claw', state: 'drop' }); }
    r.x = clamp(r.x, 0.05, 0.95); r.y = clamp(r.y, 0.05, 0.95);
  }

  private prevDrop = false;

  step(sim: Sim, input: InputFrame): void {
    void this.held;
    const r = this.active;
    // the stick / scripted input steers it too (keys arrive as commands from the UI): moveX/moveY slide the claw,
    // jump / action / interact drops (playtest M1 r2 N-8: only the arrow keys worked)
    const dropBtn = input.jump || input.action || input.interact;
    const dropEdge = dropBtn && !this.prevDrop; this.prevDrop = dropBtn;
    if (!r) return;
    if (r.phase === 'aim') {
      const sp = 0.45 * DT;
      if (Math.abs(input.moveX) > 0.2) r.x = clamp(r.x + Math.sign(input.moveX) * sp, 0.05, 0.95);
      if (Math.abs(input.moveY) > 0.2) r.y = clamp(r.y - Math.sign(input.moveY) * sp, 0.05, 0.95);
      if (dropEdge && r.t < 11.8) this.input('drop');   // not the very press that put the coin in
    }
    r.t -= DT;
    if (r.phase === 'aim' && r.t <= 0) { r.phase = 'drop'; r.t = 1.6; sim.emit({ type: 'activity', kind: 'claw', state: 'drop' }); }
    else if (r.phase === 'drop' && r.t <= 0) {
      let best = -1, bd = 1;
      r.prizes.forEach((p, i) => { const d = Math.hypot(p.x - r.x, p.y - r.y); if (d < bd) { bd = d; best = i; } });
      const grip = clamp(this.gripChance, 0.05, 0.95) * (bd < 0.06 ? 1.15 : bd < 0.1 ? 0.8 : 0);
      if (best >= 0 && sim.rng.chance(clamp(grip, 0, 0.95))) {
        r.won = r.prizes[best].kind; r.result = PRIZES[r.won]; this.won.push(r.result);
        sim.emit({ type: 'toast', key: 'claw.win', vars: { prize: `@${r.result}` } });
        sim.emit({ type: 'activity', kind: 'claw', state: 'win', value: r.won });
      } else {
        r.result = bd < 0.1 ? 'claw.slip' : 'claw.miss';
        sim.emit({ type: 'toast', key: r.result });
        sim.emit({ type: 'activity', kind: 'claw', state: 'lose' });
      }
      r.phase = 'result'; r.t = 2.2;
    } else if (r.phase === 'result' && r.t <= 0) this.active = null;
  }

  serialize(): unknown { return { won: this.won.slice(), plays: this.plays }; }
  load(d: unknown): void { const o = d as { won?: string[]; plays?: number }; this.won = [...(o.won ?? [])]; this.plays = o.plays ?? 0; this.active = null; }
}
