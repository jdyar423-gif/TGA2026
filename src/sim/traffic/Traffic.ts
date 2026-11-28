// Lane-graph traffic: IDM car-following, signals, junction occupancy, scooter swarms that filter between cars
// into the 機車停等區 and launch first on green, and 兩段式左轉 via the 待轉區. Agents are kinematic Rapier bodies.
import { buildBusRoutes, type BusRoute } from './BusRoutes';
import type { Sim, SimSystem } from '../Sim';
import type { InputFrame } from '../input';
import type { Lane, LaneConnection, RoadNetwork, WaitBox } from '../world/types';
import { LanePaths, PathGeom } from './LanePaths';
import { GREEN, YELLOW } from './Signals';
import { RAPIER, IG_TRAFFIC, groups, G_TRAFFIC, G_STATIC, G_VEHICLE, G_CHAR } from '../physics/Physics';
import { DT, clamp, quatFromHeading } from '../../core/math';
import type { Ped } from '../peds/PedSystem';

export type AgentKind = 'car' | 'taxi' | 'scooter' | 'bus' | 'police' | 'policeScooter' | 'garbageTruck';

interface KindSpec { len: number; halfW: number; a: number; b: number; T: number; s0: number; vFactor: number; vMax: number; h: number }
export const AGENT_SPECS: Record<AgentKind, KindSpec> = {
  car: { len: 4.4, halfW: 0.86, a: 1.6, b: 2.4, T: 1.25, s0: 2.0, vFactor: 1.0, vMax: 16, h: 1.5 },
  taxi: { len: 4.5, halfW: 0.87, a: 1.8, b: 2.6, T: 1.1, s0: 1.8, vFactor: 1.08, vMax: 17, h: 1.55 },
  scooter: { len: 1.9, halfW: 0.36, a: 2.6, b: 3.2, T: 0.85, s0: 0.9, vFactor: 1.12, vMax: 15.5, h: 1.6 },
  bus: { len: 11.5, halfW: 1.25, a: 0.9, b: 1.8, T: 1.6, s0: 3.0, vFactor: 0.85, vMax: 12.5, h: 3.2 },
  police: { len: 4.6, halfW: 0.9, a: 2.2, b: 3.0, T: 1.0, s0: 2.0, vFactor: 1.1, vMax: 19, h: 1.6 },
  policeScooter: { len: 2.0, halfW: 0.38, a: 2.8, b: 3.4, T: 0.8, s0: 1.0, vFactor: 1.15, vMax: 18, h: 1.6 },
  garbageTruck: { len: 8.5, halfW: 1.15, a: 0.8, b: 1.8, T: 1.8, s0: 3.0, vFactor: 0.6, vMax: 8, h: 3.0 },
};

export interface Agent {
  id: number; kind: AgentKind; spec: KindSpec;
  onConn: boolean; elem: number; s: number;
  nextConn: number;
  v: number; v0: number;
  lat: number; latT: number;
  x: number; z: number; h: number; px: number; pz: number; ph: number;
  state: 'drive' | 'hit';
  waitT: number; reaction: number; honkT: number; bumpTick: number;
  /** temporary lateral target while swinging around a pedestrian in the lane (passT > 0) */
  passLat: number; passT: number;
  /** city bus on a route (index into busRoutes, -1 = none): lane index ri on it, last served stop, dwell time */
  route: number; ri: number; served: number; dwell: number;
  two: { box: WaitBox; phase: 'toBox' | 'wait' | 'go'; path: PathGeom; s: number; outLane: number } | null;
  boxSlot: number;          // scooter slot index in a stop box (-1 none)
  body: RAPIER.RigidBody | null;
  color: number; braking: boolean; hitT: number;
  scripted: boolean;        // controlled by another system (police, missions)
  greenSeen: boolean;       // reaction delay already applied for this green
  dead: boolean;
  lastConn: number;         // connection we just left (agent still physically in the junction box)
  ghostT: number;           // deadlock breaker: ignore other agents for a moment
  committed: number;        // lane id where we committed to cross on yellow (-1 none)
  swarmT: number;           // green-light launch wave: tighter, faster following
}

const tmp = { x: 0, z: 0, h: 0 };

export class TrafficSystem implements SimSystem {
  readonly name = 'traffic';
  readonly agents: Agent[] = [];
  readonly paths: LanePaths;
  private net: RoadNetwork;
  private nextId = 100000;
  private laneOcc: Agent[][];
  private stopS: Float32Array;        // car stop position on each lane (s), -1 none
  private boxS: Float32Array;         // scooter stop position (front of 停等區) on each lane, -1 none
  private yieldS: Float32Array;       // unsignalised: hold position
  private laneRank: Uint8Array;
  private approachRank = new Map<number, number>(); // node -> max rank approach
  private junction = new Map<number, Agent[]>();    // node -> agents on connections there
  private twoBoxes = new Map<string, WaitBox>();    // `${seg}:${node}`
  private grid = new Map<number, Agent[]>();        // 6 m spatial hash for proximity sensing
  private pedGrid = new Map<number, Ped[]>();       // 8 m buckets of pedestrians (rebuilt every step)
  private boxCount = new Map<number, number>();     // lane -> scooters assigned to its box
  /** city bus loops through the real stops (built on first use) */
  private routesCache: BusRoute[] | null = null;
  get busRoutes(): BusRoute[] { return (this.routesCache ??= buildBusRoutes(this.sim)); }
  /** agents at time-of-day density 1.0 (the rush-hour peaks reach ~1.15×) */
  base = 230;
  /** hard limit on simultaneous agents, whatever the density or settings scale */
  cap = 260;
  spawnRadius = 330;
  densityScale = 1;
  private spawnAcc = 0;
  stats = { spawned: 0, despawned: 0, overlaps: 0, redRuns: 0 };
  onRedRun: ((a: Agent, info: Record<string, number>) => void) | null = null;

  constructor(private sim: Sim) {
    this.net = sim.world.roads;
    this.paths = new LanePaths(this.net);
    const n = this.net.lanes.length;
    this.laneOcc = Array.from({ length: n }, () => []);
    this.stopS = new Float32Array(n).fill(-1);
    this.boxS = new Float32Array(n).fill(-1);
    this.yieldS = new Float32Array(n).fill(-1);
    this.laneRank = new Uint8Array(n);
    const rank: Record<string, number> = { trunk: 6, primary: 5, secondary: 4, tertiary: 3, residential: 2, service: 1, alley: 1, pedestrian: 0 };
    for (const l of this.net.lanes) {
      const seg = this.net.segments[l.seg];
      const node = this.net.nodes[l.to];
      this.laneRank[l.id] = rank[seg.cls] ?? 1;
      const L = this.paths.lane[l.id].len;
      const fromNode = this.net.nodes[l.from];
      // internal links inside a signalised cluster (dual carriageways): no stop line, traffic that entered on green clears
      const internal = node.signal >= 0 && fromNode.signal >= 0 && L < node.r + fromNode.r + 14;
      if (node.signal >= 0 && !internal) {
        this.boxS[l.id] = Math.max(0.5, L - (node.r + 4.9));
        this.stopS[l.id] = Math.max(0.5, L - (node.r + 4.9 + (seg.scooterBox ? 4.2 : 0)));
        if (this.stopS[l.id] < 6) { this.stopS[l.id] = -1; this.boxS[l.id] = -1; }
      } else if (node.degree >= 3 && !internal) this.yieldS[l.id] = Math.max(0.5, L - (node.r + 1.5));
      this.approachRank.set(l.to, Math.max(this.approachRank.get(l.to) ?? 0, this.laneRank[l.id]));
    }
    for (const w of this.net.waitBoxes) if (w.kind === 'twoStage') this.twoBoxes.set(`${w.seg}:${w.node}`, w);
  }

  // ------------------------------------------------------------------ helpers
  private lane(id: number): Lane { return this.net.lanes[id]; }
  private conn(id: number): LaneConnection { return this.net.connections[id]; }
  private elemLen(a: Agent): number { return a.two ? a.two.path.len : a.onConn ? this.paths.conn[a.elem].len : this.paths.lane[a.elem].len; }

  private chooseNext(laneId: number, kind: AgentKind, a?: Agent): number {
    const outs = this.lane(laneId).out;
    if (!outs.length) return -1;
    // a bus on its route takes the connection to the route's next lane
    if (a && a.route >= 0) {
      const r = this.busRoutes[a.route], n = r.lanes.length;
      let ri = r.lanes[a.ri] === laneId ? a.ri : r.lanes.indexOf(laneId);
      if (ri >= 0) {
        a.ri = ri; ri = (ri + 1) % n;
        const c = outs.find((ci) => this.conn(ci).to === r.lanes[ri]);
        if (c !== undefined) return c;
      }
      a.route = -1; // lost the route (should not happen on a validated loop): carry on as ordinary traffic
    }
    const rng = this.sim.rng;
    const twoWheel = kind === 'scooter' || kind === 'policeScooter';
    const w = outs.map((c) => {
      const cn = this.conn(c), t = cn.turn; const big = kind === 'bus' || kind === 'garbageTruck';
      // lanes under 3 m have 車阻 posts at the mouth: only two-wheelers go in
      const seg = this.net.segments[this.lane(cn.to).seg];
      if (!twoWheel && seg.cls === 'alley' && seg.width < 3) return 0;
      return t === 'S' ? 6 : t === 'R' ? (big ? 1 : 2.2) : t === 'L' ? (big ? 0.6 : 1.6) : 0.05;
    });
    if (w.every((x) => x === 0)) return -1;
    return rng.weighted(outs, w);
  }

  densityAt(hours: number): number {
    const g = (c: number, w: number, a: number) => { let d = Math.abs(hours - c); d = Math.min(d, 24 - d); return a * Math.exp(-(d * d) / (2 * w * w)); };
    return clamp(0.12 + g(8.2, 1.1, 0.95) + g(18.2, 1.4, 0.9) + g(13, 3.5, 0.45) + g(21, 1.6, 0.25), 0.1, 1.15);
  }

  // ------------------------------------------------------------------ spawning
  spawnOnLane(laneId: number, s: number, kind: AgentKind, scripted = false): Agent {
    const spec = AGENT_SPECS[kind];
    const lane = this.lane(laneId);
    const rng = this.sim.rng;
    const a: Agent = {
      id: this.nextId++, kind, spec, onConn: false, elem: laneId, s, nextConn: -1, v: lane.speed * 0.7, v0: Math.min(spec.vMax, lane.speed * spec.vFactor * rng.range(0.88, 1.12)),
      lat: 0, latT: 0, x: 0, z: 0, h: 0, px: 0, pz: 0, ph: 0, state: 'drive' as const, waitT: 0, reaction: 0, honkT: rng.range(2, 6), bumpTick: -1e9, passLat: 0, passT: 0, route: -1, ri: 0, served: -1, dwell: 0, two: null, boxSlot: -1, body: null,
      color: rng.int(0, 15), braking: false, hitT: 0, scripted, greenSeen: false, dead: false, lastConn: -1, ghostT: 0, committed: -1, swarmT: 0,
    };
    if (kind === 'scooter' || kind === 'policeScooter') { a.lat = a.latT = lane.width * 0.5 - 0.55 + rng.range(-0.35, 0.2); }
    a.nextConn = this.chooseNext(laneId, kind);
    if (this.stopS[laneId] >= 0 && this.stopS[laneId] - s < 60 && this.stopS[laneId] - s > -2) a.v = Math.min(a.v, 1.5);
    this.place(a);
    a.px = a.x; a.pz = a.z; a.ph = a.h;
    const pp = this.sim.player.pos;
    if (scripted || Math.hypot(a.x - pp.x, a.z - pp.z) < BODY_IN) this.ensureBody(a);
    this.agents.push(a);
    this.stats.spawned++;
    return a;
  }

  private pickKind(): AgentKind {
    const h = this.sim.clock.state.hours;
    const rush = (h > 7 && h < 9.5) || (h > 17 && h < 19.5);
    return this.sim.rng.weighted<AgentKind>(['scooter', 'car', 'taxi', 'bus'], [rush ? 66 : 54, rush ? 24 : 33, rush ? 4 : 5.5, 2.2]);
  }

  private trySpawn(px: number, pz: number, ph: number, minD = 70, pool?: Lane[]): void {
    const rng = this.sim.rng;
    for (let tries = 0; tries < 6; tries++) {
      const lane = pool ? pool[rng.int(0, pool.length - 1)] : this.net.lanes[rng.int(0, this.net.lanes.length - 1)];
      const seg = this.net.segments[lane.seg];
      if (seg.cls === 'service' || seg.cls === 'pedestrian') continue;
      const geom = this.paths.lane[lane.id];
      if (geom.len < 12) continue;
      const s = rng.range(2, geom.len - 4);
      // never spawn in the approach to a stop line / scooter box (no room to stop) or inside a junction box
      const lines = [this.stopS[lane.id], this.boxS[lane.id], this.yieldS[lane.id]].filter((v) => v >= 0);
      // (prewarm fills queues too: a car waiting at a light is where it would be — spawnOnLane starts it slow there)
      if (lines.some((ln) => s > ln - (pool ? 12 : 35) && s < ln + 6)) continue;
      if (s < this.net.nodes[lane.from].r + 3) continue;
      geom.sample(s, tmp);
      const d = Math.hypot(tmp.x - px, tmp.z - pz);
      if (d < minD || d > this.spawnRadius) continue;
      // not in plain view right ahead of the player
      const ang = Math.atan2(tmp.x - px, tmp.z - pz);
      let da = Math.abs(ang - ph) % (Math.PI * 2); if (da > Math.PI) da = Math.PI * 2 - da;
      if (ph < 50 && d < 140 && da < 0.6) continue;
      if (seg.cls === 'alley' && rng.chance(0.7)) continue;
      // keep clear of existing agents on that lane
      if (this.laneOcc[lane.id].some((o) => Math.abs((o.onConn ? -1 : o.s) - s) < 9)) continue;
      let kind = this.pickKind();
      if (seg.cls === 'alley' || seg.width < 5) kind = 'scooter';
      // buses run on their routes: a bus only spawns on a lane of one of the loops
      if (kind === 'bus') {
        const routes = this.busRoutes.filter((r) => r.lanes.includes(lane.id));
        if (!routes.length) kind = 'car';
        else {
          const r = routes[rng.int(0, routes.length - 1)];
          const na = this.spawnOnLane(lane.id, s, 'bus');
          na.route = r.id; na.ri = r.lanes.indexOf(lane.id); na.nextConn = this.chooseNext(lane.id, 'bus', na);
          this.laneOcc[lane.id].push(na);
          return;
        }
      }
      const na = this.spawnOnLane(lane.id, s, kind);
      this.laneOcc[lane.id].push(na);
      return;
    }
  }

  /** Population target for the current hour, never above the hard cap. */
  target(): number { return Math.min(this.cap, Math.round(this.base * this.densityAt(this.sim.clock.state.hours) * this.densityScale)); }

  /** Fill the neighbourhood to the time-of-day target at once (start, teleports, bookmarks). */
  prewarm(): void {
    const pp = this.sim.player.pos;
    const target = this.target();
    // after a teleport / bookmark the head-count is still spent on the old neighbourhood: retire those first, then
    // fill around the player (playtest M1 m-12: 157 cars in 西門町, 17 after a jump; the 08:00 rush bookmark was empty)
    for (const a of this.agents) if (!a.scripted && Math.hypot(a.x - pp.x, a.z - pp.z) > this.spawnRadius + 60) this.despawn(a);
    { let w = 0; for (let i = 0; i < this.agents.length; i++) if (!this.agents[i].dead) this.agents[w++] = this.agents[i]; this.agents.length = w; }
    // sample the lanes around the player (not the whole map) so the neighbourhood actually fills
    const pool = [...new Set(this.sim.query.lanesNear(pp.x, pp.z, this.spawnRadius).map((c) => c.lane))];
    if (pool.length) for (let k = 0; k < target * 4 && this.agents.length < target; k++) this.trySpawn(pp.x, pp.z, 99, 12, pool);
  }

  /** Stop-line positions (s along lane) for tests/UI: cars, scooter box front. -1 = none. */
  stopLine(lane: number): number { return this.stopS[lane]; }
  boxLine(lane: number): number { return this.boxS[lane]; }

  despawn(a: Agent): void {
    if (a.dead) return;
    a.dead = true;
    if (a.body) this.sim.phys.world.removeRigidBody(a.body);
    a.body = null;
    if (a.boxSlot >= 0 && !a.onConn) this.boxCount.set(a.elem, Math.max(0, (this.boxCount.get(a.elem) ?? 1) - 1));
    this.stats.despawned++;
  }

  // ------------------------------------------------------------------ placement
  private place(a: Agent): void {
    if (a.two) { a.two.path.sample(a.two.s, tmp); }
    else if (a.onConn) this.paths.conn[a.elem].sample(a.s, tmp);
    else this.paths.lane[a.elem].sample(a.s, tmp);
    const rx = -Math.cos(tmp.h), rz = Math.sin(tmp.h); // right of travel: (-cos h, sin h)
    a.x = tmp.x + rx * a.lat; a.z = tmp.z + rz * a.lat; a.h = tmp.h;
  }

  // ------------------------------------------------------------------ main step
  step(sim: Sim, _input: InputFrame): void {
    void _input;
    const pp = sim.player.pos;
    const ph = sim.player.mode === 'vehicle' && sim.player.vehicle ? sim.player.vehicle.heading() : sim.player.heading;
    // population control
    this.spawnAcc += DT;
    if (this.spawnAcc > 0.2) {
      this.spawnAcc = 0;
      const target = this.target();
      for (let i = this.agents.length - 1; i >= 0; i--) {
        const a = this.agents[i];
        if (a.scripted) continue;
        if (Math.hypot(a.x - pp.x, a.z - pp.z) > this.spawnRadius + 60) this.despawn(a);
      }
      { let w2 = 0; for (let i = 0; i < this.agents.length; i++) if (!this.agents[i].dead) this.agents[w2++] = this.agents[i]; this.agents.length = w2; }
      for (let k = 0; k < 10 && this.agents.length < target; k++) this.trySpawn(pp.x, pp.z, ph);
    }
    // occupancy
    for (const l of this.laneOcc) l.length = 0;
    this.junction.clear();
    for (const a of this.agents) {
      // scripted agents (police) are seen via the proximity grid only; the garbage truck follows lanes, so followers
      // also see it as their IDM leader (it keeps elem/s/onConn current)
      if (a.two || a.state === 'hit' || (a.scripted && a.kind !== 'garbageTruck')) continue;
      if (a.onConn) {
        const c = this.conn(a.elem);
        this.laneOcc[c.to].push(a);
        const j = this.junction.get(c.node); if (j) j.push(a); else this.junction.set(c.node, [a]);
        if (a.s < 8) this.laneOcc[c.from].push(a);
      } else {
        this.laneOcc[a.elem].push(a);
        if (a.lastConn >= 0) {
          const lc = this.conn(a.lastConn);
          // still in the box until the tail is out (a bus or the 8.5 m garbage truck clears it half a length later)
          if (a.s < this.net.nodes[lc.node].r + 3 + (a.spec.len > 6 ? a.spec.len / 2 : 0)) { const j = this.junction.get(lc.node); if (j) j.push(a); else this.junction.set(lc.node, [a]); }
          else a.lastConn = -1;
        }
      }
    }
    this.grid.clear();
    for (const a of this.agents) { if (a.dead) continue; const k = gkey(a.x, a.z); const l = this.grid.get(k); if (l) l.push(a); else this.grid.set(k, [a]); }
    // pedestrians in 8 m buckets (each agent only looks at the few around it)
    this.pedGrid.clear();
    for (const p of sim.peds.peds) { const k = pkey(Math.floor(p.x / 8), Math.floor(p.z / 8)); const l = this.pedGrid.get(k); if (l) l.push(p); else this.pedGrid.set(k, [p]); }
    const pv = sim.player.mode === 'vehicle' ? sim.player.vehicle : null;
    for (const a of this.agents) {
      a.px = a.x; a.pz = a.z; a.ph = a.h;
      if (a.scripted || a.dead) continue;
      if (a.state === 'hit') { this.stepHit(a); continue; }
      if (a.two) { this.stepTwoStage(a); continue; }
      // deadlock breaker: stuck for long without a red light ahead -> despawn off-screen, or ghost through near the player
      if (a.waitT > 14 && !this.redAhead(a, sim)) {
        if (Math.hypot(a.x - pp.x, a.z - pp.z) > 45) { this.despawn(a); continue; }
      }
      if (a.ghostT > 0) a.ghostT -= DT;
      const acc = this.accel(a, sim, pv);
      a.braking = acc < -0.8;
      a.v = Math.max(0, a.v + acc * DT);
      if (a.reaction > 0) { a.reaction -= DT; a.v = Math.min(a.v, 0.3); }
      const prevS = a.s;
      a.s += a.v * DT;
      // red-light audit at the stop line (entering on yellow is legal)
      if (!a.onConn && a.nextConn >= 0) {
        const line = (a.kind === 'scooter' && this.boxS[a.elem] >= 0) ? this.boxS[a.elem] : this.stopS[a.elem];
        if (line >= 0 && prevS < line && a.s >= line) {
          const nd = this.net.nodes[this.lane(a.elem).to];
          const st = this.sim.signals.get(nd.signal, this.conn(a.nextConn).group);
          if (st !== GREEN && st !== YELLOW && a.committed !== a.elem) { this.stats.redRuns++; this.onRedRun?.(a, { line, prevS, s: a.s, v: a.v, signal: nd.signal, group: this.conn(a.nextConn).group, box: a.boxSlot, spawnedAgo: 0 }); }
        }
      }
      a.waitT = a.v < 0.3 ? a.waitT + DT : 0;
      // scooters keep to the lane centre inside / just after junctions (edge riding only on straight stretches)
      let latGoal = a.latT;
      if (a.kind === 'scooter' && (a.onConn || a.s < this.net.nodes[this.lane(a.elem).from].r + 8 || (a.boxSlot < 0 && this.paths.lane[a.elem].len - a.s < 10 && !this.redAhead(a, sim)))) latGoal = clamp(a.latT, -0.35, 0.35);
      if (a.passT > 0) { a.passT -= DT; latGoal = a.passLat; }
      a.lat += clamp(latGoal - a.lat, -1.6 * DT, 1.6 * DT);
      // element transitions
      let guard = 0;
      while (a.s > this.elemLen(a) && guard++ < 3) {
        const L = this.elemLen(a);
        if (!a.onConn) {
          if (a.boxSlot >= 0) { this.boxCount.set(a.elem, Math.max(0, (this.boxCount.get(a.elem) ?? 1) - 1)); a.boxSlot = -1; }
          if (a.nextConn < 0) { this.despawn(a); break; }
          // two-stage left turn for scooters
          const c = this.conn(a.nextConn);
          const seg = this.lane(a.elem).seg;
          const box = (a.kind === 'scooter') && c.turn === 'L' ? this.twoBoxes.get(`${seg}:${c.node}`) : undefined;
          if (box) { this.beginTwoStage(a, box, c); break; }
          a.onConn = true; a.elem = a.nextConn; a.s -= L;
        } else {
          const c = this.conn(a.elem);
          a.lastConn = c.id;
          a.onConn = false; a.elem = c.to; a.s -= L;
          a.nextConn = this.chooseNext(a.elem, a.kind, a);
          if (a.kind === 'scooter') a.latT = this.lane(a.elem).width * 0.5 - 0.55 + this.sim.rng.range(-0.3, 0.2);
        }
      }
      if (a.dead || a.two) continue;
      this.place(a);
    }
    // remove despawned agents, then kinematic bodies follow
    let w = 0;
    for (let i = 0; i < this.agents.length; i++) if (!this.agents[i].dead) this.agents[w++] = this.agents[i];
    this.agents.length = w;
    // physics proxies only around the player (the only thing that can touch them): far agents are pure kinematics
    const cp = sim.player.pos;
    for (const a of this.agents) {
      if (a.state === 'hit') continue;
      const d2 = (a.x - cp.x) ** 2 + (a.z - cp.z) ** 2;
      if (!a.body) { if (d2 < BODY_IN * BODY_IN) this.ensureBody(a); else continue; }
      else if (!a.scripted && d2 > BODY_OUT * BODY_OUT) { this.dropBody(a); continue; }
      a.body!.setNextKinematicTranslation({ x: a.x, y: a.spec.h / 2, z: a.z });
      a.body!.setNextKinematicRotation(quatFromHeading(a.h));
    }
  }

  private ensureBody(a: Agent): void {
    if (a.body) return;
    const W = this.sim.phys.world, spec = a.spec;
    a.body = W.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(a.x, spec.h / 2, a.z).setRotation(quatFromHeading(a.h)));
    W.createCollider(RAPIER.ColliderDesc.cuboid(spec.halfW, spec.h / 2, spec.len / 2).setCollisionGroups(IG_TRAFFIC)
      .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(2000), a.body);
  }

  private dropBody(a: Agent): void {
    if (!a.body) return;
    this.sim.phys.world.removeRigidBody(a.body);
    a.body = null;
  }

  /** IDM acceleration with leaders: agents, signal stop lines, yields, the player, pedestrians. */
  private accel(a: Agent, sim: Sim, pv: { position(): { x: number; z: number }; speed: number } | null): number {
    const sp = a.spec;
    const scoot = a.kind === 'scooter' || a.kind === 'policeScooter';
    let gap = 1e9, dv = 0;
    const L = this.elemLen(a);
    const consider = (g: number, vOther: number) => { if (g < gap) { gap = g; dv = a.v - vOther; } };
    const latOverlap = (o: Agent) => Math.abs(o.lat - a.lat) < sp.halfW + o.spec.halfW + 0.12;
    // agents ahead on the same lane (or the lane we are merging into)
    const laneId = a.onConn ? this.conn(a.elem).to : a.elem;
    const myS = a.onConn ? a.s - L : a.s;
    for (const o of this.laneOcc[laneId]) {
      if (o === a || a.ghostT > 0) continue;
      const os = o.onConn ? (this.conn(o.elem).to === laneId ? o.s - this.paths.conn[o.elem].len : this.paths.lane[laneId].len + o.s) : o.s;
      if (os <= myS) continue;
      if (scoot && !(o.kind === 'scooter' || o.kind === 'policeScooter') ? !latOverlap(o) : !latOverlap(o) && Math.abs(o.lat - a.lat) > 1.4) continue;
      consider(os - myS - (o.spec.len + sp.len) / 2, o.v);
    }
    if (!a.onConn) {
      // look into the next lane through the chosen connection
      if (a.nextConn >= 0 && L - a.s < 60) {
        const c = this.conn(a.nextConn);
        const cl = this.paths.conn[c.id].len;
        for (const o of this.laneOcc[c.to]) {
          const os = o.onConn ? (o.elem === c.id ? o.s - cl : -999) : o.s;
          if (os < -cl - 1) continue;
          if (!latOverlap(o) && scoot) continue;
          consider(L - a.s + cl + os - (o.spec.len + sp.len) / 2, o.v);
        }
      }
      // signal / box / yield stops
      const stop = this.stopPosition(a, sim);
      if (stop !== null) consider(stop - a.s - sp.len / 2, 0);
      // a city bus pulls up with its front door at the stop and dwells there
      if (a.route >= 0) {
        const r = this.busRoutes[a.route];
        for (let k = 0; k < r.stops.length; k++) {
          const st = r.stops[k];
          if (st.lane !== a.elem || a.served === k) continue;
          const front = st.s + 2 - (a.s + sp.len / 2);
          // the IDM keeps s0 to a leader: put the virtual leader s0 beyond the stop so the door ends up at the post
          if (front > -1.5) consider(Math.max(0, front + sp.s0 - 0.4), 0);
          if (front < 1.5 && front > -1.5 && a.v < 0.4) { a.dwell += DT; if (a.dwell > 7) { a.served = k; a.dwell = 0; } }
        }
      }
    }
    // proximity sensor: anything physically ahead in our corridor (catches cross-lane conflicts in junctions)
    const fx = Math.sin(a.h), fz = Math.cos(a.h);
    {
      const look = 7 + a.v * 0.9;
      const gx = Math.floor(a.x / 6), gz = Math.floor(a.z / 6);
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        const l = this.grid.get((gx + dx + 2000) * 5000 + (gz + dz + 2000));
        if (!l) continue;
        for (const o of l) {
          if (o === a || o.state === 'hit' && false) continue;
          const rx = o.x - a.x, rz = o.z - a.z;
          const ahead = rx * fx + rz * fz;
          if (ahead <= 0.2 || ahead > look) continue;
          const side = Math.abs(rx * fz - rz * fx);
          if (side > sp.halfW + o.spec.halfW + 0.25) continue;
          // only things moving roughly our way or crossing in front (not oncoming traffic in its own lane)
          const ofx = Math.sin(o.h), ofz = Math.cos(o.h);
          const along = o.v * (ofx * fx + ofz * fz);
          consider(ahead - (sp.len + o.spec.len) / 2 - 0.4, Math.max(0, along));
        }
      }
    }
    // the player (vehicle or on foot) ahead in our corridor
    const ppos = pv ? pv.position() : sim.player.pos;
    {
      const dx = ppos.x - a.x, dz = ppos.z - a.z;
      const ahead = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
      if (ahead > 0 && ahead < 30 && side < sp.halfW + (pv ? 0.9 : 0.6)) {
        consider(ahead - sp.len / 2 - (pv ? 1.2 : 0.6), pv ? Math.max(0, pv.speed) : 0);
        // stuck behind the player (directly or behind the queue the player holds up) and not just waiting for a red: honk
        if (a.v < 0.5 && ahead < 20 && !this.redAhead(a, sim)) { a.honkT -= DT; if (a.honkT <= 0) { a.honkT = this.sim.rng.range(3, 7); sim.emit({ type: 'horn', source: 'ai', x: a.x, z: a.z, vehicleId: a.id }); } }
      }
    }
    // parked / abandoned player vehicles (a car left in the lane must block traffic, not be driven through)
    for (const v of sim.vehicles.values()) {
      if (v === pv) continue;
      const vp = v.position();
      const dx = vp.x - a.x, dz = vp.z - a.z;
      if (Math.abs(dx) > 30 || Math.abs(dz) > 30) continue;
      const ahead = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
      if (ahead > 0 && ahead < 30 && side < sp.halfW + v.def.half[0] + 0.2) consider(ahead - sp.len / 2 - v.def.half[2] - 0.6, Math.max(0, v.speed));
    }
    // pedestrians stepping into the lane
    for (let gx = Math.floor((a.x - 10) / 8); gx <= Math.floor((a.x + 10) / 8); gx++) for (let gz = Math.floor((a.z - 10) / 8); gz <= Math.floor((a.z + 10) / 8); gz++) {
      const l = this.pedGrid.get(pkey(gx, gz)); if (!l) continue;
      for (const p of l) {
        const dx = p.x - a.x, dz = p.z - a.z;
        const ahead = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
        if (ahead > 0 && ahead < 10 && side < sp.halfW + 0.4) {
          // someone walking in the lane (old streets without sidewalks): swing around them when the lane leaves room,
          // like a Taipei rider would, instead of crawling behind at walking pace. Until we are clear of them they stay
          // our leader (we slow while moving over).
          if (!a.onConn && ahead > sp.len / 2 + 1.2) {
            const lw = this.lane(a.elem).width, edge = lw / 2 - sp.halfW - 0.15;
            const pedLat = a.lat - (dx * fz - dz * fx); // pedestrian offset from the lane centre (right of travel = +)
            const need = sp.halfW + 0.75;
            const cand = [pedLat - need, pedLat + need].filter((q) => Math.abs(q) <= edge).sort((q, r) => Math.abs(q - a.lat) - Math.abs(r - a.lat));
            if (cand.length) { a.passLat = cand[0]; a.passT = 1.2; }
          }
          consider(ahead - sp.len / 2 - 0.8, 0);
        } else if (ahead > 0 && ahead < 8 && side < sp.halfW + 1.1 && a.v > 5) consider(ahead + 4, 3); // ease off passing close
      }
    }
    // IDM
    const v = a.v, v0 = a.v0 * (sim.clock.weather.rain > 0.5 ? 0.85 : 1);
    // launch wave: scooters leaving the 停等區 follow tighter and accelerate harder for a few seconds
    const swarm = a.swarmT > 0;
    if (swarm) a.swarmT -= DT;
    const T = swarm ? 0.35 : sp.T, s0 = swarm ? 0.45 : sp.s0, A = swarm ? 3.6 : sp.a;
    const sStar = s0 + Math.max(0, v * T + (v * dv) / (2 * Math.sqrt(A * sp.b)));
    const free = 1 - Math.pow(v / Math.max(0.1, v0), 4);
    const inter = gap < 1e8 ? Math.pow(sStar / Math.max(0.1, gap), 2) : 0;
    return clamp(A * (free - inter), -9, A);
  }

  /** Where the agent must stop on its lane, or null to proceed. Handles red/yellow, scooter boxes and yields. */
  private stopPosition(a: Agent, sim: Sim): number | null {
    const lane = this.lane(a.elem);
    const node = this.net.nodes[lane.to];
    const scoot = a.kind === 'scooter';
    if (node.signal >= 0 && this.stopS[a.elem] >= 0) {
      const c = a.nextConn >= 0 ? this.conn(a.nextConn) : null;
      const group = c ? c.group : 0;
      const light = sim.signals.get(node.signal, group);
      const stopAt = scoot && this.boxS[a.elem] >= 0 ? this.boxS[a.elem] : this.stopS[a.elem];
      const dist = stopAt - a.s;
      if (light === GREEN) {
        // launch: scooters in the box react fast, cars behind slower (機車潮先走)
        if (!a.greenSeen && a.v < 0.6 && dist < 14) { a.reaction = scoot ? this.sim.rng.range(0.1, 0.3) : this.sim.rng.range(0.6, 1.1); if (scoot) a.swarmT = 3.5; }
        a.greenSeen = true;
        if (a.boxSlot >= 0) { this.boxCount.set(a.elem, Math.max(0, (this.boxCount.get(a.elem) ?? 1) - 1)); a.boxSlot = -1; }
        return this.junctionBlocked(a, node.id) ? stopAt : null;
      }
      a.greenSeen = false;
      if (dist < -1 || a.committed === a.elem) return null; // past the line / committed on yellow
      if (light === YELLOW) {
        // commit only if we'd clear the line before red AND can't stop comfortably; otherwise stop (up to 7 m/s²)
        const rem = sim.signals.remaining(node.signal, group);
        const needDecel = (a.v * a.v) / (2 * Math.max(0.1, dist));
        if (a.committed === a.elem) return null;
        if (a.v > 0.5 && dist / a.v < rem && needDecel > 3.2) { a.committed = a.elem; return null; }
        if (needDecel > 7.5) { a.committed = a.elem; return null; }
      }
      // scooters filter to the front: ride the lane boundary past stopped cars and take a slot in the box
      if (scoot && dist < 90) {
        const lw = lane.width;
        if (a.boxSlot < 0 && dist < 45) { const n = this.boxCount.get(a.elem) ?? 0; a.boxSlot = n; this.boxCount.set(a.elem, n + 1); }
        if (a.boxSlot >= 0 && a.boxSlot < 6) {
          const col = a.boxSlot % 3, row = Math.floor(a.boxSlot / 3);
          a.latT = (col - 1) * (lw / 3.2);
          return stopAt - row * 1.95;
        }
        a.latT = lw / 2; // between lanes / beside the queue
        return stopAt - 2 * 1.95 - 0.5;
      }
      return stopAt;
    }
    if (this.yieldS[a.elem] >= 0) {
      const dist = this.yieldS[a.elem] - a.s;
      if (dist < 25 && (this.mustYield(a, node.id) || this.junctionBlocked(a, node.id))) return this.yieldS[a.elem];
      return null;
    }
    // internal links / green lights without a line: still never enter an occupied conflicting junction
    if (node.degree >= 3) {
      const hold = Math.max(0.3, this.paths.lane[a.elem].len - (node.r + 1));
      if (hold - a.s < 12 && hold - a.s > -0.5 && this.junctionBlocked(a, node.id)) return hold;
    }
    return null;
  }

  private redAhead(a: Agent, sim: Sim): boolean {
    if (a.onConn || a.nextConn < 0) return false;
    const node = this.net.nodes[this.lane(a.elem).to];
    if (node.signal < 0) return false;
    return sim.signals.get(node.signal, this.conn(a.nextConn).group) !== GREEN && this.paths.lane[a.elem].len - a.s < 80;
  }

  private mustYield(a: Agent, node: number): boolean {
    const my = this.laneRank[a.elem];
    const top = this.approachRank.get(node) ?? 0;
    if (my >= top) return false;
    // yield while a higher-ranked approach has traffic within 28 m of the junction
    for (const o of this.agents) {
      if (o === a || o.onConn || o.two) continue;
      const ol = this.lane(o.elem);
      if (ol.to !== node || this.laneRank[o.elem] <= my) continue;
      if (this.paths.lane[o.elem].len - o.s < 28 && o.v > 1) return a.waitT < 7;
    }
    return false;
  }

  private junctionBlocked(a: Agent, node: number): boolean {
    const inside = this.junction.get(node);
    if (!inside || !inside.length || a.nextConn < 0) return false;
    const mine = this.conn(a.nextConn);
    const myFromSeg = this.lane(mine.from).seg;
    for (const o of inside) {
      if (o === a) continue;
      const oc = this.conn(o.onConn ? o.elem : o.lastConn);
      const oSeg = this.lane(oc.from).seg;
      if (oSeg === myFromSeg) {
        // same approach: lanes run side by side, unless a scooter is riding off-centre next to us
        const sameLane = oc.from === mine.from;
        const offCentre = (o.kind === 'scooter' && Math.abs(o.lat) > 0.5) || (a.kind === 'scooter' && Math.abs(a.lat) > 0.5);
        if (sameLane || !offCentre) continue;
        return a.waitT < 9;
      }
      if (mine.turn === 'R' && oc.turn === 'R') continue;
      if (mine.turn === 'S' && oc.turn === 'S' && mine.group === oc.group) continue; // opposing straight on the same green
      if (oc.turn === 'S' && mine.turn === 'R' && mine.group === oc.group) continue;
      return a.waitT < 9; // deadlock breaker
    }
    return false;
  }

  // ------------------------------------------------------------------ two-stage left turn (兩段式左轉)
  private beginTwoStage(a: Agent, box: WaitBox, c: LaneConnection): void {
    const laneGeom = this.paths.lane[a.elem];
    laneGeom.sample(laneGeom.len, tmp);
    const start: [number, number] = [tmp.x + -Math.cos(tmp.h) * a.lat, tmp.z + Math.sin(tmp.h) * a.lat];
    const slot = this.boxCountTwo(box);
    const bx = box.x - Math.sin(box.heading) * (slot % 2) * 1.0 + -Math.cos(box.heading) * (Math.floor(slot / 2) % 3 - 1) * 0.8;
    const bz = box.z - Math.cos(box.heading) * (slot % 2) * 1.0 + Math.sin(box.heading) * (Math.floor(slot / 2) % 3 - 1) * 0.8;
    const mid: [number, number] = [(start[0] + bx) / 2 + Math.sin(tmp.h) * 4, (start[1] + bz) / 2 + Math.cos(tmp.h) * 4];
    a.two = { box, phase: 'toBox', path: new PathGeom([start, mid, [bx, bz]]), s: 0, outLane: c.to };
    a.onConn = false; a.lat = 0; a.latT = 0;
  }
  private boxCountTwo(box: WaitBox): number { let n = 0; for (const o of this.agents) if (o.two && o.two.box === box && o.two.phase !== 'go') n++; return n; }

  private stepTwoStage(a: Agent): void {
    const t = a.two!;
    if (t.phase === 'toBox') {
      a.v = Math.min(a.v + 2 * DT, 4.5);
      t.s += a.v * DT;
      if (t.s >= t.path.len) { t.s = t.path.len; a.v = 0; t.phase = 'wait'; }
    } else if (t.phase === 'wait') {
      const node = this.net.nodes[t.box.node];
      a.h = t.box.heading; a.waitT += DT;
      if (this.sim.signals.get(node.signal, t.box.group) === GREEN && this.sim.signals.remaining(node.signal, t.box.group) > 3) {
        const og = this.paths.lane[t.outLane];
        og.sample(Math.min(3, og.len), tmp);
        t.path.sample(t.path.len, tmp2);
        t.path = new PathGeom([[tmp2.x, tmp2.z], [tmp.x, tmp.z]]);
        t.s = 0; t.phase = 'go'; a.reaction = this.sim.rng.range(0.1, 0.5);
      }
      return;
    } else {
      if (a.reaction > 0) { a.reaction -= DT; return; }
      a.v = Math.min(a.v + 2.6 * DT, 7);
      t.s += a.v * DT;
      if (t.s >= t.path.len) {
        const crowd = this.laneOcc[t.outLane].filter((o) => !o.onConn && o.s < 6).length;
        a.two = null; a.onConn = false; a.elem = t.outLane; a.s = Math.min(3, this.paths.lane[t.outLane].len); a.nextConn = this.chooseNext(a.elem, a.kind);
        a.lat = this.lane(a.elem).width * 0.5 - 0.55 - (crowd % 3) * 0.85; a.latT = this.lane(a.elem).width * 0.5 - 0.55;
        a.v = Math.min(a.v, 3);
        this.laneOcc[t.outLane].push(a);
        this.place(a);
        return;
      }
    }
    t.path.sample(t.s, tmp);
    a.x = tmp.x; a.z = tmp.z;
    if (t.phase !== 'wait') a.h = tmp.h;
  }

  // ------------------------------------------------------------------ impacts (player rams an agent)
  /** A low-speed nudge from the player: the driver leans on the horn (at most every 2 s), nothing breaks. */
  bumped(a: Agent): void {
    if (a.state === 'hit' || this.sim.tick - a.bumpTick < 120) return;
    a.bumpTick = this.sim.tick;
    this.sim.emit({ type: 'horn', source: 'ai', x: a.x, z: a.z, vehicleId: a.id });
  }

  onImpact(a: Agent, fx: number, fz: number, force: number): void {
    if (a.state === 'hit' || !a.body) return;
    if (a.scripted && a.kind === 'garbageTruck') return; // 9 t of truck on its round: it does not get shoved around
    a.state = 'hit'; a.hitT = 6; a.v = 0;
    const b = a.body;
    b.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    b.setEnabledRotations(false, true, false, true);
    if (b.numColliders()) b.collider(0).setCollisionGroups(groups(G_TRAFFIC, G_STATIC | G_VEHICLE | G_CHAR | G_TRAFFIC));
    b.setLinearDamping(1.2); b.setAngularDamping(1.5);
    b.setLinvel({ x: fx, y: 0, z: fz }, true);
    b.setAngvel({ x: 0, y: (this.sim.rng.next() - 0.5) * Math.min(4, force / 4000), z: 0 }, true);
    this.sim.emit({ type: 'horn', source: 'ai', x: a.x, z: a.z, vehicleId: a.id });
  }

  private stepHit(a: Agent): void {
    a.hitT -= DT;
    if (a.body) { const p = a.body.translation(), r = a.body.rotation(); a.x = p.x; a.z = p.z; a.h = Math.atan2(2 * (r.w * r.y + r.x * r.z), 1 - 2 * (r.y * r.y + r.x * r.x)); }
    if (a.hitT <= 0) this.despawn(a);
  }

  agentByCollider(handle: number): Agent | undefined {
    for (const a of this.agents) if (a.body && a.body.numColliders() && a.body.collider(0).handle === handle) return a;
    return undefined;
  }

  serialize(): unknown { return { n: this.agents.length }; }
}

const tmp2 = { x: 0, z: 0, h: 0 };
/** traffic gets a Rapier body within BODY_IN of the player and loses it beyond BODY_OUT (hysteresis) */
const BODY_IN = 70, BODY_OUT = 90;
function gkey(x: number, z: number): number { return (Math.floor(x / 6) + 2000) * 5000 + (Math.floor(z / 6) + 2000); }
function pkey(gx: number, gz: number): number { return (gx + 4096) * 8192 + (gz + 4096); }
