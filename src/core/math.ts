// Core math helpers. Heading convention (docs/ARCHITECTURE.md §2): rotation about +y,
// model forward = +z, so forward(h) = (sin h, 0, cos h). h = 0 faces south, h = PI faces north, h = PI/2 faces east.

export const DT = 1 / 60;
export const TAU = Math.PI * 2;

export function headingToDir(h: number): [number, number] { return [Math.sin(h), Math.cos(h)]; }
export function dirToHeading(dx: number, dz: number): number { return Math.atan2(dx, dz); }

export function wrapAngle(a: number): number {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}
export function angleDiff(a: number, b: number): number { return wrapAngle(a - b); }

export function clamp(v: number, lo: number, hi: number): number { return v < lo ? lo : v > hi ? hi : v; }
export function lerp(a: number, b: number, t: number): number { return a + (b - a) * t; }
export function smoothstep(e0: number, e1: number, x: number): number { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); }
/** Frame-rate independent exponential approach: rate in 1/s. */
export function damp(current: number, target: number, rate: number, dt: number): number { return lerp(current, target, 1 - Math.exp(-rate * dt)); }
export function moveTowards(current: number, target: number, maxDelta: number): number {
  return Math.abs(target - current) <= maxDelta ? target : current + Math.sign(target - current) * maxDelta;
}
export function kmh(ms: number): number { return ms * 3.6; }
export function ms(kmhV: number): number { return kmhV / 3.6; }

export interface Quat { x: number; y: number; z: number; w: number }
export function quatFromHeading(h: number): Quat { return { x: 0, y: Math.sin(h / 2), z: 0, w: Math.cos(h / 2) }; }
/** Heading (yaw about +y) extracted from a quaternion: forward = q * (0,0,1). */
export function headingFromQuat(q: Quat): number {
  const fx = 2 * (q.x * q.z + q.w * q.y);
  const fz = 1 - 2 * (q.x * q.x + q.y * q.y);
  return Math.atan2(fx, fz);
}
/** Rotate vector v by quaternion q. */
export function quatRotate(q: Quat, v: [number, number, number]): [number, number, number] {
  const [vx, vy, vz] = v;
  const ix = q.w * vx + q.y * vz - q.z * vy;
  const iy = q.w * vy + q.z * vx - q.x * vz;
  const iz = q.w * vz + q.x * vy - q.y * vx;
  const iw = -q.x * vx - q.y * vy - q.z * vz;
  return [
    ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y,
    iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z,
    iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x,
  ];
}

/** Stable string hash (FNV-1a) for seeding. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
export function hash2(a: number, b: number): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
  return h >>> 0;
}
