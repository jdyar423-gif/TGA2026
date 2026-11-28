// Vehicle performance envelopes (M1-VEH-001..010). Flat test track, fixed 60 Hz, no GPU.
import { describe, it, expect, beforeAll } from 'vitest';
import { initRapier, Physics } from '../../src/sim/physics/Physics';
import { Vehicle } from '../../src/sim/vehicles/Vehicle';
import type { VehicleKind } from '../../src/sim/vehicles/tuning';
import type { WorldData, ChunkData, Building } from '../../src/sim/world/types';
import { DT } from '../../src/core/math';

function flatWorld(buildings: Building[] = []): WorldData {
  const chunk: ChunkData = { id: '0_0', cx: 0, cz: 0, bounds: { minX: -2000, minZ: -2000, maxX: 2000, maxZ: 2000 }, buildings, pois: [], props: [], zones: [], ground: { pos: [], mat: [], uv: [] }, signs: [], decals: [], curbs: [] };
  return {
    manifest: { version: 1, builtAt: '', inputHash: '', origin: { lat: 0, lon: 0 }, bounds: { minX: -2000, minZ: -2000, maxX: 2000, maxZ: 2000 }, chunkSize: 200, chunks: [], sources: [], compressions: [], places: [], stats: {} },
    roads: { nodes: [], segments: [], lanes: [], connections: [], signals: [], waitBoxes: [], pedNodes: [], pedEdges: [] }, zones: [], chunks: new Map([['0_0', chunk]]),
  };
}

interface Rig { phys: Physics; v: Vehicle }
function rig(kind: VehicleKind, buildings: Building[] = [], x = 0, z = 0, h = 0): Rig {
  const phys = new Physics(flatWorld(buildings));
  const v = new Vehicle(1, kind, phys, x, z, h);
  for (let i = 0; i < 40; i++) { v.preStep({ throttle: 0, brake: 0, steer: 0, handbrake: false }, 0); phys.step(); v.postStep(); }
  return { phys, v };
}
function tick(r: Rig, throttle: number, brake: number, steer: number, wet = 0, handbrake = false): void {
  r.v.preStep({ throttle, brake, steer, handbrake }, wet); r.phys.step(); r.v.postStep();
}
const kmh = (r: Rig) => r.v.speed * 3.6;

function zeroTo50(kind: VehicleKind): number {
  const r = rig(kind);
  for (let i = 1; i < 1200; i++) { tick(r, 1, 0, 0); if (kmh(r) >= 50) return i * DT; }
  return Infinity;
}
function brakeDist(kind: VehicleKind, wet = 0): number {
  const r = rig(kind);
  while (kmh(r) < 50.5) tick(r, 1, 0, 0, wet);
  const p0 = r.v.position();
  for (let i = 0; i < 1200 && r.v.speed > 0.05; i++) tick(r, 0, 1, 0, wet);
  const p1 = r.v.position();
  return Math.hypot(p1.x - p0.x, p1.z - p0.z);
}
function turnRadius(kind: VehicleKind, speedKmh = 10): number {
  const r = rig(kind);
  for (let i = 0; i < 600 && kmh(r) < speedKmh; i++) tick(r, 0.5, 0, 0);
  const pts: { x: number; z: number }[] = [];
  for (let i = 0; i < 480; i++) {
    tick(r, kmh(r) < speedKmh ? 0.35 : 0, kmh(r) > speedKmh + 1 ? 0.2 : 0, 1);
    if (i > 120 && i % 6 === 0) { const p = r.v.position(); pts.push({ x: p.x, z: p.z }); }
  }
  // fit circle: radius = mean distance to centroid of the sampled arc (full circles at this speed)
  const cx = pts.reduce((a, p) => a + p.x, 0) / pts.length, cz = pts.reduce((a, p) => a + p.z, 0) / pts.length;
  return pts.reduce((a, p) => a + Math.hypot(p.x - cx, p.z - cz), 0) / pts.length;
}
function topSpeed(kind: VehicleKind): number {
  const r = rig(kind);
  let vmax = 0;
  for (let i = 0; i < 20 * 60; i++) { tick(r, 1, 0, 0); vmax = Math.max(vmax, kmh(r)); }
  return vmax;
}

const measured: Record<string, number> = {};
beforeAll(async () => { await initRapier(); });

describe('vehicle_envelope', () => {
  it('scooter: 0–50 km/h in 2.8–4.5 s, 50→0 in 8–15 m, R(10 km/h) ≤ 3.5 m, top 85–105 km/h', () => {
    measured.scooter0to50 = zeroTo50('scooter');
    measured.scooterBrake = brakeDist('scooter');
    measured.scooterR = turnRadius('scooter');
    measured.scooterTop = topSpeed('scooter');
    console.log('[vehicle_envelope] scooter', JSON.stringify({ t50: measured.scooter0to50.toFixed(2), brake: measured.scooterBrake.toFixed(1), R: measured.scooterR.toFixed(2), top: measured.scooterTop.toFixed(1) }));
    expect(measured.scooter0to50).toBeGreaterThanOrEqual(2.8); expect(measured.scooter0to50).toBeLessThanOrEqual(4.5);
    expect(measured.scooterBrake).toBeGreaterThanOrEqual(8); expect(measured.scooterBrake).toBeLessThanOrEqual(15);
    expect(measured.scooterR).toBeLessThanOrEqual(3.5);
    expect(measured.scooterTop).toBeGreaterThanOrEqual(85); expect(measured.scooterTop).toBeLessThanOrEqual(105);
  }, 60000);
  it('car: 0–50 km/h in 3.5–6 s, 50→0 in 10–18 m, R(10 km/h) ≤ 6.5 m', () => {
    const t = zeroTo50('car'), b = brakeDist('car'), R = turnRadius('car');
    console.log('[vehicle_envelope] car', JSON.stringify({ t50: t.toFixed(2), brake: b.toFixed(1), R: R.toFixed(2) }));
    expect(t).toBeGreaterThanOrEqual(3.5); expect(t).toBeLessThanOrEqual(6);
    expect(b).toBeGreaterThanOrEqual(10); expect(b).toBeLessThanOrEqual(18);
    expect(R).toBeLessThanOrEqual(6.5);
  }, 60000);
  it('taxi drives like a car', () => {
    const t = zeroTo50('taxi'), b = brakeDist('taxi');
    console.log('[vehicle_envelope] taxi', JSON.stringify({ t50: t.toFixed(2), brake: b.toFixed(1) }));
    expect(t).toBeGreaterThanOrEqual(3.5); expect(t).toBeLessThanOrEqual(6.5);
    expect(b).toBeGreaterThanOrEqual(10); expect(b).toBeLessThanOrEqual(19);
  }, 60000);
});

describe('vehicle_lean', () => {
  it('scooter reaches 90% of target lean within 0.25 s at 40 km/h and recentres within 0.3 s', () => {
    const r = rig('scooter');
    while (kmh(r) < 40) tick(r, 1, 0, 0);
    let t90 = Infinity, target = 0;
    for (let i = 1; i <= 60; i++) { tick(r, 0.4, 0, 1); target = r.v.def.maxLean * Math.min(1, Math.max(0.15, (Math.abs(r.v.speed) - 0.5) / 6)); if (t90 === Infinity && Math.abs(r.v.lean) >= 0.9 * target) t90 = i * DT; }
    let tBack = Infinity;
    for (let i = 1; i <= 60; i++) { tick(r, 0.4, 0, 0); if (tBack === Infinity && Math.abs(r.v.lean) < 0.1 * target) tBack = i * DT; }
    console.log('[vehicle_lean]', JSON.stringify({ t90: t90.toFixed(3), recentre: tBack.toFixed(3) }));
    expect(t90).toBeLessThanOrEqual(0.25);
    expect(tBack).toBeLessThanOrEqual(0.3);
  });
});

describe('vehicle_tunneling', () => {
  it('a car at 150 km/h hits a building and stays outside it', () => {
    const wall: Building = { id: 1, poly: [[-30, 200], [30, 200], [30, 220], [-30, 220]], h: 15, floors: 4, style: 'apartment70', arcade: [], front: [], roof: 'flat', src: 'infill', seed: 1, color: 0 };
    const r = rig('car', [wall], 0, 0, 0); // heading 0 = +z toward the wall
    r.v.body.setLinvel({ x: 0, y: 0, z: 150 / 3.6 }, true);
    let maxZ = -Infinity;
    for (let i = 0; i < 480; i++) { tick(r, 1, 0, 0); maxZ = Math.max(maxZ, r.v.position().z); }
    console.log('[vehicle_tunneling]', JSON.stringify({ maxZ: maxZ.toFixed(2), finalKmh: kmh(r).toFixed(1) }));
    expect(maxZ).toBeGreaterThan(195);
    expect(maxZ).toBeLessThan(200);
    expect(Math.abs(kmh(r))).toBeLessThan(30);
  });
  it('a scooter at 150 km/h does not tunnel either', () => {
    const wall: Building = { id: 1, poly: [[-30, 200], [30, 200], [30, 220], [-30, 220]], h: 15, floors: 4, style: 'apartment70', arcade: [], front: [], roof: 'flat', src: 'infill', seed: 1, color: 0 };
    const r = rig('scooter', [wall], 0, 0, 0);
    r.v.body.setLinvel({ x: 0, y: 0, z: 150 / 3.6 }, true);
    let maxZ = -Infinity;
    for (let i = 0; i < 480; i++) { tick(r, 1, 0, 0); maxZ = Math.max(maxZ, r.v.position().z); }
    expect(maxZ).toBeGreaterThan(195); // it actually reached the wall
    expect(maxZ).toBeLessThan(200);
  });
});

describe('vehicle_wet', () => {
  it('wet braking distance is at least 1.2× dry', () => {
    const dry = brakeDist('scooter', 0), wet = brakeDist('scooter', 1);
    const cd = brakeDist('car', 0), cw = brakeDist('car', 1);
    console.log('[vehicle_wet]', JSON.stringify({ scooterDry: dry.toFixed(1), scooterWet: wet.toFixed(1), carDry: cd.toFixed(1), carWet: cw.toFixed(1) }));
    expect(wet / dry).toBeGreaterThanOrEqual(1.2);
    expect(cw / cd).toBeGreaterThanOrEqual(1.2);
  }, 60000);
});

describe('vehicle_flip', () => {
  it('vehicles never flip: roll/pitch are locked, a big torque leaves them upright', () => {
    const r = rig('car');
    r.v.body.applyTorqueImpulse({ x: 50000, y: 0, z: 50000 }, true);
    for (let i = 0; i < 180; i++) tick(r, 0, 0, 0);
    const q = r.v.body.rotation();
    const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
    expect(upY).toBeGreaterThan(0.99);
  });
});
