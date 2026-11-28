// Mission framework (M1-MIS-001/005/006): data-defined steps with objective text keys, map targets, completion
// checks, fail reasons, checkpoints and a fast automatic retry (< 3 s). Missions unlock in order and persist.
import type { Sim, SimSystem } from '../Sim';
import type { InputFrame } from '../input';
import type { CharacterId } from '../player/Player';
import { DT } from '../../core/math';
import { MAIN_MISSIONS } from './main';
import { EventCursor } from '../EventCursor';

export interface MissionRun {
  def: MissionDef;
  step: number;
  t: number;              // seconds in mission
  stepT: number;          // seconds in current step
  checkpoint: number;     // step index to restart from
  cpState: CheckpointState | null;
  data: Record<string, number | string | boolean | number[]>;
  failT: number;          // >0 while showing the fail reason before the auto-retry
  failReason: string;
  deadline: number;       // seconds left on the current timed leg (NaN = none)
}
export interface CheckpointState { char: CharacterId; x: number; z: number; heading: number; vehicleKind: string | null; money: number; data: string;
  /** on foot at the checkpoint: the ride parked nearby (handed back on a retry) */
  rideKind?: string | null; rideId?: number }

export interface MissionCtx {
  sim: Sim;
  run: MissionRun;
  /** world position of a named place */
  place(id: string): { x: number; z: number; heading: number };
  near(x: number, z: number, r: number): boolean;
  /** strongest crash involving the player's vehicle this tick (0..1; physics contacts arrive after the missions run) */
  crashForce(): number;
  /** player speed (m/s) */
  speed(): number;
  say(speaker: string, key: string, duration?: number, vars?: Record<string, string | number>): void;
  message(thread: string, fromKey: string, key: string, vars?: Record<string, string | number>): void;
  spawnVehicleNear(kind: 'scooter' | 'car' | 'taxi', x: number, z: number, heading: number): number;
}

export interface MissionStepDef {
  id: string;
  objKey: string;
  vars?: (c: MissionCtx) => Record<string, string | number>;
  target?: (c: MissionCtx) => [number, number] | null;
  enter?: (c: MissionCtx) => void;
  check: (c: MissionCtx) => boolean;
  fail?: (c: MissionCtx) => string | null;   // i18n key of the reason
  timeLimit?: (c: MissionCtx) => number;     // starts a deadline when the step begins
  checkpoint?: boolean;
}
export interface MissionDef {
  id: string; titleKey: string; character: CharacterId | 'any';
  reward: number; debtPaid?: number;
  start: { place: string; offset?: [number, number]; radius: number };
  requires?: string;
  steps: MissionStepDef[];
  complete?: (c: MissionCtx) => void;
}

export class MissionSystem implements SimSystem {
  readonly name = 'missions';
  readonly defs: MissionDef[] = MAIN_MISSIONS;
  active: MissionRun | null = null;
  completed = new Set<string>();
  /** events for tests / UI */
  stats = { starts: 0, fails: 0, retries: 0, completes: 0 };
  private prevInteract = false;
  /** markers that fire by just stopping inside them: armed once the player has been outside (never at spawn, never
   *  right after abandoning or failing while standing on it). Pressing interact on a marker always starts. */
  private armed = new Set<string>();

  /** sim events through a cursor: arrests, knock-outs and crashes are emitted after this system runs in a tick */
  private cursor = new EventCursor();
  private hitForce = 0;
  constructor(private sim: Sim) { this.cursor.attach(sim); }

  /** Missions whose prerequisites are met and that are not done yet. */
  available(): MissionDef[] { return this.defs.filter((d) => !this.completed.has(d.id) && (!d.requires || this.completed.has(d.requires))); }

  startPos(d: MissionDef): [number, number] {
    const p = this.sim.world.manifest.places.find((q) => q.id === d.start.place)!;
    return [p.x + (d.start.offset?.[0] ?? 0), p.z + (d.start.offset?.[1] ?? 0)];
  }

  /** The available mission whose marker the player stands in (for the HUD's 「開始〈…〉」 prompt), if no run is active. */
  startable(): MissionDef | null {
    if (this.active) return null;
    const pp = this.sim.player.pos;
    for (const d of this.available()) {
      const [sx, sz] = this.startPos(d);
      if (Math.hypot(pp.x - sx, pp.z - sz) < d.start.radius && (d.character === 'any' || d.character === this.sim.player.active)) return d;
    }
    return null;
  }

  start(id: string): boolean {
    const def = this.defs.find((d) => d.id === id);
    if (!def || this.active) return false;
    if (def.character !== 'any' && this.sim.player.active !== def.character) this.sim.switchCharacter(def.character);
    this.active = { def, step: 0, t: 0, stepT: 0, checkpoint: 0, cpState: null, data: {}, failT: 0, failReason: '', deadline: NaN };
    this.armed.clear();   // ending this run on top of a marker must not restart it
    this.stats.starts++;
    this.sim.emit({ type: 'missionStart', id });
    this.saveCheckpoint();
    this.enterStep();
    return true;
  }

  abandon(): void { if (this.active) { this.sim.emit({ type: 'missionFail', id: this.active.def.id, reason: 'mis.fail.abandon' }); this.active = null; } }

  private ctx(): MissionCtx {
    const sim = this.sim, run = this.active!;
    return {
      sim, run,
      place: (id) => { const p = sim.world.manifest.places.find((q) => q.id === id)!; return { x: p.x, z: p.z, heading: p.heading }; },
      near: (x, z, r) => { const p = sim.player.pos; return Math.hypot(p.x - x, p.z - z) < r; },
      speed: () => (sim.player.mode === 'vehicle' && sim.player.vehicle ? Math.abs(sim.player.vehicle.speed) : sim.player.speed),
      crashForce: () => this.hitForce,
      say: (speaker, key, duration = 3.5, vars) => sim.emit({ type: 'subtitle', speaker, key, vars, duration }),
      message: (thread, fromKey, key, vars) => {
        const social = (sim as unknown as { social?: { postMessage?: (t: string, f: string, k: string, v?: Record<string, string | number>) => void } }).social;
        if (social?.postMessage) social.postMessage(thread, fromKey, key, vars);
        else sim.emit({ type: 'message', thread, id: sim.newId() });
      },
      spawnVehicleNear: (kind, x, z, heading) => {
        // park it on the nearest drivable lane so it never spawns inside a building or a parked car
        // …at the kerb of a street outside the 徒步區 / night-market crowds (you walk to it, then ride off on a road)
        const ok = (l: { seg: number; pts: [number, number][] }) => { const sg = sim.world.roads.segments[l.seg]; const m = l.pts[Math.floor(l.pts.length / 2)]; return sg.cls !== 'service' && !sg.pedOnly && !sim.query.inZone(m[0], m[1], 'pedestrian') && !sim.query.inZone(m[0], m[1], 'nightmarket'); };
        const nl = sim.query.nearestLane(x, z, 120, ok) ?? sim.query.nearestLane(x, z, 40, (l) => sim.world.roads.segments[l.seg].cls !== 'service' && !sim.world.roads.segments[l.seg].pedOnly);
        let px = x, pz = z, h = heading;
        if (nl) {
          const o = { x: 0, z: 0, h: 0 };
          sim.traffic.paths.lane[nl.lane.id].sample(Math.min(nl.lane.len - 1, Math.max(1, nl.s)), o);
          px = o.x; pz = o.z; h = o.h;
        }
        return sim.spawnVehicle(kind, px, pz, h).id;
      },
    };
  }

  private saveCheckpoint(): void {
    const run = this.active!; const p = this.sim.player; const pos = p.pos;
    run.checkpoint = run.step;
    // on foot at the checkpoint (walked up to a counter): remember the ride parked nearby to hand it back on a retry
    const rid = p.chars[p.active].vehicleId;
    const ride = p.mode === 'foot' && rid != null ? this.sim.vehicles.get(rid) : undefined;
    run.cpState = {
      char: p.active, x: pos.x, z: pos.z, heading: p.mode === 'vehicle' && p.vehicle ? p.vehicle.heading() : p.heading,
      vehicleKind: p.mode === 'vehicle' && p.vehicle ? p.vehicle.kind : null, money: p.chars[p.active].money, data: JSON.stringify(run.data),
      rideKind: ride && Math.hypot(ride.position().x - pos.x, ride.position().z - pos.z) < 60 ? ride.kind : null, rideId: ride?.id ?? -1,
    };
  }

  private enterStep(): void {
    const run = this.active!; const s = run.def.steps[run.step]; const c = this.ctx();
    run.stepT = 0;
    if (s.checkpoint && run.step > 0) this.saveCheckpoint();
    s.enter?.(c);
    run.deadline = s.timeLimit ? s.timeLimit(c) : (s.checkpoint || run.step === 0 ? NaN : run.deadline);
    this.sim.emit({ type: 'missionStep', id: run.def.id, step: run.step });
  }

  private failNow(reason: string): void {
    const run = this.active!;
    run.failT = 2.2; run.failReason = reason;
    this.stats.fails++;
    this.sim.emit({ type: 'missionFail', id: run.def.id, reason });
  }

  /** Restore the checkpoint (player, vehicle, money, step) — runs automatically 2.2 s after a failure. */
  retry(): void {
    const run = this.active; if (!run || !run.cpState) return;
    const sim = this.sim, p = sim.player, cp = run.cpState;
    if (p.mode === 'vehicle') p.dismount();
    if (p.active !== cp.char) sim.switchCharacter(cp.char);
    sim.wanted.clear();
    // money earned during the failed attempt is undone; fines and spending stay (an arrest costs you, retry or not)
    p.chars[p.active].money = Math.min(p.chars[p.active].money, cp.money);
    p.health = 1;
    let handedBack = -1;
    if (cp.vehicleKind) {
      const v = sim.spawnVehicle(cp.vehicleKind as 'scooter', cp.x, cp.z, cp.heading);
      p.teleport(cp.x, 1, cp.z, cp.heading); p.mount(v);
    } else if (cp.rideKind) {
      // checkpoint taken on foot next to the ride (the counter): put the rider back on it at the kerb right there —
      // a retry never strands you on foot with the clock running (playtest M1 r2 N-1)
      const old = cp.rideId !== undefined && cp.rideId >= 0 ? sim.vehicles.get(cp.rideId) : undefined;
      if (old && old.driver === 'none') sim.removeVehicle(old.id);
      const k = cp.rideKind === 'car' || cp.rideKind === 'taxi' ? cp.rideKind : 'scooter';
      handedBack = this.ctx().spawnVehicleNear(k, cp.x, cp.z, cp.heading);
      const v = sim.vehicles.get(handedBack)!; const q = v.position();
      p.teleport(q.x, 1, q.z, v.heading()); p.mount(v);
    } else p.teleport(cp.x, 1, cp.z, cp.heading);
    run.step = run.checkpoint; run.data = JSON.parse(cp.data); run.failT = 0; run.failReason = '';
    if (handedBack >= 0 && run.data.bike !== undefined) run.data.bike = handedBack;
    this.stats.retries++;
    this.enterStep();
  }

  step(sim: Sim, input: InputFrame): void {
    const interactEdge = input.interact && !this.prevInteract; this.prevInteract = input.interact;
    const run = this.active;
    let failWhy: string | null = null;
    this.hitForce = 0;
    const pv = sim.player.vehicle;
    this.cursor.take(sim, (e) => {
      if (e.type === 'arrest') failWhy ??= 'mis.fail.arrested';
      else if (e.type === 'hospital') failWhy ??= 'mis.fail.hospital';
      else if (e.type === 'crash' && pv && e.vehicleId === pv.id) this.hitForce = Math.max(this.hitForce, e.force);
    });
    if (!run) {
      // start: walk or ride into a mission marker and stop (or press interact there)
      const pp = sim.player.pos;
      for (const d of this.available()) {
        const [sx, sz] = this.startPos(d);
        const dd = Math.hypot(pp.x - sx, pp.z - sz);
        const slow = (sim.player.mode === 'vehicle' && sim.player.vehicle ? Math.abs(sim.player.vehicle.speed) : sim.player.speed) < 1.5;
        if (dd > d.start.radius + 1.5) this.armed.add(d.id);
        if (dd < d.start.radius && ((slow && this.armed.has(d.id)) || interactEdge) && (d.character === 'any' || d.character === sim.player.active)) { this.start(d.id); break; }
      }
      return;
    }
    if (run.failT > 0) { run.failT -= DT; if (run.failT <= 0) this.retry(); return; }
    run.t += DT; run.stepT += DT;
    if (!isNaN(run.deadline)) run.deadline -= DT;
    const c = this.ctx(); const s = run.def.steps[run.step];
    // generic fail reasons: arrested / knocked out / timed out
    if (failWhy) { this.failNow(failWhy); return; }
    if (!isNaN(run.deadline) && run.deadline <= 0) { this.failNow('mis.fail.late'); return; }
    const why = s.fail?.(c);
    if (why) { this.failNow(why); return; }
    if (s.check(c)) {
      if (run.step + 1 < run.def.steps.length) { run.step++; this.enterStep(); }
      else this.finish();
    }
  }

  private finish(): void {
    const run = this.active!; const sim = this.sim; const c = this.ctx();
    run.def.complete?.(c);
    const ch = sim.player.chars[sim.player.active];
    ch.money += run.def.reward;
    if (run.def.debtPaid) sim.player.chars.kai.debt = Math.max(0, sim.player.chars.kai.debt - run.def.debtPaid);
    sim.emit({ type: 'money', delta: run.def.reward, reason: 'mission' });
    this.completed.add(run.def.id);
    this.stats.completes++;
    sim.emit({ type: 'missionComplete', id: run.def.id, reward: run.def.reward });
    this.active = null;
  }

  /** Objective for the UI receipt. */
  objective(): { id: string; titleKey: string; key: string; vars?: Record<string, string | number>; target: [number, number] | null; timerS?: number; payout: number; failReason?: string; stepIndex: number; steps: { key: string; vars?: Record<string, string | number> }[] } | null {
    const run = this.active; if (!run) return null;
    const s = run.def.steps[run.step]; const c = this.ctx();
    return {
      id: run.def.id, titleKey: run.def.titleKey, key: s.objKey, vars: s.vars?.(c), target: s.target ? s.target(c) : null,
      timerS: isNaN(run.deadline) ? undefined : Math.max(0, run.deadline), payout: run.def.reward,
      failReason: run.failT > 0 ? run.failReason : undefined, stepIndex: run.step,
      // every line of the receipt gets its variables (future steps preview their street / shop when already known)
      steps: run.def.steps.map((x) => ({ key: x.objKey, vars: stepVars(x, c) })),
    };
  }

  serialize(): unknown { return { completed: [...this.completed].sort(), progress: Math.round((this.completed.size / this.defs.length) * 100) / 100 }; }
  load(d: unknown): void { const o = d as { completed?: string[] }; this.completed = new Set(o.completed ?? []); this.active = null; }
}

function stepVars(st: { vars?: (c: MissionCtx) => Record<string, string | number> }, c: MissionCtx): Record<string, string | number> | undefined {
  if (!st.vars) return undefined;
  try { return st.vars(c); } catch { return undefined; } // data for a later step may not exist yet
}
