// 倒垃圾儀式 — the garbage-truck ritual (~19:30, Wanhua residential streets). A yellow truck playing 〈給愛麗絲〉
// or 〈少女的祈禱〉 drives a fixed route of lanes with ≥ 3 stops. Residents carrying bags come out of their doorways
// as the music approaches, wait at the curb, toss their bags into the back when it stops, and go home after it leaves.
// The truck is a scripted traffic agent: the IDM skips it, other agents see it through the proximity grid.
import type { Sim, SimSystem } from '../Sim';
import type { InputFrame } from '../input';
import type { Building, WorldData } from '../world/types';
import type { Agent } from '../traffic/Traffic';
import type { PathGeom } from '../traffic/LanePaths';
import type { Ped, PedType } from './PedSystem';
import { GREEN } from '../traffic/Signals';
import { DT, clamp, quatFromHeading, wrapAngle } from '../../core/math';
import { centroid, pointInPolygon } from '../../core/geom';
import { clearLine, clearance, type SiteEnv, type Spot, PropIndex } from './sites';

export interface RouteElem { conn: boolean; id: number; len: number }
export interface TruckStop {
  elem: number; s: number;           // where the truck's centre stops (route element index, arc length)
  x: number; z: number; h: number;   // truck pose there
  spots: Spot[];                     // where residents wait at the curb (facing the road)
  doors: Spot[];                     // doorways they come out of
  toss: Spot;                        // behind the truck's hopper
  anchor: number;                    // ped-graph node (fallback if someone has to leave the errand)
}
export interface TruckRoute { elems: RouteElem[]; stops: TruckStop[]; startCum: number[]; total: number; startS: number }

// 1 real second = 1 game minute: the round is a ~2-minute real-time event, so it is scheduled tightly around 19:30.
const GATHER_H = 18.9;     // residents of the first stop know the schedule and start coming out
const TRUCK_H = 19.1;      // the truck turns into the first street (music on) ~19:06, first stop ~19:15–19:40
const LATEST_H = 20.5;     // an evening that would start later than this is skipped
const DWELL_MIN = 12, DWELL_MAX = 26;
const RESIDENTS = [6, 9];

type ResidentPhase = 'coming' | 'waiting' | 'tossing' | 'done' | 'home';
interface Resident { ped: Ped; stop: number; spot: number; door: Spot; phase: ResidentPhase; t: number }

const routeCache = new WeakMap<WorldData, TruckRoute | null>();

export class GarbageSystem implements SimSystem {
  readonly name = 'garbage';
  readonly route: TruckRoute | null;
  truck: Agent | null = null;
  tune: 'elise' | 'prayer' = 'elise';
  state: 'idle' | 'driving' | 'stopped' = 'idle';
  private ei = 0; private s = 0;          // position along the route
  private next = 0;                         // index of the next stop
  private dwell = 0;
  private leftAt = -1;
  private servedDay = -1;
  private started = new Set<number>();      // stops whose residents have started coming out
  private spawnT = 0;
  readonly residents: Resident[] = [];
  stats = { runs: 0, arrivals: 0, tossed: 0, creeps: 0 };
  /** Debug hook (tests/tools): why the truck is waiting. */
  debug: ((msg: string) => void) | null = null;
  private blockedBy = '';
  private stuckT = 0;
  private ghostT = 0;

  constructor(private sim: Sim) {
    const cached = routeCache.get(sim.world);
    this.route = cached !== undefined ? cached : buildTruckRoute(sim);
    routeCache.set(sim.world, this.route);
  }

  /** Is the truck out on its round (music playing)? */
  get active(): boolean { return !!this.truck && !this.truck.dead; }

  private evening = false;
  private gapWaitT = 0;
  private truckDue = 0;

  /** Start a round now (debug, tests). */
  start(): boolean {
    const r = this.route, sim = this.sim;
    if (!r || this.active) return false;
    this.evening = true; this.started.add(0);
    const first = r.elems[0];
    if (first.conn) return false;
    this.truck = sim.traffic.spawnOnLane(first.id, r.startS, 'garbageTruck', true);
    this.truck.v = 4; this.truck.color = 0;
    // it pulls out from the depot side street: nothing of the AI traffic may be parked inside its body at that spot
    const tk = this.truck;
    for (const o of sim.traffic.agents) if (o !== tk && !o.dead && !o.scripted && Math.hypot(o.x - tk.x, o.z - tk.z) < tk.spec.len / 2 + 2) sim.traffic.despawn(o);
    this.ei = 0; this.s = r.startS; this.next = 0; this.dwell = 0; this.leftAt = -1;
    this.state = 'driving';
    this.tune = sim.rng.chance(0.5) ? 'elise' : 'prayer';
    this.stats.runs++;
    this.servedDay = sim.clock.state.day;
    return true;
  }

  step(sim: Sim, _input: InputFrame): void {
    void _input;
    const h = sim.clock.state.hours;
    if (this.route && !this.evening && this.servedDay !== sim.clock.state.day && h >= GATHER_H && h < LATEST_H) {
      this.evening = true; this.started.clear(); this.residents.length = 0; this.started.add(0);
      this.truckDue = Math.max(TRUCK_H, h + 0.25);
    }
    if (this.evening && !this.active && this.servedDay !== sim.clock.state.day && h >= this.truckDue) this.start();
    if (this.truck && this.truck.dead) { this.truck = null; this.state = 'idle'; this.evening = false; }
    if (this.truck) this.drive(sim);
    this.stepResidents(sim);
  }

  /** Arc length from the truck to stop k along the route (≥ 0 if ahead). */
  private distToStop(k: number): number {
    const r = this.route!;
    const st = r.stops[k];
    return r.startCum[st.elem] + st.s - (r.startCum[this.ei] + this.s);
  }

  private drive(sim: Sim): void {
    const r = this.route!, a = this.truck!;
    const tr = sim.traffic;
    if (a.state === 'hit') return; // shoved by the player: the traffic system holds it for a moment
    // residents of upcoming stops hear the music and come out
    for (let k = this.next; k < r.stops.length; k++) {
      if (this.started.has(k)) continue;
      if (this.distToStop(k) < 300 || k === 0) { this.started.add(k); this.spawnT = 0; }
    }
    if (this.state === 'stopped') {
      this.dwell += DT;
      const st = r.stops[this.next];
      const mine = this.residents.filter((x) => x.stop === this.next && !x.ped.dead);
      const pending = mine.some((x) => x.phase === 'waiting' || x.phase === 'tossing');
      const coming = mine.some((x) => x.phase === 'coming' && Math.hypot(x.ped.x - st.toss.x, x.ped.z - st.toss.z) < 12);
      if ((this.dwell > DWELL_MIN && !pending && !coming) || this.dwell > DWELL_MAX) {
        sim.emit({ type: 'garbageTruck', state: 'leave', x: st.x, z: st.z, tune: this.tune, stop: this.next, truckId: a.id, final: this.next === r.stops.length - 1 });
        this.leftAt = this.next;
        this.next++;
        this.state = 'driving';
      } else { a.v = 0; this.syncBody(a); return; }
    }
    // speed: lane speed limit, a gentle approach to the next stop, red lights, whatever is ahead
    const el = r.elems[this.ei];
    let vt = Math.min(a.spec.vMax, (el.conn ? 4.5 : Math.max(5, sim.world.roads.lanes[el.id].speed * 0.85)));
    if (this.next < r.stops.length) {
      const d = this.distToStop(this.next);
      vt = Math.min(vt, Math.sqrt(Math.max(0, 2 * 0.9 * d)) + 0.05);
      if (d < 0.08) {
        a.v = 0; this.state = 'stopped'; this.dwell = 0;
        const st = r.stops[this.next];
        this.stats.arrivals++;
        sim.emit({ type: 'garbageTruck', state: 'arrive', x: st.x, z: st.z, tune: this.tune, stop: this.next, truckId: a.id });
        const pp = sim.player.pos;
        if (Math.hypot(pp.x - st.x, pp.z - st.z) < 35) sim.emit({ type: 'subtitle', speaker: 'npc.resident', key: `bark.garbage.${sim.rng.int(0, 4)}`, duration: 2.8 });
        this.syncBody(a);
        return;
      }
    }
    if (!el.conn) {
      const stop = tr.stopLine(el.id);
      const nxt = r.elems[this.ei + 1];
      if (stop >= 0 && nxt && nxt.conn && this.s < stop + 0.5) {
        const node = sim.world.roads.nodes[sim.world.roads.lanes[el.id].to];
        const light = sim.signals.get(node.signal, sim.world.roads.connections[nxt.id].group);
        if (light !== GREEN) vt = Math.min(vt, Math.sqrt(Math.max(0, 2 * 1.6 * (stop - this.s - a.spec.len / 2))));
      }
    }
    // a 9 t truck turning at a junction waits for a gap: nobody else moving into or through the junction
    if (!el.conn) {
      const nxt = r.elems[this.ei + 1];
      const toEnd = el.len - this.s;
      // waits for a gap, but after ~5 s noses in like a real truck: once it is in the box the others hold (occupancy),
      // and anything directly ahead still stops it (clearAhead)
      const busy = nxt && nxt.conn && toEnd < 10 && this.junctionBusy(sim, a, el.id);
      this.gapWaitT = busy && a.v < 0.5 ? this.gapWaitT + DT : busy ? this.gapWaitT : 0;
      if (busy && this.gapWaitT < 5) vt = Math.min(vt, Math.sqrt(Math.max(0, 2 * 1.6 * Math.max(0, toEnd - 1.2))));
    }
    this.ghostT -= DT;
    const ahead = this.clearAhead(sim, a);
    // last resort against a deadlock (never expected on the planned round): after 15 s nose-to-nose, creep on
    if (ahead < vt && ahead < 0.3) { this.stuckT += DT; if (this.stuckT > 15) { this.ghostT = 2.5; this.stuckT = 0; this.stats.creeps++; } } else this.stuckT = 0;
    if (this.debug && ahead < vt && ahead < 0.3) this.debug(`blocked ${this.blockedBy}`);
    else if (this.debug && vt < 0.3) this.debug(`light/stop vt=${vt.toFixed(2)}`);
    vt = Math.min(vt, ahead);
    a.v = clamp(vt, Math.max(0, a.v - 3.2 * DT), a.v + 1.1 * DT);
    this.s += a.v * DT;
    while (this.s > r.elems[this.ei].len) {
      this.s -= r.elems[this.ei].len;
      // leaving a junction connection: Traffic keeps the truck in that junction's occupancy until its tail is out
      if (r.elems[this.ei].conn) a.lastConn = r.elems[this.ei].id;
      this.ei++;
      if (this.ei >= r.elems.length) { tr.despawn(a); this.truck = null; this.state = 'idle'; this.evening = false; return; }
    }
    const cur = r.elems[this.ei];
    this.routePoint(this.ei, this.s, TMP);
    a.x = TMP.x; a.z = TMP.z;
    // heading from a short look-ahead along the route: robust to junction connections that hook back a metre
    this.routePoint(this.ei, this.s + 3, TMP2);
    if (Math.hypot(TMP2.x - a.x, TMP2.z - a.z) > 0.5) a.h = Math.atan2(TMP2.x - a.x, TMP2.z - a.z);
    a.onConn = cur.conn; a.elem = cur.id; a.s = this.s; a.braking = a.v < vt - 0.5;
    this.syncBody(a);
  }

  /** Someone else is moving into (or already crossing) the junction at the end of `laneId`. */
  private junctionBusy(sim: Sim, truck: Agent, laneId: number): boolean {
    const net = sim.world.roads;
    const node = net.nodes[net.lanes[laneId].to];
    const R = (node.r ?? 6) + 12;
    for (const o of sim.traffic.agents) {
      if (o === truck || o.dead || o.state === 'hit' || o.v < 0.5) continue;
      if (!o.onConn && o.elem === laneId) continue;                       // following us in our own lane
      const dx = node.x - o.x, dz = node.z - o.z, d = Math.hypot(dx, dz);
      if (d > R) continue;
      if (o.onConn && net.connections[o.elem].node === node.id) return true; // already crossing
      if (Math.sin(o.h) * dx + Math.cos(o.h) * dz > 0) return true;       // heading into it
    }
    return false;
  }

  /** Point at arc length s along route element ei (s may run past its end into the next elements). */
  private routePoint(ei: number, s: number, out: { x: number; z: number; h: number }): void {
    const r = this.route!, tr = this.sim.traffic;
    while (ei < r.elems.length - 1 && s > r.elems[ei].len) { s -= r.elems[ei].len; ei++; }
    const e = r.elems[ei];
    const geom: PathGeom = e.conn ? tr.paths.conn[e.id] : tr.paths.lane[e.id];
    geom.sample(s, out);
  }

  /** Free distance → speed: agents, pedestrians and the player in our corridor. */
  private clearAhead(sim: Sim, a: Agent): number {
    const fx = Math.sin(a.h), fz = Math.cos(a.h);
    let v = Infinity;
    const check = (x: number, z: number, halfW: number, ov: number, what: () => string) => {
      const dx = x - a.x, dz = z - a.z;
      if (Math.abs(dx) > 18 || Math.abs(dz) > 18) return;
      const ahead = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
      // anything in the front half of the body counts too: a scooter that slipped up beside the cab while the
      // truck stood at a stop must not be driven over when it moves off (PED-009 overlaps)
      if (ahead <= -a.spec.len * 0.1 || ahead > 16 || side > a.spec.halfW + halfW + 0.15) return;
      // beside the cab only a real intrusion into the body counts — scooters filtering past keep their gap
      if (ahead < a.spec.len / 2 && side > a.spec.halfW * 0.8) return;
      const gap = ahead - a.spec.len / 2 - 1.5;
      const vv = Math.max(0, gap * 0.7 + ov * 0.8);
      if (vv < v) { v = vv; if (this.debug) this.blockedBy = `${what()} ahead=${ahead.toFixed(1)} side=${side.toFixed(1)}`; }
    };
    // stuck for a while behind something that is not moving (a deadlocked scooter, someone frozen in the road):
    // creep past it like a real truck driver would
    const ghost = this.ghostT > 0;
    for (const o of sim.traffic.agents) {
      if (o === a || o.dead) continue;
      if (Math.abs(wrapAngle(o.h - a.h)) > 2.3) continue; // oncoming: it keeps to its own lane
      // creeping past a deadlock: an AI rider wedged in the truck's path rides off (is retired) rather than being
      // driven through; scripted units (police) are never touched
      if (ghost) {
        const dx = o.x - a.x, dz = o.z - a.z, ah = dx * fx + dz * fz, sd = Math.abs(dx * fz - dz * fx);
        if (!o.scripted && ah > -a.spec.len * 0.1 && ah < a.spec.len / 2 + 3 && sd < a.spec.halfW + o.spec.halfW + 0.15) sim.traffic.despawn(o);
        continue;
      }
      check(o.x, o.z, o.spec.halfW, Math.max(0, o.v * Math.cos(o.h - a.h)), () => `agent:${o.kind}:${o.v.toFixed(1)}`);
    }
    const edges = sim.world.roads.pedEdges;
    for (const p of sim.peds.peds) {
      // people on the curb (sidewalks, 騎樓, waiting for the walk signal) are not in the road
      if (ghost || p.state === 'wait') continue;
      if (!p.task && (edges[p.edge].kind === 'sidewalk' || edges[p.edge].kind === 'arcade')) continue;
      check(p.x, p.z, 0.2, Math.max(0, p.speed * Math.cos(p.heading - a.h)), () => `ped:${p.state}`);
    }
    const pv = sim.player.mode === 'vehicle' ? sim.player.vehicle : null;
    const pp = pv ? pv.position() : sim.player.pos;
    check(pp.x, pp.z, pv ? 1 : 0.35, 0, () => 'player');
    return v;
  }

  private syncBody(a: Agent): void {
    if (!a.body || a.dead) return;
    a.body.setNextKinematicTranslation({ x: a.x, y: a.spec.h / 2, z: a.z });
    a.body.setNextKinematicRotation(quatFromHeading(a.h));
  }

  // ------------------------------------------------------------------ residents

  private stepResidents(sim: Sim): void {
    const r = this.route;
    if (!r) return;
    const rng = sim.rng;
    const pp = sim.player.pos;
    // come out of the doorways a few at a time
    this.spawnT -= DT;
    if (this.spawnT <= 0) {
      this.spawnT = rng.range(0.6, 1.8);
      for (const k of this.started) {
        if (k < this.next || (k === this.next && this.state === 'stopped' && this.dwell > DWELL_MIN * 0.5)) continue;
        const st = r.stops[k];
        if (Math.hypot(pp.x - st.x, pp.z - st.z) > 175) continue; // nobody to see it: skip the crowd
        const mine = this.residents.filter((x) => x.stop === k);
        const want = RESIDENTS[0] + (k * 7 + this.stats.runs) % (RESIDENTS[1] - RESIDENTS[0] + 1);
        if (mine.length >= Math.min(want, st.spots.length)) continue;
        const used = new Set(mine.map((x) => x.spot));
        const free = st.spots.map((_, i) => i).filter((i) => !used.has(i));
        if (!free.length) continue;
        const spot = free[rng.int(0, free.length - 1)];
        const door = st.doors[rng.int(0, st.doors.length - 1)];
        const type: PedType = rng.weighted<PedType>(['resident', 'elder', 'adult', 'student'], [5, 3, 2, 1]);
        const p = sim.peds.spawnDetached(door.x, door.z, door.h, type, st.anchor);
        if (!p) continue;
        p.carrying = 1; p.umb = p.umb && sim.clock.weather.rain > 0.15;
        const sp = st.spots[spot];
        sim.peds.assignTask(p, { site: -1, slot: spot, x: sp.x, z: sp.z, h: sp.h, act: 'gather', dur: Infinity, anchor: st.anchor, enter: true, ex: door.x, ez: door.z }, true);
        this.residents.push({ ped: p, stop: k, spot, door, phase: 'coming', t: 0 });
      }
    }
    // the crowd may have been cleared from outside (teleport / bookmark)
    if ((sim.tick % 30) === 0 && this.residents.length) { const live = new Set(sim.peds.peds); for (const r of this.residents) if (!live.has(r.ped)) r.ped.dead = true; }
    for (let i = this.residents.length - 1; i >= 0; i--) {
      const res = this.residents[i];
      const p = res.ped;
      // gone home, despawned, or ran off (scared by a scooter): no longer part of the ritual
      if (p.dead || !p.task || p.task.site !== -1 && res.phase !== 'home') { this.residents.splice(i, 1); continue; }
      const st = r.stops[res.stop];
      const t = p.task;
      const here = this.truck && this.state === 'stopped' && this.next === res.stop;
      res.t += DT;
      switch (res.phase) {
        case 'coming':
          if (t.phase === 'act') { res.phase = 'waiting'; res.t = 0; }
          break;
        case 'waiting':
          if (here && res.t > 0.6 + res.spot * 0.9 * (0.6 + 0.4 * ((p.id * 13) % 10) / 10)) {
            // walk to the hopper at the back of the truck
            t.x = st.toss.x + (rng.next() - 0.5) * 0.8; t.z = st.toss.z + (rng.next() - 0.5) * 0.8; t.h = st.toss.h;
            t.phase = 'in'; res.phase = 'tossing'; res.t = 0;
          } else if (this.leftAt >= res.stop && !here) this.goHome(res, 'home');
          break;
        case 'tossing':
          if (t.phase === 'act' && res.t > 0.3) {
            p.carrying = 0; this.stats.tossed++;
            const sp = st.spots[res.spot];
            t.x = sp.x; t.z = sp.z; t.h = sp.h; t.phase = 'in';
            res.phase = 'done'; res.t = 0;
          } else if (!here && res.t > 2) { const sp = st.spots[res.spot]; t.x = sp.x; t.z = sp.z; t.phase = 'in'; res.phase = 'waiting'; }
          break;
        case 'done':
          // chat a little; once the truck has gone, everyone heads back inside
          if (this.leftAt >= res.stop && !here && res.t > 0.5 + ((p.id * 7) % 10) * 0.35) this.goHome(res, 'home');
          break;
        case 'home':
          break;
      }
    }
  }

  private goHome(res: Resident, phase: ResidentPhase): void {
    res.phase = phase; res.t = 0;
    this.sim.peds.finishTask(res.ped);
  }
}

const TMP = { x: 0, z: 0, h: 0 }, TMP2 = { x: 0, z: 0, h: 0 };

// ------------------------------------------------------------------ route planning (offline-style, once per world)

/** Plan the truck's round through Wanhua's residential lanes: ≥ 3 stops 55–170 m apart, approach and exit. */
export function buildTruckRoute(sim: Sim): TruckRoute | null {
  const net = sim.world.roads, q = sim.query, tr = sim.traffic;
  const env: SiteEnv = { q, net, idx: { nodes: net.pedNodes, near: (x, z, r) => sim.peds.nodesNear(x, z, r) }, props: new PropIndex(sim.world) };
  const ped = sim.world.zones.filter((z) => z.kind === 'pedestrian');
  const busy = sim.world.zones.filter((z) => z.kind === 'nightmarket' || z.kind === 'temple' || z.kind === 'market');
  const homes: Building[] = [];
  for (const c of sim.world.chunks.values()) for (const b of c.buildings) if (b.style === 'apartment70' || b.style === 'apartment90' || b.style === 'shophouse') homes.push(b);
  const homeGrid = new Map<string, Building[]>();
  for (const b of homes) { const c = centroid(b.poly); const k = `${Math.floor(c[0] / 30)},${Math.floor(c[1] / 30)}`; (homeGrid.get(k) ?? homeGrid.set(k, []).get(k)!).push(b); }
  const homesNear = (x: number, z: number, r: number) => {
    const out: Building[] = [];
    for (let i = Math.floor((x - r) / 30); i <= Math.floor((x + r) / 30); i++) for (let j = Math.floor((z - r) / 30); j <= Math.floor((z + r) / 30); j++) for (const b of homeGrid.get(`${i},${j}`) ?? []) { const c = centroid(b.poly); if (Math.hypot(c[0] - x, c[1] - z) < r) out.push(b); }
    return out;
  };
  const b = sim.world.manifest.bounds;
  // candidate stop lanes: residential streets of Wanhua, away from Ximending, markets and temples
  const cand: { lane: number; score: number; stop: Omit<TruckStop, 'elem'> }[] = [];
  for (const l of net.lanes) {
    const seg = net.segments[l.seg];
    if (seg.cls !== 'residential' || seg.pedOnly || seg.width < 5 || l.len < 45) continue;
    const mid = l.pts[Math.floor(l.pts.length / 2)];
    if (mid[0] < b.minX + 120 || mid[0] > b.maxX - 120 || mid[1] < b.minZ + 120 || mid[1] > b.maxZ - 120) continue;
    if (ped.some((z) => z.poly.some((p) => Math.hypot(p[0] - mid[0], p[1] - mid[1]) < 260))) continue;
    if (busy.some((z) => pointInPolygon(mid[0], mid[1], z.poly) || z.poly.some((p) => Math.hypot(p[0] - mid[0], p[1] - mid[1]) < 30))) continue;
    const stop = planStop(sim, env, l.id, homesNear);
    if (!stop) continue;
    cand.push({ lane: l.id, score: homesNear(stop.x, stop.z, 35).length + stop.spots.length * 0.5 + stop.doors.length * 0.3, stop });
  }
  if (cand.length < 3) return null;
  // lane graph (forward / reverse) for shortest paths between stops
  const L = net.lanes.length;
  const laneLen = (id: number) => tr.paths.lane[id].len;
  const dijkstra = (from: number, rev: boolean): { dist: Float64Array; real: Float64Array; prev: Int32Array; via: Int32Array } => {
    const dist = new Float64Array(L).fill(Infinity), real = new Float64Array(L).fill(Infinity), prev = new Int32Array(L).fill(-1), via = new Int32Array(L).fill(-1);
    dist[from] = 0; real[from] = 0;
    const heap: [number, number][] = [[0, from]];
    while (heap.length) {
      let bi = 0; for (let i = 1; i < heap.length; i++) if (heap[i][0] < heap[bi][0]) bi = i;
      const [d, u] = heap[bi]; heap[bi] = heap[heap.length - 1]; heap.pop();
      if (d > dist[u]) continue;
      if (d > 1400) break;
      const edges = rev ? revIn[u] : net.lanes[u].out;
      for (const cid of edges) {
        const c = net.connections[cid];
        if (c.turn === 'U') continue;
        const v = rev ? c.from : c.to;
        const vs = net.segments[net.lanes[v].seg];
        if (vs.cls === 'primary' || vs.cls === 'trunk' || vs.pedOnly || vs.cls === 'pedestrian' || (vs.cls === 'alley' && vs.width < 4.5)) continue;
        // garbage rounds keep to the quiet lanes: signalised junctions and big roads cost extra
        const sig = net.nodes[c.node].signal >= 0 ? 140 : 0;
        const big = vs.cls === 'secondary' ? 1.6 : vs.cls === 'tertiary' ? 1.2 : 1;
        const nd = d + tr.paths.conn[cid].len + laneLen(v) * big + sig;
        if (nd < dist[v]) { dist[v] = nd; real[v] = real[u] + tr.paths.conn[cid].len + laneLen(v); prev[v] = u; via[v] = cid; heap.push([nd, v]); }
      }
    }
    return { dist, real, prev, via };
  };
  const revIn: number[][] = Array.from({ length: L }, () => []);
  for (const c of net.connections) revIn[c.to].push(c.id);
  const path = (from: number, to: number): RouteElem[] | null => {
    const { dist, prev, via } = dijkstra(from, false);
    if (!isFinite(dist[to])) return null;
    const out: RouteElem[] = [];
    for (let v = to; v !== from; v = prev[v]) { out.push({ conn: false, id: v, len: laneLen(v) }); out.push({ conn: true, id: via[v], len: tr.paths.conn[via[v]].len }); }
    return out.reverse();
  };
  // greedy: best-scoring stop first, then the best stop 70–260 m further along the lanes, four stops
  cand.sort((x, y) => y.score - x.score || x.lane - y.lane);
  for (const first of cand.slice(0, 40)) {
    const chosen = [first];
    while (chosen.length < 4) {
      const cur = chosen[chosen.length - 1];
      const { dist, real } = dijkstra(cur.lane, false);
      // the next stop: 60–200 m on, through at most one signalised junction
      const nxt = cand.filter((c) => !chosen.some((o) => o.lane === c.lane || net.lanes[o.lane].seg === net.lanes[c.lane].seg) && real[c.lane] > 55 && real[c.lane] < 170 && dist[c.lane] < real[c.lane] * 1.6 + 150 &&
        chosen.every((o) => Math.hypot(o.stop.x - c.stop.x, o.stop.z - c.stop.z) > 55)).sort((x, y) => (y.score - (dist[y.lane] - real[y.lane]) * 0.05) - (x.score - (dist[x.lane] - real[x.lane]) * 0.05) || real[x.lane] - real[y.lane])[0];
      if (!nxt) break;
      chosen.push(nxt);
    }
    if (chosen.length < 3) continue;
    // approach: the truck turns in ~40–110 m before the first stop, with no traffic light on the way;
    // exit: ~120 m beyond the last
    const back = dijkstra(chosen[0].lane, true);
    let startLane = -1, bestGap = Infinity;
    for (let i = 0; i < L; i++) {
      const d = back.real[i];
      if (!(d > 30 && d < 160) || net.segments[net.lanes[i].seg].pedOnly) continue;
      const gap = Math.abs(d - 70) + (back.dist[i] - d) * 0.3;   // short, and preferably no traffic light
      if (gap < bestGap) { bestGap = gap; startLane = i; }
    }
    if (startLane < 0) continue;
    // a long first street: just turn in on it, ~40 m before the stop
    const sameStreet = chosen[0].stop.s > 48;
    const elems: RouteElem[] = [{ conn: false, id: sameStreet ? chosen[0].lane : startLane, len: laneLen(sameStreet ? chosen[0].lane : startLane) }];
    let ok = true;
    let prevLane = elems[0].id;
    for (const [i, c] of chosen.entries()) { if (i === 0 && sameStreet) continue; const p = path(prevLane, c.lane); if (!p) { ok = false; break; } elems.push(...p); prevLane = c.lane; }
    if (!ok) continue;
    // exit: keep going straight-ish for ~120 m
    let acc = 0, lane = prevLane;
    for (let guard = 0; guard < 8 && acc < 120; guard++) {
      const outs = net.lanes[lane].out.map((id) => net.connections[id]).filter((c) => c.turn !== 'U');
      const c = outs.find((o) => o.turn === 'S') ?? outs[0];
      if (!c) break;
      elems.push({ conn: true, id: c.id, len: tr.paths.conn[c.id].len }, { conn: false, id: c.to, len: laneLen(c.to) });
      acc += laneLen(c.to); lane = c.to;
    }
    // locate each stop on the element list (first occurrence after the previous stop)
    const stops: TruckStop[] = [];
    let from = 0;
    for (const c of chosen) {
      const ei = elems.findIndex((e, i) => i >= from && !e.conn && e.id === c.lane);
      if (ei < 0) { ok = false; break; }
      stops.push({ ...c.stop, elem: ei });
      from = ei + 1;
    }
    if (!ok) continue;
    const startCum: number[] = [];
    let cum = 0; for (const e of elems) { startCum.push(cum); cum += e.len; }
    return { elems, stops, startCum, total: cum, startS: sameStreet ? chosen[0].stop.s - 40 : 0.5 };
  }
  return null;
}

/** Best place along a lane for a stop: a stretch of curb with room for a crowd and doorways nearby. */
function planStop(sim: Sim, env: SiteEnv, laneId: number, homesNear: (x: number, z: number, r: number) => Building[]): Omit<TruckStop, 'elem'> | null {
  const net = sim.world.roads, q = sim.query;
  const lane = net.lanes[laneId];
  const geom = sim.traffic.paths.lane[laneId];
  const tmp = { x: 0, z: 0, h: 0 };
  const truckLen = 8.5;
  let best: Omit<TruckStop, 'elem'> | null = null, bestN = 0;
  for (let s = 16; s < geom.len - 12; s += 3) {
    geom.sample(s, tmp);
    const h = tmp.h, fx = Math.sin(h), fz = Math.cos(h), rx = -Math.cos(h), rz = Math.sin(h);
    const cx = tmp.x, cz = tmp.z;
    // the crowd waits on the right (curb) side, around the back of the truck, clear of its body
    const spots: Spot[] = [];
    for (let along = -truckLen / 2 - 2.5; along <= -truckLen / 2 + 4.5 && spots.length < 10; along += 0.8) {
      for (const lat of [lane.width / 2 + 0.75, lane.width / 2 + 1.55]) {
        const x = cx + fx * along + rx * lat, z = cz + fz * along + rz * lat;
        if (!q.inBounds(x, z, -5) || clearance(q, x, z) < 0.35 || env.props.blocked(x, z, 0.2)) continue;
        // not in anyone's lane (except the shoulder of ours)
        const nl = q.nearestLane(x, z, 4);
        if (nl && nl.lane.id !== laneId && nl.d < nl.lane.width / 2) continue;
        if (spots.some((o) => Math.hypot(o.x - x, o.z - z) < 0.75)) continue;
        spots.push({ x, z, h: Math.atan2(-rx, -rz) });
      }
    }
    if (spots.length < 6) continue;
    const gx = spots.reduce((a, p) => a + p.x, 0) / spots.length, gz = spots.reduce((a, p) => a + p.z, 0) / spots.length;
    // doorways: home frontages within 24 m with a clear walk to the crowd
    const doors: Spot[] = [];
    for (const b of homesNear(gx, gz, 26)) {
      for (const e of b.front.length ? b.front : [0]) {
        const p = b.poly[e], r2 = b.poly[(e + 1) % b.poly.length];
        const el = Math.hypot(r2[0] - p[0], r2[1] - p[1]); if (el < 2) continue;
        const tx = (r2[0] - p[0]) / el, tz = (r2[1] - p[1]) / el, nx = tz, nz = -tx;
        const inset = b.arcade.includes(e) ? 3.4 - 0.5 : -0.5;
        const dx = (p[0] + r2[0]) / 2 - nx * inset, dz = (p[1] + r2[1]) / 2 - nz * inset;
        if (Math.hypot(dx - gx, dz - gz) > 24 || clearance(q, dx, dz) < 0.35) continue;
        if (!clearLine(q, net, dx, dz, gx, gz, true)) continue;
        doors.push({ x: dx, z: dz, h: Math.atan2(nx, nz) });
      }
    }
    if (doors.length < 2) continue;
    const n = spots.length + Math.min(6, doors.length) * 0.5;
    if (n <= bestN) continue;
    const toss = { x: cx - fx * (truckLen / 2 + 0.7) + rx * 0.4, z: cz - fz * (truckLen / 2 + 0.7) + rz * 0.4, h: h };
    if (clearance(q, toss.x, toss.z) < 0.3) continue;
    const anchor = (() => {
      const ids = env.idx.near(gx, gz, 30).sort((i, j) => Math.hypot(net.pedNodes[i].x - gx, net.pedNodes[i].z - gz) - Math.hypot(net.pedNodes[j].x - gx, net.pedNodes[j].z - gz));
      for (const id of ids.slice(0, 8)) if (clearLine(q, net, net.pedNodes[id].x, net.pedNodes[id].z, gx, gz, true)) return id;
      return -1;
    })();
    if (anchor < 0) continue;
    bestN = n;
    best = { s, x: cx, z: cz, h, spots, doors, toss, anchor };
  }
  return best;
}
