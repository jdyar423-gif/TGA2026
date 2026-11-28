// GPS routing on the directed lane graph (M1-PHN-003): respects one-way streets and turn connections.
// Also used by the driving autopilot (bots, playtest automation).
import type { RoadNetwork, Vec2, Lane } from '../world/types';
import type { WorldQuery } from '../world/WorldQuery';

export interface GpsRoute { pts: Vec2[]; lanes: number[]; length: number }

const CROWD = new WeakMap<RoadNetwork, Uint8Array>();

export class Gps {
  private car = false;
  private avoidCrowds = true;
  constructor(private net: RoadNetwork, private query: WorldQuery) {}

  /** Lanes through 徒步區 / night-market crowds cost 3× their length: routes go round the crowd when there is a way. */
  private crowdLanes(): Uint8Array {
    let f = CROWD.get(this.net);
    if (!f) {
      f = new Uint8Array(this.net.lanes.length);
      for (let i = 0; i < this.net.lanes.length; i++) {
        const pts = this.net.lanes[i].pts, m = pts[Math.floor(pts.length / 2)];
        if (this.query.inZone(m[0], m[1], 'pedestrian') || this.query.inZone(m[0], m[1], 'nightmarket')) f[i] = 1;
      }
      CROWD.set(this.net, f);
    }
    return f;
  }

  /** Candidate start lanes near (x,z) with an initial cost: distance to the lane plus a heading penalty, so we prefer
   *  the lane we are on but can still start on the other side of the street (U-turn) when ours is a dead end. */
  private startLanes(x: number, z: number, heading: number | null): { lane: Lane; s: number; cost: number }[] {
    for (const r of [25, 60, 150]) {
      const out: { lane: Lane; s: number; cost: number }[] = [];
      for (const c of this.query.lanesNear(x, z, r)) {
        const sgc = this.net.segments[c.lane.seg];
        if (sgc.pedOnly || sgc.cls === 'service') continue;
        let cost = c.d * 3;
        if (heading !== null) {
          const a = c.lane.pts[0], b = c.lane.pts[c.lane.pts.length - 1];
          const lh = Math.atan2(b[0] - a[0], b[1] - a[1]);
          let dh = Math.abs(lh - heading) % (Math.PI * 2); if (dh > Math.PI) dh = Math.PI * 2 - dh;
          cost += dh > Math.PI / 2 ? 60 : dh * 6;
        }
        out.push({ lane: c.lane, s: c.s, cost });
      }
      if (out.length) return out.sort((p, q) => p.cost - q.cost).slice(0, 8);
    }
    return [];
  }

  /** Route from (fx,fz) facing `heading` to (tx,tz). Returns a polyline along lanes and junction connections. */
  /** car = true keeps out of lanes narrower than 3 m (車阻 posts at their mouths); scooters and walkers may use them. */
  route(fx: number, fz: number, heading: number | null, tx: number, tz: number, car = false): GpsRoute | null {
    this.car = car;
    const starts = this.startLanes(fx, fz, heading);
    if (!starts.length) return null;
    // any drivable lane close to the target can be the last lane (either side of a two-way street); if the closest ones
    // cannot be reached (dead-end alley, wrong way into a one-way stub) widen the circle
    const goals = new Map<number, number>();
    let tried = 0;
    for (const r of [15, 40, 120]) {
      for (const c of this.query.lanesNear(tx, tz, r)) { const sg = this.net.segments[c.lane.seg]; if (!sg.pedOnly && sg.cls !== 'service' && !goals.has(c.lane.id)) goals.set(c.lane.id, c.s); }
      if (goals.size === tried) continue;
      tried = goals.size;
      const r0 = this.search(starts, goals, fx, fz, tx, tz);
      if (r0) return r0;
    }
    return null;
  }

  /** Lane-to-lane route (from a point on lane `fromLane` to a point on `toLane`), cars only. */
  laneRoute(fromLane: number, fromS: number, toLane: number, toS: number): GpsRoute | null {
    this.car = true;
    const lf = this.net.lanes[fromLane], lt = this.net.lanes[toLane];
    const a = { x: 0, z: 0 }, b = { x: 0, z: 0 };
    pointAt(lf, fromS, a); pointAt(lt, toS, b);
    // fixed service routes (bus loops) take the streets as they are: no crowd penalty
    this.avoidCrowds = false;
    const r = this.search([{ lane: lf, s: fromS, cost: 0 }], new Map([[toLane, toS]]), a.x, a.z, b.x, b.z);
    this.avoidCrowds = true;
    return r;
  }

  private search(starts: { lane: Lane; s: number; cost: number }[], goals: Map<number, number>, fx: number, fz: number, tx: number, tz: number): GpsRoute | null {
    const crowd = this.avoidCrowds ? this.crowdLanes() : null;
    const net = this.net;
    const n = net.lanes.length;
    const dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), prevConn = new Int32Array(n).fill(-1);
    const heap: [number, number][] = [];
    const push = (d: number, v: number) => { heap.push([d, v]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = (): [number, number] => { const top = heap[0]; const last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    // cost to reach lane u's START is dist[u]; finishing on a goal lane costs its arc position (+ the walk to the target)
    let bestEnd = -1, bestCost = Infinity, bestS = 0;
    const startS = new Map<number, number>();
    for (const A of starts) {
      const d0 = A.cost - A.s;
      if (d0 >= dist[A.lane.id]) continue;
      dist[A.lane.id] = d0; startS.set(A.lane.id, A.s); push(d0, A.lane.id);
      const gA = goals.get(A.lane.id);
      if (gA !== undefined && gA >= A.s && A.cost + gA - A.s < bestCost) { bestEnd = A.lane.id; bestCost = A.cost + gA - A.s; bestS = gA; }
    }
    while (heap.length) {
      const [d, u] = pop();
      if (d > dist[u] || d >= bestCost) continue;
      for (const ci of net.lanes[u].out) {
        const c = net.connections[ci];
        const toSeg = net.segments[net.lanes[c.to].seg];
        if (!goals.has(c.to) && toSeg.cls === 'service') continue;
        if (this.car && toSeg.cls === 'alley' && toSeg.width < 3) continue;
        const nd = d + net.lanes[u].len * (crowd && crowd[u] ? 3 : 1) + c.len + (c.turn === 'U' ? 40 : 0);
        if (nd < dist[c.to]) {
          dist[c.to] = nd; prev[c.to] = u; prevConn[c.to] = ci; startS.delete(c.to); push(nd, c.to);
          const gs = goals.get(c.to);
          if (gs !== undefined && nd + gs < bestCost) { bestCost = nd + gs; bestEnd = c.to; bestS = gs; }
        }
      }
    }
    if (bestEnd < 0) return null;
    const B = { lane: net.lanes[bestEnd], s: bestS };
    const chain: number[] = [B.lane.id];
    while (prev[chain[chain.length - 1]] >= 0 && chain.length <= n) chain.push(prev[chain[chain.length - 1]]);
    chain.reverse();
    const s0First = startS.get(chain[0]) ?? 0;
    const pts: Vec2[] = [[fx, fz]];
    const addLane = (l: Lane, s0: number, s1: number) => {
      let acc = 0;
      for (let i = 0; i < l.pts.length - 1; i++) {
        const a = l.pts[i], b = l.pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (acc + L >= s0 && acc <= s1) {
          const t0 = Math.max(0, (s0 - acc) / L), t1 = Math.min(1, (s1 - acc) / L);
          if (pts.length === 1 || t0 > 0) pts.push([a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0]);
          pts.push([a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1]);
        }
        acc += L;
      }
    };
    for (let k = 0; k < chain.length; k++) {
      const l = net.lanes[chain[k]];
      const s0 = k === 0 ? s0First : 0, s1 = k === chain.length - 1 ? B.s : l.len;
      if (k > 0) { const c = net.connections[prevConn[chain[k]]]; for (const p of c.pts) pts.push(p); }
      addLane(l, s0, s1);
    }
    pts.push([tx, tz]);
    // drop near-duplicate points (lane/connection joins) so headings along the polyline are meaningful
    for (let i = pts.length - 2; i > 0; i--) if (Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) < 0.75) pts.splice(i, 1);
    let length = 0; for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    return { pts, lanes: chain, length };
  }
}

function pointAt(l: Lane, s: number, out: { x: number; z: number }): void {
  let acc = 0;
  for (let i = 0; i < l.pts.length - 1; i++) {
    const a = l.pts[i], b = l.pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (acc + L >= s) { const t = (s - acc) / (L || 1); out.x = a[0] + (b[0] - a[0]) * t; out.z = a[1] + (b[1] - a[1]) * t; return; }
    acc += L;
  }
  const e = l.pts[l.pts.length - 1]; out.x = e[0]; out.z = e[1];
}
