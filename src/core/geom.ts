// 2D geometry helpers on the x/z ground plane. Shared by tools/world (offline) and src/sim (runtime).
// Ring convention: positive signed area via shoelace on (x, z). Outward normal of edge (dx,dz) is (dz,-dx).

export type P2 = [number, number];

export function signedArea(poly: readonly P2[]): number {
  let a = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function ensurePositive(poly: P2[]): P2[] {
  return signedArea(poly) < 0 ? poly.slice().reverse() : poly;
}

export function centroid(poly: readonly P2[]): P2 {
  let cx = 0, cz = 0, a = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n];
    const f = p[0] * q[1] - q[0] * p[1];
    cx += (p[0] + q[0]) * f; cz += (p[1] + q[1]) * f; a += f;
  }
  if (Math.abs(a) < 1e-9) {
    let sx = 0, sz = 0; for (const p of poly) { sx += p[0]; sz += p[1]; }
    return [sx / poly.length, sz / poly.length];
  }
  return [cx / (3 * a), cz / (3 * a)];
}

export function pointInPolygon(x: number, z: number, poly: readonly P2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export function distPointSeg(px: number, pz: number, ax: number, az: number, bx: number, bz: number): { d: number; t: number; x: number; z: number } {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + dx * t, z = az + dz * t;
  return { d: Math.hypot(px - x, pz - z), t, x, z };
}

export function distPointPolyline(px: number, pz: number, pts: readonly P2[]): { d: number; s: number; x: number; z: number; seg: number } {
  let best = { d: Infinity, s: 0, x: 0, z: 0, seg: 0 };
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const r = distPointSeg(px, pz, a[0], a[1], b[0], b[1]);
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (r.d < best.d) best = { d: r.d, s: acc + r.t * l, x: r.x, z: r.z, seg: i };
    acc += l;
  }
  return best;
}

export function polylineLength(pts: readonly P2[]): number {
  let l = 0;
  for (let i = 0; i < pts.length - 1; i++) l += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  return l;
}

/** Point and unit tangent at arc length s along a polyline (clamped). */
export function samplePolyline(pts: readonly P2[], s: number): { x: number; z: number; tx: number; tz: number } {
  let acc = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (s <= acc + l || i === pts.length - 2) {
      const t = l > 0 ? Math.max(0, Math.min(1, (s - acc) / l)) : 0;
      const tx = l > 0 ? (b[0] - a[0]) / l : 1, tz = l > 0 ? (b[1] - a[1]) / l : 0;
      return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, tx, tz };
    }
    acc += l;
  }
  const p = pts[pts.length - 1] ?? [0, 0];
  return { x: p[0], z: p[1], tx: 1, tz: 0 };
}

/** Offset a polyline sideways by d (positive = to the right of travel direction when x east, z south, i.e. normal (-tz, tx)). */
export function offsetPolyline(pts: readonly P2[], d: number): P2[] {
  const n = pts.length;
  if (n < 2) return pts.map((p) => [p[0], p[1]] as P2);
  const out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    let nx = 0, nz = 0;
    if (i > 0) { const a = pts[i - 1]; const l = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1; nx += -(p[1] - a[1]) / l; nz += (p[0] - a[0]) / l; }
    if (i < n - 1) { const b = pts[i + 1]; const l = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1; nx += -(b[1] - p[1]) / l; nz += (b[0] - p[0]) / l; }
    const l = Math.hypot(nx, nz) || 1;
    nx /= l; nz /= l;
    // miter length correction, clamped
    let scale = 1;
    if (i > 0 && i < n - 1) {
      const a = pts[i - 1], b = pts[i + 1];
      const l1 = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1;
      const n1x = -(p[1] - a[1]) / l1, n1z = (p[0] - a[0]) / l1;
      const cos = nx * n1x + nz * n1z;
      scale = Math.min(2.5, 1 / Math.max(0.2, cos));
      void b;
    }
    out.push([p[0] + nx * d * scale, p[1] + nz * d * scale]);
  }
  return out;
}

/** Trim a polyline: remove `a` meters from the start and `b` meters from the end. Returns null if too short. */
export function trimPolyline(pts: readonly P2[], a: number, b: number): P2[] | null {
  const L = polylineLength(pts);
  if (L - a - b < 0.5) return null;
  const out: P2[] = [];
  const s0 = a, s1 = L - b;
  let acc = 0;
  const p0 = samplePolyline(pts, s0);
  out.push([p0.x, p0.z]);
  for (let i = 1; i < pts.length - 1; i++) {
    acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (acc > s0 && acc < s1) out.push([pts[i][0], pts[i][1]]);
  }
  const p1 = samplePolyline(pts, s1);
  out.push([p1.x, p1.z]);
  return out;
}

export function resamplePolyline(pts: readonly P2[], step: number): P2[] {
  const L = polylineLength(pts);
  const n = Math.max(1, Math.round(L / step));
  const out: P2[] = [];
  for (let i = 0; i <= n; i++) { const s = samplePolyline(pts, (L * i) / n); out.push([s.x, s.z]); }
  return out;
}

/** Inset a (mostly convex) ring by per-edge distances; returns null if it degenerates. */
export function insetPolygon(poly: readonly P2[], dist: (edge: number) => number): P2[] | null {
  const n = poly.length;
  const lines: { px: number; pz: number; dx: number; dz: number }[] = [];
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const dx = (b[0] - a[0]) / l, dz = (b[1] - a[1]) / l;
    // inward normal = -(outward) = (-dz, dx)
    const d = dist(i);
    lines.push({ px: a[0] - dz * d, pz: a[1] + dx * d, dx, dz });
  }
  const out: P2[] = [];
  for (let i = 0; i < n; i++) {
    const l1 = lines[(i - 1 + n) % n], l2 = lines[i];
    const den = l1.dx * l2.dz - l1.dz * l2.dx;
    if (Math.abs(den) < 1e-6) { out.push([l2.px, l2.pz]); continue; }
    const t = ((l2.px - l1.px) * l2.dz - (l2.pz - l1.pz) * l2.dx) / den;
    out.push([l1.px + l1.dx * t, l1.pz + l1.dz * t]);
  }
  const a0 = signedArea(poly), a1 = signedArea(out);
  if (a1 <= 0 || a1 > a0 * 1.01) return null;
  return out;
}

/** Ear-clipping triangulation of a simple polygon (positive area). Returns index triples. */
export function triangulate(poly: readonly P2[]): number[] {
  const n = poly.length;
  if (n < 3) return [];
  const idx = poly.map((_, i) => i);
  if (signedArea(poly) < 0) idx.reverse();
  const tris: number[] = [];
  const isEar = (i0: number, i1: number, i2: number, rem: number[]): boolean => {
    const a = poly[i0], b = poly[i1], c = poly[i2];
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (cross <= 1e-9) return false;
    for (const j of rem) {
      if (j === i0 || j === i1 || j === i2) continue;
      const p = poly[j];
      if (pointInTri(p[0], p[1], a, b, c)) return false;
    }
    return true;
  };
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k - 1 + idx.length) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length];
      if (isEar(i0, i1, i2, idx)) { tris.push(i0, i1, i2); idx.splice(k, 1); clipped = true; break; }
    }
    if (!clipped) { // degenerate: fan the rest
      for (let k = 1; k < idx.length - 1; k++) tris.push(idx[0], idx[k], idx[k + 1]);
      return tris;
    }
  }
  if (idx.length === 3) tris.push(idx[0], idx[1], idx[2]);
  return tris;
}

function pointInTri(px: number, pz: number, a: P2, b: P2, c: P2): boolean {
  const d1 = (px - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (pz - b[1]);
  const d2 = (px - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (pz - c[1]);
  const d3 = (px - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (pz - a[1]);
  const neg = d1 < 0 || d2 < 0 || d3 < 0, pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

export function convexHull(points: P2[]): P2[] {
  const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: P2[] = [];
  for (const p of pts) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  const upper: P2[] = [];
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  upper.pop(); lower.pop();
  return ensurePositive(lower.concat(upper));
}

export function polygonBounds(poly: readonly P2[]): { minX: number; minZ: number; maxX: number; maxZ: number } {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const p of poly) { if (p[0] < minX) minX = p[0]; if (p[0] > maxX) maxX = p[0]; if (p[1] < minZ) minZ = p[1]; if (p[1] > maxZ) maxZ = p[1]; }
  return { minX, minZ, maxX, maxZ };
}

/** Segment-segment intersection test (proper or touching). */
export function segmentsIntersect(a: P2, b: P2, c: P2, d: P2): boolean {
  const o = (p: P2, q: P2, r: P2) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const o1 = o(a, b, c), o2 = o(a, b, d), o3 = o(c, d, a), o4 = o(c, d, b);
  return o1 !== o2 && o3 !== o4;
}

/** Ray (origin o, dir d normalized) vs segment; returns distance or Infinity. */
export function raySegment(ox: number, oz: number, dx: number, dz: number, a: P2, b: P2): number {
  const ex = b[0] - a[0], ez = b[1] - a[1];
  const den = dx * ez - dz * ex;
  if (Math.abs(den) < 1e-12) return Infinity;
  const t = ((a[0] - ox) * ez - (a[1] - oz) * ex) / den;
  const u = ((a[0] - ox) * dz - (a[1] - oz) * dx) / den;
  return t >= 0 && u >= 0 && u <= 1 ? t : Infinity;
}

export function round2(v: number): number { return Math.round(v * 100) / 100; }
