// HUD minimap (ui-mockup §9): heading-up, real OSM streets pre-rendered once (MapContext.dark) and blitted rotated,
// street-name labels placed per frame without overlaps (route streets as blue Taipei street-sign plates), GPS route
// in MRT orange, police dots, search circle, mission / waypoint markers clamped to the edge when off-screen.
import type { UIView } from './types';
import { h, setText, setVis, setStyle, fitCanvas } from './dom';
import { icon, setIcon, type IconId } from './icons';
import type { MapContext } from './mapContext';
import { LabelSprites, placeLabels, drawLabels, hatchPattern, routeGuide, polylineBoxes, DARK_THEME, type Box } from './mapRender';
import { collectMarkers, markerBox, drawMarker, drawRoute, drawPolice, drawPlayer, drawSearch, LINE } from './mapDraw';
import { t, getLang, otherLang } from './i18n';
import { abbrevEn, fmtDist } from './format';
import { distPointPolyline } from '../core/geom';

export const MM_W = 416, MM_H = 340;
const TAU = Math.PI * 2;
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

export class Minimap {
  readonly el: HTMLElement;
  private readonly cv = h('canvas', { class: 'mm-cv', 'aria-hidden': 'true' });
  private readonly ctx: CanvasRenderingContext2D;
  private readonly head: HTMLElement;
  private readonly headIc: SVGSVGElement;
  private readonly headPicto: HTMLElement;
  private readonly headNum = h('span');
  private readonly headUnit = h('small');
  private readonly headZh = h('span', { class: 'zh' });
  private readonly headEn = h('span', { class: 'en' });
  private readonly northIc: SVGSVGElement;
  private readonly scaleTxt = h('span');
  private readonly scaleBar = h('i');
  private readonly here: HTMLElement;
  private readonly hereZh = h('span', { class: 'zh' });
  private readonly hereEn = h('span', { class: 'en' });
  private readonly sprites = new LabelSprites();
  private zoom = 1;
  private rot: number | null = null;
  private markersDrawn = 0; private policeDrawn = 0; private searchDrawn = false;
  /** Debug/e2e read-out: street names drawn last frame, map rotation (heading-up), markers and police dots. */
  debug(): { labels: string[]; rot: number; markers: number; police: number; search: boolean } { return { labels: [...this.last], rot: this.rot ?? 0, markers: this.markersDrawn, police: this.policeDrawn, search: this.searchDrawn }; }
  private hatch: CanvasPattern | string = DARK_THEME.outside;
  private hatchK = -1;
  private last = new Set<string>();
  private k = 1;     // device px per 1080p unit
  private readonly tmp = [0, 0];

  constructor(private readonly mc: MapContext) {
    this.ctx = this.cv.getContext('2d')!;
    this.headIc = icon('turnR');
    this.headPicto = h('span', { class: 'picto' }, this.headIc);
    this.head = h('div', { class: 'mm-head' }, this.headPicto, h('span', { class: 'dist num' }, this.headNum, this.headUnit), h('span', { class: 'what' }, this.headZh, this.headEn));
    this.northIc = icon('north');
    this.here = h('span', { class: 'mm-here' }, this.hereZh, this.hereEn);
    const stage = h('div', { class: 'stage' }, this.cv,
      h('span', { class: 'mm-tl' }, h('span', { class: 'mm-north' }, this.northIc, h('span', { 'data-k': 'hud.north', text: t('hud.north') })), h('span', { class: 'mm-scale' }, this.scaleTxt, this.scaleBar)),
      this.here);
    this.el = h('section', { class: 'mm' }, this.head, h('div', { class: 'mm-body' }, stage));
  }

  /** u: CSS px per 1080p unit. */
  layout(u: number): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.k = u * dpr;
    fitCanvas(this.cv, MM_W * u, MM_H * u);
    this.sprites.setScale(this.k);
  }

  update(v: UIView, dtMs: number): void {
    const dt = Math.min(0.1, Math.max(0, dtMs / 1000));
    const p = v.player;
    let zt = p.mode === 'vehicle' ? 0.85 - 0.35 * Math.min(1, p.speedKmh / 70) : 1.0;
    if (v.wanted.level > 0) zt = Math.min(zt, 0.45);
    this.zoom += (zt - this.zoom) * (1 - Math.exp(-dt * 2.2));
    const tr = wrap(p.heading - Math.PI);
    this.rot = this.rot === null ? tr : wrap(this.rot + wrap(tr - this.rot) * (1 - Math.exp(-dt * 9)));
    this.draw(v);
    this.updateDom(v);
  }

  private draw(v: UIView): void {
    const ctx = this.ctx, cw = this.cv.width, ch = this.cv.height;
    const K = this.k, k = this.zoom * K, rot = this.rot ?? 0;
    const px = v.player.x, pz = v.player.z;
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const cx = cw / 2, cy = ch * 0.6;
    if (this.hatchK !== K) { this.hatch = hatchPattern(ctx, DARK_THEME, K); this.hatchK = K; }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = this.hatch;
    ctx.fillRect(0, 0, cw, ch);
    // static street map (pre-rendered once per zoom level), rotated about the player
    const R = Math.hypot(Math.max(cx, cw - cx), Math.max(cy, ch - cy)) / k + 2;
    const b = this.mc.data.bounds;
    ctx.setTransform(cos * k, sin * k, -sin * k, cos * k, cx - (cos * px - sin * pz) * k, cy - (sin * px + cos * pz) * k);
    const lv = this.mc.dark.pick(k);
    const x0 = Math.max(b.minX, px - R), x1 = Math.min(b.maxX, px + R), z0 = Math.max(b.minZ, pz - R), z1 = Math.min(b.maxZ, pz + R);
    if (x1 > x0 && z1 > z0) ctx.drawImage(lv.canvas, (x0 - b.minX) * lv.s, (z0 - b.minZ) * lv.s, (x1 - x0) * lv.s, (z1 - z0) * lv.s, x0, z0, x1 - x0, z1 - z0);
    ctx.lineWidth = (2 * K) / k; ctx.setLineDash([(8 * K) / k, (6 * K) / k]); ctx.strokeStyle = DARK_THEME.edge;
    ctx.strokeRect(b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ);
    ctx.setLineDash([]);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const proj = (x: number, z: number, out: number[]): void => { const dx = x - px, dz = z - pz; out[0] = cx + (dx * cos - dz * sin) * k; out[1] = cy + (dx * sin + dz * cos) * k; };
    const o = this.tmp;
    const w = v.wanted;
    this.searchDrawn = !!(w.level > 0 && w.searching && w.searchCenter);
    if (w.level > 0 && w.searching && w.searchCenter) { proj(w.searchCenter[0], w.searchCenter[1], o); drawSearch(ctx, o[0], o[1], w.searchRadius * k, K); }
    // GPS route geometry (screen space): travelled part, the part ahead and white "stations" at the turns
    const info = this.mc.route(v.route);
    const done: number[] = [], ahead: number[] = [], st: number[] = [];
    if (v.route && v.route.length >= 2 && info) {
      const pr = distPointPolyline(px, pz, v.route);
      for (let i = 0; i <= pr.seg; i++) { proj(v.route[i][0], v.route[i][1], o); done.push(o[0], o[1]); }
      proj(pr.x, pr.z, o); done.push(o[0], o[1]); ahead.push(o[0], o[1]);
      for (let i = pr.seg + 1; i < v.route.length; i++) { proj(v.route[i][0], v.route[i][1], o); ahead.push(o[0], o[1]); }
      for (const tn of info.turns) if (info.cum[tn.i] > pr.s) { proj(info.pts[tn.i][0], info.pts[tn.i][1], o); st.push(o[0], o[1]); }
    }
    // badges first (positions only), so street names can keep clear of them, the player and the route
    const items = collectMarkers(v, { w: cw, h: ch, k: K, skin: 'dark', margin: 22 * K, project: proj, cx, cy, landmarks: this.mc.data.labels });
    const avoid: Box[] = [
      { x0: cx - 26 * K, y0: cy - 26 * K, x1: cx + 26 * K, y1: cy + 26 * K },
      { x0: 0, y0: 0, x1: 136 * K, y1: 60 * K },
      { x0: cw - 190 * K, y0: ch - 64 * K, x1: cw, y1: ch },
      ...items.map(markerBox),
    ];
    const placed = placeLabels(this.mc.anchors, {
      w: cw, h: ch, margin: 8 * K, max: 11, lang: getLang(), rot, project: proj,
      measure: (s, sign) => this.sprites.measure(s, sign ? 'darkSign' : 'dark'), glyph: this.sprites.fontPx('dark'),
      minRank: this.zoom < 0.62 ? 4 : 2, signNames: this.mc.routeStreets(), prefer: this.last, avoid,
      avoidPlain: polylineBoxes(ahead, 8 * K, 12 * K), cull: { x: px, z: pz, r: R },
    });
    this.last = new Set(placed.map((l) => l.text));
    this.markersDrawn = items.length; this.policeDrawn = w.police.length;
    drawLabels(ctx, this.sprites, placed, 'dark', 'darkSign', 'plain');
    if (ahead.length || done.length) drawRoute(ctx, ahead, done, st, K, 'dark');
    drawLabels(ctx, this.sprites, placed, 'dark', 'darkSign', 'sign');
    for (const it of items) drawMarker(ctx, it, K);
    for (const c of w.police) { proj(c[0], c[1], o); if (o[0] > -10 * K && o[1] > -10 * K && o[0] < cw + 10 * K && o[1] < ch + 10 * K) drawPolice(ctx, o[0], o[1], K); }
    drawPlayer(ctx, cx, cy, wrap(Math.PI - v.player.heading + rot), K, v.player.character === 'yun' ? LINE.g : LINE.bl);
  }

  private updateDom(v: UIView): void {
    // north arrow + scale bar
    const deg = Math.round((((this.rot ?? 0) % TAU) * 180) / Math.PI);
    setStyle(this.northIc, 'transform', `rotate(${deg}deg)`);
    const L = [25, 50, 100, 200, 500].find((m) => m * this.zoom >= 30) ?? 500;
    setText(this.scaleTxt, `${L} ${t('unit.m')}`);
    setStyle(this.scaleBar, 'width', `calc(${(L * this.zoom).toFixed(1)} * var(--tr-u))`);
    // current street: a bilingual Taipei street-name plate (zh large, en small) in both UI languages
    const p = v.player;
    setVis(this.here, !!p.streetZh);
    setText(this.hereZh, p.streetZh);
    setText(this.hereEn, abbrevEn(p.streetEn));
    setVis(this.hereEn, !!p.streetEn && p.streetEn !== p.streetZh);
    // guidance header: next turn along the GPS route, else straight-line distance to the target
    const info = this.mc.route(v.route);
    const g = info ? routeGuide(info, p.x, p.z) : null;
    const del = v.phone.activeDelivery;
    const target = v.objective?.target ?? (del ? (del.stage === 'dropoff' ? del.dropoff : del.pickup) : null) ?? v.waypoint;
    let ic: IconId = 'straight', dist = 0, key = '', street = '', streetAlt = '', rotDeg = 0, show = true;
    const alt = otherLang();
    if (g) {
      const name = (pt: [number, number]) => { const s = this.mc.streetAt(pt[0], pt[1]); return s ? [getLang() === 'en' ? s.en : s.zh, alt === 'en' ? s.en : s.zh] : ['', '']; };
      if (g.remaining < 30) { ic = 'pin'; dist = g.remaining; key = 'hud.arrive'; }
      else if (g.next && g.next.dist < g.remaining - 15) { ic = g.next.dir === 'L' ? 'turnL' : 'turnR'; dist = g.next.dist; key = g.next.dir === 'L' ? 'hud.turnLeft' : 'hud.turnRight'; [street, streetAlt] = name(g.next.after); }
      else { ic = 'straight'; dist = g.remaining; key = 'hud.straight'; [street, streetAlt] = name(g.ahead); }
      if (!street && key !== 'hud.arrive') key = 'hud.toTarget';
    } else if (target) {
      ic = 'straight'; dist = Math.hypot(target[0] - p.x, target[1] - p.z); key = 'hud.toTarget';
      // arrow towards the target relative to the (heading-up) map
      const sa = Math.atan2(target[1] - p.z, target[0] - p.x) + (this.rot ?? 0);
      rotDeg = Math.round(((sa + Math.PI / 2) * 180) / Math.PI);
    } else show = false;
    setVis(this.head, show);
    if (!show) return;
    setIcon(this.headIc, ic);
    setStyle(this.headIc, 'transform', rotDeg ? `rotate(${rotDeg}deg)` : 'none');
    const d = fmtDist(dist).split(' ');
    setText(this.headNum, d[0] ?? '');
    setText(this.headUnit, d[1] ?? '');
    setText(this.headZh, t(key, { street }));
    setText(this.headEn, t(key, { street: streetAlt || street }, alt));
  }

}
