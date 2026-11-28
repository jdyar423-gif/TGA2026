// Pedestrians: agents on the pedestrian graph with time-of-day/zone density, signal-aware crossings,
// idling, umbrellas in rain, and reactions (dodge, flee, fall & get up — never injured on screen).
import type { Sim, SimSystem } from '../Sim';
import type { InputFrame } from '../input';
import type { PedEdge, ZoneKind } from '../world/types';
import { DT } from '../../core/math';

export type PedState = 'walk' | 'idle' | 'wait' | 'flee' | 'fall' | 'film' | 'worship' | 'queue' | 'shout' | 'perform' | 'watch';
export type PedType = 'adult' | 'elder' | 'student' | 'office' | 'tourist' | 'vendor' | 'resident';

export interface Ped {
  id: number;
  a: number; b: number; edge: number; t: number;   // walking from node a to node b along edge, t in meters
  x: number; z: number; heading: number;
  px: number; pz: number; ph: number;               // previous tick (render interpolation)
  speed: number; baseSpeed: number;
  state: PedState; timer: number;
  type: PedType; look: number;                      // appearance seed
  umbrella: boolean;
  phase: number;                                    // walk-cycle phase (radians)
  witness: number;                                  // crime id being processed (-1 none)
  fearX: number; fearZ: number;
  carrying: number;                                 // 1 = garbage bag
  ox: number; oz: number;                           // off-path displacement (dodges, tumbles), eases back to 0 while walking
  gy: number;                                       // ground height under the ped (sidewalk/arcade floors), refreshed ~3 Hz
}

interface Adj { to: number; edge: number }

export class PedSystem implements SimSystem {
  readonly name = 'peds';
  readonly peds: Ped[] = [];
  private adj: Adj[][] = [];
  private nodeWeight: Float32Array;
  private nodeZone: (ZoneKind | null)[] = [];
  private nextId = 1;
  maxPeds = 640;
  spawnRadius = 150;
  densityScale = 1;
  private spawnAcc = 0;

  private grid = new Map<number, number[]>();
  private sepCells = new Map<number, Ped[]>();
  private gkey(x: number, z: number): number { return (Math.floor(x / 40) + 1000) * 4000 + (Math.floor(z / 40) + 1000); }

  constructor(private sim: Sim) {
    const net = sim.world.roads;
    for (const n of net.pedNodes) { const k = this.gkey(n.x, n.z); const l = this.grid.get(k); if (l) l.push(n.id); else this.grid.set(k, [n.id]); }
    this.adj = net.pedNodes.map(() => []);
    net.pedEdges.forEach((e, i) => { this.adj[e.a].push({ to: e.b, edge: i }); this.adj[e.b].push({ to: e.a, edge: i }); });
    this.nodeWeight = new Float32Array(net.pedNodes.length);
    for (const n of net.pedNodes) {
      const zs = sim.query.zonesAt(n.x, n.z);
      const pick = (k: ZoneKind) => zs.find((z) => z.kind === k);
      const z = pick('nightmarket') ?? pick('pedestrian') ?? pick('temple') ?? pick('market') ?? pick('arcadeStreet') ?? null;
      this.nodeZone[n.id] = z ? z.kind : null;
    }
  }

  /** Density multiplier for a zone at a given hour (pillar 1: the city runs on the clock). */
  static zoneDensity(kind: ZoneKind | null, h: number, rain: number): number {
    const curve = (peaks: [number, number, number][]) => { let v = 0; for (const [c, w, a] of peaks) { let d = Math.abs(h - c); d = Math.min(d, 24 - d); v += a * Math.exp(-(d * d) / (2 * w * w)); } return v; };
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
    const lateNight = h < 5 ? 0.25 : 1;
    return base * m * lateNight * (1 - 0.45 * Math.min(1, rain * 1.4));
  }

  step(sim: Sim, _input: InputFrame): void {
    void _input;
    const pp = sim.player.pos;
    const h = sim.clock.state.hours, rain = sim.clock.weather.rain;
    // target population from local density
    this.spawnAcc += DT;
    if (this.spawnAcc > 0.25) {
      this.spawnAcc = 0;
      this.respawn(pp.x, pp.z, h, rain);
    }
    if ((sim.tick % 120) === 0) this.streetShow(sim, h, rain);
    const net = sim.world.roads;
    const tick = sim.tick;
    for (const p of this.peds) {
      p.px = p.x; p.pz = p.z; p.ph = p.heading;
      // feet on the ground: curbs, arcade floors and steps are raised; staggered ray casts (~3 Hz per ped)
      if (p.gy < 0 || ((tick + p.id) % 20) === 0) p.gy = sim.phys.groundY(p.x, p.z, 2);
      if (p.state === 'fall') { p.timer -= DT; if (p.timer <= 0) { p.state = 'shout'; p.timer = 1.6; } continue; }
      if (p.state === 'perform') { p.phase += DT * 7; p.timer -= DT; if (p.timer <= 0) p.state = 'walk'; else continue; }
      if (p.state === 'shout' || p.state === 'film' || p.state === 'idle' || p.state === 'worship' || p.state === 'queue' || p.state === 'watch') {
        p.timer -= DT; if (p.timer <= 0) p.state = 'walk';
        if (p.state !== 'walk') continue;
      }
      if (p.state === 'flee') { p.timer -= DT; if (p.timer <= 0) p.state = 'walk'; }
      const e: PedEdge = net.pedEdges[p.edge];
      // wait at signalised crossings until the ped group is green
      if (e.kind === 'crossing' && e.signal >= 0 && p.t < 0.3 && p.state !== 'flee') {
        const green = sim.signals ? sim.signals.pedGreen(e.signal, e.group) : true;
        if (!green) { p.state = 'wait'; p.speed = 0; continue; }
        if (p.state === 'wait') p.state = 'walk';
      }
      const sp = p.state === 'flee' ? p.baseSpeed * 2.6 : p.baseSpeed;
      p.speed = sp;
      p.t += sp * DT;
      p.phase += sp * DT * 3.2;
      if (p.t >= e.len) {
        // arrive at node b, pick next edge
        p.t -= e.len;
        const next = this.pickNext(p.b, p.a, sim);
        if (next) { p.a = p.b; p.b = next.to; p.edge = next.edge; }
        else { const t = p.a; p.a = p.b; p.b = t; }
        if (sim.rng.chance(0.06) && p.state === 'walk') { p.state = 'idle'; p.timer = sim.rng.range(2, 9); }
      }
      const A = net.pedNodes[p.a], B = net.pedNodes[p.b];
      const len = Math.max(0.01, net.pedEdges[p.edge].len);
      const k = Math.min(1, p.t / len);
      // lateral offset per ped so crowds don't walk single-file
      const dx = (B.x - A.x) / len, dz = (B.z - A.z) / len;
      const ek = net.pedEdges[p.edge].kind;
      const lat = ((p.look % 7) - 3) * (ek === 'plaza' ? 0.85 : ek === 'footway' ? 0.42 : 0.3);
      if (p.ox !== 0 || p.oz !== 0) {
        const f = Math.exp(-0.9 * DT); p.ox *= f; p.oz *= f;
        if (Math.abs(p.ox) + Math.abs(p.oz) < 0.01) { p.ox = 0; p.oz = 0; }
      }
      p.x = A.x + (B.x - A.x) * k - dz * lat + p.ox;
      p.z = A.z + (B.z - A.z) * k + dx * lat + p.oz;
      p.heading = Math.atan2(dx, dz);
    }
    if ((tick & 1) === 0) this.separate();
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
          // cap accumulated offsets so nobody gets shoved through a wall
          if (Math.abs(p.ox) < 1.2 && Math.abs(p.oz) < 1.2) this.displace(p, -ux * push, -uz * push);
          if (Math.abs(q.ox) < 1.2 && Math.abs(q.oz) < 1.2) this.displace(q, ux * push, uz * push);
        }
      }
    }
  }

  private pickNext(node: number, from: number, sim: Sim): Adj | null {
    const opts = this.adj[node];
    if (!opts.length) return null;
    if (opts.length === 1) return opts[0];
    // prefer not to turn back; weight by destination node density
    let total = 0;
    const w: number[] = [];
    for (const o of opts) { const v = (o.to === from ? 0.05 : 1) * (0.3 + (this.nodeWeight[o.to] || 0.5)); w.push(v); total += v; }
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
    this.near = false;
    // scatter along edges so they don't start on nodes
    for (const p of this.peds) { p.px = p.x; p.pz = p.z; }
  }
  private near = false;

  private respawn(px: number, pz: number, h: number, rain: number, burst = 12): void {
    const net = this.sim.world.roads;
    const R = this.spawnRadius;
    // despawn far peds
    for (let i = this.peds.length - 1; i >= 0; i--) {
      const p = this.peds[i];
      if (Math.hypot(p.x - px, p.z - pz) > R + 40) this.peds.splice(i, 1);
    }
    // desired count from the density of nodes in the radius (grid lookup); spawn by weighted sampling
    let want = 0;
    const cands: number[] = [], cw: number[] = [];
    for (let gx = Math.floor((px - R) / 40); gx <= Math.floor((px + R) / 40); gx++) for (let gz = Math.floor((pz - R) / 40); gz <= Math.floor((pz + R) / 40); gz++) {
      const l = this.grid.get((gx + 1000) * 4000 + (gz + 1000));
      if (!l) continue;
      for (const id of l) {
        const n = net.pedNodes[id];
        const d = Math.hypot(n.x - px, n.z - pz);
        if (d > R) continue;
        const dens = PedSystem.zoneDensity(this.nodeZone[id], h, rain);
        this.nodeWeight[id] = dens;
        // nearer neighbourhoods matter more for what the player sees
        const wd = dens * (d < 70 ? 1.6 : 1);
        want += wd;
        if ((this.near ? d > 2 : d > 28) && this.adj[id].length) { cands.push(id); cw.push(wd + (cw.length ? cw[cw.length - 1] : 0)); }
      }
    }
    const target = Math.min(this.maxPeds, Math.round(want * 0.24 * this.densityScale + 8));
    let toAdd = Math.min(burst, target - this.peds.length);
    const total = cw.length ? cw[cw.length - 1] : 0;
    while (toAdd-- > 0 && total > 0) {
      const r = this.sim.rng.next() * total;
      let lo = 0, hi = cw.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (cw[mid] < r) lo = mid + 1; else hi = mid; }
      const node = cands[lo];
      this.spawnAt(node, h, rain, this.nodeZone[node]);
    }
  }

  spawnAt(node: number, h: number, rain: number, zone: ZoneKind | null): Ped {
    const net = this.sim.world.roads;
    const rng = this.sim.rng;
    const o = this.adj[node][rng.int(0, this.adj[node].length - 1)];
    const n = net.pedNodes[node];
    const type: PedType = zone === 'temple' ? rng.weighted(['elder', 'adult', 'tourist'], [5, 3, 1]) : zone === 'pedestrian' ? rng.weighted(['student', 'adult', 'tourist', 'office'], [5, 3, 2, 1])
      : h < 9 ? rng.weighted(['elder', 'office', 'student', 'adult'], [3, 4, 2, 2]) : rng.weighted(['adult', 'office', 'student', 'elder', 'tourist', 'resident'], [4, 2, 2, 2, 1, 2]);
    const base = type === 'elder' ? rng.range(0.85, 1.1) : type === 'student' ? rng.range(1.2, 1.5) : rng.range(1.05, 1.4);
    const p: Ped = {
      id: this.nextId++, a: node, b: o.to, edge: o.edge, t: rng.range(0, net.pedEdges[o.edge].len), x: n.x, z: n.z, heading: 0, px: n.x, pz: n.z, ph: 0,
      speed: base, baseSpeed: base, state: 'walk', timer: 0, type, look: rng.int(0, 1 << 20), umbrella: rain > 0.15 && rng.chance(0.85), phase: rng.range(0, 6.28),
      witness: -1, fearX: 0, fearZ: 0, carrying: 0, ox: 0, oz: 0, gy: -1,
    };
    if (zone === 'temple' && rng.chance(0.3)) { p.state = 'worship'; p.timer = rng.range(6, 20); }
    const B = net.pedNodes[o.to]; const L = Math.max(0.01, net.pedEdges[o.edge].len); const k = Math.min(1, p.t / L);
    p.x = n.x + (B.x - n.x) * k; p.z = n.z + (B.z - n.z) * k; p.px = p.x; p.pz = p.z; p.heading = Math.atan2(B.x - n.x, B.z - n.z); p.ph = p.heading;
    this.peds.push(p);
    return p;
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

  /** Spawn a pedestrian standing at (x,z) (e.g. an evicted driver), attached to the nearest ped-graph node. */
  spawnNear(x: number, z: number): Ped | null {
    const net = this.sim.world.roads;
    let best = -1, bd = 45;
    const gx = Math.floor(x / 40), gz = Math.floor(z / 40);
    for (let ix = gx - 1; ix <= gx + 1; ix++) for (let iz = gz - 1; iz <= gz + 1; iz++) {
      const l = this.grid.get((ix + 1000) * 4000 + (iz + 1000)); if (!l) continue;
      for (const id of l) { const n = net.pedNodes[id]; const d = Math.hypot(n.x - x, n.z - z); if (d < bd && this.adj[id].length) { bd = d; best = id; } }
    }
    if (best < 0) return null;
    const h = this.sim.clock.state.hours, rain = this.sim.clock.weather.rain;
    const p = this.spawnAt(best, h, rain, this.nodeZone[best]);
    p.state = 'idle'; p.timer = 1;
    this.displace(p, x - p.x, z - p.z);
    p.px = p.x; p.pz = p.z;
    return p;
  }

  /** Called by vehicle/crime systems: knock a ped down (comedic tumble, no injury). */
  knockDown(p: Ped, fromX: number, fromZ: number): void {
    p.state = 'fall'; p.timer = 2.2 + this.sim.rng.range(0, 2);
    p.fearX = fromX; p.fearZ = fromZ;
  }

  serialize(): unknown { return { n: this.nextId }; }
}
