// Shared building geometry rules (physics and render must agree on arcades).
import type { Building } from './types';
import type { P2 } from '../../core/geom';
import { insetPolygon, pointInPolygon, distPointPolyline } from '../../core/geom';

export const FLOOR_H = 3.1;
export const GROUND_H = 3.8;
export const ARCADE_DEPTH = 3.4;
export const COLUMN_SPACING = 4.2;
export const COLUMN_SIZE = 0.55;

/** Ground-floor ring: footprint with arcade edges pushed inward by ARCADE_DEPTH. Falls back to the footprint. */
const ringCache = new WeakMap<Building, P2[]>();
export function groundRing(b: Building): P2[] {
  if (!b.arcade.length) return b.poly;
  const hit = ringCache.get(b); if (hit) return hit;
  const set = new Set(b.arcade);
  let r = insetPolygon(b.poly, (i) => (set.has(i) ? ARCADE_DEPTH : 0)) ?? b.poly;
  // concave footprints can make the inset ring poke outside the footprint (walls across the street): reject those
  if (r !== b.poly && r.some((p) => !pointInPolygon(p[0], p[1], b.poly) && distPointPolyline(p[0], p[1], [...b.poly, b.poly[0]]).d > 0.05)) r = b.poly;
  ringCache.set(b, r);
  return r;
}

/** Arcade floor height for a building (騎樓地面高低不平): deterministic per building. */
export function arcadeFloorY(b: Building): number { return 0.14 + ((b.seed >>> 3) % 5) * 0.035; }

/** Column centres along arcade edges. */
export function arcadeColumns(b: Building): { x: number; z: number; rot: number }[] {
  const out: { x: number; z: number; rot: number }[] = [];
  if (b.arcade.length && groundRing(b) === b.poly) return out;
  for (const e of b.arcade) {
    const p = b.poly[e], q = b.poly[(e + 1) % b.poly.length];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n = Math.max(1, Math.round(len / COLUMN_SPACING));
    const tx = (q[0] - p[0]) / len, tz = (q[1] - p[1]) / len;
    const nx = tz, nz = -tx; // outward
    const inset = COLUMN_SIZE / 2 + 0.05;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      out.push({ x: p[0] + (q[0] - p[0]) * t - nx * inset, z: p[1] + (q[1] - p[1]) * t - nz * inset, rot: Math.atan2(tx, tz) });
    }
  }
  return out;
}
