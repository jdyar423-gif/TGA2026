// Canvas drawing shared by the minimap and the phone map: GPS route (MRT-style orange line with "station" dots at
// turns), markers (line-colour badges per ui-mockup §9), police dots, the player arrow. Sizes are in 1080p units
// multiplied by k (device px per unit).
import type { MapData, UIView } from './types';
import { drawIcon, type IconId } from './icons';
import { FONT, roundRect } from './mapRender';
import { t } from './i18n';

export type MarkerKind = 'mission' | 'delivery' | 'pickup' | 'race' | 'claw' | 'store' | 'police' | 'mrt' | 'mrtX' | 'temple' | 'landmark' | 'waypoint' | 'cctv';
export type MapSkin = 'dark' | 'light';

const C = {
  bl: '#0070BD', r: '#E3002C', g: '#008659', o: '#F8B61C', br: '#C48C31', y: '#FFDB00',
  plate: '#17191D', ink: '#FFFFFF', grey: '#6C727C', sign: '#1D4F91',
};

interface Sprite { c: HTMLCanvasElement; w: number; h: number }
const sprites = new Map<string, Sprite>();

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h));
  return [c, c.getContext('2d')!];
}

/** Badge sprite: rounded square in a line colour with a glyph or pictogram, ringed so it reads on any map colour. */
export function markerSprite(kind: MarkerKind, k: number, skin: MapSkin, glyph: string, iconOverride?: IconId): Sprite {
  const key = `${kind}|${k.toFixed(3)}|${skin}|${glyph}|${iconOverride ?? ''}`;
  let s = sprites.get(key);
  if (s) return s;
  if (sprites.size > 200) sprites.clear();
  const ringIn = skin === 'dark' ? C.plate : C.ink;
  const ringOut = skin === 'dark' ? null : C.plate;
  let size = 26, fill = C.br, fg = C.plate, ic: IconId | null = null, outer: string | null = null;
  switch (kind) {
    case 'delivery': size = 32; fill = C.o; outer = C.o; break;
    case 'mission': size = 30; fill = C.y; break;
    case 'pickup': size = 26; fill = C.grey; fg = skin === 'dark' ? C.plate : C.ink; break;
    case 'race': case 'claw': size = 26; fill = C.br; break;
    case 'store': size = 24; fill = C.ink; fg = C.plate; ic = 'allday'; break;
    case 'police': size = 24; fill = C.sign; fg = C.ink; ic = 'police'; break;
    case 'temple': size = 26; fill = C.br; ic = 'temple'; break;
    case 'landmark': size = 26; fill = C.br; ic = 'octagon'; break;
    case 'cctv': size = 13; fill = '#3a3f47'; break; // 路口監視器 (heat source when it sees you)
    default: break;
  }
  if (iconOverride) ic = iconOverride;
  if (kind === 'mrt' || kind === 'mrtX') {
    const w = (kind === 'mrtX' ? 36 : 20) * k, h = 20 * k, pad = 4 * k;
    const [c, g] = canvas(w + pad * 2, h + pad * 2);
    g.fillStyle = ringOut ?? ringIn; roundRect(g, 0, 0, w + pad * 2, h + pad * 2, (h + pad * 2) / 2); g.fill();
    g.fillStyle = C.ink; roundRect(g, pad - k, pad - k, w + 2 * k, h + 2 * k, h / 2 + k); g.fill();
    if (kind === 'mrtX') {
      for (const [i, col] of [[0, C.bl], [1, C.g]] as const) { g.fillStyle = col; g.beginPath(); g.arc(pad + w / 2 + (i ? 6.5 : -6.5) * k, pad + h / 2, 5.5 * k, 0, Math.PI * 2); g.fill(); }
    } else {
      g.strokeStyle = C.bl; g.lineWidth = 4 * k; g.beginPath(); g.arc(pad + w / 2, pad + h / 2, 5.5 * k, 0, Math.PI * 2); g.stroke();
    }
    s = { c, w: c.width, h: c.height };
    sprites.set(key, s);
    return s;
  }
  if (kind === 'waypoint') {
    const sz = 34 * k;
    const [c, g] = canvas(sz + 6 * k, sz + 6 * k);
    g.save(); g.translate(3 * k, 3 * k);
    drawIcon(g, 'pin', sz / 2, sz / 2, sz + 5 * k, skin === 'dark' ? C.plate : C.ink);
    drawIcon(g, 'pin', sz / 2, sz / 2, sz, C.o);
    g.restore();
    s = { c, w: c.width, h: c.height };
    sprites.set(key, s);
    return s;
  }
  const sz = size * k, ring = 3 * k, ring2 = outer ? 3 * k : ringOut ? 2 * k : 0;
  const tot = sz + 2 * (ring + ring2);
  const [c, g] = canvas(tot, tot);
  if (ring2) { g.fillStyle = outer ?? ringOut!; roundRect(g, 0, 0, tot, tot, 7 * k); g.fill(); }
  g.fillStyle = outer && skin === 'light' ? C.plate : ringIn; roundRect(g, ring2, ring2, tot - 2 * ring2, tot - 2 * ring2, 6 * k); g.fill();
  g.fillStyle = fill; roundRect(g, ring2 + ring, ring2 + ring, sz, sz, 4 * k); g.fill();
  if (ic) drawIcon(g, ic, tot / 2, tot / 2, sz * 0.74, fg);
  else if (glyph) {
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    const fs = (glyph.length > 1 ? 0.46 : 0.62) * sz;
    g.font = `900 ${fs}px ${FONT}`;
    g.fillText(glyph, tot / 2, tot / 2 + fs * 0.05);
  }
  s = { c, w: c.width, h: c.height };
  sprites.set(key, s);
  return s;
}

export function drawSprite(ctx: CanvasRenderingContext2D, s: Sprite, x: number, y: number, scale = 1): void {
  const w = s.w * scale, h = s.h * scale;
  ctx.drawImage(s.c, Math.round(x - w / 2), Math.round(y - h / 2), w, h);
}

/** A marker to draw this frame; off-screen targets are clamped to the edge (edge = true) with a pointer. */
export interface MarkerItem { s: Sprite; x: number; y: number; edge: boolean; a: number }

/** Place a badge at (x, y), or clamp it towards the view centre (cx, cy) onto the inner edge when it is outside. */
export function markerItem(s: Sprite, x: number, y: number, w: number, h: number, margin: number, clamp: boolean, cx = w / 2, cy = h / 2): MarkerItem | null {
  const inside = x >= margin && y >= margin && x <= w - margin && y <= h - margin;
  if (inside) return { s, x, y, edge: false, a: 0 };
  if (!clamp) return x > -s.w && y > -s.h && x < w + s.w && y < h + s.h ? { s, x, y, edge: false, a: 0 } : null;
  const dx = x - cx, dy = y - cy;
  const tx = dx > 0 ? (w - margin - cx) / dx : dx < 0 ? (margin - cx) / dx : Infinity;
  const ty = dy > 0 ? (h - margin - cy) / dy : dy < 0 ? (margin - cy) / dy : Infinity;
  const t = Math.min(tx, ty, 1);
  return { s, x: cx + dx * t, y: cy + dy * t, edge: true, a: Math.atan2(dy, dx) };
}

export function markerBox(m: MarkerItem): { x0: number; y0: number; x1: number; y1: number } {
  const k = m.edge ? 0.82 : 1;
  return { x0: m.x - (m.s.w * k) / 2, y0: m.y - (m.s.h * k) / 2, x1: m.x + (m.s.w * k) / 2, y1: m.y + (m.s.h * k) / 2 };
}

export function drawMarker(ctx: CanvasRenderingContext2D, m: MarkerItem, k: number): void {
  if (m.edge) drawEdgeMarker(ctx, m.s, m.x, m.y, m.a, k); else drawSprite(ctx, m.s, m.x, m.y);
}

/** Edge-clamped badge (82%) with a pointer triangle towards the off-screen target. */
export function drawEdgeMarker(ctx: CanvasRenderingContext2D, s: Sprite, ex: number, ey: number, a: number, k: number): void {
  ctx.save();
  ctx.translate(ex, ey); ctx.rotate(a);
  ctx.fillStyle = C.plate;
  ctx.beginPath(); ctx.moveTo(s.w * 0.36 + 11 * k, 0); ctx.lineTo(s.w * 0.36, -8 * k); ctx.lineTo(s.w * 0.36, 8 * k); ctx.closePath(); ctx.fill();
  ctx.fillStyle = C.o;
  ctx.beginPath(); ctx.moveTo(s.w * 0.36 + 8 * k, 0); ctx.lineTo(s.w * 0.36, -5 * k); ctx.lineTo(s.w * 0.36, 5 * k); ctx.closePath(); ctx.fill();
  ctx.restore();
  drawSprite(ctx, s, ex, ey, 0.82);
}

/** MRT-style GPS line: dark casing, orange line, white "station" dots at turns; travelled part dotted grey. */
export function drawRoute(ctx: CanvasRenderingContext2D, ahead: number[], done: number[], stations: number[], k: number, skin: MapSkin): void {
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  const path = (pts: number[]) => { ctx.beginPath(); for (let i = 0; i < pts.length; i += 2) { if (i === 0) ctx.moveTo(pts[0], pts[1]); else ctx.lineTo(pts[i], pts[i + 1]); } };
  if (done.length >= 4) {
    ctx.setLineDash([1 * k, 10 * k]);
    ctx.strokeStyle = skin === 'dark' ? '#6c727c' : '#8c8577'; ctx.lineWidth = (skin === 'dark' ? 6 : 4.5) * k;
    path(done); ctx.stroke();
    ctx.setLineDash([]);
  }
  if (ahead.length >= 4) {
    const w = skin === 'dark' ? 8 : 6;
    ctx.strokeStyle = C.plate; ctx.lineWidth = (w + 5) * k; path(ahead); ctx.stroke();
    ctx.strokeStyle = C.o; ctx.lineWidth = w * k; path(ahead); ctx.stroke();
  }
  for (let i = 0; i < stations.length; i += 2) {
    ctx.beginPath(); ctx.arc(stations[i], stations[i + 1], (skin === 'dark' ? 6 : 5) * k, 0, Math.PI * 2);
    ctx.fillStyle = C.ink; ctx.fill();
    ctx.lineWidth = 3.5 * k; ctx.strokeStyle = C.plate; ctx.stroke();
  }
}

export function drawPolice(ctx: CanvasRenderingContext2D, x: number, y: number, k: number): void {
  ctx.beginPath(); ctx.arc(x, y, 7.5 * k, 0, Math.PI * 2);
  ctx.fillStyle = C.r; ctx.fill();
  ctx.lineWidth = 3 * k; ctx.strokeStyle = C.ink; ctx.stroke();
}

/** Player arrow (points up at ang = 0), character line colour outline + halo. */
export function drawPlayer(ctx: CanvasRenderingContext2D, x: number, y: number, ang: number, k: number, color: string, scale = 1): void {
  const s = k * scale;
  ctx.beginPath(); ctx.arc(x, y, 19 * s, 0, Math.PI * 2);
  ctx.globalAlpha = 0.35; ctx.fillStyle = color; ctx.fill(); ctx.globalAlpha = 1;
  ctx.save();
  ctx.translate(x, y); ctx.rotate(ang); ctx.scale(s, s);
  ctx.beginPath(); ctx.moveTo(0, -18); ctx.lineTo(13, 14); ctx.lineTo(0, 7); ctx.lineTo(-13, 14); ctx.closePath();
  ctx.lineJoin = 'round'; ctx.lineWidth = 3.5; ctx.strokeStyle = color; ctx.stroke();
  ctx.fillStyle = C.ink; ctx.fill();
  ctx.restore();
}

export function drawSearch(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, k: number): void {
  ctx.beginPath(); ctx.arc(x, y, Math.max(4 * k, r), 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(227, 0, 44, 0.14)'; ctx.fill();
  ctx.setLineDash([8 * k, 6 * k]); ctx.lineWidth = 3 * k; ctx.strokeStyle = C.r; ctx.stroke(); ctx.setLineDash([]);
}

export const LINE = C;

// ---------------------------------------------------------------- marker collection (shared by both maps)
/** Landmark pictograms (ui-mockup §9: landmarks use their in-game names and brown pictograms). */
export const LANDMARK_ICON: Record<string, IconId> = { 'place.octagon': 'octagon', 'place.redbrick': 'brick', 'place.nightmarket': 'bowl' };

/** View marker kinds -> badge kinds; static places get their pictogram. */
export function markerKindOf(m: UIView['markers'][number]): MarkerKind {
  switch (m.kind) {
    case 'mrt': return m.labelKey === 'place.mrt_ximen' ? 'mrtX' : 'mrt';
    case 'temple': return 'temple';
    case 'store': return 'store';
    case 'police': return 'police';
    case 'race': return 'race';
    case 'claw': return 'claw';
    case 'delivery': return 'delivery';
    case 'cctv': return 'cctv';
    default: return 'mission';
  }
}

export function markerGlyph(kind: MarkerKind): string {
  switch (kind) {
    case 'mission': return t('marker.mission');
    case 'delivery': return t('marker.delivery');
    case 'pickup': return t('marker.pickup');
    case 'race': return t('marker.race');
    case 'claw': return t('marker.claw');
    default: return '';
  }
}

export interface CollectOpts {
  w: number; h: number; k: number; skin: MapSkin; margin: number;
  project: (x: number, z: number, out: number[]) => void;
  /** centre the edge clamp aims from (the player on the minimap) */
  cx?: number; cy?: number;
  /** scale for ordinary badges (targets keep full size) */
  small?: number;
  filter?: (kind: UIView['markers'][number]['kind']) => boolean;
  landmarks?: MapData['labels'];
  showDelivery?: boolean;
}

/** Everything the maps draw as badges this frame, in draw order (targets last, so they stay on top). */
export function collectMarkers(v: UIView, o: CollectOpts): MarkerItem[] {
  const out: MarkerItem[] = [];
  const p = [0, 0], ks = o.k * (o.small ?? 1);
  const add = (s: Sprite, x: number, z: number, clamp: boolean) => {
    o.project(x, z, p);
    const it = markerItem(s, p[0], p[1], o.w, o.h, o.margin, clamp, o.cx, o.cy);
    if (it) out.push(it);
  };
  for (const lm of o.landmarks ?? []) {
    const ic = LANDMARK_ICON[lm.key];
    if (lm.kind === 'landmark' && ic) add(markerSprite('landmark', ks, o.skin, '', ic), lm.x, lm.z, false);
  }
  for (const m of v.markers) {
    if (o.filter && !o.filter(m.kind)) continue;
    const kind = markerKindOf(m);
    add(markerSprite(kind, ks, o.skin, markerGlyph(kind)), m.x, m.z, false);
  }
  const del = o.showDelivery === false ? null : v.phone.activeDelivery;
  let current: [number, number] | null = null;
  if (del) {
    const dropping = del.stage === 'dropoff';
    add(markerSprite(dropping ? 'pickup' : 'delivery', dropping ? ks : o.k, o.skin, t('marker.pickup')), del.pickup[0], del.pickup[1], !dropping);
    add(markerSprite('delivery', o.k, o.skin, t('marker.delivery')), del.dropoff[0], del.dropoff[1], dropping);
    current = dropping ? del.dropoff : del.pickup;
  }
  const tg = v.objective?.target;
  if (tg && !del) {
    const kind: MarkerKind = v.activity.kind === 'delivery' ? 'delivery' : 'mission';
    add(markerSprite(kind, o.k, o.skin, markerGlyph(kind)), tg[0], tg[1], true);
    current = tg;
  }
  const wp = v.waypoint;
  if (wp && !(current && Math.hypot(wp[0] - current[0], wp[1] - current[1]) < 15)) add(markerSprite('waypoint', o.k, o.skin, ''), wp[0], wp[1], true);
  return out;
}
