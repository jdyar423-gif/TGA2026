// Pedestrians: agents on the pedestrian graph with time-of-day/zone density, signal-aware crossings, routed
// errands to activity sites (queues at 雞排 / 珍奶 / 早餐 counters and night-market stalls, worship in the 廟埕,
// people at convenience-store doors, 晨運 in parks, MRT commuters), 騎樓 shelter and umbrellas in rain, and
// reactions (dodge, flee, fall & get up — never injured on screen).
import type { Sim, SimSystem } from '../Sim';
import type { InputFrame } from '../input';
import type { PedEdge, WorldData, ZoneKind } from '../world/types';
import { DT, wrapAngle } from '../../core/math';
import { PedRouter } from './PedRouter';
import { buildSites, clearance, mrtFlow, PropIndex, siteDemand, type Site, type SiteEnv } from './sites';

export type PedState = 'walk' | 'idle' | 'wait' | 'flee' | 'fall' | 'film' | 'worship' | 'queue' | 'shout' | 'perform' | 'watch' | 'exercise' | 'gather';
export type PedType = 'adult' | 'elder' | 'student' | 'office' | 'tourist' | 'vendor' | 'resident';

/** An errand off the graph: walk to a spot, do something there, then rejoin the graph (or go inside). */
export interface PedTask {
  site: number;                      // activity site id; -1 = owned by another system (garbage ritual)
  slot: number;                      // spot index at the site
  x: number; z: number; h: number;   // where to stand and which way to face
  act: PedState;                     // what to do there ('walk' = nothing: just pass through)
  dur: number;                       // seconds left once there (Infinity = until released)
  phase: 'route' | 'in' | 'act' | 'out';
  anchor: number;                    // graph node to come back to
  enter: boolean;                    // when done, walk to (ex, ez) and leave the world (shop door, MRT, home)
  ex: number; ez: number;
  covered: boolean;                  // the spot is under a 騎樓 roof
}

export interface Ped {
  id: number;
  a: number; b: number; edge: number; t: number;   // walking from node a to node b along edge, t in meters
  x: number; z: number; heading: number;
  px: number; pz: number; ph: number;               // previous tick (render interpolation)
  speed: number; baseSpeed: number;
  state: PedState; timer: number;
  type: PedType; look: number;                      // appearance seed
  umbrella: boolean;                                // umbrella open right now (render)
  umb: boolean;                                     // carries one (opened in rain, folded under arcades)
  phase: number;                                    // walk-cycle / gesture phase (radians)
  witness: number;                                  // crime id being processed (-1 none)
  fearX: number; fearZ: number;
  carrying: number;                                 // 1 = garbage bag
  ox: number; oz: number;                           // off-path displacement (dodges, tumbles), eases back to 0 while walking
  gy: number;                                       // ground height under the ped (sidewalk/arcade floors), refreshed ~3 Hz
  route: number[] | null; routeI: number;           // node path being followed (route[routeI] = b)
  reached: number;                                  // last route destination reached (-1 none)
  task: PedTask | null;
  leave: boolean;                                   // population control: goes indoors at the next node
  dead: boolean;
}

interface Adj { to: number; edge: number }

const ZONE_KINDS: (ZoneKind | null)[] = [null, 'pedestrian', 'nightmarket', 'temple', 'arcadeStreet', 'residential', 'riverside', 'park', 'market', 'redbrick'];
const bell = (h: number, c: number, w: number): number => { let d = Math.abs(h - c); d = Math.min(d, 24 - d); return Math.exp(-(d * d) / (2 * w * w)); };

interface WorldPeds { nodeZone: Int8Array; covered: Uint8Array; roof: Uint8Array; clear: Float32Array; nearMrt: Float32Array; nearBreakfast: Float32Array; sites: Site[] }
const worldCache = new WeakMap<WorldData, WorldPeds>();

export class PedSystem implements SimSystem {
  readonly name = 'peds';
  readonly peds: Ped[] = [];
  readonly router: PedRouter;
  readonly sites: Site[];
  private adj: Adj[][] = [];
  private nodeWeight: Float32Array;
  private w: WorldPeds;
  private env: SiteEnv;
  private nextId = 1;
  maxPeds = 640;
  spawnRadius = 150;
  densityScale = 1;
  /** Activity sites (queues, worship, MRT…) on/off — tests of raw density switch them off. */
  sitesEnabled = true;
  private spawnAcc = 0;
  private siteAcc = 0;
  private occ: Int32Array[];                        // per site: ped id per spot (0 = free)
  private serveT: Float32Array;                     // per queue site: seconds to the next customer served
  private flowAcc: Float32Array;                    // per MRT exit: commuters owed
  private active: Site[] = [];
  private activeT = 0;
  private wasRaining = false;
  stats = { spawned: 0, rejectedSpawns: 0, routed: 0, routeFail: 0, wentInside: 0, served: 0 };

  private grid = new Map<number, number[]>();
  private sepCells = new Map<number, Ped[]>();
  private gkey(x: number, z: number): number { return (Math.floor(x / 40) + 1000) * 4000 + (Math.floor(z / 40) + 1000); }

  constructor(private sim: Sim) {
    const net = sim.world.roads;
    for (const n of net.pedNodes) { const k = this.gkey(n.x, n.z); const l = this.grid.get(k); if (l) l.push(n.id); else this.grid.set(k, [n.id]); }
    this.adj = net.pedNodes.map(() => []);
    net.pedEdges.forEach((e, i) => { this.adj[e.a].push({ to: e.b, edge: i }); this.adj[e.b].push({ to: e.a, edge: i }); });
    this.nodeWeight = new Float32Array(net.pedNodes.length);
    this.router = new PedRouter(net);
    this.env = { q: sim.query, net, idx: { nodes: net.pedNodes, near: (x, z, r) => this.nodesNear(x, z, r) }, props: new PropIndex(sim.world) };
    this.w = worldCache.get(sim.world) ?? this.analyseWorld();
    worldCache.set(sim.world, this.w);
    this.sites = this.w.sites;
    this.occ = this.sites.map((s) => new Int32Array(s.spots.length));
    this.serveT = new Float32Array(this.sites.length).fill(5);
    this.flowAcc = new Float32Array(this.sites.length);
  }

  /** Per-node data that only depends on the world (cached across Sim instances). */
  private analyseWorld(): WorldPeds {
    const sim = this.sim, net = sim.world.roads, N = net.pedNodes.length;
    const nodeZone = new Int8Array(N), covered = new Uint8Array(N), clear = new Float32Array(N), nearMrt = new Float32Array(N), nearBreakfast = new Float32Array(N);
    for (const n of net.pedNodes) {
      const zs = sim.query.zonesAt(n.x, n.z);
      const pick = (k: ZoneKind) => zs.find((z) => z.kind === k);
      const z = pick('nightmarket') ?? pick('pedestrian') ?? pick('temple') ?? pick('market') ?? pick('arcadeStreet') ?? null;
      nodeZone[n.id] = z ? ZONE_KINDS.indexOf(z.kind) : 0;
      clear[n.id] = clearance(sim.query, n.x, n.z);
    }
    for (const e of net.pedEdges) if (e.kind === 'arcade') { covered[e.a] = 1; covered[e.b] = 1; }
    // edges that really run under a 騎樓 roof (umbrellas fold there)
    const roof = new Uint8Array(net.pedEdges.length);
    net.pedEdges.forEach((e, i) => {
      const A = net.pedNodes[e.a], B = net.pedNodes[e.b];
      let n = 0;
      for (const t of [0.25, 0.5, 0.75]) {
        const x = A.x + (B.x - A.x) * t, z = A.z + (B.z - A.z) * t;
        const b = sim.query.buildingAt(x, z);
        if (b && b.arcade.length && clearance(sim.query, x, z, 0.5) > -0.01) n++;
      }
      roof[i] = n >= 2 ? 1 : 0;
    });
    const sites = buildSites(sim.world, this.env);
    for (const s of sites) {
      const R = s.kind === 'mrt' ? 38 : s.tag === 'breakfast' ? 24 : 0;
      if (!R) continue;
      const arr = s.kind === 'mrt' ? nearMrt : nearBreakfast;
      for (const id of this.nodesNear(s.x, s.z, R)) { const n = net.pedNodes[id]; const d = Math.hypot(n.x - s.x, n.z - s.z); if (d < R) arr[id] = Math.max(arr[id], 1 - d / R); }
    }
    return { nodeZone, covered, roof, clear, nearMrt, nearBreakfast, sites };
  }

  /** Graph nodes within a square of half-size r (grid lookup). */
  nodesNear(x: number, z: number, r: number): number[] {
    const out: number[] = [];
    const net = this.sim.world.roads;
    const b = this.sim.world.manifest.bounds;
    const gx0 = Math.floor(Math.max(x - r, b.minX - 200) / 40), gx1 = Math.floor(Math.min(x + r, b.maxX + 200) / 40);
    const gz0 = Math.floor(Math.max(z - r, b.minZ - 200) / 40), gz1 = Math.floor(Math.min(z + r, b.maxZ + 200) / 40);
    for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
      for (const id of this.grid.get((gx + 1000) * 4000 + (gz + 1000)) ?? []) { const n = net.pedNodes[id]; if (Math.abs(n.x - x) <= r && Math.abs(n.z - z) <= r) out.push(id); }
    }
    return out;
  }

  /** Density multiplier for a zone at a given hour (pillar 1: the city runs on the clock). Open sky empties in rain. */
  static zoneDensity(kind: ZoneKind | null, h: number, rain: number, covered = false): number {
    const curve = (peaks: [number, number, number][]) => { let v = 0; for (const [c, w, a] of peaks) v += a * bell(h, c, w); return v; };
    const base = 0.12 + curve([[8, 1.3, 0.8], [12.5, 1.5, 0.6], [18.5, 2.0, 0.9], [21, 2.0, 0.5]]);
    let m: number;
    switch (kind) {
      case 'nightmarket': m = 0.4 + curve([[20.5, 2.2, 8.0]]); break;
      case 'pedestrian': m = 1.2 + curve([[15, 3, 3.5], [20.5, 2.4, 7.0]]); break;
      case 'temple': m = 0.5 + curve([[7, 1.2, 2.2], [19, 1.4, 2.6]]); break;
      case 'market': m = 0.3 + curve([[8.5, 2, 3]]); break;
      case 'arcadeStreet': m = 1.2; break;
      default: m = 0.8;
    }
    // small hours: only night owls (smooth around midnight and dawn)
    const late = h >= 23 ? 1 - 0.4 * (h - 23) : h < 1 ? 0.6 - 0.35 * h : h < 4.5 ? 0.25 : h < 6 ? 0.25 + 0.75 * ((h - 4.5) / 1.5) : 1;
    const wet = Math.min(1, rain * 1.4);
    return base * m * late * (1 - (covered ? 0.22 : 0.74) * wet);
  }

  /** Extra people near MRT exits (rush hours) and breakfast shops (mornings). */
  static attractorBonus(h: number): { mrt: number; breakfast: number } {
    const mrt = h >= 0.5 && h < 6 ? 0 : 2.6 * bell(h, 8.1, 0.8) + 2.0 * bell(h, 18.1, 1.0) + 0.35;
    const breakfast = h >= 5.5 && h < 11 ? 2.2 * bell(h, 7.4, 1.3) : 0;
    return { mrt, breakfast };
  }

  step(sim: Sim, _input: InputFrame): void {
    void _input;
    const pp = sim.player.pos;
    const h = sim.clock.state.hours, rain = sim.clock.weather.rain;
    this.spawnAcc += DT;
    if (this.spawnAcc > 0.25) { this.spawnAcc = 0; this.respawn(pp.x, pp.z, h, rain); }
    this.siteAcc += DT;
    if (this.siteAcc > 0.5) { this.siteAcc = 0; if (this.sitesEnabled) { this.compactQueues(); this.manageSites(sim, h, rain); } }
    if ((sim.tick % 120) === 0) this.streetShow(sim, h, rain);
    const raining = rain > 0.15;
    if (raining && !this.wasRaining) this.rainStarts(sim);
    this.wasRaining = raining;
    const net = sim.world.roads;
    const tick = sim.tick;
    for (let i = 0; i < this.peds.length; i++) {
      const p = this.peds[i];
      p.px = p.x; p.pz = p.z; p.ph = p.heading;
      // feet on the ground: curbs, arcade floors and steps are raised; staggered ray casts (~3 Hz per ped)
      if (p.gy < 0 || ((tick + p.id) % 20) === 0) p.gy = sim.phys.groundY(p.x, p.z, 2);
      if (p.state === 'fall') { p.timer -= DT; if (p.timer <= 0) { p.state = 'shout'; p.timer = 1.6; } continue; }
      if (p.task && p.task.phase !== 'route') {
        if (this.stepTask(p, raining)) i--;
        continue;
      }
      if (p.state === 'perform') { p.phase += DT * 7; p.timer -= DT; if (p.timer <= 0) p.state = 'walk'; else continue; }
      if (p.state === 'shout' || p.state === 'film' || p.state === 'idle' || p.state === 'worship' || p.state === 'queue' || p.state === 'watch' || p.state === 'exercise' || p.state === 'gather') {
        p.timer -= DT; if (p.timer <= 0) p.state = 'walk';
        if (p.state !== 'walk') { p.umbrella = raining && p.umb && !this.w.roof[p.edge]; continue; }
      }
      if (p.state === 'flee') { p.timer -= DT; if (p.timer <= 0) p.state = 'walk'; }
      const e: PedEdge = net.pedEdges[p.edge];
      // wait at signalised crossings until the ped group is green
      if (e.kind === 'crossing' && e.signal >= 0 && p.t < 0.3 && p.state !== 'flee') {
        const green = sim.signals ? sim.signals.pedGreen(e.signal, e.group) : true;
        if (!green) { p.state = 'wait'; p.speed = 0; p.umbrella = raining && p.umb && !this.w.roof[p.edge]; this.placeOnEdge(p); continue; }
        if (p.state === 'wait') p.state = 'walk';
      }
      const roof = this.w.roof[p.edge] === 1;
      p.umbrella = raining && p.umb && !roof;
      // caught in the rain without an umbrella: hurry
      const hurry = raining && !p.umbrella && !roof ? 1.3 : 1;
      const sp = p.state === 'flee' ? p.baseSpeed * 2.6 : p.baseSpeed * hurry;
      p.speed = sp;
      p.t += sp * DT;
      p.phase += sp * DT * 3.2;
      if (p.t >= e.len) {
        // arrive at node b, pick next edge
        p.t -= e.len;
        if (p.leave && p.state === 'walk') { this.removeAt(i--); this.stats.wentInside++; continue; }
        if (p.route) {
          if (p.routeI >= p.route.length - 1) {
            p.reached = p.route[p.route.length - 1];
            p.route = null;
            if (p.task && p.task.phase === 'route') { p.task.phase = 'in'; p.t = 0; continue; }
          } else {
            const nx = p.route[++p.routeI];
            const ed = this.router.edgeBetween(p.b, nx);
            if (ed >= 0) { p.a = p.b; p.b = nx; p.edge = ed; }
            else { p.route = null; if (p.task) this.dropTask(p); }
          }
        }
        if (!p.route) {
          const next = this.pickNext(p.b, p.a, sim, raining);
          if (next) { p.a = p.b; p.b = next.to; p.edge = next.edge; }
          else { const t = p.a; p.a = p.b; p.b = t; }
          if (!p.task && sim.rng.chance(0.06) && p.state === 'walk') { p.state = 'idle'; p.timer = sim.rng.range(2, 9); }
        }
      }
      this.placeOnEdge(p);
    }
    if ((tick & 1) === 0) this.separate();
  }

  /** Position from the graph state (lateral lane per ped so crowds don't walk single-file) + easing offset. */
  private placeOnEdge(p: Ped): void {
    const net = this.sim.world.roads;
    const A = net.pedNodes[p.a], B = net.pedNodes[p.b];
    const ed = net.pedEdges[p.edge];
    const len = Math.max(0.01, ed.len);
    const k = Math.min(1, p.t / len);
    const dx = (B.x - A.x) / len, dz = (B.z - A.z) / len;
    const lat = PedSystem.lateral(p.look, ed.kind);
    if (p.ox !== 0 || p.oz !== 0) {
      const f = Math.exp(-0.9 * DT); p.ox *= f; p.oz *= f;
      if (Math.abs(p.ox) + Math.abs(p.oz) < 0.01) { p.ox = 0; p.oz = 0; }
    }
    p.x = A.x + (B.x - A.x) * k - dz * lat + p.ox;
    p.z = A.z + (B.z - A.z) * k + dx * lat + p.oz;
    p.heading = Math.atan2(dx, dz);
  }
  static lateral(look: number, kind: PedEdge['kind']): number { return ((look % 7) - 3) * (kind === 'plaza' ? 0.85 : kind === 'footway' ? 0.42 : 0.3); }

  /** Off-graph errand: walk in, do the activity, walk out. Returns true if the ped was removed. */
  private stepTask(p: Ped, raining: boolean): boolean {
    const t = p.task!;
    // interrupted by something on the street (a crash to film, a scare, a tumble): give up the errand
    if (p.state === 'flee') { this.dropTask(p); return false; }
    if (p.state === 'shout' || p.state === 'film' || p.state === 'watch') {
      p.timer -= DT; p.speed = 0;
      if (p.timer <= 0) { p.state = 'walk'; if (t.site >= 0) this.finishTask(p); else t.phase = 'in'; }
      return false;
    }
    p.umbrella = raining && p.umb && !(t.phase === 'act' && t.covered);
    if (t.phase === 'in' || t.phase === 'out') {
      const tx = t.phase === 'in' ? t.x : t.enter ? t.ex : this.sim.world.roads.pedNodes[t.anchor].x;
      const tz = t.phase === 'in' ? t.z : t.enter ? t.ez : this.sim.world.roads.pedNodes[t.anchor].z;
      const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
      const sp = p.baseSpeed * (t.phase === 'in' && t.act === 'queue' && d < 1.2 ? 0.6 : 1);
      p.state = 'walk';
      if (d > sp * DT) {
        p.x += (dx / d) * sp * DT; p.z += (dz / d) * sp * DT;
        p.heading = Math.atan2(dx, dz); p.speed = sp; p.phase += sp * DT * 3.2;
        return false;
      }
      p.x = tx; p.z = tz; p.speed = 0;
      if (t.phase === 'in') {
        if (t.act === 'walk') { if (t.enter) { this.remove(p); return true; } t.phase = 'out'; return false; }
        t.phase = 'act'; p.state = t.act; p.heading = t.h; p.timer = 0;
        t.covered = !!this.sim.query.buildingAt(t.x, t.z);
        return false;
      }
      // out: inside (shop, station, home) or back on the graph
      if (t.enter) { this.remove(p); return true; }
      this.rejoin(p, t.anchor);
      return false;
    }
    // at the spot
    if (p.state !== t.act) p.state = t.act;
    p.speed = 0;
    if (t.act === 'exercise') p.phase += DT * 1.6;
    else if (t.act === 'worship') p.phase += DT * 1.2;
    p.heading += wrapAngle(t.h - p.heading) * Math.min(1, DT * 4);
    t.dur -= DT;
    if (t.dur <= 0) this.finishTask(p);
    // nudged off the spot (crowd pressure) or the queue moved up: step back in
    else if (Math.abs(p.x - t.x) + Math.abs(p.z - t.z) > 0.35) { t.phase = 'in'; }
    return false;
  }

  /** Back onto the graph at `node`, easing any lateral offset so nothing pops. */
  private rejoin(p: Ped, node: number): void {
    const t = p.task;
    p.task = null; p.route = null;
    if (t && t.site >= 0) this.freeSlot(t.site, p.id);
    const next = this.pickNext(node, -1, this.sim, this.sim.clock.weather.rain > 0.15);
    if (!next) return;
    const x = p.x, z = p.z;
    p.a = node; p.b = next.to; p.edge = next.edge; p.t = 0; p.ox = 0; p.oz = 0;
    p.state = 'walk';
    this.placeOnEdge(p);
    p.ox = x - p.x; p.oz = z - p.z; p.x = x; p.z = z;
    // commuters out of the MRT head somewhere on purpose
    const dest = this.pendingWalk.get(p.id);
    if (dest !== undefined) { this.pendingWalk.delete(p.id); this.walkTo(p, dest); }
  }

  /** Abandon the errand where we stand (fleeing): rejoin the graph at the anchor with an easing offset. */
  private dropTask(p: Ped): void {
    const t = p.task;
    if (!t) return;
    if (t.phase === 'route') { if (t.site >= 0) this.freeSlot(t.site, p.id); p.task = null; p.route = null; return; }
    this.rejoin(p, t.anchor);
  }

  /** The activity is over: walk out (into the shop/station/home if `enter`, else back to the graph). */
  finishTask(p: Ped): void {
    const t = p.task; if (!t) return;
    if (t.site >= 0) this.freeSlot(t.site, p.id);
    t.site = -2; // detached from the site; just walking out
    t.phase = 'out'; p.state = 'walk';
  }

  /** Give a ped an errand. From the graph it routes to the anchor first unless the spot is close and in plain sight. */
  assignTask(p: Ped, task: Omit<PedTask, 'phase' | 'covered'>, direct = false): boolean {
    const full: PedTask = { ...task, phase: 'route', covered: false };
    if (direct) { full.phase = 'in'; p.route = null; p.task = full; return true; }
    const r = this.router.route(p.b, task.anchor, { rain: this.sim.clock.weather.rain, maxExpand: 2500 });
    if (!r) { this.stats.routeFail++; return false; }
    this.stats.routed++;
    p.route = r; p.routeI = 0; p.task = full; p.state = 'walk';
    return true;
  }

  /** Send a ped (no errand) along the shortest path to a node. */
  walkTo(p: Ped, node: number): boolean {
    const r = this.router.route(p.b, node, { rain: this.sim.clock.weather.rain });
    if (!r) { this.stats.routeFail++; return false; }
    this.stats.routed++;
    p.route = r; p.routeI = 0; p.reached = -1;
    if (p.state === 'idle' || p.state === 'wait') p.state = 'walk';
    return true;
  }

  /** Personal space: push overlapping pedestrians apart (through their off-path offsets, which ease back). */
  private separate(): void {
    const R = 0.55, R2 = R * R;
    const cells = this.sepCells; cells.clear();
    for (const p of this.peds) {
      if (p.state === 'fall') continue;
      const k = (Math.floor(p.x / R) + 4096) * 8192 + (Math.floor(p.z / R) + 4096);
      const l = cells.get(k); if (l) l.push(p); else cells.set(k, [p]);
    }
    const planted = (p: Ped) => !!p.task && p.task.phase === 'act';
    for (const p of this.peds) {
      if (p.state === 'fall') continue;
      const cx = Math.floor(p.x / R), cz = Math.floor(p.z / R);
      for (let ix = cx - 1; ix <= cx + 1; ix++) for (let iz = cz - 1; iz <= cz + 1; iz++) {
        const l = cells.get((ix + 4096) * 8192 + (iz + 4096)); if (!l) continue;
        for (const q of l) {
          if (q.id <= p.id) continue;
          const dx = q.x - p.x, dz = q.z - p.z, d2 = dx * dx + dz * dz;
          if (d2 >= R2) continue;
          const d = Math.sqrt(d2) || 0.01, push = (R - d) * 0.5;
          const ux = d2 > 1e-6 ? dx / d : 1, uz = d2 > 1e-6 ? dz / d : 0;
          // people holding a spot (queue, worship) stand their ground; passers-by step around them
          const pp = planted(p), qp = planted(q);
          if (pp && qp) continue;
          const fp = pp ? 0 : qp ? 2 : 1, fq = qp ? 0 : pp ? 2 : 1;
          // cap accumulated offsets so nobody gets shoved through a wall
          if (fp && Math.abs(p.ox) < 1.2 && Math.abs(p.oz) < 1.2) this.displace(p, -ux * push * fp, -uz * push * fp);
          if (fq && Math.abs(q.ox) < 1.2 && Math.abs(q.oz) < 1.2) this.displace(q, ux * push * fq, uz * push * fq);
        }
      }
    }
  }

  private pickNext(node: number, from: number, sim: Sim, raining: boolean): Adj | null {
    const opts = this.adj[node];
    if (!opts.length) return null;
    if (opts.length === 1) return opts[0];
    // prefer not to turn back; weight by destination node density; in rain keep under the 騎樓
    const edges = sim.world.roads.pedEdges;
    let total = 0;
    const w: number[] = [];
    for (const o of opts) {
      const k = edges[o.edge].kind, roofed = this.w.roof[o.edge] === 1;
      // in rain people head for cover — even turning back to the arcade they just left
      let v = (o.to === from && !(raining && roofed) ? 0.05 : 1) * (0.3 + (this.nodeWeight[o.to] || 0.5));
      if (raining) v *= roofed ? 8 : k === 'arcade' ? 5 : k === 'crossing' ? 1 : 0.35;
      w.push(v); total += v;
    }
    let r = sim.rng.next() * total;
    for (let i = 0; i < opts.length; i++) { r -= w[i]; if (r <= 0) return opts[i]; }
    return opts[opts.length - 1];
  }

  /** Fill the neighbourhood instantly (game start, teleports, bookmarks). */
  prewarm(): void {
    const pp = this.sim.player.pos;
    const h = this.sim.clock.state.hours, rain = this.sim.clock.weather.rain;
    this.near = true;
    for (let i = 0; i < 60; i++) this.respawn(pp.x, pp.z, h, rain, 40);
    if (this.sitesEnabled) { this.refreshActive(); this.fillSites(h, rain); }
    this.near = false;
    for (const p of this.peds) { p.px = p.x; p.pz = p.z; }
  }
  private near = false;

  private respawn(px: number, pz: number, h: number, rain: number, burst = 12): void {
    const net = this.sim.world.roads;
    const R = this.spawnRadius;
    // despawn far peds
    for (let i = this.peds.length - 1; i >= 0; i--) {
      const p = this.peds[i];
      if (Math.hypot(p.x - px, p.z - pz) > R + 40) this.removeAt(i);
    }
    // density table for this hour/weather: [zone][covered]
    const table = new Float32Array(ZONE_KINDS.length * 2);
    ZONE_KINDS.forEach((k, i) => { table[i * 2] = PedSystem.zoneDensity(k, h, rain, false); table[i * 2 + 1] = PedSystem.zoneDensity(k, h, rain, true); });
    const bonus = PedSystem.attractorBonus(h);
    const wet = 1 - 0.5 * Math.min(1, rain * 1.4);
    const W = this.w;
    // desired count from the density of nodes in the radius (grid lookup); spawn by weighted sampling
    let want = 0;
    const cands: number[] = [], cw: number[] = [];
    const b = this.sim.world.manifest.bounds;
    const gx0 = Math.floor((Math.max(px - R, b.minX - 200)) / 40), gx1 = Math.floor((Math.min(px + R, b.maxX + 200)) / 40);
    const gz0 = Math.floor((Math.max(pz - R, b.minZ - 200)) / 40), gz1 = Math.floor((Math.min(pz + R, b.maxZ + 200)) / 40);
    for (let gx = gx0; gx <= gx1; gx++) for (let gz = gz0; gz <= gz1; gz++) {
      const l = this.grid.get((gx + 1000) * 4000 + (gz + 1000));
      if (!l) continue;
      for (const id of l) {
        const n = net.pedNodes[id];
        const d = Math.hypot(n.x - px, n.z - pz);
        if (d > R) continue;
        const dens = table[W.nodeZone[id] * 2 + W.covered[id]] + (bonus.mrt * W.nearMrt[id] + bonus.breakfast * W.nearBreakfast[id]) * wet;
        this.nodeWeight[id] = dens;
        // nearer neighbourhoods matter more for what the player sees
        const wd = dens * (d < 70 ? 1.6 : 1);
        want += wd;
        if ((this.near ? d > 2 : d > 28) && this.adj[id].length && W.clear[id] > -2) { cands.push(id); cw.push(wd + (cw.length ? cw[cw.length - 1] : 0)); }
      }
    }
    const target = Math.min(this.maxPeds, Math.round(want * 0.24 * this.densityScale + 8 * Math.min(1, this.densityScale)));
    this.target = target;
    let toAdd = Math.min(burst, target - this.peds.length);
    const total = cw.length ? cw[cw.length - 1] : 0;
    let guard = toAdd * 3;
    while (toAdd > 0 && total > 0 && guard-- > 0) {
      const r = this.sim.rng.next() * total;
      let lo = 0, hi = cw.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (cw[mid] < r) lo = mid + 1; else hi = mid; }
      const node = cands[lo];
      if (this.spawnAt(node, h, rain, ZONE_KINDS[W.nodeZone[node]])) toAdd--;
    }
    // too many for the hour/weather (dusk → night, a downpour): people go inside, out of the player's sight
    const excess = this.peds.length - target;
    if (excess > Math.max(3, target * 0.1)) {
      let n = Math.max(1, Math.round(excess * 0.06));
      const raining = rain > 0.15;
      const start = this.sim.rng.int(0, this.peds.length - 1);
      for (let k = 0; k < this.peds.length && n > 0; k++) {
        const p = this.peds[(start + k) % this.peds.length];
        if (p.task || p.route || p.leave || p.state !== 'walk' || p.carrying) continue;
        if (Math.hypot(p.x - px, p.z - pz) < 32) continue;
        if (raining && net.pedEdges[p.edge].kind === 'arcade' && this.sim.rng.chance(0.75)) continue;
        p.leave = true; n--;
      }
    }
  }
  /** Population target of the last respawn pass (tests, debug). */
  target = 0;

  /** Pick who walks the streets at this hour. */
  private pickType(h: number, zone: ZoneKind | null): PedType {
    const rng = this.sim.rng;
    if (zone === 'temple') return rng.weighted<PedType>(['elder', 'adult', 'tourist'], [5, 3, 1]);
    if (zone === 'pedestrian') return rng.weighted<PedType>(['student', 'adult', 'tourist', 'office'], [5, 3, 2, 1]);
    if (h >= 4.5 && h < 7.5) return rng.weighted<PedType>(['elder', 'office', 'student', 'adult', 'resident'], [6, 1.5, 1, 2, 1.5]);   // 晨運 time
    if (h >= 7.5 && h < 9.5) return rng.weighted<PedType>(['office', 'student', 'elder', 'adult'], [5, 4, 2.5, 2]);                     // commute
    if (h >= 22 || h < 4.5) return rng.weighted<PedType>(['adult', 'student', 'office', 'resident', 'tourist', 'elder'], [4, 2, 1, 2, 1, 0.5]);
    return rng.weighted<PedType>(['adult', 'office', 'student', 'elder', 'tourist', 'resident'], [4, 2, 2, 2, 1, 2]);
  }

  private makePed(node: number, edge: number, to: number, t: number, type: PedType, rain: number): Ped {
    const rng = this.sim.rng;
    const n = this.sim.world.roads.pedNodes[node];
    const base = type === 'elder' ? rng.range(0.85, 1.1) : type === 'student' ? rng.range(1.2, 1.5) : rng.range(1.05, 1.4);
    const umb = rng.chance(0.85);
    return {
      id: this.nextId++, a: node, b: to, edge, t, x: n.x, z: n.z, heading: 0, px: n.x, pz: n.z, ph: 0,
      speed: base, baseSpeed: base, state: 'walk', timer: 0, type, look: rng.int(0, 1 << 20), umbrella: rain > 0.15 && umb, umb, phase: rng.range(0, 6.28),
      witness: -1, fearX: 0, fearZ: 0, carrying: 0, ox: 0, oz: 0, gy: -1, route: null, routeI: 0, reached: -1, task: null, leave: false, dead: false,
    };
  }

  /** Spawn on the graph next to `node`, never inside or against a wall (≥ 0.3 m clear). */
  spawnAt(node: number, h: number, rain: number, zone: ZoneKind | null, type?: PedType): Ped | null {
    const net = this.sim.world.roads;
    const rng = this.sim.rng;
    if (!this.adj[node].length) return null;
    const ty = type ?? this.pickType(h, zone);
    for (let attempt = 0; attempt < 4; attempt++) {
      const o = this.adj[node][rng.int(0, this.adj[node].length - 1)];
      const L = net.pedEdges[o.edge].len;
      const p = this.makePed(node, o.edge, o.to, attempt === 3 ? 0 : rng.range(0, L), ty, rain);
      if (attempt >= 2) p.look -= (p.look % 7) - 3; // centre lane
      this.placeOnEdge(p);
      if (clearance(this.sim.query, p.x, p.z) < 0.3) { this.nextId--; continue; }
      p.px = p.x; p.pz = p.z; p.ph = p.heading;
      this.peds.push(p);
      this.stats.spawned++;
      return p;
    }
    this.stats.rejectedSpawns++;
    return null;
  }

  /** 西門町 street performer (15:00–23:00, dry): a dancer and a ring of 8–12 spectators, some filming. */
  private performerId = -1;
  private streetShow(sim: Sim, h: number, rain: number): void {
    const spot = sim.world.manifest.places.find((q) => q.id === 'performer');
    if (!spot) return;
    const pp = sim.player.pos;
    const active = h >= 15 && h < 23 && rain < 0.2 && Math.hypot(pp.x - spot.x, pp.z - spot.z) < 220;
    const perf = this.peds.find((q) => q.id === this.performerId);
    if (!active) { if (perf) { perf.state = 'walk'; this.performerId = -1; } return; }
    const rng = sim.rng;
    if (!perf || perf.state !== 'perform') {
      const p = this.spawnNear(spot.x, spot.z);
      if (!p) return;
      p.state = 'perform'; p.timer = 1e6; p.type = 'student'; p.umbrella = false; p.heading = rng.range(0, 6.28);
      this.performerId = p.id;
    }
    const watchers = this.peds.filter((q) => q.state === 'watch' && Math.hypot(q.x - spot.x, q.z - spot.z) < 7);
    const want = 8 + Math.floor(((sim.tick / 3600) % 5));
    for (let i = watchers.length; i < want; i++) {
      const a = rng.range(0, Math.PI * 2), r = rng.range(3.0, 4.6);
      const x = spot.x + Math.sin(a) * r, z = spot.z + Math.cos(a) * r;
      if (sim.query.buildingAt(x, z)) continue;
      const w = this.spawnNear(x, z);
      if (!w) continue;
      w.heading = Math.atan2(spot.x - x, spot.z - z); w.umbrella = false;
      if (rng.chance(0.3)) { w.state = 'film'; w.timer = rng.range(20, 60); } else { w.state = 'watch'; w.timer = rng.range(30, 120); }
    }
  }

  /** Push a ped off its path by (dx,dz); it eases back while walking. */
  displace(p: Ped, dx: number, dz: number): void { p.x += dx; p.z += dz; p.ox += dx; p.oz += dz; }

  /** Nearest graph node to (x,z) (≤ 45 m), optionally requiring a clear straight line to it. */
  nearestNode(x: number, z: number, maxD = 45): number {
    const net = this.sim.world.roads;
    let best = -1, bd = maxD;
    const gx = Math.floor(x / 40), gz = Math.floor(z / 40);
    for (let ix = gx - 1; ix <= gx + 1; ix++) for (let iz = gz - 1; iz <= gz + 1; iz++) {
      const l = this.grid.get((ix + 1000) * 4000 + (iz + 1000)); if (!l) continue;
      for (const id of l) { const n = net.pedNodes[id]; const d = Math.hypot(n.x - x, n.z - z); if (d < bd && this.adj[id].length) { bd = d; best = id; } }
    }
    return best;
  }

  /** Move (x,z) out of walls so it is ≥ `min` m clear (spawns are never inside buildings). Row houses share walls,
   * so instead of pushing out of one footprint (into the next) search outward for the nearest clear spot. */
  private clearPoint(x: number, z: number, min = 0.32): [number, number] {
    const q = this.sim.query;
    if (clearance(q, x, z) >= min) return [x, z];
    for (let r = 0.35; r <= 9; r += 0.35) {
      const n = Math.max(8, Math.round(r * 10));
      let best: [number, number] | null = null, bc = -Infinity;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2, px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
        const c = clearance(q, px, pz);
        if (c >= min && c > bc) { bc = c; best = [px, pz]; }
      }
      if (best) return best;
    }
    return [x, z];
  }

  /** Spawn a pedestrian standing at (x,z) (e.g. an evicted driver), attached to the nearest ped-graph node. */
  spawnNear(x: number, z: number): Ped | null {
    const best = this.nearestNode(x, z);
    if (best < 0) return null;
    const h = this.sim.clock.state.hours, rain = this.sim.clock.weather.rain;
    const o = this.adj[best][this.sim.rng.int(0, this.adj[best].length - 1)];
    const p = this.makePed(best, o.edge, o.to, 0, this.pickType(h, ZONE_KINDS[this.w.nodeZone[best]]), rain);
    this.placeOnEdge(p);
    this.peds.push(p);
    this.stats.spawned++;
    p.state = 'idle'; p.timer = 1;
    const [cx, cz] = this.clearPoint(x, z);
    this.displace(p, cx - p.x, cz - p.z);
    p.px = p.x; p.pz = p.z;
    return p;
  }

  /** A person standing at (x,z) off the graph (stepping out of a doorway / the MRT), rejoining later at `anchor`. */
  spawnDetached(x: number, z: number, heading: number, type: PedType, anchor: number): Ped | null {
    if (anchor < 0 || !this.adj[anchor].length) return null;
    const [cx, cz] = this.clearPoint(x, z);
    const o = this.adj[anchor][0];
    const p = this.makePed(anchor, o.edge, o.to, 0, type, this.sim.clock.weather.rain);
    p.x = cx; p.z = cz; p.px = cx; p.pz = cz; p.heading = heading; p.ph = heading;
    this.peds.push(p);
    this.stats.spawned++;
    return p;
  }

  /** Called by vehicle/crime systems: knock a ped down (comedic tumble, no injury). */
  knockDown(p: Ped, fromX: number, fromZ: number): void {
    p.state = 'fall'; p.timer = 2.2 + this.sim.rng.range(0, 2);
    p.fearX = fromX; p.fearZ = fromZ;
  }

  remove(p: Ped): void { const i = this.peds.indexOf(p); if (i >= 0) this.removeAt(i); }
  private removeAt(i: number): void {
    const p = this.peds[i];
    if (p.task && p.task.site >= 0) this.freeSlot(p.task.site, p.id);
    p.dead = true;
    this.pendingWalk.delete(p.id);
    this.peds.splice(i, 1);
  }

  // ------------------------------------------------------------------ activity sites

  /** Sites around the player, nearest first (they get visitors first when the budget is short). */
  private refreshActive(): void {
    const pp = this.sim.player.pos, R = this.spawnRadius + 10;
    const d = (s: Site) => Math.hypot(s.cx - pp.x, s.cz - pp.z);
    this.active = this.sites.filter((s) => Math.abs(s.cx - pp.x) < R && Math.abs(s.cz - pp.z) < R && d(s) < R).sort((a, b) => d(a) - d(b));
  }
  /** At most this many people are busy at sites (the rest of the crowd keeps walking). Dawn (晨運, temples,
   * breakfast) and the small hours (convenience stores) are mostly *about* those places. */
  private siteBudget(h: number): number {
    const f = h >= 5 && h < 9 ? 0.45 : h >= 22.5 || h < 5 ? 0.4 : 0.24;
    return Math.max(8, Math.round(this.target * f));
  }
  /** Every site near the player gets a few visitors before the nearest ones fill up completely (a 晨運 group is
   * not a group with two people in it). */
  private floor(s: Site): number {
    const pp = this.sim.player.pos;
    if (Math.hypot(s.cx - pp.x, s.cz - pp.z) > 60) return 0; // out of sight: first come, first served
    return s.kind === 'exercise' ? 6 : s.kind === 'loiter' ? 1 : 3;
  }

  private occupants(s: Site): number { let n = 0; for (const id of this.occ[s.id]) if (id) n++; return n; }

  /** Lines close up: drop occupants who left a queue without freeing their spot (pulled away to watch a busker,
   *  fled, recycled), move everyone behind them forward keeping their order, and put latecomers at the back. */
  private compactQueues(): void {
    let byId: Map<number, Ped> | null = null;
    for (const s of this.sites) {
      if (s.kind !== 'queue') continue;
      const o = this.occ[s.id];
      let any = false; for (const id of o) if (id) { any = true; break; }
      if (!any) continue;
      byId ??= new Map(this.peds.map((p) => [p.id, p]));
      const live: Ped[] = [];
      for (const id of o) { if (!id) continue; const q = byId.get(id); if (q && q.task && q.task.site === s.id) live.push(q); }
      // people already standing in line keep their order at the front; anyone still walking up joins behind them
      live.sort((a, b) => (a.state === 'queue' ? 0 : 1) - (b.state === 'queue' ? 0 : 1) || a.task!.slot - b.task!.slot);
      for (let k = 0; k < o.length; k++) {
        const q = live[k];
        o[k] = q ? q.id : 0;
        if (q && q.task!.slot !== k) { q.task!.slot = k; const sp = s.spots[k]; q.task!.x = sp.x; q.task!.z = sp.z; q.task!.h = sp.h; if (q.task!.phase === 'act') q.task!.phase = 'in'; }
      }
    }
  }

  private freeSlot(site: number, pedId: number): void {
    const o = this.occ[site];
    const i = o.indexOf(pedId);
    if (i < 0) return;
    o[i] = 0;
    const s = this.sites[site];
    if (s.kind !== 'queue') return;
    // the line moves up
    for (let k = i + 1; k < o.length; k++) {
      if (!o[k]) continue;
      const q = this.peds.find((x) => x.id === o[k]);
      o[k - 1] = o[k]; o[k] = 0;
      if (q && q.task && q.task.site === site) { q.task.slot = k - 1; const sp = s.spots[k - 1]; q.task.x = sp.x; q.task.z = sp.z; q.task.h = sp.h; if (q.task.phase === 'act') q.task.phase = 'in'; }
    }
  }

  /** Activity a site's visitors perform, and for how long. */
  private actFor(s: Site): { act: PedState; dur: number; enter: boolean } {
    const rng = this.sim.rng;
    switch (s.kind) {
      case 'queue': return { act: 'queue', dur: Infinity, enter: false };
      case 'worship': return { act: 'worship', dur: rng.range(25, 75), enter: false };
      case 'loiter': return { act: 'idle', dur: rng.range(25, 90), enter: rng.chance(0.5) };
      case 'exercise': return { act: 'exercise', dur: rng.range(120, 300), enter: false };
      default: return { act: 'walk', dur: 0, enter: true };
    }
  }

  private typeFor(s: Site, h: number): PedType {
    const rng = this.sim.rng;
    switch (s.tag) {
      case 'temple': return rng.weighted<PedType>(['elder', 'adult', 'resident', 'tourist'], [5, 3, 2, 1.5]);
      case 'park': return 'elder';
      case 'breakfast': return rng.weighted<PedType>(['office', 'student', 'elder', 'resident'], [4, 3, 2, 2]);
      case 'convenience': return h >= 22 || h < 5 ? rng.weighted<PedType>(['adult', 'student', 'resident', 'office'], [4, 3, 2, 1]) : this.pickType(h, null);
      case 'friedchicken': case 'bubbletea': return rng.weighted<PedType>(['student', 'adult', 'tourist', 'office'], [5, 3, 2, 1]);
      default: return this.pickType(h, null);
    }
  }

  private freeSpot(s: Site): number {
    const o = this.occ[s.id];
    if (s.kind === 'queue') { for (let i = 0; i < o.length; i++) if (!o[i]) return i; return -1; }
    const free: number[] = [];
    for (let i = 0; i < o.length; i++) if (!o[i]) free.push(i);
    return free.length ? free[this.sim.rng.int(0, free.length - 1)] : -1;
  }

  private taskFor(s: Site, slot: number): Omit<PedTask, 'phase' | 'covered'> {
    const sp = s.spots[slot];
    const a = this.actFor(s);
    return { site: s.id, slot, x: sp.x, z: sp.z, h: sp.h, act: a.act, dur: a.dur, anchor: s.anchor, enter: a.enter, ex: s.x, ez: s.z };
  }

  /** Bring one more visitor: a passer-by near the site, or a newcomer from round the corner. */
  private recruit(s: Site, h: number, rain: number): boolean {
    const slot = this.freeSpot(s); if (slot < 0) return false;
    const net = this.sim.world.roads;
    const an = net.pedNodes[s.anchor];
    let best: Ped | null = null, bd = 42;
    for (const p of this.peds) {
      if (p.task || p.route || p.leave || p.state !== 'walk' || p.carrying || p.id === this.performerId) continue;
      if (Math.abs(p.x - an.x) > bd || Math.abs(p.z - an.z) > bd) continue;
      const d = Math.hypot(p.x - an.x, p.z - an.z);
      if (d < bd) { bd = d; best = p; }
    }
    let p = best;
    if (!p) {
      // newcomers only while the street is below its head count for the hour
      if (this.peds.length >= Math.min(this.maxPeds, this.target)) return false;
      const pp = this.sim.player.pos;
      const cands = this.nodesNear(an.x, an.z, 45).filter((id) => {
        const n = net.pedNodes[id]; const d = Math.hypot(n.x - an.x, n.z - an.z);
        return d > 12 && d < 45 && this.w.clear[id] >= 0.3 && Math.hypot(n.x - pp.x, n.z - pp.z) > 28 && this.router.comp[id] === this.router.comp[s.anchor];
      });
      if (!cands.length) return false;
      p = this.spawnAt(cands[this.sim.rng.int(0, cands.length - 1)], h, rain, null, this.typeFor(s, h));
      if (!p) return false;
    }
    if (!this.assignTask(p, this.taskFor(s, slot))) return false;
    this.occ[s.id][slot] = p.id;
    return true;
  }

  /** Prewarm: sites already busy when the player arrives (spawned standing at their spots). */
  private fillSites(h: number, rain: number): void {
    let used = 0; for (const s of this.active) used += this.occupants(s);
    const budget = this.siteBudget(h);
    for (const pass of [0, 1]) for (const s of this.active) {
      if (s.kind === 'mrt') continue;
      const want = pass === 0 ? Math.min(siteDemand(s, h, rain), this.floor(s)) : siteDemand(s, h, rain);
      const cap = pass === 0 ? budget * 1.3 : budget;
      let n = this.occupants(s);
      for (let guard = 0; n < want && guard < s.spots.length && used < cap; guard++, used++) {
        const slot = this.freeSpot(s); if (slot < 0) break;
        const sp = s.spots[slot];
        const p = this.spawnDetached(sp.x, sp.z, sp.h, this.typeFor(s, h), s.anchor);
        if (!p) break;
        const task = this.taskFor(s, slot);
        task.dur = Number.isFinite(task.dur) ? this.sim.rng.range(0.2, 1) * task.dur : task.dur;
        this.assignTask(p, task, true);
        p.task!.phase = 'act'; p.state = task.act; p.heading = sp.h;
        p.task!.covered = !!this.sim.query.buildingAt(sp.x, sp.z);
        this.occ[s.id][slot] = p.id; n++;
      }
    }
  }

  private manageSites(sim: Sim, h: number, rain: number): void {
    this.activeT -= 0.5;
    if (this.activeT <= 0) { this.activeT = 2; this.refreshActive(); }
    const rng = sim.rng;
    const flow = mrtFlow(h) * (rain > 0.3 ? 0.8 : 1) * Math.min(1, this.densityScale);
    // the crowd may have been cleared from outside (teleport / bookmark): forget visitors who no longer exist
    const live = new Set<number>(); for (const p of this.peds) live.add(p.id);
    for (const s of this.active) { const o = this.occ[s.id]; for (let k = 0; k < o.length; k++) if (o[k] && !live.has(o[k])) this.freeSlot(s.id, o[k]); }
    let used = 0; for (const s of this.active) used += this.occupants(s);
    const budget = this.siteBudget(h);
    for (const s of this.active) {
      if (s.kind === 'mrt') { this.mrtExit(s, flow, h, rain); continue; }
      const want = siteDemand(s, h, rain);
      const have = this.occupants(s);
      if (have < want && (used < budget || (have < Math.min(want, this.floor(s)) && used < budget * 1.3))) { if (this.recruit(s, h, rain)) used++; }
      else if (have > want + (s.kind === 'queue' ? 1 : 0)) {
        // closing time, a downpour, or simply too many: someone gives up and walks on (the end of the line first)
        const o = this.occ[s.id];
        for (let k = o.length - 1; k >= 0; k--) {
          if (!o[k]) continue;
          const p = this.peds.find((x) => x.id === o[k]);
          if (p && p.task && (p.task.phase === 'act' || p.task.phase === 'route')) { if (p.task.phase === 'route') this.dropTask(p); else this.finishTask(p); used--; break; }
        }
      }
      if (s.kind === 'queue') {
        // the counter serves the head of the line; they walk off with a 雞排 / 珍奶
        const o = this.occ[s.id];
        const head = o[0] ? this.peds.find((p) => p.id === o[0]) : undefined;
        if (head && head.task && head.task.phase === 'act') {
          this.serveT[s.id] -= 0.5;
          if (this.serveT[s.id] <= 0) { this.serveT[s.id] = rng.range(5, 14) * (have > want + 1 ? 0.5 : 1); this.finishTask(head); this.stats.served++; }
        }
      }
    }
  }

  /** Commuters stream out of the station and others walk in. */
  private mrtExit(s: Site, flow: number, h: number, rain: number): void {
    if (flow <= 0) return;
    this.flowAcc[s.id] += flow * 0.5;
    const net = this.sim.world.roads;
    const rng = this.sim.rng;
    while (this.flowAcc[s.id] >= 1) {
      this.flowAcc[s.id] -= 1;
      if (this.peds.length >= this.maxPeds) return;
      if (rng.chance(0.55)) {
        // out of the exit, off to somewhere 60–250 m away
        const p = this.spawnDetached(s.x, s.z, rng.range(0, 6.28), this.pickType(h, null), s.anchor);
        if (!p) continue;
        this.assignTask(p, { site: -2, slot: 0, x: s.x, z: s.z, h: 0, act: 'walk', dur: 0, anchor: s.anchor, enter: false, ex: 0, ez: 0 }, true);
        p.task!.phase = 'out';
        const dest = this.nodesNear(s.x, s.z, 250).filter((id) => { const n = net.pedNodes[id]; const d = Math.hypot(n.x - s.x, n.z - s.z); return d > 60 && this.router.comp[id] === this.router.comp[s.anchor]; });
        if (dest.length) this.pendingWalk.set(p.id, dest[rng.int(0, dest.length - 1)]);
      } else {
        // someone nearby heads down into the station
        const an = net.pedNodes[s.anchor];
        let best: Ped | null = null, bd = 50;
        for (const p of this.peds) {
          if (p.task || p.route || p.leave || p.state !== 'walk' || p.carrying || p.id === this.performerId) continue;
          const d = Math.abs(p.x - an.x) + Math.abs(p.z - an.z);
          if (d < bd) { bd = d; best = p; }
        }
        if (best) this.assignTask(best, { site: -2, slot: 0, x: s.x, z: s.z, h: 0, act: 'walk', dur: 0, anchor: s.anchor, enter: true, ex: s.x, ez: s.z });
      }
    }
    void rain;
  }
  /** Destinations for commuters once they are back on the graph. */
  private pendingWalk = new Map<number, number>();

  /** Rain starts: someone near the player says so (subtitles). */
  private rainStarts(sim: Sim): void {
    // people on errands re-plan with the rain costs (along the 騎樓 where there is one)
    const rain = sim.clock.weather.rain;
    for (const p of this.peds) {
      if (!p.task || p.task.phase !== 'route' || !p.route) continue;
      const r = this.router.route(p.b, p.task.anchor, { rain, maxExpand: 2500 });
      if (r) { p.route = r; p.routeI = 0; }
    }
    const pp = sim.player.pos;
    if (this.peds.some((p) => Math.hypot(p.x - pp.x, p.z - pp.z) < 18)) sim.emit({ type: 'subtitle', speaker: 'npc.passerby', key: `bark.rain.${sim.rng.int(0, 3)}`, duration: 2.5 });
  }

  /** People in `state` within r of (x,z). */
  countNear(x: number, z: number, r: number, pred?: (p: Ped) => boolean): number {
    let n = 0;
    for (const p of this.peds) if (Math.abs(p.x - x) < r && Math.abs(p.z - z) < r && Math.hypot(p.x - x, p.z - z) < r && (!pred || pred(p))) n++;
    return n;
  }

  serialize(): unknown { return { n: this.nextId }; }
}
