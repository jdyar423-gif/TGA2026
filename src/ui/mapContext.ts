// One MapContext per UIRoot: static map data from UIActions.mapData(), the street index, label anchors, the two
// pre-rendered map styles (dark minimap, light phone map) and a cache of the analysed GPS route.
import type { MapData } from './types';
import { DARK_THEME, LIGHT_THEME, StaticMap, StreetIndex, analyzeRoute, buildAnchors, type Anchor, type P2, type RouteInfo } from './mapRender';
import { abbrevEn } from './format';
import { getLang } from './i18n';

export class MapContext {
  readonly index: StreetIndex;
  readonly anchors: Anchor[];
  /** ~1.5 px/m pre-render for the rotating minimap, plus two lower levels for zoomed-out views. */
  readonly dark: StaticMap;
  readonly light: StaticMap;
  private routeRef: readonly P2[] | null = null;
  private routeSig = '';
  private info: RouteInfo | null = null;
  private streets = new Set<string>();

  constructor(readonly data: MapData) {
    this.index = new StreetIndex(data.streets);
    this.anchors = buildAnchors(data.streets);
    this.dark = new StaticMap(data, DARK_THEME, [1.5, 0.75, 0.375]);
    this.light = new StaticMap(data, LIGHT_THEME, [1.0, 0.5, 0.25]);
  }

  /** Build every map level in idle time (minimap first, then the phone map). */
  prewarm(): void { this.dark.prewarm(); this.light.prewarm(); }

  /** Analysed route (simplified, turns) — recomputed only when the polyline changes. */
  route(route: readonly P2[] | null): RouteInfo | null {
    if (!route || route.length < 2) { this.routeRef = null; this.info = null; this.streets.clear(); return null; }
    if (route === this.routeRef && this.info) return this.info;
    const m = route[route.length >> 1], l = route[route.length - 1];
    const sig = `${route.length}|${route[0][0].toFixed(1)},${route[0][1].toFixed(1)}|${m[0].toFixed(1)},${m[1].toFixed(1)}|${l[0].toFixed(1)},${l[1].toFixed(1)}`;
    this.routeRef = route;
    if (sig === this.routeSig && this.info) return this.info;
    this.routeSig = sig;
    this.info = analyzeRoute(route);
    // streets the route runs along get the blue street-sign label style
    this.streets.clear();
    const pts = this.info.pts;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const n = Math.max(1, Math.floor(Math.hypot(bx - ax, bz - az) / 30));
      for (let j = 0; j < n; j++) {
        const t = (j + 0.5) / n;
        const hit = this.index.nearest(ax + (bx - ax) * t, az + (bz - az) * t, 10);
        if (hit) this.streets.add(hit.street.name);
      }
    }
    return this.info;
  }

  routeStreets(): ReadonlySet<string> { return this.streets; }

  /** Street name at a point in both languages (en abbreviated; falls back to zh when OSM has no English name). */
  streetAt(x: number, z: number, maxD = 22): { zh: string; en: string } | null {
    const hit = this.index.nearest(x, z, maxD);
    if (!hit) return null;
    const zh = hit.street.name, en = abbrevEn(hit.street.nameEn) || zh;
    return { zh, en };
  }

  streetName(x: number, z: number): string {
    const s = this.streetAt(x, z);
    if (!s) return '';
    return getLang() === 'en' ? s.en : s.zh;
  }
}
