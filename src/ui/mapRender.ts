// Map engine shared by the HUD minimap and the phone map app:
//  - StaticMap: the street map pre-rendered once per zoom level to an offscreen canvas (blitted, rotated, per frame)
//  - StreetIndex: nearest named street for a point (GPS turn names, route streets)
//  - anchors + placeLabels: street-name labels with greedy overlap avoidance, cached as sprites
//  - analyzeRoute / routeGuide: next turn along the GPS polyline
// Pure geometry parts (StreetIndex, labels placement, route analysis) do not touch the DOM.
import type { MapData, MapStreet } from './types';
import { distPointPolyline, samplePolyline, polylineLength } from '../core/geom';
import { abbrevEn, isLaneName } from './format';

export type P2 = [number, number];

// ---------------------------------------------------------------- themes (ui-mockup/tools/gen-map.mjs palettes)
interface RoadStyle { color: string; min: number; casing?: string; casingPx?: number }
export interface MapTheme {
  land: string; bldg: string; park: string; ped: string; outside: string; hatch: string; edge: string;
  roads: Record<'minor' | 'local' | 'ped' | 'mid' | 'major', RoadStyle>;
}
export const DARK_THEME: MapTheme = {
  land: '#202329', bldg: '#2b2f37', park: '#1d3a2f', ped: '#29262a', outside: '#1a1c21', hatch: '#24272d', edge: '#4b515b',
  roads: {
    minor: { color: '#383d46', min: 1.2 }, local: { color: '#5a616c', min: 2.2 }, ped: { color: '#8a6a3a', min: 2.6 },
    mid: { color: '#7f8691', min: 3.6, casing: '#202329', casingPx: 1 }, major: { color: '#aab0b8', min: 5, casing: '#202329', casingPx: 1.2 },
  },
};
export const LIGHT_THEME: MapTheme = {
  land: '#efebe3', bldg: '#ddd6ca', park: '#cfe5d5', ped: '#f3e6c8', outside: '#e6e1d8', hatch: '#d9d2c6', edge: '#9b9384',
  roads: {
    minor: { color: '#faf8f4', min: 1, casing: '#d7d0c4', casingPx: 0.5 }, local: { color: '#ffffff', min: 2.2, casing: '#c9c1b3', casingPx: 0.8 },
    ped: { color: '#fbe3a2', min: 2.6, casing: '#d8b765', casingPx: 0.8 }, mid: { color: '#ffffff', min: 3.4, casing: '#a9a092', casingPx: 1 },
    major: { color: '#ffffff', min: 4.6, casing: '#857d70', casingPx: 1.2 },
  },
};

export function roadStyle(cls: string): keyof MapTheme['roads'] {
  if (cls === 'primary' || cls === 'trunk') return 'major';
  if (cls === 'secondary' || cls === 'tertiary') return 'mid';
  if (cls === 'pedestrian') return 'ped';
  if (cls === 'residential') return 'local';
  return 'minor';
}

function addPoly(p: Path2D, pts: readonly P2[], close: boolean): void {
  if (pts.length < 2) return;
  p.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) p.lineTo(pts[i][0], pts[i][1]);
  if (close) p.closePath();
}

// ---------------------------------------------------------------- static map levels
export interface MapLevel { canvas: HTMLCanvasElement; s: number }

export class StaticMap {
  private cache = new Map<number, HTMLCanvasElement>();
  /** scales: canvas px per metre, any order. */
  constructor(readonly data: MapData, readonly theme: MapTheme, readonly scales: number[]) { this.scales = [...scales].sort((a, b) => b - a); }

  /** Best level for an effective display scale (device px per metre): never more than 1.3x upscaled. */
  pick(eff: number): MapLevel {
    let s = this.scales[0];
    for (const c of this.scales) if (c * 1.3 >= eff) s = c;
    return { canvas: this.level(s), s };
  }

  level(s: number): HTMLCanvasElement {
    let c = this.cache.get(s);
    if (!c) { c = this.render(s); this.cache.set(s, c); }
    return c;
  }

  get ready(): number[] { return [...this.cache.keys()]; }

  /** Render the levels not built yet, one per idle slot, so gameplay never pays for a first-use render. */
  prewarm(): void {
    const todo = this.scales.filter((s) => !this.cache.has(s));
    const step = () => {
      const s = todo.shift();
      if (s === undefined) return;
      this.level(s);
      schedule(step);
    };
    schedule(step);
  }

  private render(s: number): HTMLCanvasElement {
    const { bounds: b, streets, buildings, areas } = this.data;
    const T = this.theme;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil((b.maxX - b.minX) * s));
    c.height = Math.max(1, Math.ceil((b.maxZ - b.minZ) * s));
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = T.land;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.setTransform(s, 0, 0, s, -b.minX * s, -b.minZ * s);
    if (areas) {
      const park = new Path2D(), ped = new Path2D();
      for (const a of areas) if (a.kind === 'park') addPoly(park, a.poly, true); else if (a.kind === 'pedestrian') addPoly(ped, a.poly, true);
      ctx.fillStyle = T.park; ctx.fill(park);
      ctx.fillStyle = T.ped; ctx.fill(ped);
    }
    const bp = new Path2D();
    for (const poly of buildings) addPoly(bp, poly, true);
    ctx.fillStyle = T.bldg; ctx.fill(bp);
    // roads grouped by style and (rounded) width -> few stroke calls; casings first, then fills (gen-map order)
    const minK = 1.33 / s; // theme minimums are display px at ~0.75x of the level scale
    const groups = new Map<string, { st: keyof MapTheme['roads']; w: number; p: Path2D }>();
    for (const st of streets) {
      const key = roadStyle(st.cls);
      const w = Math.max(T.roads[key].min * minK, (st.width || 4) * 1.05);
      const wq = Math.round(w * s * 2) / (2 * s);
      const gk = `${key}|${wq}`;
      let g = groups.get(gk);
      if (!g) { g = { st: key, w: wq, p: new Path2D() }; groups.set(gk, g); }
      addPoly(g.p, st.pts, false);
    }
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const order: (keyof MapTheme['roads'])[] = ['minor', 'local', 'ped', 'mid', 'major'];
    for (const key of order) {
      const rs = T.roads[key];
      if (!rs.casing) continue;
      ctx.strokeStyle = rs.casing;
      for (const g of groups.values()) if (g.st === key) { ctx.lineWidth = g.w + 2 * (rs.casingPx ?? 1) * minK; ctx.stroke(g.p); }
    }
    for (const key of order) {
      ctx.strokeStyle = T.roads[key].color;
      for (const g of groups.values()) if (g.st === key) { ctx.lineWidth = g.w; ctx.stroke(g.p); }
    }
    return c;
  }
}

function schedule(fn: () => void): void {
  const w = globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(fn, { timeout: 2000 }); else setTimeout(fn, 200);
}

/** Diagonal hatch for the area outside the playable slice ("under construction" on a metro map). */
export function hatchPattern(ctx: CanvasRenderingContext2D, theme: MapTheme, px: number): CanvasPattern | string {
  const n = Math.max(4, Math.round(10 * px));
  const t = document.createElement('canvas');
  t.width = n; t.height = n;
  const g = t.getContext('2d')!;
  g.fillStyle = theme.outside; g.fillRect(0, 0, n, n);
  g.strokeStyle = theme.hatch; g.lineWidth = Math.max(1, 3 * px);
  g.beginPath();
  for (let k = -1; k <= 1; k++) { g.moveTo(k * n, n); g.lineTo(k * n + n, 0); }
  g.stroke();
  return ctx.createPattern(t, 'repeat') ?? theme.outside;
}

// ---------------------------------------------------------------- street index
export class StreetIndex {
  private grid = new Map<number, number[]>();
  private readonly cell = 40;
  constructor(readonly streets: MapStreet[]) {
    streets.forEach((st, i) => {
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const [x, z] of st.pts) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
      for (let gx = Math.floor(x0 / this.cell); gx <= Math.floor(x1 / this.cell); gx++) {
        for (let gz = Math.floor(z0 / this.cell); gz <= Math.floor(z1 / this.cell); gz++) {
          const k = this.key(gx, gz); const l = this.grid.get(k); if (l) l.push(i); else this.grid.set(k, [i]);
        }
      }
    });
  }
  private key(gx: number, gz: number): number { return (gx + 2048) * 4096 + (gz + 2048); }

  /** Nearest street (optionally named only) within maxD metres. */
  nearest(x: number, z: number, maxD = 25, named = true): { street: MapStreet; d: number } | null {
    let best: { street: MapStreet; d: number } | null = null;
    const r = Math.ceil(maxD / this.cell);
    const gx0 = Math.floor(x / this.cell), gz0 = Math.floor(z / this.cell);
    for (let gx = gx0 - r; gx <= gx0 + r; gx++) {
      for (let gz = gz0 - r; gz <= gz0 + r; gz++) {
        for (const i of this.grid.get(this.key(gx, gz)) ?? []) {
          const st = this.streets[i];
          if (named && !st.name) continue;
          const d = distPointPolyline(x, z, st.pts).d;
          if (d <= maxD && (!best || d < best.d)) best = { street: st, d };
        }
      }
    }
    return best;
  }
}

// ---------------------------------------------------------------- labels
export interface Anchor { name: string; en: string; x: number; z: number; ang: number; rank: number }

const RANK: Record<string, number> = { trunk: 6, primary: 6, secondary: 5, tertiary: 4, pedestrian: 3, residential: 2 };

/** Label anchor candidates: mid-points of named street segments (and every `step` m on long ones). Lanes (巷/弄) skipped. */
export function buildAnchors(streets: MapStreet[], step = 150): Anchor[] {
  const out: Anchor[] = [];
  for (const st of streets) {
    const rank = RANK[st.cls] ?? 0;
    if (!st.name || rank === 0 || isLaneName(st.name)) continue;
    const len = polylineLength(st.pts);
    if (len < 28) continue;
    const n = Math.max(1, Math.floor(len / step));
    for (let i = 0; i < n; i++) {
      const p = samplePolyline(st.pts, (len * (i + 0.5)) / n);
      out.push({ name: st.name, en: abbrevEn(st.nameEn), x: p.x, z: p.z, ang: Math.atan2(p.tz, p.tx), rank });
    }
  }
  return out;
}

export interface Box { x0: number; y0: number; x1: number; y1: number }
export interface Placed { text: string; x: number; y: number; ang: number; vertical: boolean; sign: boolean; box: Box }
export interface PlaceOpts {
  w: number; h: number; margin: number; max: number;
  lang: 'zh-TW' | 'en';
  /** rotation applied to world directions (radians, screen = rot(world)) */
  rot: number;
  /** world -> screen; writes into out[0..1] */
  project: (x: number, z: number, out: number[]) => void;
  /** label size in screen px for a text (horizontal) */
  measure: (text: string, sign: boolean) => { w: number; h: number };
  /** single CJK glyph cell size in px (vertical labels) */
  glyph: number;
  minRank: number;
  signNames?: ReadonlySet<string>;
  /** names placed last frame get a small bonus (less label flicker while the map rotates) */
  prefer?: ReadonlySet<string>;
  avoid?: Box[];
  /** extra obstacles for plain labels only (route line); street-sign plates may sit on the route */
  avoidPlain?: Box[];
  /** world-space cull radius around the view centre */
  cull?: { x: number; z: number; r: number };
}

const overlaps = (a: Box, b: Box): boolean => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
const LATIN = /[A-Za-z0-9]/;

/** Greedy placement: best rank first, then closest to centre; one label per street name; no overlaps. */
export function placeLabels(anchors: readonly Anchor[], o: PlaceOpts): Placed[] {
  const cx = o.w / 2, cy = o.h / 2;
  const cand: { a: Anchor; x: number; y: number; score: number }[] = [];
  const tmp = [0, 0];
  for (const a of anchors) {
    if (a.rank < o.minRank) continue;
    if (o.cull && Math.abs(a.x - o.cull.x) > o.cull.r) continue;
    if (o.cull && Math.abs(a.z - o.cull.z) > o.cull.r) continue;
    o.project(a.x, a.z, tmp);
    const x = tmp[0], y = tmp[1];
    if (x < o.margin || y < o.margin || x > o.w - o.margin || y > o.h - o.margin) continue;
    const sign = !!o.signNames?.has(a.name);
    cand.push({ a, x, y, score: (sign ? 100 : 0) + (o.prefer?.has(a.name) ? 6 : 0) + a.rank * 10 - Math.hypot(x - cx, y - cy) / Math.max(o.w, o.h) * 8 });
  }
  cand.sort((p, q) => q.score - p.score);
  const placed: Placed[] = [];
  const seen = new Set<string>();
  const avoid = o.avoid ?? [], avoidPlain = o.avoidPlain ?? [];
  for (const c of cand) {
    if (placed.length >= o.max) break;
    if (seen.has(c.a.name)) continue;
    const text = o.lang === 'en' && c.a.en ? c.a.en : c.a.name;
    const sign = !!o.signNames?.has(c.a.name);
    let ang = c.a.ang + o.rot;
    ang = Math.atan2(Math.sin(ang), Math.cos(ang));
    if (ang > Math.PI / 2) ang -= Math.PI; else if (ang <= -Math.PI / 2) ang += Math.PI;
    const vertical = Math.abs(Math.sin(ang)) > 0.8 && !LATIN.test(text);
    let bw: number, bh: number;
    if (vertical) { bw = o.glyph * 1.25; bh = o.glyph * (1.06 * [...text].length + 0.4); ang = 0; }
    else {
      const m = o.measure(text, sign);
      if (sign) ang = 0; // sign plates stay upright, like the mockup
      const cs = Math.abs(Math.cos(ang)), sn = Math.abs(Math.sin(ang));
      bw = m.w * cs + m.h * sn; bh = m.w * sn + m.h * cs;
    }
    const box = { x0: c.x - bw / 2 - 3, y0: c.y - bh / 2 - 3, x1: c.x + bw / 2 + 3, y1: c.y + bh / 2 + 3 };
    if (box.x0 < 2 || box.y0 < 2 || box.x1 > o.w - 2 || box.y1 > o.h - 2) continue;
    if (avoid.some((b) => overlaps(b, box)) || placed.some((p) => overlaps(p.box, box))) continue;
    if (!sign && avoidPlain.some((b) => overlaps(b, box))) continue;
    placed.push({ text, x: c.x, y: c.y, ang, vertical, sign, box });
    seen.add(c.a.name);
  }
  return placed;
}

// ---------------------------------------------------------------- label sprites
export type LabelStyle = 'dark' | 'darkSign' | 'light' | 'lightSign' | 'lightLm' | 'darkLm';
interface StyleDef { size: number; weight: number; fill: string; halo?: string; haloW?: number; plate?: string; ring?: string }
const STYLES: Record<LabelStyle, StyleDef> = {
  dark: { size: 17, weight: 700, fill: '#E9EBEE', halo: '#202329', haloW: 4.5 },
  darkLm: { size: 15, weight: 700, fill: '#C9CDD3', halo: '#202329', haloW: 4 },
  darkSign: { size: 17, weight: 900, fill: '#FFFFFF', plate: '#1D4F91', ring: '#17191D' },
  light: { size: 16, weight: 700, fill: '#23211D', halo: '#FFFFFF', haloW: 4.5 },
  lightLm: { size: 16, weight: 900, fill: '#6B4A12', halo: '#FFFFFF', haloW: 4.5 },
  lightSign: { size: 15, weight: 900, fill: '#FFFFFF', plate: '#1D4F91', ring: '#17191D' },
};
export const FONT = '"TR Sans", sans-serif';

export interface Sprite { c: HTMLCanvasElement; w: number; h: number }

/** Pre-rendered label bitmaps (text + halo or street-sign plate), keyed by text/style/orientation. */
export class LabelSprites {
  private cache = new Map<string, Sprite>();
  private sizes = new Map<string, { w: number; h: number }>();
  private scratch: CanvasRenderingContext2D | null = null;
  private k = 1;

  /** px: device pixels per 1080p unit. Clears the caches when it changes. */
  setScale(px: number): void { if (Math.abs(px - this.k) > 1e-3) { this.k = px; this.cache.clear(); this.sizes.clear(); } }
  get scale(): number { return this.k; }

  private ctx(): CanvasRenderingContext2D {
    if (!this.scratch) this.scratch = document.createElement('canvas').getContext('2d')!;
    return this.scratch;
  }

  fontPx(style: LabelStyle): number { return STYLES[style].size * this.k; }

  measure(text: string, style: LabelStyle): { w: number; h: number } {
    const key = `${style}|${text}`;
    const hit = this.sizes.get(key);
    if (hit) return hit;
    const st = STYLES[style], k = this.k;
    const ctx = this.ctx();
    ctx.font = `${st.weight} ${st.size * k}px ${FONT}`;
    const tw = ctx.measureText(text).width;
    const r = st.plate ? { w: tw + 14 * k, h: st.size * k * 1.08 + 7 * k } : { w: tw + (st.haloW ?? 0) * k, h: st.size * k * 1.25 };
    if (this.sizes.size > 1500) this.sizes.clear();
    this.sizes.set(key, r);
    return r;
  }

  get(text: string, style: LabelStyle, vertical: boolean): Sprite {
    const key = `${style}|${vertical ? 'v' : 'h'}|${text}`;
    let s = this.cache.get(key);
    if (s) return s;
    if (this.cache.size > 600) this.cache.delete(this.cache.keys().next().value as string);
    s = this.draw(text, STYLES[style], vertical);
    this.cache.set(key, s);
    return s;
  }

  private draw(text: string, st: StyleDef, vertical: boolean): Sprite {
    const k = this.k, fs = st.size * k;
    const font = `${st.weight} ${fs}px ${FONT}`;
    const chars = [...text];
    const m = this.ctx();
    m.font = font;
    const pad = st.plate ? 5 * k : (st.haloW ?? 0) * k * 0.6 + 1;
    let w: number, hgt: number;
    if (vertical) { w = Math.ceil(fs * 1.1 + pad * 2); hgt = Math.ceil(fs * 1.06 * chars.length + pad * 2); }
    else { w = Math.ceil(m.measureText(text).width + pad * 2 + (st.plate ? 4 * k : 0)); hgt = Math.ceil(fs * 1.25 + pad * 2 - (st.plate ? 3 * k : 0)); }
    const c = document.createElement('canvas');
    c.width = Math.max(1, w); c.height = Math.max(1, hgt);
    const g = c.getContext('2d')!;
    g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    if (st.plate) {
      const r = 3 * k;
      g.fillStyle = st.ring!; roundRect(g, 0, 0, w, hgt, r + 2 * k); g.fill();
      g.fillStyle = st.plate; roundRect(g, 2 * k, 2 * k, w - 4 * k, hgt - 4 * k, r); g.fill();
      g.strokeStyle = '#FFFFFF'; g.lineWidth = 1.5 * k; roundRect(g, 2.75 * k, 2.75 * k, w - 5.5 * k, hgt - 5.5 * k, r); g.stroke();
    }
    const glyph = (s: string, x: number, y: number) => {
      if (st.halo) { g.strokeStyle = st.halo; g.lineWidth = (st.haloW ?? 4) * k; g.strokeText(s, x, y); }
      g.fillStyle = st.fill; g.fillText(s, x, y);
    };
    if (vertical) chars.forEach((ch, i) => glyph(ch, w / 2, pad + fs * 1.06 * (i + 0.5) + fs * 0.03));
    else glyph(text, w / 2, hgt / 2 + fs * 0.04);
    return { c, w, h: hgt };
  }
}

export function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, hh: number, r: number): void {
  const rr = Math.min(r, w / 2, hh / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + hh, rr);
  g.arcTo(x + w, y + hh, x, y + hh, rr);
  g.arcTo(x, y + hh, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

/** Boxes along a screen-space polyline (flat x,y pairs), so plain labels can keep off the route line. */
export function polylineBoxes(pts: readonly number[], half: number, step: number): Box[] {
  const out: Box[] = [];
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const ax = pts[i], ay = pts[i + 1], bx = pts[i + 2], by = pts[i + 3];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let j = 0; j <= n; j++) {
      const x = ax + ((bx - ax) * j) / n, y = ay + ((by - ay) * j) / n;
      out.push({ x0: x - half, y0: y - half, x1: x + half, y1: y + half });
    }
  }
  return out;
}

/** Draw placed labels (sprites, rotated about their centre); `which` filters plain or sign labels. */
export function drawLabels(ctx: CanvasRenderingContext2D, sprites: LabelSprites, labels: readonly Placed[], plain: LabelStyle, sign: LabelStyle, which: 'all' | 'plain' | 'sign' = 'all'): void {
  for (const l of labels) {
    if ((which === 'plain' && l.sign) || (which === 'sign' && !l.sign)) continue;
    const sp = sprites.get(l.text, l.sign ? sign : plain, l.vertical);
    if (l.ang === 0) { ctx.drawImage(sp.c, Math.round(l.x - sp.w / 2), Math.round(l.y - sp.h / 2)); continue; }
    ctx.save();
    ctx.translate(l.x, l.y); ctx.rotate(l.ang);
    ctx.drawImage(sp.c, -sp.w / 2, -sp.h / 2);
    ctx.restore();
  }
}

// ---------------------------------------------------------------- GPS route analysis
export interface RouteInfo { pts: P2[]; cum: number[]; total: number; turns: { i: number; dir: 'L' | 'R' }[] }

/** Douglas–Peucker simplification (keeps endpoints). */
export function simplify(pts: readonly P2[], eps: number): P2[] {
  if (pts.length <= 2) return pts.map((p) => [p[0], p[1]] as P2);
  const keep = new Uint8Array(pts.length);
  keep[0] = 1; keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, az] = pts[a], [bx, bz] = pts[b];
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
    let worst = -1, wd = eps;
    for (let i = a + 1; i < b; i++) {
      const [px, pz] = pts[i];
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)) : 0;
      const d = Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
      if (d > wd) { wd = d; worst = i; }
    }
    if (worst > 0) { keep[worst] = 1; stack.push([a, worst], [worst, b]); }
  }
  return pts.filter((_, i) => keep[i]).map((p) => [p[0], p[1]] as P2);
}

/** Simplify the polyline and find its turns (heading change > 35°). x = east, z = south: cross > 0 is a right turn. */
export function analyzeRoute(route: readonly P2[]): RouteInfo {
  const pts = simplify(route, 5);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const turns: RouteInfo['turns'] = [];
  for (let j = 1; j < pts.length - 1; j++) {
    const d1x = pts[j][0] - pts[j - 1][0], d1z = pts[j][1] - pts[j - 1][1];
    const d2x = pts[j + 1][0] - pts[j][0], d2z = pts[j + 1][1] - pts[j][1];
    const cross = d1x * d2z - d1z * d2x, dot = d1x * d2x + d1z * d2z;
    const a = Math.atan2(cross, dot);
    if (Math.abs(a) > (35 * Math.PI) / 180) turns.push({ i: j, dir: cross > 0 ? 'R' : 'L' });
  }
  return { pts, cum, total: cum[cum.length - 1] ?? 0, turns };
}

export interface Guide { along: number; remaining: number; next: { dist: number; dir: 'L' | 'R'; at: P2; after: P2 } | null; ahead: P2 }

/** Where the player is along the route and what the next turn is. */
export function routeGuide(r: RouteInfo, x: number, z: number): Guide | null {
  if (r.pts.length < 2) return null;
  const pr = distPointPolyline(x, z, r.pts);
  const along = pr.s;
  const remaining = Math.max(0, r.total - along);
  let next: Guide['next'] = null;
  for (const tn of r.turns) {
    if (r.cum[tn.i] > along + 1) {
      const at = r.pts[tn.i], b = r.pts[tn.i + 1];
      const l = Math.hypot(b[0] - at[0], b[1] - at[1]) || 1, k = Math.min(1, 14 / l);
      next = { dist: r.cum[tn.i] - along, dir: tn.dir, at, after: [at[0] + (b[0] - at[0]) * k, at[1] + (b[1] - at[1]) * k] };
      break;
    }
  }
  const ah = samplePolyline(r.pts, Math.min(r.total, along + 20));
  return { along, remaining, next, ahead: [ah.x, ah.z] };
}
