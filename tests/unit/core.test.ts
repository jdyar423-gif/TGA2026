import { describe, it, expect } from 'vitest';
import { Rng } from '../../src/core/rng';
import { headingToDir, dirToHeading, wrapAngle, quatFromHeading, headingFromQuat, quatRotate } from '../../src/core/math';
import { signedArea, triangulate, insetPolygon, pointInPolygon, offsetPolyline } from '../../src/core/geom';
import { mapGamepad } from '../../src/input/Input';

describe('rng', () => {
  it('is deterministic per seed and uniform-ish', () => {
    const a = new Rng(42), b = new Rng(42), c = new Rng(43);
    const xa = Array.from({ length: 5 }, () => a.next()), xb = Array.from({ length: 5 }, () => b.next());
    expect(xa).toEqual(xb);
    expect(c.next()).not.toBe(xa[0]);
    const r = new Rng(1); let sum = 0; for (let i = 0; i < 10000; i++) sum += r.next();
    expect(Math.abs(sum / 10000 - 0.5)).toBeLessThan(0.02);
  });
  it('state round-trips', () => { const r = new Rng(9); r.next(); const s = r.state(); const v = r.next(); const r2 = new Rng(0); r2.setState(s); expect(r2.next()).toBe(v); });
});

describe('heading convention', () => {
  it('h=0 faces south (+z), PI/2 east (+x), quaternion agrees', () => {
    expect(headingToDir(0)[1]).toBeCloseTo(1); expect(headingToDir(Math.PI / 2)[0]).toBeCloseTo(1);
    for (const h of [0, 0.7, -2.1, 3.0]) {
      expect(wrapAngle(dirToHeading(...headingToDir(h)) - h)).toBeCloseTo(0);
      const q = quatFromHeading(h);
      expect(wrapAngle(headingFromQuat(q) - h)).toBeCloseTo(0);
      const f = quatRotate(q, [0, 0, 1]);
      expect(f[0]).toBeCloseTo(Math.sin(h)); expect(f[2]).toBeCloseTo(Math.cos(h));
    }
  });
});

describe('geometry', () => {
  const sq: [number, number][] = [[0, 0], [4, 0], [4, 4], [0, 4]];
  it('triangulates and insets polygons', () => {
    expect(signedArea(sq)).toBe(16);
    expect(triangulate(sq).length).toBe(6);
    const L: [number, number][] = [[0, 0], [6, 0], [6, 2], [2, 2], [2, 6], [0, 6]];
    expect(triangulate(L).length).toBe(12);
    const ins = insetPolygon(sq, () => 1)!;
    expect(signedArea(ins)).toBeCloseTo(4);
    expect(pointInPolygon(2, 2, sq)).toBe(true); expect(pointInPolygon(5, 2, sq)).toBe(false);
  });
  it('offsets polylines to the right of travel (x east, z south)', () => {
    const o = offsetPolyline([[0, 0], [10, 0]], 2); // travelling east, right is +z (south)
    expect(o[0][1]).toBeCloseTo(2);
  });
});

describe('input mapping', () => {
  it('maps a standard gamepad with dead zones (M1-VEH-019)', () => {
    const btn = (v: number) => ({ value: v, pressed: v > 0.5 });
    const buttons = Array.from({ length: 17 }, () => btn(0));
    buttons[7] = btn(0.8); buttons[6] = btn(0.1);
    const m = mapGamepad([0.05, -1, 0, 0], buttons);
    expect(m.steer).toBe(0); expect(m.throttle).toBe(0.8); expect(m.brake).toBe(0.1); expect(m.moveY).toBeCloseTo(1);
    const m2 = mapGamepad([0.6, 0, 0, 0], buttons);
    expect(m2.steer!).toBeGreaterThan(0.4); expect(m2.steer!).toBeLessThan(0.6);
  });
});
