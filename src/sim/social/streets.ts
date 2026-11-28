// Street names, house numbers and bilingual labels for the forum, messages and the BURP app (shared by the social
// and delivery systems). The nearest-street rule mirrors the HUD (src/ui/viewModel.ts): the segment of the nearest
// named lane within 40 m, unless a named segment (pedestrian streets have no lanes) is closer by more than 2 m.
import type { RoadSegment, WorldData } from '../world/types';
import type { WorldQuery } from '../world/WorldQuery';
import { distPointPolyline } from '../../core/geom';
import zhTW from '../../core/i18n/zh-TW.json';
import en from '../../core/i18n/en.json';

/** A player-visible text in both UI languages (world data names and formatted addresses). */
export interface Loc { zh: string; en: string }
export type Vars = Record<string, string | number>;

const TABLES: Record<'zh' | 'en', Record<string, string>> = { zh: zhTW as Record<string, string>, en: en as Record<string, string> };

/** Format an i18n template from the core string tables (same "{name}" syntax as src/ui/i18n.ts, no digit grouping). */
export function fill(lang: 'zh' | 'en', key: string, vars: Vars): string {
  const raw = TABLES[lang][key] ?? TABLES.zh[key] ?? key;
  return raw.replace(/\{(\w+)\}/g, (m, k: string) => (vars[k] === undefined ? m : String(vars[k])));
}

export function hasKey(key: string): boolean { return Object.prototype.hasOwnProperty.call(TABLES.zh, key); }

/** Whether a template uses the {name} placeholder (templates are parallel in both languages: unit-tested). */
export function templateUses(key: string, name: string): boolean { return (TABLES.zh[key] ?? '').includes(`{${name}}`); }

export interface StreetHit { seg: RoadSegment; d: number; s: number; side: 1 | -1; name: Loc }

const CELL = 50;
const cellKey = (gx: number, gz: number): number => (gx + 1000) * 2000 + (gz + 1000);

export class StreetIndex {
  private readonly grid = new Map<number, number[]>();
  private readonly enByZh = new Map<string, string>();

  constructor(private readonly world: WorldData, private readonly query: WorldQuery) {
    world.roads.segments.forEach((sg, i) => {
      if (!sg.name) return;
      if (sg.nameEn && !this.enByZh.has(sg.name)) this.enByZh.set(sg.name, sg.nameEn);
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const [x, z] of sg.pts) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
      for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++) for (let gz = Math.floor(z0 / CELL); gz <= Math.floor(z1 / CELL); gz++) {
        const k = cellKey(gx, gz); const l = this.grid.get(k); if (l) l.push(i); else this.grid.set(k, [i]);
      }
    });
  }

  /** English name of a segment: OSM name:en, else composed for 巷/弄 ("Lane 173, Kangding Road"), else the zh name. */
  enName(seg: RoadSegment): string {
    if (seg.nameEn) return seg.nameEn;
    const m = /^(.+?)(\d+)巷(?:(\d+)弄)?$/.exec(seg.name);
    const base = m ? this.enByZh.get(m[1]) : undefined;
    if (m && base) return m[3] ? `Alley ${m[3]}, Lane ${m[2]}, ${base}` : `Lane ${m[2]}, ${base}`;
    return seg.name;
  }

  /** Nearest named street to (x,z), with the arc position along it and the side of the street (house numbers). */
  nearest(x: number, z: number): StreetHit | null {
    const segs = this.world.roads.segments;
    const hit = this.query.nearestLane(x, z, 40, (l) => !!segs[l.seg]?.name);
    let seg: RoadSegment | null = hit ? segs[hit.lane.seg] : null, best = hit ? hit.d : 40;
    const gx = Math.floor(x / CELL), gz = Math.floor(z / CELL);
    for (let ix = gx - 1; ix <= gx + 1; ix++) for (let iz = gz - 1; iz <= gz + 1; iz++) {
      for (const i of this.grid.get(cellKey(ix, iz)) ?? []) {
        const d = distPointPolyline(x, z, segs[i].pts).d + 2;
        if (d < best) { best = d; seg = segs[i]; }
      }
    }
    if (!seg) return null;
    const r = distPointPolyline(x, z, seg.pts);
    const a = seg.pts[r.seg], b = seg.pts[Math.min(seg.pts.length - 1, r.seg + 1)];
    const cross = (b[0] - a[0]) * (z - r.z) - (b[1] - a[1]) * (x - r.x);
    return { seg, d: r.d, s: r.s, side: cross >= 0 ? 1 : -1, name: { zh: seg.name, en: this.enName(seg) } };
  }
}

const indexes = new WeakMap<WorldData, StreetIndex>();
/** Shared per-world street index (built once). */
export function streetIndex(world: WorldData, query: WorldQuery): StreetIndex {
  let s = indexes.get(world);
  if (!s) { s = new StreetIndex(world, query); indexes.set(world, s); }
  return s;
}

/** Plausible house number: grows along the segment, odd on one side and even on the other. */
export function houseNumber(hit: StreetHit): number {
  let n = Math.max(1, Math.round((hit.s + ((hit.seg.id * 37) % 60)) / 3.6));
  if ((n % 2 === 1) !== (hit.side > 0)) n += 1;
  return n;
}

export interface Address { street: Loc; num: number; floor?: number; name?: string }

/** Bilingual address label: "康定路128號5樓" / "5F, No. 128, Kangding Road"; shops: "泰利旅社（康定路）". */
export function addressLoc(a: Address): Loc {
  const pick = (lang: 'zh' | 'en'): string => {
    const street = a.street[lang] || a.street.zh;
    if (a.name) return fill(lang, 'addr.poi', { name: a.name, street });
    if (a.floor) return fill(lang, 'addr.home', { street, num: a.num, floor: a.floor });
    return fill(lang, 'addr.street', { street, num: a.num });
  };
  return { zh: pick('zh'), en: pick('en') };
}

/** "HH:MM" of a clock hour value (e.g. 20.25 -> "20:15"). */
export function hhmm(hours: number): string {
  const m = Math.floor((((hours % 24) + 24) % 24) * 60 + 1e-6);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** Game clock as minutes since day 0 00:00 (UI atGameMin convention). */
export function gameMinOf(clock: { day: number; hours: number }): number { return clock.day * 1440 + Math.floor(clock.hours * 60 + 1e-6); }
