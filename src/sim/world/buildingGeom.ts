// Shared building geometry rules (physics and render must agree on arcades).
import type { Building } from './types';
import type { P2 } from '../../core/geom';
import { insetPolygon } from '../../core/geom';

export const FLOOR_H = 3.1;
export const GROUND_H = 3.8;
export const ARCADE_DEPTH = 3.4;
export const COLUMN_SPACING = 4.2;
export const COLUMN_SIZE = 0.55;

/** Ground-floor ring: footprint with arcade edges pushed inward by ARCADE_DEPTH. Falls back to the footprint. */
export function groundRing(b: Building): P2[] {
  if (!b.arcade.length) return b.poly;
  const set = new Set(b.arcade);
  const r = insetPolygon(b.poly, (i) => (set.has(i) ? ARCADE_DEPTH : 0));
  return r ?? b.poly;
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
