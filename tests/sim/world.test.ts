// World pipeline tests (M0-WLD-*). Run against public/world (built by `npm run world:build`).
import { execFileSync } from 'node:child_process';
import { describe, it, expect, beforeAll } from 'vitest';
import { existsSync, readdirSync, readFileSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import type { WorldData, Building } from '../../src/sim/world/types';
import { GroundMat } from '../../src/sim/world/types';
import { centroid, pointInPolygon, signedArea, distPointPolyline } from '../../src/core/geom';
import { findSimplified } from '../../src/core/i18n/simplified';
import { wgsToLocal, localToWgs, loadOsm, loadTaipeiBuildings, sliceBoundsLocal, wayRing } from '../../tools/world/sources';

const ROOT = resolve(import.meta.dirname, '../..');
let W: WorldData;
const allBuildings = (): Building[] => [...W.chunks.values()].flatMap((c) => c.buildings);

beforeAll(async () => {
  if (!existsSync(join(ROOT, 'public/world/manifest.json'))) execSync('npx tsx tools/world/build.ts', { cwd: ROOT, stdio: 'ignore' });
  W = await loadWorld(nodeLoader(join(ROOT, 'public')));
}, 120000);

describe('world_raw_cache', () => {
  it('caches OSM tiles and the Taipei building SHP with fetch dates', () => {
    const osm = readdirSync(join(ROOT, 'data/raw/osm'));
    expect(osm.filter((f) => f.endsWith('.osm.gz')).length).toBeGreaterThanOrEqual(9);
    expect(readFileSync(join(ROOT, 'data/raw/osm/FETCHED_AT.txt'), 'utf8')).toMatch(/^\d{4}-\d\d-\d\dT/);
    expect(existsSync(join(ROOT, 'data/raw/taipei_buildings/taipei_buildings.zip'))).toBe(true);
    expect(readFileSync(join(ROOT, 'data/raw/taipei_buildings/FETCHED_AT.txt'), 'utf8')).toMatch(/^\d{4}-\d\d-\d\dT/);
  });
  it('world:fetch verifies the cache without any network request', () => {
    const out = execFileSync('npx', ['tsx', '--import', join(ROOT, 'tests/helpers/no-network.mjs'), join(ROOT, 'tools/world/fetch.ts')], { cwd: ROOT, encoding: 'utf8' });
    console.log(`[wld001] ${out.trim().split('\n').join(' | ')}`);
    expect(out).toMatch(/no network requests made/);
  });
});

describe('world_projection', () => {
  it('round-trips WGS84 <-> local within 1 mm and preserves distances within 0.1%', () => {
    const pts = [[25.0372, 121.4999], [25.0421, 121.5065], [25.046, 121.511], [25.033, 121.497]];
    for (const [lat, lon] of pts) {
      const [x, z] = wgsToLocal(lat, lon);
      const back = localToWgs(x, z);
      const [x2, z2] = wgsToLocal(back.lat, back.lon);
      expect(Math.hypot(x2 - x, z2 - z)).toBeLessThan(0.001);
    }
    // haversine vs local distance
    const hav = (a: number[], b: number[]) => { const R = 6371008.8, r = Math.PI / 180; const dl = (b[0] - a[0]) * r, dn = (b[1] - a[1]) * r; const h = Math.sin(dl / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
    const a = wgsToLocal(pts[0][0], pts[0][1]), b = wgsToLocal(pts[2][0], pts[2][1]);
    const dLocal = Math.hypot(a[0] - b[0], a[1] - b[1]);
    expect(Math.abs(dLocal - hav(pts[0], pts[2])) / hav(pts[0], pts[2])).toBeLessThan(0.002);
    // north is -z, east is +x
    const n = wgsToLocal(25.045, 121.504), s = wgsToLocal(25.034, 121.504);
    expect(n[1]).toBeLessThan(s[1]);
  });
  it('keeps landmarks where the raw OSM source puts them (< 2 m) and aligns TWD97 with OSM (median < 3 m)', async () => {
    const osm = loadOsm(join(ROOT, 'data/raw/osm'));
    const b = allBuildings();
    const vavg = (pts: [number, number][]) => [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
    for (const [name, lm] of [['西門紅樓', 'octagon'], ['艋舺龍山寺', 'longfu']] as const) {
      const way = [...osm.ways.values()].find((w) => w.tags.name === name && w.tags.building)!;
      expect(way).toBeTruthy();
      const raw = way.nds.slice(0, -1).map((id) => { const n = osm.nodes.get(id)!; return wgsToLocal(n.lat, n.lon); });
      const bd = b.find((x) => x.landmark === lm)!;
      const [rx, rz] = vavg(raw), [bx, bz] = vavg(bd.poly);
      expect(Math.hypot(rx - bx, rz - bz)).toBeLessThan(2);
    }
    // cross-dataset: SHP (TWD97) footprints vs OSM (WGS84) footprints of the same building
    const tpe = await loadTaipeiBuildings(join(ROOT, 'data/raw/taipei_buildings/taipei_buildings.zip'), sliceBoundsLocal(0));
    const osmRings = [...osm.ways.values()].filter((w) => w.tags.building).map((w) => wayRing(osm, w)).filter(Boolean) as [number, number][][];
    const d: number[] = [];
    for (const t of tpe) {
      const c = centroid(t.ring), at = Math.abs(signedArea(t.ring));
      const o = osmRings.find((r) => pointInPolygon(c[0], c[1], r));
      if (!o) continue;
      const ao = Math.abs(signedArea(o));
      if (ao / at < 0.7 || ao / at > 1.4) continue;
      const co = centroid(o); d.push(Math.hypot(co[0] - c[0], co[1] - c[1]));
    }
    d.sort((p, q) => p - q);
    expect(d.length).toBeGreaterThan(20);
    expect(d[Math.floor(d.length / 2)]).toBeLessThan(3);
  }, 60000);
});

describe('world_chunks', () => {
  it('writes a manifest with sources, attribution and 200 m chunks whose buildings lie inside', () => {
    const m = W.manifest;
    expect(m.chunkSize).toBe(200);
    expect(m.sources.map((s) => s.attribution).join(' ')).toMatch(/OpenStreetMap contributors/);
    expect(m.sources.map((s) => s.attribution).join(' ')).toMatch(/臺北市建築管理工程處/);
    expect(m.compressions).toEqual([]);
    for (const c of W.chunks.values()) for (const b of c.buildings) {
      const [x, z] = centroid(b.poly);
      expect(x >= c.bounds.minX - 0.01 && x <= c.bounds.maxX + 0.01 && z >= c.bounds.minZ - 0.01 && z <= c.bounds.maxZ + 0.01).toBe(true);
    }
  });
  it('is deterministic: two offline builds produce identical files', () => {
    const hashDir = (d: string) => { const h = createHash('sha256'); for (const f of readdirSync(d).sort()) h.update(f).update(readFileSync(join(d, f))); return h.digest('hex'); };
    const a = mkdtempSync(join(tmpdir(), 'tr-w1-')), b = mkdtempSync(join(tmpdir(), 'tr-w2-'));
    execSync('npx tsx tools/world/build.ts', { cwd: ROOT, env: { ...process.env, WORLD_OUT: a }, stdio: 'ignore' });
    execSync('npx tsx tools/world/build.ts', { cwd: ROOT, env: { ...process.env, WORLD_OUT: b }, stdio: 'ignore' });
    expect(hashDir(a)).toBe(hashDir(b));
  }, 120000);
});

describe('world_buildings', () => {
  it('merges OSM + SHP + infill into a dense 4–7 storey city', () => {
    const b = allBuildings();
    expect(b.length).toBeGreaterThanOrEqual(2500);
    const floors = b.map((x) => x.floors).sort((p, q) => p - q);
    const med = floors[Math.floor(floors.length / 2)];
    expect(med).toBeGreaterThanOrEqual(4); expect(med).toBeLessThanOrEqual(7);
    expect(b.some((x) => x.src === 'osm')).toBe(true);
    expect(b.some((x) => x.src === 'tpe')).toBe(true);
    expect(W.manifest.stats['bld.shpOverride']).toBeGreaterThan(50);
  });
  it('infill never covers a carriageway centreline', () => {
    const segs = W.roads.segments.filter((s) => s.cls !== 'alley' && s.cls !== 'service');
    const infill = allBuildings().filter((x) => x.src === 'infill');
    let bad = 0;
    for (const s of segs) for (const p of s.pts) for (const bd of infill) if (pointInPolygon(p[0], p[1], bd.poly)) bad++;
    expect(bad).toBe(0);
  });
});

describe('world_roads', () => {
  it('has real bilingual street names, widths and lane counts', () => {
    const names = new Set(W.roads.segments.map((s) => s.name));
    for (const n of ['中華路一段', '成都路', '康定路', '西寧南路', '漢中街']) expect(names.has(n)).toBe(true);
    const zh = W.roads.segments.find((s) => s.name === '中華路一段')!;
    expect(zh.nameEn).toMatch(/Zhonghua/);
    for (const s of W.roads.segments) { expect(s.width).toBeGreaterThan(1.5); expect(s.lanesF + s.lanesB).toBeGreaterThanOrEqual(1); }
  });
  it('largest connected component covers ≥95% of segments', () => {
    const parent = W.roads.nodes.map((_, i) => i);
    const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    for (const s of W.roads.segments) parent[find(s.a)] = find(s.b);
    const count = new Map<number, number>();
    for (const s of W.roads.segments) { const r = find(s.a); count.set(r, (count.get(r) ?? 0) + 1); }
    expect(Math.max(...count.values()) / W.roads.segments.length).toBeGreaterThanOrEqual(0.95);
  });
});

describe('world_zones', () => {
  it('marks the Ximending pedestrian zone, an adjacent arcade street, night markets and temples', () => {
    const ped = W.zones.filter((z) => z.kind === 'pedestrian');
    expect(ped.some((z) => z.name === '峨眉街')).toBe(true);
    expect(ped.some((z) => z.name === '武昌街二段')).toBe(true);
    const pedPts = ped.flatMap((z) => z.poly);
    const arcadeNear = allBuildings().filter((b) => b.arcade.length && pedPts.some((p) => Math.hypot(p[0] - centroid(b.poly)[0], p[1] - centroid(b.poly)[1]) < 150));
    expect(arcadeNear.length).toBeGreaterThan(20);
    expect(W.zones.some((z) => z.kind === 'nightmarket')).toBe(true);
    expect(W.zones.some((z) => z.kind === 'temple')).toBe(true);
  });
});

describe('world_ground', () => {
  it('has road/sidewalk triangles, zebra crossings and scooter boxes, no degenerate triangles', () => {
    const mats = new Set<number>();
    let degenerate = 0, tris = 0;
    for (const c of W.chunks.values()) {
      const g = c.ground;
      for (let i = 0; i < g.pos.length; i += 9) {
        tris++;
        const ax = g.pos[i], az = g.pos[i + 2], bx = g.pos[i + 3], bz = g.pos[i + 5], cx = g.pos[i + 6], cz = g.pos[i + 8];
        const area = Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2;
        const vertical = g.pos[i + 1] !== g.pos[i + 4] || g.pos[i + 4] !== g.pos[i + 7];
        if (area < 0.0005 && !vertical) degenerate++;
      }
      for (const m of g.mat) mats.add(m);
    }
    expect(tris).toBeGreaterThan(10000);
    for (const m of [GroundMat.asphalt, GroundMat.sidewalk, GroundMat.zebra, GroundMat.boxScooter, GroundMat.boxTwoStage, GroundMat.brickPaving]) expect(mats.has(m)).toBe(true);
    expect(degenerate / tris).toBeLessThan(0.002);
    expect([...W.chunks.values()].some((c) => c.decals.some((d) => d.text === '機車停等區'))).toBe(true);
  });
});

describe('world_signs', () => {
  it('has ≥1 sign per 10 m of street frontage, Traditional Chinese only, Taiwanese naming patterns', () => {
    let frontage = 0, signs = 0;
    const texts: string[] = [];
    for (const c of W.chunks.values()) {
      for (const b of c.buildings) for (const e of b.front) { const p = b.poly[e], q = b.poly[(e + 1) % b.poly.length]; frontage += Math.hypot(q[0] - p[0], q[1] - p[1]); }
      signs += c.signs.length;
      for (const s of c.signs) texts.push(s.text);
    }
    expect(signs / (frontage / 10)).toBeGreaterThanOrEqual(1);
    expect(findSimplified(texts.join(''))).toEqual([]);
    const all = texts.join('|');
    for (const word of ['麵', '五金', '診所', '眼鏡', '旅社']) expect(all).toContain(word);
  });
  it('uses no real brand names for convenience stores', () => {
    const all = [...W.chunks.values()].flatMap((c) => c.pois.map((p) => p.nameZh)).join('|');
    expect(all).not.toMatch(/7-ELEVEN|統一超商|全家|萊爾富|OK超商/);
    expect(all).toMatch(/全日便利|好厝邊/);
  });
});

void signedArea; void distPointPolyline;
