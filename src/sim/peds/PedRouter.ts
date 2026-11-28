// A* routing on the pedestrian graph (sidewalks, 騎樓 arcades, crossings, footways, plazas). Undirected, CSR
// adjacency, typed arrays and a generation stamp so a route allocates nothing but its result.
import type { RoadNetwork } from '../world/types';

export interface RouteOpts {
  /** Rain: covered arcade edges cost less, open edges more (people keep under the 騎樓). */
  rain?: number;
  /** Give up after expanding this many nodes (default: whole graph). */
  maxExpand?: number;
}

export class PedRouter {
  readonly n: number;
  private start: Int32Array; private to: Int32Array; private edge: Int32Array;
  private len: Float32Array; private kind: Uint8Array;           // per edge (0 sidewalk 1 arcade 2 crossing 3 footway 4 plaza)
  private nx: Float32Array; private nz: Float32Array;
  private g: Float32Array; private prev: Int32Array; private stamp: Uint32Array; private closed: Uint32Array;
  private gen = 1;
  private heapN: Int32Array; private heapF: Float32Array; private heapSize = 0;
  /** Connected-component id per node and the id of the largest component. */
  readonly comp: Int32Array; readonly mainComp: number;

  constructor(net: RoadNetwork) {
    const n = net.pedNodes.length;
    this.n = n;
    const deg = new Int32Array(n + 1);
    for (const e of net.pedEdges) { deg[e.a]++; deg[e.b]++; }
    this.start = new Int32Array(n + 1);
    for (let i = 0; i < n; i++) this.start[i + 1] = this.start[i] + deg[i];
    const fill = this.start.slice(0, n);
    this.to = new Int32Array(this.start[n]); this.edge = new Int32Array(this.start[n]);
    net.pedEdges.forEach((e, i) => {
      this.to[fill[e.a]] = e.b; this.edge[fill[e.a]++] = i;
      this.to[fill[e.b]] = e.a; this.edge[fill[e.b]++] = i;
    });
    const K: Record<string, number> = { sidewalk: 0, arcade: 1, crossing: 2, footway: 3, plaza: 4 };
    this.len = Float32Array.from(net.pedEdges, (e) => Math.max(0.01, e.len));
    this.kind = Uint8Array.from(net.pedEdges, (e) => K[e.kind] ?? 3);
    this.nx = Float32Array.from(net.pedNodes, (p) => p.x); this.nz = Float32Array.from(net.pedNodes, (p) => p.z);
    this.g = new Float32Array(n); this.prev = new Int32Array(n); this.stamp = new Uint32Array(n); this.closed = new Uint32Array(n);
    this.heapN = new Int32Array(Math.max(16, this.start[n] + 1)); this.heapF = new Float32Array(this.heapN.length);
    // components (iterative flood fill)
    this.comp = new Int32Array(n).fill(-1);
    const sizes: number[] = [];
    const st: number[] = [];
    for (let s = 0; s < n; s++) {
      if (this.comp[s] >= 0) continue;
      const id = sizes.length; let size = 0; st.push(s); this.comp[s] = id;
      while (st.length) { const u = st.pop()!; size++; for (let k = this.start[u]; k < this.start[u + 1]; k++) { const v = this.to[k]; if (this.comp[v] < 0) { this.comp[v] = id; st.push(v); } } }
      sizes.push(size);
    }
    let best = 0; for (let i = 1; i < sizes.length; i++) if (sizes[i] > sizes[best]) best = i;
    this.mainComp = best;
  }

  /** Neighbours of a node: [node, edge] pairs via callback (no allocation). */
  forEachNeighbour(node: number, f: (to: number, edge: number) => void): void {
    for (let k = this.start[node]; k < this.start[node + 1]; k++) f(this.to[k], this.edge[k]);
  }
  degree(node: number): number { return this.start[node + 1] - this.start[node]; }
  /** Edge id joining a and b, or -1. */
  edgeBetween(a: number, b: number): number {
    for (let k = this.start[a]; k < this.start[a + 1]; k++) if (this.to[k] === b) return this.edge[k];
    return -1;
  }

  private cost(edge: number, rain: number): number {
    const L = this.len[edge], k = this.kind[edge];
    // a small crossing penalty (waiting for the walk signal) keeps routes from zig-zagging across streets
    let c = k === 2 ? L + 6 : L;
    if (rain > 0.15) c *= k === 1 ? 0.75 : k === 2 ? 1 : 1.25;
    return c;
  }

  /** Node sequence from `from` to `to` (inclusive), or null if unreachable. */
  route(from: number, to: number, opts: RouteOpts = {}): number[] | null {
    if (from < 0 || to < 0 || from >= this.n || to >= this.n) return null;
    if (from === to) return [from];
    if (this.comp[from] !== this.comp[to]) return null;
    const rain = opts.rain ?? 0, maxExpand = opts.maxExpand ?? this.n;
    const gen = ++this.gen;
    const tx = this.nx[to], tz = this.nz[to];
    // admissible heuristic: straight-line distance × the cheapest per-metre factor
    const hk = rain > 0.15 ? 0.75 : 1;
    this.heapSize = 0;
    this.stamp[from] = gen; this.g[from] = 0; this.prev[from] = -1;
    this.push(from, Math.hypot(this.nx[from] - tx, this.nz[from] - tz) * hk);
    let expanded = 0;
    while (this.heapSize > 0) {
      const u = this.pop();
      if (this.closed[u] === gen) continue;
      this.closed[u] = gen;
      if (u === to) break;
      if (++expanded > maxExpand) return null;
      const gu = this.g[u];
      for (let k = this.start[u]; k < this.start[u + 1]; k++) {
        const v = this.to[k];
        if (this.closed[v] === gen) continue;
        const nd = gu + this.cost(this.edge[k], rain);
        if (this.stamp[v] !== gen || nd < this.g[v]) {
          this.stamp[v] = gen; this.g[v] = nd; this.prev[v] = u;
          this.push(v, nd + Math.hypot(this.nx[v] - tx, this.nz[v] - tz) * hk);
        }
      }
    }
    if (this.closed[to] !== gen) return null;
    const path: number[] = [];
    for (let v = to; v >= 0; v = this.prev[v]) { path.push(v); if (v === from) break; }
    path.reverse();
    return path[0] === from ? path : null;
  }

  /** Route length in metres along edges. */
  pathLength(path: readonly number[]): number {
    let L = 0;
    for (let i = 0; i + 1 < path.length; i++) { const e = this.edgeBetween(path[i], path[i + 1]); L += e >= 0 ? this.len[e] : Math.hypot(this.nx[path[i + 1]] - this.nx[path[i]], this.nz[path[i + 1]] - this.nz[path[i]]); }
    return L;
  }

  private push(v: number, f: number): void {
    if (this.heapSize >= this.heapN.length) {
      const nn = new Int32Array(this.heapN.length * 2), nf = new Float32Array(this.heapN.length * 2);
      nn.set(this.heapN); nf.set(this.heapF); this.heapN = nn; this.heapF = nf;
    }
    let i = this.heapSize++;
    const H = this.heapN, F = this.heapF;
    while (i > 0) { const p = (i - 1) >> 1; if (F[p] <= f) break; H[i] = H[p]; F[i] = F[p]; i = p; }
    H[i] = v; F[i] = f;
  }
  private pop(): number {
    const H = this.heapN, F = this.heapF;
    const top = H[0];
    const n = --this.heapSize;
    if (n > 0) {
      const v = H[n], f = F[n];
      let i = 0;
      for (;;) {
        const l = 2 * i + 1; if (l >= n) break;
        const r = l + 1; const m = r < n && F[r] < F[l] ? r : l;
        if (F[m] >= f) break;
        H[i] = H[m]; F[i] = F[m]; i = m;
      }
      H[i] = v; F[i] = f;
    }
    return top;
  }
}
