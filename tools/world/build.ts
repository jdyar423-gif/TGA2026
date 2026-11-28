// npm run world:build — offline world pipeline: data/raw -> public/world (ODbL derived data).
import { mkdirSync, writeFileSync, readdirSync, unlinkSync, readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { loadOsm, loadTaipeiBuildings, sliceBoundsLocal, ORIGIN, readFetchedAt } from './sources';
import { buildRoads } from './roads';
import { buildBuildings, makeRaster, rasterPoly, R_ROAD, R_OPEN, SegIndex } from './buildings';
import { buildZones, buildPois, buildProps, buildSigns, buildGround, buildPlaces } from './dressing';
import { wayRing } from './sources';
import { offsetPolyline, centroid, convexHull, pointInPolygon } from '../../src/core/geom';
import type { P2 } from '../../src/core/geom';
import type { ChunkData, WorldManifest } from '../../src/sim/world/types';
import { chunkId } from '../../src/sim/world/types';

const ROOT = resolve(import.meta.dirname, '../..');
const RAW = join(ROOT, 'data/raw');
const OUT = process.env.WORLD_OUT ? resolve(process.env.WORLD_OUT) : join(ROOT, 'public/world');
const CHUNK = 200;

function log(msg: string): void { console.log(`[world] ${msg}`); }

async function main(): Promise<void> {
  const t0 = Date.now();
  const inputHash = hashInputs();
  const bounds = sliceBoundsLocal(0);
  const dataBounds = sliceBoundsLocal(100);
  log(`bounds ${Math.round(bounds.maxX - bounds.minX)}x${Math.round(bounds.maxZ - bounds.minZ)} m`);

  const osm = loadOsm(join(RAW, 'osm'));
  log(`osm nodes ${osm.nodes.size} ways ${osm.ways.size} rels ${osm.rels.size}`);
  const tpe = await loadTaipeiBuildings(join(RAW, 'taipei_buildings/taipei_buildings.zip'), sliceBoundsLocal(150));
  log(`tpe buildings in area ${tpe.length}`);

  const signalIds = new Set<number>();
  for (const n of osm.nodes.values()) if (n.tags.highway === 'traffic_signals' || n.tags.crossing === 'traffic_signals') signalIds.add(n.id);
  const { net, report: roadReport } = buildRoads(osm, bounds, signalIds);
  log(`roads ${JSON.stringify(roadReport)}`);

  // raster for infill: roads + open areas
  const raster = makeRaster({ minX: dataBounds.minX - 50, minZ: dataBounds.minZ - 50, maxX: dataBounds.maxX + 50, maxZ: dataBounds.maxZ + 50 }, 1);
  for (const s of net.segments) {
    const hw = s.width / 2 + s.sidewalk + 0.3;
    const L = offsetPolyline(s.pts, -hw), R = offsetPolyline(s.pts, hw);
    for (let i = 0; i < s.pts.length - 1; i++) rasterPoly(raster, [L[i], L[i + 1], R[i + 1], R[i]], R_ROAD);
  }
  for (const n of net.nodes) if (n.junction) { const r = n.r + 3; rasterPoly(raster, [[n.x - r, n.z - r], [n.x + r, n.z - r], [n.x + r, n.z + r], [n.x - r, n.z + r]], R_ROAD); }
  for (const w of osm.ways.values()) {
    const t = w.tags;
    const open = t.leisure === 'park' || t.leisure === 'playground' || t.leisure === 'pitch' || t.landuse === 'grass' || t.landuse === 'construction' || t.landuse === 'railway'
      || t.amenity === 'parking' || t.amenity === 'school' || t.natural === 'water' || t.waterway === 'riverbank' || (t.highway === 'pedestrian' && t.area === 'yes') || t.place === 'square'
      || t.amenity === 'place_of_worship' || t.landuse === 'religious' || t.building === 'temple' || t.building === 'shrine';
    if (!open) continue;
    const ring = wayRing(osm, w); if (!ring) continue;
    rasterPoly(raster, ring, R_OPEN);
    // temples get a forecourt (廟埕): keep infill well away so the facade faces an open square
    if ((t.amenity === 'place_of_worship' || t.building === 'temple' || t.building === 'shrine') && !/christian/.test(t.religion ?? '')) {
      const pts: P2[] = [];
      for (const [x, z] of ring) for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2; pts.push([x + Math.cos(a) * 22, z + Math.sin(a) * 22]); }
      rasterPoly(raster, convexHull(pts), R_OPEN);
    }
  }
  // river side (west of 環河南路) stays open
  const segIndex = new SegIndex(net.segments);
  const { buildings, report: bReport } = buildBuildings(osm, tpe, net.segments, segIndex, bounds, raster, net.lanes);
  log(`buildings ${JSON.stringify(bReport)}`);

  const zones = buildZones(osm, net, buildings);
  // 紅磚寮老街 (剝皮寮): the row inside the heritage block gets the Qing / Japanese-era red-brick arcade fronts
  {
    const rb = zones.filter((z) => z.kind === 'redbrick');
    let n = 0;
    for (const b of buildings) {
      if (b.style === 'temple' || b.landmark) continue;
      const c = centroid(b.poly);
      if (rb.some((z) => pointInPolygon(c[0], c[1], z.poly))) { b.style = 'redbrick'; b.color = 0xa4523c; b.roof = 'pitched'; b.floors = Math.min(b.floors, 3); b.h = Math.min(b.h, 10.5); n++; }
    }
    log(`redbrick row: ${n} buildings`);
  }
  const pois = buildPois(osm, buildings, zones, bounds);
  const props = buildProps(net, buildings, zones, osm, bounds);
  const signs = buildSigns(buildings, pois, zones, segIndex, net.segments.filter((s) => s.pedOnly || (s.cls === 'pedestrian')));
  log(`zones ${zones.length} pois ${pois.length} props ${props.length} signs ${signs.length}`);

  const gx0 = Math.floor(dataBounds.minX / CHUNK), gx1 = Math.floor(dataBounds.maxX / CHUNK);
  const gz0 = Math.floor(dataBounds.minZ / CHUNK), gz1 = Math.floor(dataBounds.maxZ / CHUNK);
  const chunkOf = (x: number, z: number) => chunkId(Math.min(gx1, Math.max(gx0, Math.floor(x / CHUNK))), Math.min(gz1, Math.max(gz0, Math.floor(z / CHUNK))));
  const ground = buildGround(net, chunkOf);

  const chunks = new Map<string, ChunkData>();
  for (let cx = gx0; cx <= gx1; cx++) for (let cz = gz0; cz <= gz1; cz++) {
    const id = chunkId(cx, cz);
    chunks.set(id, { id, cx, cz, bounds: { minX: cx * CHUNK, minZ: cz * CHUNK, maxX: (cx + 1) * CHUNK, maxZ: (cz + 1) * CHUNK }, buildings: [], pois: [], props: [], zones: [], ground: { pos: [], mat: [], uv: [] }, signs: [], decals: [], curbs: [] });
  }
  const at = (x: number, z: number) => chunks.get(chunkOf(x, z))!;
  for (const b of buildings) { const c = centroid(b.poly); at(c[0], c[1]).buildings.push(b); }
  for (const p of pois) at(p.x, p.z).pois.push(p);
  for (const p of props) at(p.x, p.z).props.push(p);
  for (const s of signs) at(s.x, s.z).signs.push(s);
  for (const [k, g] of ground.builders) { const c = chunks.get(k)!; c.ground = { pos: g.pos, mat: g.mat, uv: g.uv }; }
  for (const [k, d] of ground.decals) chunks.get(k)!.decals = d;
  for (const [k, d] of ground.curbs) chunks.get(k)!.curbs = d;
  for (const z of zones) {
    const ids = new Set<string>();
    for (const p of z.poly as P2[]) ids.add(chunkOf(p[0], p[1]));
    for (const id of ids) chunks.get(id)!.zones.push(z.id);
  }

  mkdirSync(OUT, { recursive: true });
  for (const f of readdirSync(OUT)) if (/^chunk_.*\.json$/.test(f)) unlinkSync(join(OUT, f));
  const manifestChunks: WorldManifest['chunks'] = [];
  for (const c of chunks.values()) {
    if (!c.buildings.length && !c.ground.pos.length && !c.props.length) continue;
    const file = `chunk_${c.id}.json`;
    const json = JSON.stringify(c);
    writeFileSync(join(OUT, file), json);
    manifestChunks.push({ id: c.id, cx: c.cx, cz: c.cz, file, buildings: c.buildings.length, bytes: json.length });
  }
  writeFileSync(join(OUT, 'roads.json'), JSON.stringify(net));
  writeFileSync(join(OUT, 'zones.json'), JSON.stringify(zones));
  const places = buildPlaces(net, buildings, zones, pois);
  const stats: Record<string, number> = { ...prefix('road', roadReport), ...prefix('bld', bReport), zones: zones.length, pois: pois.length, props: props.length, signs: signs.length, chunks: manifestChunks.length };
  const manifest: WorldManifest = {
    version: 1, builtAt: process.env.WORLD_OUT ? 'deterministic' : new Date().toISOString(), inputHash, origin: ORIGIN,
    bounds: { minX: r2(bounds.minX), minZ: r2(bounds.minZ), maxX: r2(bounds.maxX), maxZ: r2(bounds.maxZ) },
    chunkSize: CHUNK, chunks: manifestChunks,
    sources: [
      { name: 'OpenStreetMap', license: 'ODbL 1.0', attribution: '© OpenStreetMap contributors', fetchedAt: readFetchedAt(join(RAW, 'osm/FETCHED_AT.txt')) },
      { name: '臺北市建築執照套繪圖 (data.gov.tw 151936)', license: '政府資料開放授權條款－第1版', attribution: '臺北市建築管理工程處', fetchedAt: readFetchedAt(join(RAW, 'taipei_buildings/FETCHED_AT.txt')) },
    ],
    compressions: [], places, stats,
  };
  writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1));
  const total = manifestChunks.reduce((a, c) => a + c.bytes, 0);
  log(`wrote ${manifestChunks.length} chunks (${(total / 1e6).toFixed(1)} MB), roads ${(JSON.stringify(net).length / 1e6).toFixed(1)} MB, places ${places.map((p) => p.id).join(',')}`);
  log(`done in ${((Date.now() - t0) / 1000).toFixed(1)}s inputHash ${inputHash.slice(0, 12)}`);
}

function prefix(p: string, o: Record<string, number>): Record<string, number> { const r: Record<string, number> = {}; for (const [k, v] of Object.entries(o)) r[`${p}.${k}`] = v; return r; }
function r2(v: number): number { return Math.round(v * 100) / 100; }
function hashInputs(): string {
  const h = createHash('sha256');
  for (const dir of ['osm', 'taipei_buildings']) {
    const d = join(RAW, dir); if (!existsSync(d)) continue;
    for (const f of readdirSync(d).sort()) if (!f.endsWith('.txt')) h.update(f).update(readFileSync(join(d, f)));
  }
  for (const f of readdirSync(join(ROOT, 'tools/world')).sort()) h.update(f).update(readFileSync(join(ROOT, 'tools/world', f)));
  return h.digest('hex');
}

main().catch((e) => { console.error('ERROR world:build failed', e); process.exit(1); });
