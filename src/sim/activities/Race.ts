// Street races (M1-ACT-004/005): checkpoint courses that run through alleys, three AI scooter racers following the
// racing line (scripted traffic agents, kinematic), positions and finish times. Started by stopping in a race marker
// with a vehicle (or the phone/startActivity hook).
import type { Sim, SimSystem } from '../Sim';
import type { InputFrame } from '../input';
import type { Agent } from '../traffic/Traffic';
import type { Vec2 } from '../world/types';
import { Gps } from '../nav/Gps';
import { DT, wrapAngle, clamp } from '../../core/math';

export interface RaceTrackDef { id: string; titleKey: string; start: string; via: 'alleys'; finish: string }
export const RACE_TRACKS: RaceTrackDef[] = [
  { id: 'ximenAlleys', titleKey: 'race.ximenAlleys', start: 'wuchang', via: 'alleys', finish: 'kunming' },
  { id: 'wanhuaNight', titleKey: 'race.wanhuaNight', start: 'arcade_kangding', via: 'alleys', finish: 'redbrick' },
];

interface Racer { agent: Agent; s: number; vmax: number; lat: number; finishT: number }
export interface RaceRun {
  track: RaceTrackDef; line: Vec2[]; cum: number[]; length: number; checkpoints: number[]; // checkpoint arc positions
  next: number; t: number; countdown: number; racers: Racer[]; playerFinishT: number; alleyLen: number; offT: number;
}

export class RaceSystem implements SimSystem {
  readonly name = 'race';
  active: RaceRun | null = null;
  best: Record<string, number> = {};
  lastResult: { track: string; rank: number; time: number; aiFinished: number } | null = null;
  private gps: Gps | null = null;
  private lines = new Map<string, { line: Vec2[]; alleyLen: number }>();

  constructor(private sim: Sim) {}

  startPos(t: RaceTrackDef): [number, number] { const l = this.course(t).line[0]; return [l[0], l[1]]; }

  /** Racing line: start → two alleys near the start → finish, along the directed lane graph. Cached per track. */
  course(t: RaceTrackDef): { line: Vec2[]; alleyLen: number } {
    const hit = this.lines.get(t.id); if (hit) return hit;
    const sim = this.sim, net = sim.world.roads;
    if (!this.gps) this.gps = new Gps(net, sim.query);
    const P = (id: string) => sim.world.manifest.places.find((p) => p.id === id)!;
    const a = P(t.start), f = P(t.finish);
    // alleys with lanes between start and finish (within the corridor), ordered along the way
    const alleys = net.segments.filter((s) => s.cls === 'alley' && s.len > 35 && net.lanes.some((l) => l.seg === s.id));
    const mid = (s: (typeof alleys)[number]): Vec2 => s.pts[Math.floor(s.pts.length / 2)];
    const ax = (f.x - a.x), az = (f.z - a.z), L = Math.hypot(ax, az) || 1;
    const along = (p: Vec2) => ((p[0] - a.x) * ax + (p[1] - a.z) * az) / L;
    const off = (p: Vec2) => Math.abs((p[0] - a.x) * az - (p[1] - a.z) * ax) / L;
    const picks = alleys.filter((s) => { const m = mid(s); const t1 = along(m); return t1 > L * 0.15 && t1 < L * 0.85 && off(m) < 160; })
      .sort((s1, s2) => along(mid(s1)) - along(mid(s2)));
    const via = picks.length >= 2 ? [picks[Math.floor(picks.length * 0.25)], picks[Math.floor(picks.length * 0.7)]] : picks.slice(0, 1);
    const pts: Vec2[] = [];
    let cur: Vec2 = [a.x, a.z], h: number | null = null, alleyLen = 0;
    for (const target of [...via.map(mid), [f.x, f.z] as Vec2]) {
      const r = this.gps.route(cur[0], cur[1], h, target[0], target[1]);
      if (!r) continue;
      // drop the off-road first/last points (the place markers themselves): the racing line stays on lanes
      for (const p of r.pts.slice(1, -1)) if (!pts.length || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > 0.5) pts.push(p);
      for (const li of r.lanes) if (net.segments[net.lanes[li].seg].cls === 'alley') alleyLen += net.lanes[li].len;
      cur = target; const n = pts.length; h = n > 1 ? Math.atan2(pts[n - 1][0] - pts[n - 2][0], pts[n - 1][1] - pts[n - 2][1]) : null;
    }
    const out = { line: pts, alleyLen };
    this.lines.set(t.id, out);
    return out;
  }

  start(id: string): boolean {
    const sim = this.sim, t = RACE_TRACKS.find((x) => x.id === id);
    if (!t || this.active) return false;
    const { line, alleyLen } = this.course(t);
    if (line.length < 4) return false;
    const cum = [0]; for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
    const length = cum[cum.length - 1];
    const checkpoints: number[] = []; for (let s = 110; s < length - 40; s += 110) checkpoints.push(s); checkpoints.push(length);
    // grid: three AI scooters beside / behind the start
    const racers: Racer[] = [];
    this.active = { track: t, line, cum, length, checkpoints, next: 0, t: 0, countdown: 3, racers, playerFinishT: -1, alleyLen, offT: 0 };
    for (let i = 0; i < 3; i++) {
      // grid ahead of the player (who starts at the back); spawn each body right at its grid slot so a kinematic
      // body never sweeps through the player's scooter
      const s0 = 16 - i * 4, lat = (i - 1) * 0.9;
      const g = this.at(s0), gx = g.x + Math.cos(g.h) * lat, gz = g.z - Math.sin(g.h) * lat;
      const nl = sim.query.nearestLane(gx, gz, 40)!;
      const ag = sim.traffic.spawnOnLane(nl.lane.id, nl.s, 'scooter', true);
      racers.push({ agent: ag, s: s0, vmax: 14.2 + i * 0.55 + sim.rng.range(-0.3, 0.3), lat, finishT: -1 });
    }
    for (const r of racers) this.place(r);
    sim.emit({ type: 'activity', kind: 'race', state: 'start' });
    return true;
  }

  private at(s: number): { x: number; z: number; h: number } {
    const run = this.active!; const { line, cum } = run;
    s = clamp(s, 0, run.length);
    let i = 1; while (i < cum.length - 1 && cum[i] < s) i++;
    const a = line[i - 1], b = line[i], t = (s - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
    return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, h: Math.atan2(b[0] - a[0], b[1] - a[1]) };
  }

  private place(r: Racer): void {
    const p = this.at(r.s), ag = r.agent;
    ag.px = ag.x; ag.pz = ag.z; ag.ph = ag.h;
    ag.x = p.x + Math.cos(p.h) * r.lat; ag.z = p.z - Math.sin(p.h) * r.lat; ag.h = p.h;
    if (ag.body && !ag.dead) { ag.body.setNextKinematicTranslation({ x: ag.x, y: ag.spec.h / 2, z: ag.z }); ag.body.setNextKinematicRotation({ x: 0, y: Math.sin(ag.h / 2), z: 0, w: Math.cos(ag.h / 2) }); }
  }

  abort(): void { if (this.active) this.finish(true); }

  /** The race whose start marker the player is in (no race or mission running) — the HUD's prompt. */
  markerNear(sim: Sim): RaceTrackDef | null {
    if (this.active || sim.missions.active) return null;
    const pp = sim.player.pos;
    for (const t of RACE_TRACKS) { const [x, z] = this.startPos(t); if (Math.hypot(pp.x - x, pp.z - z) < 7) return t; }
    return null;
  }

  private prevInteract = false;

  step(sim: Sim, input: InputFrame): void {
    const press = input.interact && !this.prevInteract; this.prevInteract = input.interact;
    const run = this.active;
    if (!run) {
      // start: stop a vehicle inside a race marker, or press F there on the bike (not during a mission)
      const p = sim.player;
      if (p.mode !== 'vehicle' || !p.vehicle || sim.missions.active) return;
      if (!(press && Math.abs(p.vehicle.speed) < 4) && (Math.abs(p.vehicle.speed) > 1.5 || (sim.tick % 15) !== 0)) return;
      const t = this.markerNear(sim); if (t) this.start(t.id);
      return;
    }
    if (run.countdown > 0) { run.countdown -= DT; for (const r of run.racers) this.place(r); return; }
    run.t += DT;
    // AI racers: speed from the curvature of the racing line ahead, gap-keeping behind each other
    for (const r of run.racers) {
      if (r.finishT >= 0 || r.agent.dead) continue;
      const a = this.at(r.s + 6), b = this.at(r.s + 22);
      const turn = Math.abs(wrapAngle(b.h - a.h));
      let vt = turn > 1.0 ? 6.5 : turn > 0.6 ? 9 : turn > 0.3 ? 12 : r.vmax;
      for (const o of run.racers) if (o !== r && o.s > r.s && o.s - r.s < 4 && Math.abs(o.lat - r.lat) < 0.8) vt = Math.min(vt, o.agent.v);
      r.agent.v += clamp(vt - r.agent.v, -6 * DT, 3.2 * DT);
      r.s += r.agent.v * DT;
      if (r.s >= run.length) { r.s = run.length; r.finishT = run.t; }
      this.place(r);
    }
    // player progress through checkpoints
    const pp = sim.player.pos;
    const cp = this.at(run.checkpoints[run.next]);
    if (Math.hypot(pp.x - cp.x, pp.z - cp.z) < 10) {
      run.next++;
      sim.emit({ type: 'activity', kind: 'race', state: 'checkpoint', value: run.next });
      if (run.next >= run.checkpoints.length) { run.playerFinishT = run.t; this.finish(false); return; }
    }
    // leaving the course or the vehicle for too long ends the race
    if (sim.player.mode !== 'vehicle' || Math.hypot(pp.x - cp.x, pp.z - cp.z) > 220) run.offT += DT; else run.offT = 0;
    if (run.offT > 12) this.finish(true);
  }

  /** 1-based position: finished racers first, then by distance covered. */
  rank(): number {
    const run = this.active; if (!run) return 0;
    const pp = this.sim.player.pos;
    const cpS = run.checkpoints[Math.max(0, run.next - 1)] ?? 0;
    const nextS = run.checkpoints[run.next] ?? run.length;
    const nx = this.at(nextS);
    const ps = run.next >= run.checkpoints.length ? run.length + 1 : Math.max(cpS, nextS - Math.hypot(pp.x - nx.x, pp.z - nx.z));
    return 1 + run.racers.filter((r) => (r.finishT >= 0 ? r.finishT < (run.playerFinishT >= 0 ? run.playerFinishT : Infinity) : r.s > ps)).length;
  }

  private finish(aborted: boolean): void {
    const run = this.active!, sim = this.sim;
    const rank = aborted ? 0 : this.rank();
    const aiFinished = run.racers.filter((r) => r.finishT >= 0).length;
    for (const r of run.racers) sim.traffic.despawn(r.agent);
    if (!aborted) {
      const prize = [0, 1500, 800, 400, 0][rank] ?? 0;
      if (prize) { sim.player.chars[sim.player.active].money += prize; sim.emit({ type: 'money', delta: prize, reason: 'race' }); }
      if (!this.best[run.track.id] || run.playerFinishT < this.best[run.track.id]) this.best[run.track.id] = Math.round(run.playerFinishT * 100) / 100;
    }
    this.lastResult = { track: run.track.id, rank, time: run.playerFinishT, aiFinished };
    sim.emit({ type: 'activity', kind: 'race', state: aborted ? 'abort' : 'finish', value: rank });
    this.active = null;
  }

  /** For tests: let the AI run the whole course with the player absent; returns finish times. */
  aiFinishTimes(): number[] { return this.active ? this.active.racers.map((r) => r.finishT) : []; }

  serialize(): unknown { return { best: this.best }; }
  load(d: unknown): void { const o = d as { best?: Record<string, number> }; this.best = { ...(o.best ?? {}) }; this.active = null; }
}
