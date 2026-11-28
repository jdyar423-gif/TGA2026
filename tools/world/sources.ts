// Load raw sources (OSM XML tiles, Taipei building SHP) and project everything to local meters.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { gunzipSync, inflateRawSync } from 'node:zlib';
import { join } from 'node:path';
import proj4 from 'proj4';
import * as shapefile from 'shapefile';
import type { P2 } from '../../src/core/geom';
import { ensurePositive, signedArea } from '../../src/core/geom';

// Slice definition (docs/VISION.md). bbox = [south, west, north, east]
export const SLICE_BBOX = { s: 25.033, w: 121.497, n: 25.046, e: 121.511 };
export const ORIGIN = { lat: (SLICE_BBOX.s + SLICE_BBOX.n) / 2, lon: (SLICE_BBOX.w + SLICE_BBOX.e) / 2 };
const LOCAL = `+proj=tmerc +lat_0=${ORIGIN.lat} +lon_0=${ORIGIN.lon} +k=1 +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs`;
const TWD97 = '+proj=tmerc +lat_0=0 +lon_0=121 +k=0.9999 +x_0=250000 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs';
const toLocal = proj4('WGS84', LOCAL);
const twdToWgs = proj4(TWD97, 'WGS84');

/** WGS84 -> local [x east, z south] meters. */
export function wgsToLocal(lat: number, lon: number): P2 {
  const [e, n] = toLocal.forward([lon, lat]);
  return [e, -n];
}
export function localToWgs(x: number, z: number): { lat: number; lon: number } {
  const [lon, lat] = toLocal.inverse([x, -z]);
  return { lat, lon };
}
export function twd97ToLocal(E: number, N: number): P2 {
  const [lon, lat] = twdToWgs.forward([E, N]);
  return wgsToLocal(lat, lon);
}

export function sliceBoundsLocal(marginM = 0): { minX: number; minZ: number; maxX: number; maxZ: number } {
  const sw = wgsToLocal(SLICE_BBOX.s, SLICE_BBOX.w), ne = wgsToLocal(SLICE_BBOX.n, SLICE_BBOX.e);
  const nw = wgsToLocal(SLICE_BBOX.n, SLICE_BBOX.w), se = wgsToLocal(SLICE_BBOX.s, SLICE_BBOX.e);
  const xs = [sw[0], ne[0], nw[0], se[0]], zs = [sw[1], ne[1], nw[1], se[1]];
  return { minX: Math.min(...xs) - marginM, maxX: Math.max(...xs) + marginM, minZ: Math.min(...zs) - marginM, maxZ: Math.max(...zs) + marginM };
}

// ---------------------------------------------------------------- OSM XML

export interface OsmNode { id: number; lat: number; lon: number; x: number; z: number; tags: Record<string, string> }
export interface OsmWay { id: number; nds: number[]; tags: Record<string, string> }
export interface OsmRel { id: number; members: { type: string; ref: number; role: string }[]; tags: Record<string, string> }
export interface OsmData { nodes: Map<number, OsmNode>; ways: Map<number, OsmWay>; rels: Map<number, OsmRel> }

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function unescapeXml(s: string): string {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ENT[e] ?? _;
  });
}
function attrs(s: string): Record<string, string> {
  const o: Record<string, string> = {};
  const re = /([\w:]+)="([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) o[m[1]] = unescapeXml(m[2]);
  return o;
}

// Japanese shinjitai forms that turn up in OSM names around the slice (e.g. 華西街観光夜市) -> Taiwan standard forms.
// Taipei signage never uses them (VISION avoid list: no JP street conventions).
const SHINJITAI: Record<string, string> = {
  観: '觀', 広: '廣', 鉄: '鐵', 戸: '戶', 歩: '步', 黒: '黑', 売: '賣', 楽: '樂', 円: '圓', 図: '圖', 浜: '濱', 稲: '稻', 将: '將',
  晩: '晚', 恵: '惠', 寿: '壽', 齢: '齡', 頼: '賴', 徳: '德', 薬: '藥', 県: '縣', 沢: '澤', 竜: '龍', 亀: '龜', 様: '樣', 栄: '榮',
  営: '營', 経: '經', 総: '總', 縁: '緣', 戦: '戰', 浅: '淺', 銭: '錢', 桜: '櫻', 発: '發', 変: '變', 対: '對', 帯: '帶', 単: '單',
  拡: '擴', 湾: '灣', 斎: '齋', 豊: '豐', 舗: '鋪', 蔵: '藏', 権: '權', 歓: '歡', 険: '險', 験: '驗', 塩: '鹽', 霊: '靈',
  伝: '傳', 価: '價', 気: '氣', 体: '體', 来: '來', 両: '兩', 国: '國', 学: '學', 当: '當', 関: '關', 庁: '廳', 応: '應',
};
export function toTraditional(s: string): string { let o = ''; for (const ch of s) o += SHINJITAI[ch] ?? ch; return o; }

export function parseOsmXml(xml: string, into: OsmData): void {
  // Elements are either self-closing (<node .../>) or have children until </node>.
  const re = /<(node|way|relation)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const kind = m[1], a = attrs(m[2]), body = m[4] ?? '';
    const tags: Record<string, string> = {};
    if (body) {
      const tr = /<tag\s+k="([^"]*)"\s+v="([^"]*)"\s*\/>/g; let t: RegExpExecArray | null;
      while ((t = tr.exec(body))) { const k = unescapeXml(t[1]); tags[k] = /^name(:zh.*)?$/.test(k) ? toTraditional(unescapeXml(t[2])) : unescapeXml(t[2]); }
    }
    const id = Number(a.id);
    if (kind === 'node') {
      const lat = Number(a.lat), lon = Number(a.lon);
      const [x, z] = wgsToLocal(lat, lon);
      into.nodes.set(id, { id, lat, lon, x, z, tags });
    } else if (kind === 'way') {
      const nds: number[] = []; const nr = /<nd\s+ref="(\d+)"/g; let t: RegExpExecArray | null;
      while ((t = nr.exec(body))) nds.push(Number(t[1]));
      into.ways.set(id, { id, nds, tags });
    } else {
      const members: OsmRel['members'] = []; const mr = /<member\s+([^>]*?)\/>/g; let t: RegExpExecArray | null;
      while ((t = mr.exec(body))) { const ma = attrs(t[1]); members.push({ type: ma.type, ref: Number(ma.ref), role: ma.role ?? '' }); }
      into.rels.set(id, { id, members, tags });
    }
  }
}

export function loadOsm(dir: string): OsmData {
  const data: OsmData = { nodes: new Map(), ways: new Map(), rels: new Map() };
  const files = readdirSync(dir).filter((f) => /^tile_\d+_\d+\.osm(\.gz)?$/.test(f)).sort();
  if (!files.length) throw new Error(`no OSM tiles in ${dir} (run npm run world:fetch)`);
  for (const f of files) {
    const buf = readFileSync(join(dir, f));
    const xml = (f.endsWith('.gz') ? gunzipSync(buf) : buf).toString('utf8');
    parseOsmXml(xml, data);
  }
  return data;
}

export function wayPoints(osm: OsmData, w: OsmWay): P2[] {
  const pts: P2[] = [];
  for (const id of w.nds) { const n = osm.nodes.get(id); if (n) pts.push([n.x, n.z]); }
  return pts;
}

/** Closed ring (drop duplicate closing point), positive area. */
export function wayRing(osm: OsmData, w: OsmWay): P2[] | null {
  const pts = wayPoints(osm, w);
  if (pts.length < 4) return null;
  const f = pts[0], l = pts[pts.length - 1];
  if (Math.hypot(f[0] - l[0], f[1] - l[1]) > 0.01) return null;
  pts.pop();
  if (Math.abs(signedArea(pts)) < 1) return null;
  return ensurePositive(pts);
}

/** Outer rings of multipolygon relations (stitched). */
export function relationOuterRings(osm: OsmData, r: OsmRel): P2[][] {
  const segs: P2[][] = [];
  for (const m of r.members) {
    if (m.type !== 'way' || (m.role !== 'outer' && m.role !== '')) continue;
    const w = osm.ways.get(m.ref); if (!w) continue;
    const pts = wayPoints(osm, w); if (pts.length >= 2) segs.push(pts);
  }
  const rings: P2[][] = [];
  const close = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.05;
  while (segs.length) {
    let ring = segs.shift()!;
    let progress = true;
    while (!close(ring[0], ring[ring.length - 1]) && progress) {
      progress = false;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        if (close(ring[ring.length - 1], s[0])) ring = ring.concat(s.slice(1));
        else if (close(ring[ring.length - 1], s[s.length - 1])) ring = ring.concat(s.slice(0, -1).reverse());
        else continue;
        segs.splice(i, 1); progress = true; break;
      }
    }
    if (close(ring[0], ring[ring.length - 1]) && ring.length >= 4) { ring.pop(); if (Math.abs(signedArea(ring)) > 1) rings.push(ensurePositive(ring)); }
  }
  return rings;
}

// ---------------------------------------------------------------- ZIP + SHP

/** Minimal ZIP reader (stored/deflate) using the central directory. */
export function readZip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('zip: no end of central directory');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zip: bad central header');
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString('utf8');
    const lnlen = buf.readUInt16LE(lho + 26), lxlen = buf.readUInt16LE(lho + 28);
    const data = buf.subarray(lho + 30 + lnlen + lxlen, lho + 30 + lnlen + lxlen + csize);
    out.set(name, method === 0 ? Buffer.from(data) : method === 8 ? inflateRawSync(data) : Buffer.alloc(0));
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

export interface TpeBuilding { ring: P2[]; floors: number; construct: string; permit: string }

export async function loadTaipeiBuildings(zipPath: string, bounds: { minX: number; minZ: number; maxX: number; maxZ: number }): Promise<TpeBuilding[]> {
  if (!existsSync(zipPath)) return [];
  const files = readZip(readFileSync(zipPath));
  const shpName = [...files.keys()].find((n) => n.toLowerCase().endsWith('.shp'));
  const dbfName = [...files.keys()].find((n) => n.toLowerCase().endsWith('.dbf'));
  if (!shpName || !dbfName) return [];
  const toAB = (b: Buffer) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
  const src = await shapefile.open(toAB(files.get(shpName)!), toAB(files.get(dbfName)!), { encoding: 'utf-8' });
  const out: TpeBuilding[] = [];
  for (;;) {
    const r = await src.read();
    if (r.done) break;
    const g = r.value.geometry as { type: string; coordinates: number[][][] | number[][][][] } | null;
    if (!g) continue;
    const polys: number[][][][] = g.type === 'MultiPolygon' ? (g.coordinates as number[][][][]) : [g.coordinates as number[][][]];
    const props = r.value.properties as Record<string, unknown>;
    for (const poly of polys) {
      const outer = poly[0];
      if (!outer || outer.length < 4) continue;
      const ring: P2[] = outer.map(([E, N]) => twd97ToLocal(E, N));
      ring.pop();
      const c = ring[0];
      if (c[0] < bounds.minX || c[0] > bounds.maxX || c[1] < bounds.minZ || c[1] > bounds.maxZ) continue;
      if (Math.abs(signedArea(ring)) < 4) continue;
      out.push({ ring: ensurePositive(ring), floors: Number(props.bud_floor ?? 0) || 0, construct: String(props.bud_const ?? ''), permit: String(props.budatt_no ?? '') });
    }
  }
  return out;
}

export function readFetchedAt(path: string): string {
  return existsSync(path) ? readFileSync(path, 'utf8').trim() : 'unknown';
}
