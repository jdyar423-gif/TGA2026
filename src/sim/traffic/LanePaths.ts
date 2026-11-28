// Precomputed polyline geometry for lanes and junction connections: cumulative lengths + O(log n) sampling.
import type { RoadNetwork, Vec2 } from '../world/types';

export class PathGeom {
  readonly cum: Float64Array;
  readonly len: number;
  constructor(readonly pts: Vec2[]) {
    this.cum = new Float64Array(pts.length);
    for (let i = 1; i < pts.length; i++) this.cum[i] = this.cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    this.len = this.cum[pts.length - 1] || 0;
  }
  /** Writes position (x,z) and heading at arc length s into out. */
  sample(s: number, out: { x: number; z: number; h: number }): void {
    const n = this.pts.length;
    if (n < 2) { out.x = this.pts[0]?.[0] ?? 0; out.z = this.pts[0]?.[1] ?? 0; out.h = 0; return; }
    const c = this.cum;
    if (s <= 0) { const a = this.pts[0], b = this.pts[1]; out.x = a[0]; out.z = a[1]; out.h = Math.atan2(b[0] - a[0], b[1] - a[1]); return; }
    if (s >= this.len) { const a = this.pts[n - 2], b = this.pts[n - 1]; const ex = s - this.len; const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; out.x = b[0] + ((b[0] - a[0]) / l) * ex; out.z = b[1] + ((b[1] - a[1]) / l) * ex; out.h = Math.atan2(b[0] - a[0], b[1] - a[1]); return; }
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (c[mid] <= s) lo = mid; else hi = mid; }
    const a = this.pts[lo], b = this.pts[lo + 1];
    const seg = c[lo + 1] - c[lo] || 1;
    const t = (s - c[lo]) / seg;
    out.x = a[0] + (b[0] - a[0]) * t; out.z = a[1] + (b[1] - a[1]) * t; out.h = Math.atan2(b[0] - a[0], b[1] - a[1]);
  }
}

export class LanePaths {
  readonly lane: PathGeom[];
  readonly conn: PathGeom[];
  /** connections grouped by node (for junction occupancy) */
  readonly connsAtNode = new Map<number, number[]>();
  constructor(net: RoadNetwork) {
    this.lane = net.lanes.map((l) => new PathGeom(l.pts));
    this.conn = net.connections.map((c) => new PathGeom(c.pts));
    for (const c of net.connections) { const l = this.connsAtNode.get(c.node); if (l) l.push(c.id); else this.connsAtNode.set(c.node, [c.id]); }
  }
}
