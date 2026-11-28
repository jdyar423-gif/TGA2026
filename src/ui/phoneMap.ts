// Phone map app canvas (ui-mockup/phone.html 01): whole slice, light paper map, north up, street names and landmark
// labels, markers, GPS route, player. Wheel zooms at the cursor, drag pans, a click sets the waypoint.
import type { UIView } from './types';
import { h, fitCanvas, setText, setStyle } from './dom';
import { icon } from './icons';
import type { MapContext } from './mapContext';
import { LabelSprites, placeLabels, drawLabels, hatchPattern, polylineBoxes, LIGHT_THEME, type Box, type Anchor } from './mapRender';
import { collectMarkers, markerBox, drawMarker, drawRoute, drawPolice, drawPlayer, drawSearch, LINE } from './mapDraw';
import { t, getLang } from './i18n';
import { distPointPolyline } from '../core/geom';

export const PM_W = 384, PM_H = 420;
export type MapFilter = 'all' | 'story' | 'delivery' | 'side' | 'places';

export function markerFilter(kind: UIView['markers'][number]['kind']): Exclude<MapFilter, 'all'> {
  if (kind === 'mission') return 'story';
  if (kind === 'delivery') return 'delivery';
  if (kind === 'race' || kind === 'claw') return 'side';
  return 'places';
}

export class PhoneMap {
  readonly el: HTMLElement;
  private readonly cv = h('canvas', { class: 'pm-cv' });
  private lastLabels: string[] = []; private lastMarkers = 0;
  /** Debug/e2e read-out: street names and the number of markers drawn last frame. */
  debug(): { labels: string[]; markers: number } { return { labels: [...this.lastLabels], markers: this.lastMarkers }; }
  private readonly ctx: CanvasRenderingContext2D;
  private readonly sprites = new LabelSprites();
  private readonly scaleTxt = h('span');
  private readonly scaleBar = h('i', { class: 'sc' });
  private u = 1;
  private k = 1;
  private cx = 0;
  private cz = 0;
  private zoom = 0.27;   // 1080p px per metre
  private fitZoom = 0.27;
  private readonly maxZoom = 1.6;
  private drag: { id: number; x: number; y: number; cx: number; cz: number; moved: boolean } | null = null;
  private dirty = true;
  private lastDraw = 0;
  private hatch: CanvasPattern | string = LIGHT_THEME.outside;
  private hatchK = -1;
  private placeAnchors: Anchor[];
  filter: MapFilter = 'all';

  constructor(private readonly mc: MapContext, private readonly onPick: (x: number, z: number) => void) {
    this.ctx = this.cv.getContext('2d')!;
    const b = mc.data.bounds;
    this.cx = (b.minX + b.maxX) / 2; this.cz = (b.minZ + b.maxZ) / 2;
    this.fitZoom = Math.min(PM_W / (b.maxX - b.minX), PM_H / (b.maxZ - b.minZ)) * 0.98;
    this.zoom = this.fitZoom;
    // landmark names behave like street labels (rank 7 beats every street)
    this.placeAnchors = (mc.data.labels ?? []).filter((l) => l.kind !== 'area').map((l) => ({ name: l.key, en: l.key, x: l.x, z: l.z, ang: 0, rank: l.kind === 'landmark' ? 7 : 6.5 }));
    this.el = h('div', { class: 'pmap' }, this.cv,
      h('span', { class: 'pm-tl' }, h('span', null, icon('north'), h('span', { 'data-k': 'hud.north', text: t('hud.north') })), h('span', null, this.scaleTxt, this.scaleBar)),
      h('span', { class: 'pm-attr', text: '© OpenStreetMap contributors' }));
    this.cv.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    this.cv.addEventListener('pointerdown', (e) => this.onDown(e));
    this.cv.addEventListener('pointermove', (e) => this.onMove(e));
    this.cv.addEventListener('pointerup', (e) => this.onUp(e));
    this.cv.addEventListener('pointercancel', () => { this.drag = null; });
  }

  layout(u: number): void {
    this.u = u;
    this.k = u * Math.min(2, window.devicePixelRatio || 1);
    fitCanvas(this.cv, PM_W * u, PM_H * u);
    this.sprites.setScale(this.k);
    this.dirty = true;
  }

  /** Centre on the player at street level. */
  recenter(x: number, z: number): void { this.cx = x; this.cz = z; this.zoom = Math.max(this.zoom, 0.8); this.clamp(); this.dirty = true; }
  reset(): void { const b = this.mc.data.bounds; this.cx = (b.minX + b.maxX) / 2; this.cz = (b.minZ + b.maxZ) / 2; this.zoom = this.fitZoom; this.dirty = true; }
  invalidate(): void { this.dirty = true; }

  private clamp(): void {
    const b = this.mc.data.bounds;
    this.zoom = Math.min(this.maxZoom, Math.max(this.fitZoom, this.zoom));
    const hw = PM_W / 2 / this.zoom, hh = PM_H / 2 / this.zoom;
    const mx = Math.max(0, hw - (b.maxX - b.minX) / 2), mz = Math.max(0, hh - (b.maxZ - b.minZ) / 2);
    this.cx = Math.min(b.maxX - hw + mx, Math.max(b.minX + hw - mx, this.cx));
    this.cz = Math.min(b.maxZ - hh + mz, Math.max(b.minZ + hh - mz, this.cz));
  }

  /** CSS px (relative to the canvas) -> world. */
  private toWorld(sx: number, sy: number): [number, number] {
    const kk = this.zoom * this.u;
    return [this.cx + (sx - (PM_W * this.u) / 2) / kk, this.cz + (sy - (PM_H * this.u) / 2) / kk];
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const [wx, wz] = this.toWorld(e.offsetX, e.offsetY);
    const z0 = this.zoom;
    this.zoom = Math.min(this.maxZoom, Math.max(this.fitZoom, this.zoom * Math.exp(-e.deltaY * 0.0015)));
    // keep the point under the cursor fixed
    const f = z0 / this.zoom;
    this.cx = wx + (this.cx - wx) * f; this.cz = wz + (this.cz - wz) * f;
    this.clamp(); this.dirty = true;
  }
  private onDown(e: PointerEvent): void {
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, cx: this.cx, cz: this.cz, moved: false };
    this.cv.setPointerCapture?.(e.pointerId);
  }
  private onMove(e: PointerEvent): void {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    d.moved = true;
    const kk = this.zoom * this.u;
    this.cx = d.cx - dx / kk; this.cz = d.cz - dy / kk;
    this.clamp(); this.dirty = true;
  }
  private onUp(e: PointerEvent): void {
    const d = this.drag;
    this.drag = null;
    if (!d || d.id !== e.pointerId || d.moved) return;
    const r = this.cv.getBoundingClientRect();
    const [x, z] = this.toWorld(e.clientX - r.left, e.clientY - r.top);
    this.onPick(x, z);
    this.dirty = true;
  }

  /** Redraw at most ~12 Hz (player and markers move slowly at this scale) or immediately after interaction. */
  update(v: UIView, now: number): void {
    if (!this.dirty && now - this.lastDraw < 80) return;
    this.dirty = false; this.lastDraw = now;
    const ctx = this.ctx, cw = this.cv.width, ch = this.cv.height, K = this.k, k = this.zoom * K;
    if (this.hatchK !== K) { this.hatch = hatchPattern(ctx, LIGHT_THEME, K); this.hatchK = K; }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = this.hatch; ctx.fillRect(0, 0, cw, ch);
    const b = this.mc.data.bounds;
    const ox = cw / 2 - this.cx * k, oz = ch / 2 - this.cz * k;
    ctx.setTransform(k, 0, 0, k, ox, oz);
    const lv = this.mc.light.pick(k);
    const hw = cw / 2 / k, hh = ch / 2 / k;
    const x0 = Math.max(b.minX, this.cx - hw), x1 = Math.min(b.maxX, this.cx + hw), z0 = Math.max(b.minZ, this.cz - hh), z1 = Math.min(b.maxZ, this.cz + hh);
    if (x1 > x0 && z1 > z0) ctx.drawImage(lv.canvas, (x0 - b.minX) * lv.s, (z0 - b.minZ) * lv.s, (x1 - x0) * lv.s, (z1 - z0) * lv.s, x0, z0, x1 - x0, z1 - z0);
    ctx.lineWidth = (2 * K) / k; ctx.setLineDash([(8 * K) / k, (6 * K) / k]); ctx.strokeStyle = LIGHT_THEME.edge;
    ctx.strokeRect(b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ);
    ctx.setLineDash([]);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const proj = (x: number, z: number, out: number[]): void => { out[0] = ox + x * k; out[1] = oz + z * k; };
    const o = [0, 0];
    const w = v.wanted;
    if (w.level > 0 && w.searching && w.searchCenter) { proj(w.searchCenter[0], w.searchCenter[1], o); drawSearch(ctx, o[0], o[1], w.searchRadius * k, K); }
    this.mc.route(v.route);
    const done: number[] = [], ahead: number[] = [];
    if (v.route && v.route.length >= 2) {
      const pr = distPointPolyline(v.player.x, v.player.z, v.route);
      for (let i = 0; i <= pr.seg; i++) { proj(v.route[i][0], v.route[i][1], o); done.push(o[0], o[1]); }
      proj(pr.x, pr.z, o); done.push(o[0], o[1]); ahead.push(o[0], o[1]);
      for (let i = pr.seg + 1; i < v.route.length; i++) { proj(v.route[i][0], v.route[i][1], o); ahead.push(o[0], o[1]); }
    }
    const f = this.filter;
    const items = collectMarkers(v, {
      w: cw, h: ch, k: K, skin: 'light', margin: 20 * K, project: proj, small: 0.9,
      filter: f === 'all' ? undefined : (kind) => markerFilter(kind) === f, showDelivery: f === 'all' || f === 'delivery',
    });
    proj(v.player.x, v.player.z, o);
    const pxs = o[0], pys = o[1];
    const avoid: Box[] = [
      { x0: 0, y0: 0, x1: 130 * K, y1: 52 * K }, { x0: cw - 230 * K, y0: ch - 30 * K, x1: cw, y1: ch },
      { x0: pxs - 18 * K, y0: pys - 18 * K, x1: pxs + 18 * K, y1: pys + 18 * K }, ...items.map(markerBox),
    ];
    const lang = getLang();
    // landmark / station names sit just below their badge
    const places = placeLabels(this.placeAnchors, {
      w: cw, h: ch, margin: 6 * K, max: 8, lang, rot: 0, glyph: this.sprites.fontPx('lightLm'),
      project: (x, z, out) => { proj(x, z, out); out[1] += 24 * K; },
      measure: (s) => this.sprites.measure(t(s), 'lightLm'), minRank: this.zoom < 0.4 ? 6.5 : 0, avoid,
    }).map((p) => ({ ...p, text: t(p.text), vertical: false, ang: 0 }));
    const streets = placeLabels(this.mc.anchors, {
      w: cw, h: ch, margin: 6 * K, max: this.zoom < 0.4 ? 9 : 16, lang, rot: 0, project: proj, glyph: this.sprites.fontPx('light'),
      measure: (s, sign) => this.sprites.measure(s, sign ? 'lightSign' : 'light'), minRank: this.zoom < 0.4 ? 5 : this.zoom < 0.7 ? 4 : 2,
      signNames: this.mc.routeStreets(), avoid: [...avoid, ...places.map((p) => p.box)], avoidPlain: polylineBoxes(ahead, 6 * K, 10 * K),
    });
    this.lastLabels = streets.map((l) => l.text); this.lastMarkers = items.length;
    drawLabels(ctx, this.sprites, streets, 'light', 'lightSign', 'plain');
    if (ahead.length || done.length) drawRoute(ctx, ahead, done, [], K * 0.9, 'light');
    drawLabels(ctx, this.sprites, streets, 'light', 'lightSign', 'sign');
    drawLabels(ctx, this.sprites, places, 'lightLm', 'lightLm');
    for (const it of items) drawMarker(ctx, it, K);
    for (const c of w.police) { proj(c[0], c[1], o); drawPolice(ctx, o[0], o[1], K * 0.85); }
    drawPlayer(ctx, pxs, pys, Math.PI - v.player.heading, K, v.player.character === 'yun' ? LINE.g : LINE.bl, 0.78);
    const L = [50, 100, 200, 500, 1000].find((m) => m * this.zoom >= 26) ?? 1000;
    setText(this.scaleTxt, L >= 1000 ? `${L / 1000} ${t('unit.km')}` : `${L} ${t('unit.m')}`);
    setStyle(this.scaleBar, 'width', `calc(${(L * this.zoom).toFixed(1)} * var(--tr-u))`);
  }
}
