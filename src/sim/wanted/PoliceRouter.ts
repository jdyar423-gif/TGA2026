// Police routing on the road graph (undirected: police may run against traffic with sirens on).
// Cars avoid narrow alleys and pedestrian streets; police scooters may use both (M1-WNT-009).
import type { RoadNetwork, Vec2 } from '../world/types';

interface Edge { to: number; seg: number; len: number }

export class PoliceRouter {
  private adjCar: Edge[][];
  private adjScooter: Edge[][];
  /** connected-component id per node, and the id of the largest component (car / scooter graphs) */
  readonly compCar: Int32Array; readonly compScooter: Int32Array;
  readonly mainCar: number; readonly mainScooter: number;
  constructor(private net: RoadNetwork) {
    const n = net.nodes.length;
    this.adjCar = Array.from({ length: n }, () => []);
    this.adjScooter = Array.from({ length: n }, () => []);
    for (const s of net.segments) {
      const e1 = { to: s.b, seg: s.id, len: s.len }, e2 = { to: s.a, seg: s.id, len: s.len };
      this.adjScooter[s.a].push(e1); this.adjScooter[s.b].push(e2);
      const carOk = !s.pedOnly && !(s.cls === 'alley' && s.width < 4.5) && s.cls !== 'pedestrian';
      if (carOk) { this.adjCar[s.a].push(e1); this.adjCar[s.b].push(e2); }
    }
    [this.compCar, this.mainCar] = PoliceRouter.components(this.adjCar);
    [this.compScooter, this.mainScooter] = PoliceRouter.components(this.adjScooter);
  }

  private static components(adj: Edge[][]): [Int32Array, number] {
    const comp = new Int32Array(adj.length).fill(-1);
    const size: number[] = [];
    for (let s = 0; s < adj.length; s++) {
      if (comp[s] >= 0 || !adj[s].length) continue;
      const id = size.length; let n = 0; const st = [s]; comp[s] = id;
      while (st.length) { const u = st.pop()!; n++; for (const e of adj[u]) if (comp[e.to] < 0) { comp[e.to] = id; st.push(e.to); } }
      size.push(n);
    }
    let best = 0; for (let i = 1; i < size.length; i++) if (size[i] > size[best]) best = i;
    return [comp, best];
  }

  /** True if the segment is part of the main connected road network for this vehicle type. */
  reachable(seg: number, scooter: boolean): boolean {
    const s = this.net.segments[seg];
    const comp = scooter ? this.compScooter : this.compCar, main = scooter ? this.mainScooter : this.mainCar;
    return comp[s.a] === main && comp[s.b] === main;
  }

  /** Closest point on any usable segment: returns segment id, the param along it and the point. */
  nearestOnRoad(x: number, z: number, scooter: boolean): { seg: number; i: number; t: number; p: Vec2; d: number } | null {
    let best: { seg: number; i: number; t: number; p: Vec2; d: number } | null = null;
    for (const s of this.net.segments) {
      if (!scooter && (s.pedOnly || s.cls === 'pedestrian' || (s.cls === 'alley' && s.width < 4.5))) continue;
      const pts = s.pts;
      for (let i = 0; i < pts.length - 1; i++) {
        const ax = pts[i][0], az = pts[i][1], bx = pts[i + 1][0], bz = pts[i + 1][1];
        const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
        const px = ax + dx * t, pz = az + dz * t;
        const d = Math.hypot(x - px, z - pz);
        if (!best || d < best.d) best = { seg: s.id, i, t, p: [px, pz], d };
      }
    }
    return best;
  }

  /** Polyline from (fx,fz) to (tx,tz) following road centrelines. */
  route(fx: number, fz: number, tx: number, tz: number, scooter: boolean): Vec2[] {
    const A = this.nearestOnRoad(fx, fz, scooter), B = this.nearestOnRoad(tx, tz, scooter);
    if (!A || !B) return [[tx, tz]];
    const net = this.net;
    if (A.seg === B.seg) return [A.p, B.p, [tx, tz]];
    const sa = net.segments[A.seg], sb = net.segments[B.seg];
    const adj = scooter ? this.adjScooter : this.adjCar;
    // Dijkstra from both ends of A's segment (seeded with partial lengths) to either end of B's segment
    const n = net.nodes.length;
    const dist = new Float64Array(n).fill(Infinity);
    const prev = new Int32Array(n).fill(-1), prevSeg = new Int32Array(n).fill(-1);
    const partA = this.partial(sa.pts, A.i, A.t);
    const heap: [number, number][] = [];
    const push = (d: number, v: number) => { heap.push([d, v]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = (): [number, number] => { const top = heap[0]; const last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    dist[sa.a] = partA; dist[sa.b] = sa.len - partA; push(dist[sa.a], sa.a); push(dist[sa.b], sa.b);
    const partB = this.partial(sb.pts, B.i, B.t);
    while (heap.length) {
      const [d, u] = pop();
      if (d > dist[u]) continue;
      for (const e of adj[u]) {
        const nd = d + e.len;
        if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = u; prevSeg[e.to] = e.seg; push(nd, e.to); }
      }
    }
    const endA = dist[sb.a] + partB, endB = dist[sb.b] + (sb.len - partB);
    const end = endA <= endB ? sb.a : sb.b;
    if (!isFinite(dist[end])) return [A.p, [tx, tz]];
    // node path from the seed node (an end of A's segment) to `end`
    const path: number[] = [end];
    while (prev[path[path.length - 1]] >= 0 && path.length <= n) path.push(prev[path[path.length - 1]]);
    path.reverse();
    const start = path[0];
    const out: Vec2[] = [A.p];
    out.push(...this.toEnd(sa.pts, A.i, start === sa.a ? -1 : 1));
    for (let k = 1; k < path.length; k++) {
      const s = net.segments[prevSeg[path[k]]];
      const fwd = s.a === path[k - 1];
      const pts = fwd ? s.pts : s.pts.slice().reverse();
      for (let q = 1; q < pts.length; q++) out.push(pts[q]);
    }
    out.push(...this.fromEnd(sb.pts, B.i, end === sb.a ? 1 : -1));
    out.push(B.p, [tx, tz]);
    return out;
  }

  private partial(pts: Vec2[], i: number, t: number): number {
    let L = 0;
    for (let k = 0; k < i; k++) L += Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]);
    return L + Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) * t;
  }
  /** Points from param (i,t) to the segment end in direction dir (+1 towards pts[last], -1 towards pts[0]). */
  private toEnd(pts: Vec2[], i: number, dir: 1 | -1): Vec2[] {
    const out: Vec2[] = [];
    if (dir > 0) for (let k = i + 1; k < pts.length; k++) out.push(pts[k]);
    else for (let k = i; k >= 0; k--) out.push(pts[k]);
    return out;
  }
  /** Points from the segment end (dir +1: starting at pts[0]) to param (i,t). */
  private fromEnd(pts: Vec2[], i: number, dir: 1 | -1): Vec2[] {
    const out: Vec2[] = [];
    if (dir > 0) for (let k = 0; k <= i; k++) out.push(pts[k]);
    else for (let k = pts.length - 1; k > i; k--) out.push(pts[k]);
    return out;
  }
}
