// Buildings: OSM footprints + Taipei SHP floors + procedural infill of empty frontage (ADR-011).
import type { OsmData } from './sources';
import { wayRing, relationOuterRings } from './sources';
import type { TpeBuilding } from './sources';
import type { P2 } from '../../src/core/geom';
import { centroid, pointInPolygon, signedArea, polygonBounds, offsetPolyline, polylineLength, samplePolyline, distPointSeg } from '../../src/core/geom';
import type { Building, BuildingStyle, RoadSegment } from '../../src/sim/world/types';
import { Rng } from '../../src/core/rng';
import { hashString } from '../../src/core/math';

export const FLOOR_H = 3.1;
export const GROUND_H = 3.8;
export const ARCADE_DEPTH = 3.4;

const TILE_COLORS = [0xd8cfc0, 0xb9c4b4, 0xc9a9a0, 0xaebccb, 0x8a6d5a, 0xe6e3dc, 0xa86450, 0xd9c99a, 0x9a9a96, 0xc7bba4, 0xb3a28e, 0xd2c6b6, 0x9fb2a8, 0xc4b2a7];

export interface Raster { w: number; h: number; ox: number; oz: number; cell: number; data: Uint8Array }
export const R_FREE = 0, R_ROAD = 1, R_BUILDING = 2, R_OPEN = 3;

export function makeRaster(bounds: { minX: number; minZ: number; maxX: number; maxZ: number }, cell = 1): Raster {
  const w = Math.ceil((bounds.maxX - bounds.minX) / cell) + 1, h = Math.ceil((bounds.maxZ - bounds.minZ) / cell) + 1;
  return { w, h, ox: bounds.minX, oz: bounds.minZ, cell, data: new Uint8Array(w * h) };
}

export function rasterPoly(r: Raster, poly: readonly P2[], value: number, onlyIfFree = false): void {
  const b = polygonBounds(poly);
  const z0 = Math.max(0, Math.floor((b.minZ - r.oz) / r.cell)), z1 = Math.min(r.h - 1, Math.ceil((b.maxZ - r.oz) / r.cell));
  for (let zi = z0; zi <= z1; zi++) {
    const z = r.oz + (zi + 0.5) * r.cell;
    const xs: number[] = [];
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], c = poly[j];
      if ((a[1] > z) !== (c[1] > z)) xs.push(a[0] + ((z - a[1]) * (c[0] - a[0])) / (c[1] - a[1]));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = Math.max(0, Math.floor((xs[k] - r.ox) / r.cell)), x1 = Math.min(r.w - 1, Math.floor((xs[k + 1] - r.ox) / r.cell));
      for (let xi = x0; xi <= x1; xi++) { const idx = zi * r.w + xi; if (!onlyIfFree || r.data[idx] === R_FREE) r.data[idx] = value; }
    }
  }
}

function freeFraction(r: Raster, poly: readonly P2[]): number {
  const b = polygonBounds(poly);
  let tot = 0, free = 0;
  for (let z = b.minZ + 0.5; z < b.maxZ; z += r.cell) for (let x = b.minX + 0.5; x < b.maxX; x += r.cell) {
    if (!pointInPolygon(x, z, poly)) continue;
    tot++;
    const xi = Math.floor((x - r.ox) / r.cell), zi = Math.floor((z - r.oz) / r.cell);
    if (xi < 0 || zi < 0 || xi >= r.w || zi >= r.h) continue;
    if (r.data[zi * r.w + xi] === R_FREE) free++;
  }
  return tot ? free / tot : 0;
}

/** Segment spatial index (20 m grid) for nearest-road queries. */
export class SegIndex {
  private grid = new Map<string, number[]>();
  constructor(private segs: RoadSegment[], private cell = 20) {
    for (const s of segs) for (let i = 0; i < s.pts.length - 1; i++) {
      const a = s.pts[i], b = s.pts[i + 1];
      const minX = Math.min(a[0], b[0]) - 30, maxX = Math.max(a[0], b[0]) + 30, minZ = Math.min(a[1], b[1]) - 30, maxZ = Math.max(a[1], b[1]) + 30;
      for (let gx = Math.floor(minX / cell); gx <= Math.floor(maxX / cell); gx++) for (let gz = Math.floor(minZ / cell); gz <= Math.floor(maxZ / cell); gz++) {
        const k = `${gx},${gz}`; const l = this.grid.get(k) ?? []; if (l[l.length - 1] !== s.id * 1000 + i) l.push(s.id * 1000 + i); this.grid.set(k, l);
      }
    }
  }
  nearest(x: number, z: number, filter?: (s: RoadSegment) => boolean): { seg: RoadSegment; d: number; tx: number; tz: number; px: number; pz: number } | null {
    const l = this.grid.get(`${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`);
    if (!l) return null;
    let best: { seg: RoadSegment; d: number; tx: number; tz: number; px: number; pz: number } | null = null;
    for (const code of l) {
      const s = this.segs[Math.floor(code / 1000)], i = code % 1000;
      if (filter && !filter(s)) continue;
      const a = s.pts[i], b = s.pts[i + 1];
      const r = distPointSeg(x, z, a[0], a[1], b[0], b[1]);
      if (!best || r.d < best.d) { const l2 = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; best = { seg: s, d: r.d, tx: (b[0] - a[0]) / l2, tz: (b[1] - a[1]) / l2, px: r.x, pz: r.z }; }
    }
    return best;
  }
}

function floorsToHeight(f: number): number { return f <= 1 ? 4.2 : GROUND_H + (f - 1) * FLOOR_H; }

function estimateFloors(tags: Record<string, string>, area: number, rng: Rng): number {
  const lv = Number(tags['building:levels']);
  if (lv > 0) return Math.min(40, Math.round(lv));
  const h = Number(tags.height);
  if (h > 0) return Math.max(1, Math.round((h - GROUND_H) / FLOOR_H) + 1);
  const b = tags.building;
  if (b === 'house' || b === 'detached' || b === 'terrace') return rng.int(2, 4);
  if (b === 'apartments' || b === 'residential') return rng.int(4, 7);
  if (b === 'roof' || b === 'shed' || b === 'kiosk' || b === 'toilets' || b === 'garage') return 1;
  if (area < 60) return rng.int(2, 4);
  if (area < 400) return rng.weighted([3, 4, 5, 6, 7], [1, 3, 4, 3, 2]);
  return rng.int(5, 8);
}

export interface BuildingBuild { buildings: Building[]; report: Record<string, number> }

export function buildBuildings(
  osm: OsmData, tpe: TpeBuilding[], segs: RoadSegment[], segIndex: SegIndex,
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number }, raster: Raster, lanes: { seg: number; pts: P2[] }[] = [],
): BuildingBuild {
  const report: Record<string, number> = {};
  const rng = new Rng(20261128);
  const inArea = (p: P2) => p[0] > bounds.minX - 100 && p[0] < bounds.maxX + 100 && p[1] > bounds.minZ - 100 && p[1] < bounds.maxZ + 100;
  const out: Building[] = [];
  interface Cand { ring: P2[]; tags: Record<string, string>; src: 'osm' | 'tpe' }
  const cands: Cand[] = [];
  for (const w of osm.ways.values()) {
    if (!w.tags.building || w.tags.building === 'no') continue;
    if (Number(w.tags.layer ?? 0) < 0 || w.tags.building === 'roof' && !w.tags.name) continue;
    const ring = wayRing(osm, w); if (!ring) continue;
    if (!inArea(centroid(ring))) continue;
    cands.push({ ring, tags: w.tags, src: 'osm' });
  }
  for (const r of osm.rels.values()) {
    if (!r.tags.building || r.tags.type !== 'multipolygon') continue;
    for (const ring of relationOuterRings(osm, r)) if (inArea(centroid(ring))) cands.push({ ring, tags: r.tags, src: 'osm' });
  }
  report.osmBuildings = cands.length;
  // SHP: override floors where overlapping, else add
  let shpOverride = 0, shpAdded = 0;
  for (const t of tpe) {
    const c = centroid(t.ring);
    const hit = cands.find((k) => k.src === 'osm' && pointInPolygon(c[0], c[1], k.ring));
    if (hit) {
      if (t.floors > 0) { hit.tags = { ...hit.tags, 'building:levels': String(t.floors), _tpe: '1' }; shpOverride++; }
    } else if (t.floors > 0 && !cands.some((k) => { const kc = centroid(k.ring); return pointInPolygon(kc[0], kc[1], t.ring); })) {
      cands.push({ ring: t.ring, tags: { building: 'yes', 'building:levels': String(t.floors) }, src: 'tpe' }); shpAdded++;
    }
  }
  report.shpOverride = shpOverride; report.shpAdded = shpAdded;

  // Reject footprints that swallow road centrelines (bogus multipolygon outers / sites mapped as building=*):
  // a car must never meet a wall in the middle of a lane, and the buildings inside such a giant ring must survive dedupe.
  {
    const cell = 12; const grid = new Map<string, P2[]>();
    const lines: P2[][] = [];
    for (const sg of segs) if (sg.cls !== 'service' && !sg.pedOnly) lines.push(sg.pts);
    for (const ln of lanes) { const sg = segs[ln.seg]; if (sg && sg.cls !== 'service' && !sg.pedOnly) lines.push(ln.pts); }
    for (const pts of lines) {
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let t = 0; t <= L; t += 2) {
          const p: P2 = [a[0] + (b[0] - a[0]) * (t / (L || 1)), a[1] + (b[1] - a[1]) * (t / (L || 1))];
          const k = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`; const l = grid.get(k); if (l) l.push(p); else grid.set(k, [p]);
        }
      }
    }
    let swallowed = 0;
    for (let i = cands.length - 1; i >= 0; i--) {
      const ring = cands[i].ring;
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const [x, z] of ring) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
      let inside = 0;
      for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell) && inside < 4; gx++) for (let gz = Math.floor(z0 / cell); gz <= Math.floor(z1 / cell) && inside < 4; gz++) {
        for (const p of grid.get(`${gx},${gz}`) ?? []) if (pointInPolygon(p[0], p[1], ring) && ++inside >= 4) break;
      }
      if (inside >= 4) { cands.splice(i, 1); swallowed++; }
    }
    report.roadSwallowRemoved = swallowed;
  }
  // dedupe: multipolygon relations often duplicate their tagged outer way; nested building parts overlap.
  // Keep the larger footprint when a smaller one's centroid falls inside it (prevents z-fighting).
  cands.sort((a, b) => signedArea(b.ring) - signedArea(a.ring));
  const kept: Cand[] = [];
  const keptIdx = new Map<string, number[]>();
  let dupes = 0;
  for (const c of cands) {
    const ctr = centroid(c.ring);
    const k = `${Math.floor(ctr[0] / 30)},${Math.floor(ctr[1] / 30)}`;
    let dup = false;
    for (let dx = -1; dx <= 1 && !dup; dx++) for (let dz = -1; dz <= 1 && !dup; dz++) {
      const [gx, gz] = k.split(',').map(Number);
      for (const i of keptIdx.get(`${gx + dx},${gz + dz}`) ?? []) {
        const o = kept[i];
        if (pointInPolygon(ctr[0], ctr[1], o.ring) || c.ring.filter((p) => pointInPolygon(p[0], p[1], o.ring)).length > c.ring.length / 2) { dup = true; break; }
      }
    }
    if (dup) { dupes++; continue; }
    keptIdx.set(k, [...(keptIdx.get(k) ?? []), kept.length]);
    kept.push(c);
  }
  report.dupesRemoved = dupes;
  for (const c of kept) {
    const area = signedArea(c.ring);
    if (area < 6) continue;
    const seed = hashString(c.ring.map((p) => p.join(',')).join(';').slice(0, 64));
    const r2 = new Rng(seed);
    const floors = estimateFloors(c.tags, area, r2);
    out.push(makeBuilding(out.length, c.ring, floors, c.tags, c.src, seed));
    rasterPoly(raster, c.ring, R_BUILDING);
  }
  report.fromData = out.length;

  // infill along street frontage
  let infill = 0;
  for (const s of segs) {
    if (s.cls === 'trunk' || s.cls === 'service') continue;
    for (const side of [-1, 1]) {
      const front = s.width / 2 + s.sidewalk + (s.pedOnly ? 0.2 : 0.4);
      const line = offsetPolyline(s.pts, side * front);
      const L = polylineLength(line);
      let pos = 6;
      while (pos < L - 6) {
        const lotW = rng.weighted([4, 5, 6, 7, 8, 10], [2, 3, 3, 2, 2, 1]);
        if (pos + lotW > L - 4) break;
        const a = samplePolyline(line, pos), b = samplePolyline(line, pos + lotW);
        // outward = away from road: right normal * side
        const tx = b.x - a.x, tz = b.z - a.z; const tl = Math.hypot(tx, tz) || 1;
        const nx = (-tz / tl) * side, nz = (tx / tl) * side;
        let placed = false;
        for (const depth of [rng.range(12, 18), 10, 7]) {
          const ring: P2[] = [[a.x, a.z], [b.x, b.z], [b.x + nx * depth, b.z + nz * depth], [a.x + nx * depth, a.z + nz * depth]];
          const pos2 = signedArea(ring) < 0 ? ring.slice().reverse() : ring;
          const ctr = centroid(pos2);
          if (ctr[0] < bounds.minX - 90 || ctr[0] > bounds.maxX + 90 || ctr[1] < bounds.minZ - 90 || ctr[1] > bounds.maxZ + 90) break;
          if (freeFraction(raster, pos2) > 0.92) {
            const seed = hashString(`infill:${s.id}:${side}:${Math.round(pos)}`);
            const r2 = new Rng(seed);
            const floors = s.cls === 'alley' ? r2.weighted([2, 3, 4, 5], [2, 3, 3, 2]) : r2.weighted([2, 3, 4, 5, 6, 7, 12], [1, 2, 4, 5, 3, 2, 0.4]);
            out.push(makeBuilding(out.length, pos2, floors, { building: 'yes', _infill: '1' }, 'infill', seed));
            rasterPoly(raster, pos2, R_BUILDING);
            infill++; placed = true; break;
          }
        }
        pos += placed ? lotW : 2;
      }
    }
  }
  report.infill = infill;

  // interior fill: Taipei blocks are solid; fill free block interiors with rows of 4–6 floor walk-ups
  let interior = 0;
  for (let z = bounds.minZ - 60; z < bounds.maxZ + 60; z += 7) {
    for (let x = bounds.minX - 60; x < bounds.maxX + 60; x += 7) {
      const xi = Math.floor((x - raster.ox) / raster.cell), zi = Math.floor((z - raster.oz) / raster.cell);
      if (xi < 0 || zi < 0 || xi >= raster.w || zi >= raster.h || raster.data[zi * raster.w + xi] !== 0) continue;
      const near = segIndex.nearest(x, z);
      if (!near || near.d > 120) continue;
      const tx = near.tx, tz = near.tz, nx = -tz, nz = tx;
      const seed = hashString(`interior:${Math.round(x)}:${Math.round(z)}`);
      const r2 = new Rng(seed);
      const w = r2.range(6, 10), d = r2.range(8, 14);
      const ring: P2[] = [[x, z], [x + tx * w, z + tz * w], [x + tx * w + nx * d, z + tz * w + nz * d], [x + nx * d, z + nz * d]];
      const pos2 = signedArea(ring) < 0 ? ring.slice().reverse() : ring;
      if (freeFraction(raster, pos2) < 0.97) continue;
      out.push(makeBuilding(out.length, pos2, r2.weighted([3, 4, 5, 6], [2, 4, 4, 2]), { building: 'yes', _infill: '1' }, 'infill', seed));
      rasterPoly(raster, pos2, R_BUILDING);
      interior++;
    }
  }
  report.interior = interior;

  // fronts & arcades
  for (const b of out) {
    const front: number[] = [], arcade: number[] = [], frontD: number[] = [];
    for (let i = 0; i < b.poly.length; i++) {
      const p = b.poly[i], q = b.poly[(i + 1) % b.poly.length];
      const el = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (el < 2.5) continue;
      const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
      // outward normal (dz,-dx)
      const nx = (q[1] - p[1]) / el, nz = -(q[0] - p[0]) / el;
      const near = segIndex.nearest(mx + nx * 2, mz + nz * 2, (s) => s.cls !== 'trunk');
      if (!near) continue;
      const reach = near.seg.width / 2 + near.seg.sidewalk + 6;
      if (near.d > reach) continue;
      // must face the road: normal points toward the road
      const tox = near.px - mx, toz = near.pz - mz; const tl = Math.hypot(tox, toz) || 1;
      if ((tox * nx + toz * nz) / tl < 0.55) continue;
      front.push(i); frontD.push(near.d);
      if (near.seg.arcade && b.floors >= 2 && (b.style === 'apartment70' || b.style === 'apartment90' || b.style === 'shophouse' || b.style === 'tower') && el >= 3) arcade.push(i);
    }
    // a temple's first front is the edge nearest its street: that is where the 三川門 doorways go. Halls set back
    // behind a forecourt have no edge within reach: take the long edge that looks onto a street across the 廟埕.
    if (b.style === 'temple' && !front.length) {
      let best = -1, bestD = Infinity;
      for (let i = 0; i < b.poly.length; i++) {
        const p = b.poly[i], q = b.poly[(i + 1) % b.poly.length];
        const el = Math.hypot(q[0] - p[0], q[1] - p[1]); if (el < 7) continue;
        const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2, nx = (q[1] - p[1]) / el, nz = -(q[0] - p[0]) / el;
        for (const d of [6, 14, 24, 36, 50]) {
          const near = segIndex.nearest(mx + nx * d, mz + nz * d, (sg) => sg.cls !== 'trunk' && !sg.pedOnly);
          if (near && near.d < 9) { if (d < bestD) { bestD = d; best = i; } break; }
        }
      }
      if (best >= 0) { front.push(best); frontD.push(bestD); }
    }
    b.front = b.style === 'temple' ? front.map((e, k) => [e, frontD[k]] as const).sort((x, y) => x[1] - y[1]).map((x) => x[0]) : front;
    b.arcade = arcade;
  }
  const LANDMARK_FACING: Record<string, [number, number]> = { longfu: [0, 1] };
  // temple compounds face one way: the member nearest a real street (alleys and service lanes don't count) sets the
  // axis, and every hall puts its first front — its 三川門 / doors, incense burner, lanterns — on that side
  {
    const temples = out.filter((b) => b.style === 'temple');
    const main = (sg: RoadSegment) => sg.cls !== 'service' && sg.cls !== 'alley' && sg.cls !== 'pedestrian' && !sg.pedOnly;
    const edges = (b: Building) => b.poly.map((p, i) => { const q = b.poly[(i + 1) % b.poly.length]; const el = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return { i, el, mx: (p[0] + q[0]) / 2, mz: (p[1] + q[1]) / 2, nx: (q[1] - p[1]) / el, nz: -(q[0] - p[0]) / el }; });
    const done = new Set<Building>();
    for (const t of temples) {
      if (done.has(t)) continue;
      const c0 = centroid(t.poly);
      const cluster = temples.filter((o) => { const c = centroid(o.poly); return Math.hypot(c[0] - c0[0], c[1] - c0[1]) < 70; });
      let best: { nx: number; nz: number; d: number } | null = null;
      // known orientation of landmark temples (local frame: x east, z south): 龍山寺 faces south onto 廣州街
      const lm = cluster.find((m) => m.landmark && LANDMARK_FACING[m.landmark]);
      if (lm) { const [fx, fz] = LANDMARK_FACING[lm.landmark!]; best = { nx: fx, nz: fz, d: 0 }; }
      if (!best) for (const m of cluster) for (const e of edges(m)) {
        if (e.el < 4) continue;
        for (let d = 3; d <= 60; d += 3) {
          const near = segIndex.nearest(e.mx + e.nx * d, e.mz + e.nz * d, main);
          if (near && near.d < 7) { if (!best || d < best.d) best = { nx: e.nx, nz: e.nz, d }; break; }
        }
      }
      for (const m of cluster) {
        done.add(m);
        if (!best) continue;
        const es = edges(m).filter((e) => e.el >= 4);
        if (!es.length) continue;
        // the longest wall facing that way gets the doorways (a long front is often split into collinear edges)
        const facing = es.filter((e) => e.nx * best!.nx + e.nz * best!.nz > 0.9);
        const f = facing.length ? facing.reduce((a, e) => (e.el > a.el ? e : a)) : es.reduce((a, e) => (e.nx * best!.nx + e.nz * best!.nz > a.nx * best!.nx + a.nz * best!.nz ? e : a));
        if (f.nx * best.nx + f.nz * best.nz < 0.6) continue;
        m.front = [f.i, ...m.front.filter((x) => x !== f.i)];
      }
    }
  }
  // Generated (infill) lots must never sit on a lane, however narrow the street (a 2.9 m residential lane slipped
  // through the raster test and walled off 昆明街). Drop them, then renumber ids (ids are indices downstream).
  {
    const cell = 8; const grid = new Map<string, P2[]>();
    for (const ln of lanes) {
      const sg = segs[ln.seg]; if (!sg || sg.cls === 'service' || sg.pedOnly) continue;
      for (let i = 0; i < ln.pts.length - 1; i++) {
        const a = ln.pts[i], b = ln.pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let t = 0; t <= L; t += 1.2) { const q: P2 = [a[0] + (b[0] - a[0]) * (t / (L || 1)), a[1] + (b[1] - a[1]) * (t / (L || 1))]; const k = `${Math.floor(q[0] / cell)},${Math.floor(q[1] / cell)}`; const l = grid.get(k); if (l) l.push(q); else grid.set(k, [q]); }
      }
    }
    const onLane = (ring: P2[]) => {
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const [x, z] of ring) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
      for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++) for (let gz = Math.floor(z0 / cell); gz <= Math.floor(z1 / cell); gz++) for (const q of grid.get(`${gx},${gz}`) ?? []) if (pointInPolygon(q[0], q[1], ring)) return true;
      return false;
    };
    const before = out.length;
    const kept = out.filter((b) => b.src !== 'infill' || !onLane(b.poly));
    kept.forEach((b, i) => { b.id = i; });
    out.length = 0; out.push(...kept);
    report.infillOnLaneRemoved = before - out.length;
  }
  report.total = out.length;
  report.withArcade = out.filter((b) => b.arcade.length).length;
  report.medianFloors = [...out].sort((a, b) => a.floors - b.floors)[Math.floor(out.length / 2)]?.floors ?? 0;
  return { buildings: out, report };
}

function makeBuilding(id: number, ring: P2[], floors: number, tags: Record<string, string>, src: Building['src'], seed: number): Building {
  const rng = new Rng(seed);
  const name = tags.name;
  let style: BuildingStyle;
  let landmark: string | undefined;
  const rel = tags.religion ?? '';
  if (name && /西門紅樓/.test(name)) { style = 'octagon'; landmark = 'octagon'; }
  else if (name && /龍山寺/.test(name) && tags.amenity === 'place_of_worship') { style = 'temple'; landmark = 'longfu'; }
  else if ((tags.amenity === 'place_of_worship' || tags.building === 'temple') && !/christian/.test(rel)) style = 'temple';
  else if (tags.historic || /剝皮寮|老街/.test(name ?? '')) style = 'redbrick';
  else if (tags.amenity === 'school' || tags.building === 'school') style = 'school';
  else if (tags.amenity === 'marketplace' || tags.building === 'retail' && floors <= 2) style = 'market';
  else if (floors <= 1) style = 'shed';
  else if (floors <= 3) style = 'shophouse';
  else if (floors >= 10) style = (tags.building === 'commercial' || tags.building === 'office') && rng.chance(0.4) ? 'glass' : 'tower';
  else style = rng.chance(0.58) ? 'apartment70' : 'apartment90';
  const h = style === 'temple' ? Math.max(8, Math.min(14, floors * 4.5)) : style === 'octagon' ? 11 : floorsToHeight(floors);
  const roof: Building['roof'] = style === 'temple' ? 'temple' : style === 'octagon' || style === 'redbrick' ? 'pitched'
    : (style === 'apartment70' || style === 'apartment90') && floors <= 7 && rng.chance(0.72) ? 'addon' : 'flat';
  const color = style === 'redbrick' || style === 'octagon' ? 0xa4523c : style === 'temple' ? 0xb84a32 : TILE_COLORS[rng.int(0, TILE_COLORS.length - 1)];
  const b: Building = { id, poly: ring.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100] as P2), h: Math.round(h * 10) / 10, floors, style, arcade: [], front: [], roof, src, seed, color };
  if (name) b.name = name;
  if (landmark) b.landmark = landmark;
  return b;
}
