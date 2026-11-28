// Wanted system, witnesses, police, pedestrian reactions (M1-WNT-*, M1-PED-010/011). Real world data, fixed seeds.
import { describe, it, expect, beforeAll } from 'vitest';
import { join, resolve } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import type { WorldData } from '../../src/sim/world/types';
import { Sim } from '../../src/sim/Sim';
import { neutralInput, type InputFrame } from '../../src/sim/input';
import type { SimEvent } from '../../src/sim/events';
import type { CrimeKind } from '../../src/sim/wanted/Wanted';
import { pointInPolygon } from '../../src/core/geom';
import { RED } from '../../src/sim/traffic/Signals';

const ROOT = resolve(import.meta.dirname, '../..');
let W: WorldData;
beforeAll(async () => { W = await loadWorld(nodeLoader(join(ROOT, 'public'))); }, 120000);
const inp = neutralInput();

async function makeSim(hours: number, spawn = 'zhonghua', seed = 11, weather: 'clear' | 'storm' = 'clear'): Promise<Sim> {
  const sim = await Sim.create({ seed, world: W, startTime: hours, weather, spawn });
  sim.clock.weatherLocked = true;
  return sim;
}
/** No pedestrians, no ambient traffic: only what the test places. Optionally freeze placed peds in place. */
function quiet(sim: Sim, freezePeds = true): Sim {
  sim.peds.maxPeds = 0; sim.peds.peds.length = 0;
  sim.traffic.densityScale = 0;
  for (const a of [...sim.traffic.agents]) sim.traffic.despawn(a);
  if (freezePeds) { const i = sim.systems.findIndex((s) => s.name === 'peds'); if (i >= 0) sim.systems.splice(i, 1); }
  return sim;
}
function run(sim: Sim, secs: number, onEvent?: (e: SimEvent, t: number) => void, input: InputFrame = inp, each?: () => void): void {
  const n = Math.round(secs * 60);
  for (let i = 0; i < n; i++) {
    each?.();
    sim.step(input);
    if (onEvent) for (const e of sim.events) onEvent(e, sim.tick / 60);
  }
}
const cctvOf = (w: WorldData) => [...w.chunks.values()].flatMap((c) => c.props.filter((p) => p.kind === 'cctv'));
const inBuilding = (sim: Sim, x: number, z: number) => !!sim.query.buildingAt(x, z);
const segMid = (w: WorldData, id: number): [number, number] => { const s = w.roads.segments[id]; const p = s.pts[Math.floor(s.pts.length / 2)]; return [p[0], p[1]]; };

/** A road point inside the slice that is ≥ minCctv m from every CCTV camera. */
function quietSpot(w: WorldData, minCctv = 60): [number, number] {
  const cams = cctvOf(w); const b = w.manifest.bounds;
  for (const s of w.roads.segments) {
    if (s.cls !== 'residential' && s.cls !== 'tertiary') continue;
    const p = segMid(w, s.id);
    if (p[0] < b.minX + 80 || p[0] > b.maxX - 80 || p[1] < b.minZ + 80 || p[1] > b.maxZ - 80) continue;
    if (cams.every((c) => Math.hypot(c.x - p[0], c.z - p[1]) > minCctv)) return p;
  }
  throw new Error('no quiet spot');
}
/** Sample a point around c at distance [r0,r1] that is outside buildings with the wanted LOS predicate. */
function pointAround(sim: Sim, c: [number, number], r0: number, r1: number, los: boolean): [number, number] {
  for (let k = 0; k < 4000; k++) {
    const a = (k * 2.399) % (Math.PI * 2), r = r0 + ((k * 0.618) % 1) * (r1 - r0);
    const x = c[0] + Math.sin(a) * r, z = c[1] + Math.cos(a) * r;
    if (inBuilding(sim, x, z)) continue;
    if (sim.phys.lineOfSight(x, 1.6, z, c[0], 1.0, c[1]) === los) return [x, z];
  }
  throw new Error('no point found');
}
function placePolice(sim: Sim, x: number, z: number, kind: 'police' | 'policeScooter' = 'police', track = false) {
  const nl = sim.query.nearestLane(x, z, 60)!;
  const a = sim.traffic.spawnOnLane(nl.lane.id, nl.s, kind, true);
  a.x = x; a.z = z; a.px = x; a.pz = z; a.v = 0;
  if (track) sim.wanted.police.push(a);
  return a;
}

describe('crimes', () => {
  it('M1-WNT-001: every crime kind produces a crime event with a severity', async () => {
    const sim = quiet(await makeSim(3));
    const kinds: CrimeKind[] = ['hitPed', 'hitVehicle', 'steal', 'shove', 'arcadeRide', 'redLight', 'wrongWay', 'reckless'];
    const seen = new Map<string, number>();
    for (const k of kinds) { const c = sim.wanted.commit(k, 0, 0); expect(c).not.toBeNull(); }
    for (const e of sim.events) if (e.type === 'crime') seen.set(e.crime, e.severity);
    for (const k of kinds) expect(seen.get(k) ?? 0).toBeGreaterThan(0);
    console.log(`[wnt001] kinds=${[...seen.entries()].map(([k, v]) => `${k}:${v}`).join(',')}`);
  });

  it('M1-WNT-001: gameplay offences are detected (shove on foot, arcade riding, hijack)', async () => {
    const sim = quiet(await makeSim(20, 'arcade_xining'));
    const crimes: string[] = [];
    // shove: a pedestrian right in front of the player
    const pp = sim.player.pos, h = sim.player.heading;
    const ped = sim.peds.spawnNear(pp.x + Math.sin(h) * 0.9, pp.z + Math.cos(h) * 0.9)!;
    run(sim, 0.2, (e) => { if (e.type === 'crime') crimes.push(e.crime); }, { ...inp, action: true });
    expect(ped.state).toBe('fall');
    // arcade riding: put a scooter inside a 騎樓 arcade and ride along it
    const b = [...W.chunks.values()].flatMap((c) => c.buildings).find((bd) => bd.arcade.length && Math.hypot(bd.poly[0][0] - pp.x, bd.poly[0][1] - pp.z) < 300)!;
    const e0 = b.arcade[0], A = b.poly[e0], B = b.poly[(e0 + 1) % b.poly.length];
    const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
    const dx = (B[0] - A[0]) / len, dz = (B[1] - A[1]) / len;
    // inward normal (polygon has positive area: interior on the left of each edge in x/z)
    const nx = -dz, nz = dx;
    const inside = pointInPolygon(A[0] + dx * len / 2 + nx * 1.5, A[1] + dz * len / 2 + nz * 1.5, b.poly) ? 1 : -1;
    const sx = A[0] + dx * 1.5 + nx * 1.5 * inside, sz = A[1] + dz * 1.5 + nz * 1.5 * inside;
    const v = sim.spawnVehicle('scooter', sx, sz, Math.atan2(dx, dz));
    sim.player.mount(v);
    let onArcade = false;
    run(sim, 2.5, (e) => { if (e.type === 'crime') crimes.push(e.crime); }, { ...inp, throttle: 1 }, () => { onArcade ||= sim.offenses.onArcade; });
    expect(onArcade).toBe(true);
    expect(Math.abs(v.speed)).toBeLessThan(6.5); // arcades cap speed
    sim.player.dismount();
    // hijack: a stopped car next to the player
    const p2 = sim.player.pos;
    const nl = sim.query.nearestLane(p2.x, p2.z, 80, (l) => l.kind !== 'scooter')!;
    const car = sim.traffic.spawnOnLane(nl.lane.id, nl.s, 'car');
    car.v = 0;
    sim.player.teleport(car.x + Math.cos(car.h) * 2.0, 1, car.z - Math.sin(car.h) * 2.0);
    run(sim, 0.1);
    const stolen = sim.tryHijack(sim.player.pos.x, sim.player.pos.z);
    for (const e of sim.events) if (e.type === 'crime') crimes.push(e.crime);
    expect(stolen).not.toBeNull();
    expect(sim.player.mode).toBe('vehicle');
    expect(car.dead).toBe(true);
    console.log(`[wnt001b] crimes=${crimes.join(',')} arcadeSpeed=${v.speed.toFixed(1)}`);
    for (const k of ['shove', 'arcadeRide', 'steal']) expect(crimes).toContain(k);
  });
});

describe('traffic offences', () => {
  const straight = (pts: [number, number][]) => {
    const h0 = Math.atan2(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]);
    const n = pts.length; const h1 = Math.atan2(pts[n - 1][0] - pts[n - 2][0], pts[n - 1][1] - pts[n - 2][1]);
    let d = Math.abs(h1 - h0); if (d > Math.PI) d = 2 * Math.PI - d; return d < 0.08;
  };
  it('M1-WNT-001: riding through a red light and riding against a one-way street are offences', async () => {
    const sim = quiet(await makeSim(3));
    run(sim, 0.5);
    const net = W.roads; const o = { x: 0, z: 0, h: 0 };
    // red light
    let found = false; const crimes: string[] = [];
    for (const lane of net.lanes) {
      const node = net.nodes[lane.to];
      if (node.signal < 0 || !lane.out.length || !straight(lane.pts)) continue;
      const stop = sim.traffic.stopLine(lane.id);
      if (stop < 30) continue;
      const g = net.connections[lane.out[0]].group;
      if (sim.signals.get(node.signal, g) !== RED || sim.signals.remaining(node.signal, g) < 7) continue;
      sim.traffic.paths.lane[lane.id].sample(stop - 20, o);
      const v = sim.spawnVehicle('scooter', o.x, o.z, o.h);
      sim.player.mount(v);
      run(sim, 4, (e) => { if (e.type === 'crime') crimes.push(e.crime); }, { ...inp, throttle: 1 });
      sim.player.dismount(); sim.removeVehicle(v.id);
      found = true; break;
    }
    expect(found).toBe(true);
    // wrong way on a one-way street
    const seg = net.segments.find((sg) => sg.oneway && !sg.pedOnly && sg.len > 70 && sg.lanesB === 0 && straight(sg.pts) && sg.cls !== 'trunk')!;
    const lane = net.lanes.find((l) => l.seg === seg.id)!;
    sim.traffic.paths.lane[lane.id].sample(lane.len - 8, o);
    const v2 = sim.spawnVehicle('scooter', o.x, o.z, o.h + Math.PI);
    sim.player.mount(v2);
    run(sim, 5, (e) => { if (e.type === 'crime') crimes.push(e.crime); }, { ...inp, throttle: 0.6 });
    console.log(`[wnt001c] crimes=${crimes.join(',')} seg=${seg.name || seg.id}`);
    expect(crimes).toContain('redLight');
    expect(crimes).toContain('wrongWay');
  });
});

describe('witnesses', () => {
  it('M1-WNT-002: only pedestrians within 35 m with line of sight become witnesses', async () => {
    const sim = quiet(await makeSim(3));
    const C = quietSpot(W);
    const pOpen = pointAround(sim, C, 10, 30, true), pBlocked = pointAround(sim, C, 10, 30, false), pFar = pointAround(sim, C, 38, 60, true);
    const open = sim.peds.spawnNear(...pOpen)!, blocked = sim.peds.spawnNear(...pBlocked)!, far = sim.peds.spawnNear(...pFar)!;
    const crime = sim.wanted.commit('hitVehicle', C[0], C[1])!;
    console.log(`[wnt002] witnesses=${crime.witnesses.length} open=${crime.witnesses.includes(open.id)} blocked=${crime.witnesses.includes(blocked.id)} far=${crime.witnesses.includes(far.id)}`);
    expect(crime.witnesses).toContain(open.id);
    expect(crime.witnesses).not.toContain(blocked.id);
    expect(crime.witnesses).not.toContain(far.id);
  });

  it('M1-WNT-003: witnesses report after 4–10 s; heat only rises on report', async () => {
    const sim = quiet(await makeSim(3));
    const C = quietSpot(W);
    sim.player.teleport(C[0] + 200, 1, C[1]); // far from the witness so they are not scared off
    const pw = pointAround(sim, C, 12, 25, true);
    sim.peds.spawnNear(...pw);
    sim.wanted.commit('hitVehicle', C[0], C[1]);
    let reportT = -1; const heatBefore = 0;
    const t0 = sim.tick / 60;
    run(sim, 12, (e, t) => { if (e.type === 'report' && reportT < 0) { reportT = t - t0; } });
    console.log(`[wnt003] reportAt=${reportT.toFixed(2)}s heat=${sim.wanted.heat.toFixed(1)}`);
    expect(reportT).toBeGreaterThanOrEqual(4);
    expect(reportT).toBeLessThanOrEqual(10.05);
    expect(sim.wanted.heat).toBeGreaterThan(heatBefore);
  });

  it('M1-WNT-003: a witness who leaves (>60 m) or is scared off before calling does not report', async () => {
    const sim = quiet(await makeSim(3));
    const C = quietSpot(W);
    sim.player.teleport(C[0] + 200, 1, C[1]);
    const w1 = sim.peds.spawnNear(...pointAround(sim, C, 12, 25, true))!;
    sim.wanted.commit('hitVehicle', C[0], C[1]);
    sim.peds.displace(w1, 70, 0); // walked away
    run(sim, 12);
    expect(sim.wanted.heat).toBe(0);
    // scared off: the player walks right up to the witness
    const w2p = pointAround(sim, C, 12, 25, true);
    const w2 = sim.peds.spawnNear(...w2p)!;
    sim.wanted.commit('hitPed', C[0], C[1]);
    sim.player.teleport(w2.x + 2, 1, w2.z);
    let scared = false;
    run(sim, 12, (e) => { if (e.type === 'subtitle' && e.key.startsWith('bark.scared')) scared = true; });
    console.log(`[wnt003b] heat=${sim.wanted.heat} scared=${scared}`);
    expect(scared).toBe(true);
    expect(sim.wanted.heat).toBe(0);
  });

  it('M1-WNT-004: CCTV reports crimes in view after 2 s', async () => {
    const sim = quiet(await makeSim(3));
    const cams = cctvOf(W);
    expect(cams.length).toBeGreaterThan(10);
    expect(sim.wanted.cameras.length).toBe(cams.length);
    let C: [number, number] | null = null;
    for (const cam of cams) {
      for (let k = 0; k < 24 && !C; k++) {
        const a = k * 0.26, x = cam.x + Math.sin(a) * 14, z = cam.z + Math.cos(a) * 14;
        if (!inBuilding(sim, x, z) && sim.phys.lineOfSight(cam.x, 6, cam.z, x, 1.2, z)) C = [x, z];
      }
      if (C) break;
    }
    expect(C).not.toBeNull();
    sim.player.teleport(C![0] + 150, 1, C![1]);
    sim.wanted.commit('redLight', C![0], C![1]);
    let by = ''; let at = -1; const t0 = sim.tick / 60;
    run(sim, 3, (e, t) => { if (e.type === 'report' && at < 0) { at = t - t0; by = e.by; } });
    console.log(`[wnt004] cams=${cams.length} report by=${by} at=${at.toFixed(2)}s heat=${sim.wanted.heat.toFixed(1)}`);
    expect(by).toBe('cctv');
    expect(at).toBeGreaterThanOrEqual(1.95);
    expect(at).toBeLessThan(2.2);
  });

  it('M1-WNT-005: a crime nobody sees adds no heat', async () => {
    const sim = quiet(await makeSim(3));
    const C = quietSpot(W);
    sim.player.teleport(C[0], 1, C[1]);
    sim.wanted.commit('hitVehicle', C[0], C[1]);
    run(sim, 15);
    console.log(`[wnt005] heat=${sim.wanted.heat} unwitnessed=${sim.wanted.stats.unwitnessed}`);
    expect(sim.wanted.heat).toBe(0);
    expect(sim.wanted.level).toBe(0);
    expect(sim.wanted.stats.unwitnessed).toBe(1);
  });

  it('M1-WNT-013: a police officer who sees a crime raises heat immediately', async () => {
    const sim = quiet(await makeSim(3));
    const C = quietSpot(W);
    const pp = pointAround(sim, C, 12, 25, true);
    placePolice(sim, pp[0], pp[1]);
    sim.wanted.commit('hitVehicle', C[0], C[1]);
    const rep = sim.events.find((e) => e.type === 'report');
    console.log(`[wnt013] report=${rep ? (rep as { by: string }).by : 'none'} heat=${sim.wanted.heat}`);
    expect(rep && (rep as { by: string }).by).toBe('police');
    expect(sim.wanted.heat).toBeGreaterThan(0);
  });

  it('M1-PED-011 / M1-WNT-003: in a crowded Ximending evening, a crime gets filmed and reported within 10 s', async () => {
    const sim = await makeSim(20, 'ximending', 5);
    sim.peds.prewarm();
    run(sim, 1);
    const pp = sim.player.pos;
    const crime = sim.wanted.commit('hitPed', pp.x, pp.z)!;
    const filming = sim.peds.peds.filter((p) => p.state === 'film');
    const startT = new Map(filming.map((p) => [p.id, 0]));
    const durations: number[] = [];
    let reportAt = -1; const t0 = sim.tick / 60;
    let elapsed = 0;
    run(sim, 18, (e, t) => { if (e.type === 'report' && reportAt < 0) reportAt = t - t0; }, inp, () => {
      elapsed += 1 / 60;
      for (const [id] of startT) {
        const p = sim.peds.peds.find((q) => q.id === id);
        if (!p) { startT.delete(id); continue; }
        if (p.state !== 'film') { durations.push(elapsed); startT.delete(id); }
      }
    });
    console.log(`[ped011] witnesses=${crime.witnesses.length} filming=${filming.length} durations=${durations.map((d) => d.toFixed(1)).join(',')} reportAt=${reportAt.toFixed(1)} level=${sim.wanted.level}`);
    expect(crime.witnesses.length).toBeGreaterThan(3);
    expect(filming.length).toBeGreaterThan(0);
    for (const d of durations) { expect(d).toBeGreaterThanOrEqual(4.9); expect(d).toBeLessThanOrEqual(15.1); }
    expect(reportAt).toBeGreaterThan(0);
    expect(reportAt).toBeLessThanOrEqual(10.05);
    expect(sim.wanted.level).toBeGreaterThanOrEqual(1);
  });
});

describe('levels and police', () => {
  it('M1-WNT-006: heat thresholds map to levels 1–3 with wantedLevel events', async () => {
    const sim = quiet(await makeSim(3));
    sim.wanted.arrestsEnabled = false;
    const C = quietSpot(W);
    sim.player.teleport(C[0], 1, C[1]);
    const pp = pointAround(sim, C, 10, 20, true);
    placePolice(sim, pp[0], pp[1]);
    const levels: number[] = [];
    for (let i = 0; i < 4; i++) {
      sim.wanted.commit('hitPed', C[0], C[1]);
      for (const e of sim.events) if (e.type === 'wantedLevel') levels.push(e.level);
      run(sim, 0.7, (e) => { if (e.type === 'wantedLevel') levels.push(e.level); });
    }
    console.log(`[wnt006] levels=${levels.join('>')} heat=${sim.wanted.heat.toFixed(0)}`);
    expect(levels.slice(0, 3)).toEqual([1, 2, 3]);
  });

  it('M1-WNT-007: heat decays after 15 s out of sight and reaches 0; it does not decay in police view', async () => {
    const sim = quiet(await makeSim(3));
    sim.wanted.arrestsEnabled = false;
    const C = quietSpot(W);
    sim.player.teleport(C[0], 1, C[1]);
    sim.wanted.setLevel(2);
    // hide far from the last-seen point
    const hide = pointAround(sim, C, 280, 320, false);
    sim.player.teleport(hide[0], 1, hide[1]);
    const h0 = sim.wanted.heat;
    let evaded = false; let rose = false; let prev = h0;
    run(sim, 14, () => {});
    const h14 = sim.wanted.heat;
    run(sim, 40, (e) => { if (e.type === 'toast' && e.key === 'toast.evaded') evaded = true; }, inp, () => { if (sim.wanted.heat > prev + 1e-9) rose = true; prev = sim.wanted.heat; });
    console.log(`[wnt007] h0=${h0} h14=${h14.toFixed(1)} end=${sim.wanted.heat.toFixed(1)} evaded=${evaded}`);
    expect(h14).toBe(h0);
    expect(rose).toBe(false);
    expect(sim.wanted.heat).toBe(0);
    expect(evaded).toBe(true);
    // in view of a police officer: no decay
    const sim2 = quiet(await makeSim(3));
    sim2.wanted.arrestsEnabled = false;
    sim2.player.teleport(C[0], 1, C[1]);
    sim2.wanted.setLevel(2);
    const cop = placePolice(sim2, ...pointAround(sim2, C, 15, 25, true), 'police', true);
    const hold: [number, number] = [cop.x, cop.z];
    const s0 = sim2.wanted.heat;
    run(sim2, 30, undefined, inp, () => { cop.x = hold[0]; cop.z = hold[1]; });
    console.log(`[wnt007b] inView heat ${s0} -> ${sim2.wanted.heat.toFixed(1)}`);
    expect(sim2.wanted.heat).toBeGreaterThanOrEqual(s0);
  });

  it('M1-WNT-008: dispatch scales 1 / 3 / 5 units with level; level 3 comes from several sides', async () => {
    const sim = quiet(await makeSim(3));
    sim.wanted.arrestsEnabled = false;
    const counts: number[] = [];
    for (const lv of [1, 2, 3] as const) {
      sim.wanted.setLevel(lv);
      let maxN = 0;
      run(sim, 40, undefined, inp, () => { if (sim.tick % 60 === 0) sim.wanted.setLevel(lv); maxN = Math.max(maxN, sim.wanted.police.length); });
      counts.push(maxN);
    }
    const pp = sim.player.pos;
    const bearings = sim.wanted.police.map((a) => Math.atan2(a.x - pp.x, a.z - pp.z));
    let spread = 0;
    for (const a of bearings) for (const b of bearings) { let d = Math.abs(a - b); if (d > Math.PI) d = 2 * Math.PI - d; spread = Math.max(spread, d); }
    console.log(`[wnt008] units=${counts.join('/')} spreadDeg=${(spread * 57.3).toFixed(0)}`);
    expect(counts).toEqual([1, 3, 5]);
    expect(spread).toBeGreaterThan(Math.PI / 2);
  });

  it('M1-WNT-009: police close in on a stationary player within 60 s; scooters can use alleys', async () => {
    const sim = await makeSim(14, 'kunming', 7);
    sim.traffic.prewarm();
    quiet(sim, false);
    sim.traffic.densityScale = 1; sim.traffic.prewarm();
    sim.wanted.arrestsEnabled = false;
    sim.wanted.setLevel(1);
    let d0 = -1, dMin = Infinity;
    run(sim, 60, undefined, inp, () => {
      if (sim.tick % 60 === 0) sim.wanted.setLevel(1);
      const a = sim.wanted.police[0]; if (!a) return;
      const pp = sim.player.pos; const d = Math.hypot(a.x - pp.x, a.z - pp.z);
      if (d0 < 0) d0 = d; dMin = Math.min(dMin, d);
    });
    console.log(`[wnt009] d0=${d0.toFixed(0)} dMin=${dMin.toFixed(1)} kind=${sim.wanted.police[0]?.kind}`);
    expect(d0).toBeGreaterThan(100);
    expect(dMin).toBeLessThan(15);
    // alleys: a scooter route between the ends of a narrow alley is the alley itself; the car route is longer
    const net = W.roads;
    const alley = net.segments.find((s) => s.cls === 'alley' && s.width < 4.5 && s.len > 40 && net.nodes[s.a].degree > 1 && net.nodes[s.b].degree > 1)!;
    const A = net.nodes[alley.a], B = net.nodes[alley.b];
    const len = (pts: [number, number][]) => pts.reduce((acc, p, i) => i ? acc + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0, 0);
    const rs = sim.wanted.router.route(A.x, A.z, B.x, B.z, true), rc = sim.wanted.router.route(A.x, A.z, B.x, B.z, false);
    console.log(`[wnt009b] alley ${alley.len.toFixed(0)} m: scooter ${len(rs).toFixed(0)} m, car ${len(rc).toFixed(0)} m`);
    expect(len(rs)).toBeLessThan(alley.len + 5);
    expect(len(rc)).toBeGreaterThan(len(rs));
  });

  it('M1-WNT-010: stopping next to police for 3 s at level ≥1 is an arrest: fine and respawn at the station', async () => {
    const sim = quiet(await makeSim(3));
    const C = quietSpot(W);
    sim.player.teleport(C[0], 1, C[1]);
    run(sim, 0.5);
    sim.wanted.setLevel(1);
    const pp = sim.player.pos;
    placePolice(sim, pp.x + 3, pp.z, 'police', true);
    const money0 = sim.player.chars[sim.player.active].money;
    let arrestAt = -1; const t0 = sim.tick / 60;
    run(sim, 5, (e, t) => { if (e.type === 'arrest' && arrestAt < 0) arrestAt = t - t0; });
    const st = W.manifest.places.find((p) => p.id === 'police')!;
    const p2 = sim.player.pos;
    const money1 = sim.player.chars[sim.player.active].money;
    console.log(`[wnt010] arrestAt=${arrestAt.toFixed(2)}s money ${money0}->${money1} distToStation=${Math.hypot(p2.x - st.x, p2.z - st.z).toFixed(1)}`);
    expect(arrestAt).toBeGreaterThanOrEqual(2.9);
    expect(arrestAt).toBeLessThan(4);
    expect(money1).toBeLessThan(money0);
    expect(Math.hypot(p2.x - st.x, p2.z - st.z)).toBeLessThan(8);
    expect(sim.wanted.level).toBe(0);
  });

  it('M1-WNT-011: police remember vehicle/character; switching decays heat 2× faster; repeat offenders get faster response', async () => {
    const decay = async (switchChar: boolean) => {
      const sim = quiet(await makeSim(3));
      sim.wanted.arrestsEnabled = false;
      const C = quietSpot(W);
      sim.player.teleport(C[0], 1, C[1]);
      sim.wanted.setLevel(3);
      if (switchChar) sim.switchCharacter();
      const hide = pointAround(sim, C, 280, 320, false);
      sim.player.teleport(hide[0], 1, hide[1]);
      run(sim, 16);
      const h = sim.wanted.heat; run(sim, 8);
      return h - sim.wanted.heat;
    };
    const same = await decay(false), switched = await decay(true);
    const respond = async (offenses: number) => {
      const sim = quiet(await makeSim(3));
      sim.wanted.memory.offenses = offenses;
      sim.wanted.setLevel(1);
      let at = -1; const t0 = sim.tick / 60;
      run(sim, 10, (e, t) => { if (e.type === 'policeSpawn' && at < 0) at = t - t0; });
      return at;
    };
    const first = await respond(0), repeat = await respond(3);
    console.log(`[wnt011] decay8s same=${same.toFixed(1)} switched=${switched.toFixed(1)} response first=${first.toFixed(2)}s repeat=${repeat.toFixed(2)}s`);
    expect(switched).toBeGreaterThan(same * 1.8);
    expect(repeat).toBeGreaterThan(0);
    expect(repeat).toBeLessThan(first - 1.5);
  });

  it('M1-WNT-012: in heavy rain police drive slower and no police scooters are sent', async () => {
    const sample = async (weather: 'clear' | 'storm') => {
      const sim = quiet(await makeSim(3, 'zhonghua', 11, weather));
      sim.wanted.arrestsEnabled = false;
      const kinds = new Set<string>(); let vmax = 0;
      sim.wanted.setLevel(3);
      run(sim, 45, (e) => { if (e.type === 'policeSpawn') kinds.add(e.kind); }, inp, () => {
        if (sim.tick % 60 === 0) sim.wanted.setLevel(3);
        for (const a of sim.wanted.police) vmax = Math.max(vmax, a.v);
      });
      return { kinds: [...kinds], vmax, rain: sim.clock.weather.rain };
    };
    const dry = await sample('clear'), wet = await sample('storm');
    console.log(`[wnt012] dry vmax=${dry.vmax.toFixed(1)} kinds=${dry.kinds} | storm rain=${wet.rain.toFixed(2)} vmax=${wet.vmax.toFixed(1)} kinds=${wet.kinds}`);
    expect(wet.rain).toBeGreaterThan(0.5);
    expect(wet.kinds).not.toContain('policeScooter');
    expect(wet.vmax).toBeLessThan(dry.vmax * 0.9);
  });
});

describe('pedestrian reactions and temples', () => {
  it('M1-PED-010: a fast scooter knocks a pedestrian down (no injury); they get up after 2–5 s and complain', async () => {
    const sim = quiet(await makeSim(14, 'zhonghua'), false);
    const pp = sim.player.pos;
    const nl = sim.query.nearestLane(pp.x, pp.z, 80)!;
    const lane = nl.lane; const a = lane.pts[0], b = lane.pts[lane.pts.length - 1];
    const h = Math.atan2(b[0] - a[0], b[1] - a[1]);
    const sx = a[0] + Math.sin(h) * 2, sz = a[1] + Math.cos(h) * 2;
    const v = sim.spawnVehicle('scooter', sx, sz, h);
    sim.player.mount(v);
    // a bystander a little to the side of the path, who should jump out of the way as the scooter bears down
    const by = sim.peds.spawnNear(sx + Math.sin(h) * 22 + Math.cos(h) * 1.2, sz + Math.cos(h) * 22 - Math.sin(h) * 1.2)!;
    sim.peds.displace(by, sx + Math.sin(h) * 22 + Math.cos(h) * 1.2 - by.x, sz + Math.cos(h) * 22 - Math.sin(h) * 1.2 - by.z);
    let byReact = '';
    const ped = sim.peds.spawnNear(sx + Math.sin(h) * 32, sz + Math.cos(h) * 32)!;
    // keep the pedestrian standing in the scooter's path
    const pedPos: [number, number] = [sx + Math.sin(h) * 32, sz + Math.cos(h) * 32];
    sim.peds.displace(ped, pedPos[0] - ped.x, pedPos[1] - ped.z);
    let hitT = -1, upT = -1; let complained = false;
    run(sim, 12, (e, t) => {
      if (e.type === 'pedHit' && hitT < 0) hitT = t;
      if (e.type === 'subtitle' && e.key.startsWith('bark.hit')) complained = true;
    }, { ...inp, throttle: 1 }, () => {
      if (hitT < 0 && ped.state !== 'fall') { ped.state = 'idle'; ped.timer = 5; }
      if (!byReact && (by.state === 'flee' || by.state === 'shout' || by.state === 'fall')) byReact = by.state;
      if (!byReact && by.state !== 'flee') { by.state = 'idle'; by.timer = 5; }
      if (hitT >= 0 && upT < 0 && ped.state !== 'fall') upT = sim.tick / 60;
    });
    console.log(`[ped010] hitAt=${hitT.toFixed(2)} fallDur=${(upT - hitT).toFixed(2)} complained=${complained} bystander=${byReact}`);
    expect(['flee', 'shout']).toContain(byReact);
    expect(hitT).toBeGreaterThan(0);
    expect(upT - hitT).toBeGreaterThanOrEqual(2);
    expect(upT - hitT).toBeLessThanOrEqual(5);
    expect(complained).toBe(true);
  });

  it('M1-WNT-017: no knock-downs inside temple zones — shoves are blocked with a hint', async () => {
    const sim = quiet(await makeSim(19, 'longfu'));
    const lf = W.manifest.places.find((p) => p.id === 'longfu')!;
    const tz = W.zones.filter((z) => z.kind === 'temple').sort((a, b) => Math.hypot(a.poly[0][0] - lf.x, a.poly[0][1] - lf.z) - Math.hypot(b.poly[0][0] - lf.x, b.poly[0][1] - lf.z))[0];
    // a walkable point inside the temple zone
    let P: [number, number] | null = null;
    const cx = tz.poly.reduce((s, p) => s + p[0], 0) / tz.poly.length, cz = tz.poly.reduce((s, p) => s + p[1], 0) / tz.poly.length;
    for (let k = 0; k < 400 && !P; k++) {
      const a = k * 2.4, r = (k % 20) * 1.5, x = cx + Math.sin(a) * r, z = cz + Math.cos(a) * r;
      if (pointInPolygon(x, z, tz.poly) && !inBuilding(sim, x, z) && sim.query.inZone(x, z, 'temple')) P = [x, z];
    }
    expect(P).not.toBeNull();
    sim.player.teleport(P![0], 1, P![1], 0);
    run(sim, 0.5);
    const pp = sim.player.pos, h = sim.player.heading;
    const ped = sim.peds.spawnNear(pp.x + Math.sin(h) * 0.9, pp.z + Math.cos(h) * 0.9)!;
    sim.peds.displace(ped, pp.x + Math.sin(h) * 0.9 - ped.x, pp.z + Math.cos(h) * 0.9 - ped.z);
    let hint = false;
    run(sim, 0.3, (e) => { if (e.type === 'toast' && e.key === 'hint.templeRespect') hint = true; }, { ...inp, action: true });
    console.log(`[wnt017] pedState=${ped.state} hint=${hint} inTemple=${sim.query.inZone(ped.x, ped.z, 'temple')}`);
    expect(ped.state).not.toBe('fall');
    expect(hint).toBe(true);
    expect(sim.wanted.crimes.length).toBe(0);
  });

  it('M1-WNT-018: a knock-out sends the player to the clinic with a bill (no death screen)', async () => {
    const sim = quiet(await makeSim(14, 'zhonghua'));
    const money0 = sim.player.chars[sim.player.active].money;
    sim.wanted.setLevel(1);
    let hospital = false;
    for (let i = 0; i < 6; i++) sim.hurt(1);
    run(sim, 0.2, (e) => { if (e.type === 'hospital') hospital = true; });
    const cl = W.manifest.places.find((p) => p.id === 'clinic')!;
    const p = sim.player.pos;
    console.log(`[wnt018] hospital=${hospital} money ${money0}->${sim.player.chars[sim.player.active].money} dist=${Math.hypot(p.x - cl.x, p.z - cl.z).toFixed(1)} health=${sim.player.health}`);
    expect(hospital).toBe(true);
    expect(Math.hypot(p.x - cl.x, p.z - cl.z)).toBeLessThan(8);
    expect(sim.player.chars[sim.player.active].money).toBeLessThan(money0);
    expect(sim.player.health).toBe(1);
    expect(sim.wanted.level).toBe(0);
  });
});
