// GPS routing on the directed lane graph (M1-PHN-003): respects one-way streets and turn connections.
// Also used by the driving autopilot (bots, playtest automation).
import type { RoadNetwork, Vec2, Lane } from '../world/types';
import type { WorldQuery } from '../world/WorldQuery';

export interface GpsRoute { pts: Vec2[]; lanes: number[]; length: number }

export class Gps {
  constructor(private net: RoadNetwork, private query: WorldQuery) {}

  private nearestLane(x: number, z: number, heading: number | null): { lane: Lane; s: number } | null {
    // prefer a lane whose direction agrees with the current heading (so we don't U-turn through a median)
    let best: { lane: Lane; s: number; score: number } | null = null;
    for (const r of [25, 60, 150]) {
      for (const c of this.query.lanesNear(x, z, r)) {
        const sgc = this.net.segments[c.lane.seg];
        if (sgc.pedOnly || sgc.cls === 'service') continue;
        let score = c.d;
        if (heading !== null) {
          const a = c.lane.pts[0], b = c.lane.pts[c.lane.pts.length - 1];
          const lh = Math.atan2(b[0] - a[0], b[1] - a[1]);
          let dh = Math.abs(lh - heading) % (Math.PI * 2); if (dh > Math.PI) dh = Math.PI * 2 - dh;
          score += dh > Math.PI / 2 ? 12 : dh * 2;
        }
        if (!best || score < best.score) best = { lane: c.lane, s: c.s, score };
      }
      if (best) break;
    }
    return best ? { lane: best.lane, s: best.s } : null;
  }

  /** Route from (fx,fz) facing `heading` to (tx,tz). Returns a polyline along lanes and junction connections. */
  route(fx: number, fz: number, heading: number | null, tx: number, tz: number): GpsRoute | null {
    const net = this.net;
    const A = this.nearestLane(fx, fz, heading);
    // any drivable lane close to the target can be the last lane (either side of a two-way street)
    const goals = new Map<number, number>();
    for (const r of [15, 40, 120]) {
      for (const c of this.query.lanesNear(tx, tz, r)) { const sg = net.segments[c.lane.seg]; if (!sg.pedOnly && sg.cls !== 'service') goals.set(c.lane.id, c.s); }
      if (goals.size) break;
    }
    if (!A || !goals.size) return null;
    const n = net.lanes.length;
    const dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), prevConn = new Int32Array(n).fill(-1);
    const heap: [number, number][] = [];
    const push = (d: number, v: number) => { heap.push([d, v]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = (): [number, number] => { const top = heap[0]; const last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    // cost to reach lane u's START is dist[u]; finishing on a goal lane costs its arc position (+ the walk to the target)
    let bestEnd = -1, bestCost = Infinity, bestS = 0;
    const gA = goals.get(A.lane.id);
    if (gA !== undefined && gA >= A.s) { bestEnd = A.lane.id; bestCost = gA - A.s; bestS = gA; }
    dist[A.lane.id] = -A.s; push(dist[A.lane.id], A.lane.id);
    while (heap.length) {
      const [d, u] = pop();
      if (d > dist[u] || d >= bestCost) continue;
      for (const ci of net.lanes[u].out) {
        const c = net.connections[ci];
        if (!goals.has(c.to) && net.segments[net.lanes[c.to].seg].cls === 'service') continue;
        const nd = d + net.lanes[u].len + c.len + (c.turn === 'U' ? 40 : 0);
        if (nd < dist[c.to]) {
          dist[c.to] = nd; prev[c.to] = u; prevConn[c.to] = ci; push(nd, c.to);
          const gs = goals.get(c.to);
          if (gs !== undefined && nd + gs < bestCost) { bestCost = nd + gs; bestEnd = c.to; bestS = gs; }
        }
      }
    }
    if (bestEnd < 0) return null;
    const B = { lane: net.lanes[bestEnd], s: bestS };
    const same = bestEnd === A.lane.id && prev[bestEnd] < 0;
    const chain: number[] = [B.lane.id];
    if (!same) while (prev[chain[chain.length - 1]] >= 0 && chain.length <= n) chain.push(prev[chain[chain.length - 1]]);
    chain.reverse();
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
      const s0 = k === 0 ? A.s : 0, s1 = k === chain.length - 1 ? B.s : l.len;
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
