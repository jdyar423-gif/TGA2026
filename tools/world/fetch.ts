// npm run world:fetch [-- --refresh] [-- --shp-url=<zip url>]
// Raw inputs for the offline world build live in data/raw/ (committed, with fetch dates). Without --refresh this tool
// only verifies the cache and never touches the network. With --refresh it re-downloads the OSM tiles from the
// OSM API 0.6 `map` endpoint (Overpass is blocked here, ADR-010) and, if --shp-url is given, the Taipei building SHP.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { SLICE_BBOX } from './sources';

const ROOT = resolve(import.meta.dirname, '../..');
const RAW = join(ROOT, 'data/raw');
const OSM_DIR = join(RAW, 'osm'), SHP_DIR = join(RAW, 'taipei_buildings');
const TILES = 3;

function cacheStatus(): { ok: boolean; lines: string[] } {
  const lines: string[] = [];
  let ok = true;
  const tiles = existsSync(OSM_DIR) ? readdirSync(OSM_DIR).filter((f) => f.endsWith('.osm.gz')) : [];
  const osmAt = existsSync(join(OSM_DIR, 'FETCHED_AT.txt')) ? readFileSync(join(OSM_DIR, 'FETCHED_AT.txt'), 'utf8').trim() : '';
  if (tiles.length < TILES * TILES || !osmAt) ok = false;
  lines.push(`[fetch] osm: ${tiles.length}/${TILES * TILES} tiles, fetched ${osmAt || 'never'}`);
  const shp = join(SHP_DIR, 'taipei_buildings.zip');
  const shpAt = existsSync(join(SHP_DIR, 'FETCHED_AT.txt')) ? readFileSync(join(SHP_DIR, 'FETCHED_AT.txt'), 'utf8').trim() : '';
  if (!existsSync(shp) || !shpAt) ok = false;
  lines.push(`[fetch] taipei_buildings: ${existsSync(shp) ? `${(statSync(shp).size / 1e6).toFixed(1)} MB` : 'missing'}, fetched ${shpAt || 'never'}`);
  return { ok, lines };
}

async function refreshOsm(): Promise<void> {
  const b = SLICE_BBOX; // { s, w, n, e } in WGS84
  const pad = 0.002;
  const lat0 = b.s - pad, lat1 = b.n + pad, lon0 = b.w - pad, lon1 = b.e + pad;
  mkdirSync(OSM_DIR, { recursive: true });
  for (let r = 0; r < TILES; r++) for (let c = 0; c < TILES; c++) {
    const s = lat0 + (lat1 - lat0) * r / TILES, n = lat0 + (lat1 - lat0) * (r + 1) / TILES;
    const w = lon0 + (lon1 - lon0) * c / TILES, e = lon0 + (lon1 - lon0) * (c + 1) / TILES;
    const url = `https://api.openstreetmap.org/api/0.6/map?bbox=${w.toFixed(5)},${s.toFixed(5)},${e.toFixed(5)},${n.toFixed(5)}`;
    const res = await fetch(url, { headers: { 'User-Agent': 'taipei-rush-world-build/0.1 (offline game data pipeline)' } });
    if (!res.ok) throw new Error(`OSM ${res.status} for tile ${r}_${c}`);
    writeFileSync(join(OSM_DIR, `tile_${r}_${c}.osm.gz`), gzipSync(Buffer.from(await res.arrayBuffer())));
    console.log(`[fetch] osm tile ${r}_${c} ok`);
    await new Promise((ok) => setTimeout(ok, 1500)); // be polite to the API (CLAUDE.md: never hammer it)
  }
  writeFileSync(join(OSM_DIR, 'FETCHED_AT.txt'), new Date().toISOString() + '\n');
}

async function refreshShp(url: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`SHP ${res.status}`);
  mkdirSync(SHP_DIR, { recursive: true });
  writeFileSync(join(SHP_DIR, 'taipei_buildings.zip'), Buffer.from(await res.arrayBuffer()));
  writeFileSync(join(SHP_DIR, 'FETCHED_AT.txt'), new Date().toISOString() + '\n');
  console.log('[fetch] taipei_buildings ok');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const refresh = args.includes('--refresh');
  const shpUrl = args.find((a) => a.startsWith('--shp-url='))?.slice(10);
  if (!refresh) {
    const st = cacheStatus();
    for (const l of st.lines) console.log(l);
    if (!st.ok) { console.log('ERROR [fetch] raw cache incomplete: run `npm run world:fetch -- --refresh`'); process.exit(1); }
    console.log('[fetch] cache ok — no network requests made');
    return;
  }
  await refreshOsm();
  if (shpUrl) await refreshShp(shpUrl);
  else console.log('WARN [fetch] SHP not refreshed (pass --shp-url=<data.gov.tw 151936 zip URL>)');
  for (const l of cacheStatus().lines) console.log(l);
}

main().catch((e) => { console.error('ERROR [fetch]', e instanceof Error ? e.message : e); process.exit(1); });
