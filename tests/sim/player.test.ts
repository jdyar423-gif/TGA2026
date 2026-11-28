// Player on foot / in vehicles and their interactions with the city (M1-PLY-*, VEH-013/014/016/020, PHN-003,
// TRF-012..015, WNT-015, WNT-017). Real world data, fixed seeds, Node.
import { describe, it, expect, beforeAll } from 'vitest';
import { join, resolve } from 'node:path';
import RAPIER from '@dimforge/rapier3d-compat';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import type { WorldData } from '../../src/sim/world/types';
import { Sim } from '../../src/sim/Sim';
import { neutralInput, type InputFrame } from '../../src/sim/input';
import type { SimEvent } from '../../src/sim/events';
import { IG_STATIC } from '../../src/sim/physics/Physics';
import { Gps } from '../../src/sim/nav/Gps';
import { MissionBot } from '../../src/debug/bot';
import { pointInPolygon } from '../../src/core/geom';

const ROOT = resolve(import.meta.dirname, '../..');
let W: WorldData;
beforeAll(async () => { W = await loadWorld(nodeLoader(join(ROOT, 'public'))); }, 120000);
const inp = neutralInput();

async function makeSim(hours: number, spawn: string, seed = 17): Promise<Sim> {
  const sim = await Sim.create({ seed, world: W, startTime: hours, weather: 'clear', spawn });
  sim.clock.weatherLocked = true;
  return sim;
}
function quiet(sim: Sim): Sim {
  sim.peds.maxPeds = 0; sim.peds.peds.length = 0; sim.traffic.densityScale = 0;
  for (const a of [...sim.traffic.agents]) sim.traffic.despawn(a);
  return sim;
}
function run(sim: Sim, secs: number, input: InputFrame | (() => InputFrame) = inp, onEvent?: (e: SimEvent) => void): void {
  for (let i = 0; i < Math.round(secs * 60); i++) { sim.step(typeof input === 'function' ? input() : input); if (onEvent) for (const e of sim.events) onEvent(e); }
}
/** A straight drivable lane sample: position + heading (+ the lane). */
function laneSpot(sim: Sim, x: number, z: number, minLen = 60) {
  const nl = sim.query.nearestLane(x, z, 200, (l) => l.len > minLen && !W.roads.segments[l.seg].pedOnly && W.roads.segments[l.seg].cls !== 'service' && W.roads.segments[l.seg].cls !== 'alley')!;
  const o = { x: 0, z: 0, h: 0 }; sim.traffic.paths.lane[nl.lane.id].sample(Math.min(nl.lane.len - 30, Math.max(10, nl.s)), o);
  return { ...o, lane: nl.lane };
}
function addBox(sim: Sim, x: number, z: number, hx: number, hy: number, hz: number, h = 0): void {
  sim.phys.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, hy, z).setRotation({ x: 0, y: Math.sin(h / 2), z: 0, w: Math.cos(h / 2) }).setCollisionGroups(IG_STATIC));
}

describe('on foot', () => {
  it('M1-PLY-001: steps up a 0.2 m kerb and stops at walls', async () => {
    const sim = quiet(await makeSim(3, 'zhonghua'));
    const s = laneSpot(sim, sim.player.pos.x, sim.player.pos.z);
    sim.player.teleport(s.x, 1, s.z, s.h); run(sim, 0.5);
    const fx = Math.sin(s.h), fz = Math.cos(s.h);
    addBox(sim, s.x + fx * 3.5, s.z + fz * 3.5, 1.5, 0.1, 1.5, s.h);
    const y0 = sim.player.pos.y;
    run(sim, 2.5, { ...inp, moveY: 0.6, lookYaw: s.h });
    const dy = sim.player.pos.y - y0;
    // wall: walk at the nearest building for 6 s
    const b = sim.query.buildingsNear(s.x, s.z, 80)[0];
    const c = b.poly.reduce((a, p) => [a[0] + p[0] / b.poly.length, a[1] + p[1] / b.poly.length], [0, 0]);
    let inside = 0;
    run(sim, 6, () => { const pp = sim.player.pos; return { ...inp, moveY: 1, sprint: true, lookYaw: Math.atan2(c[0] - pp.x, c[1] - pp.z) }; }, () => { const pp = sim.player.pos; if (pointInPolygon(pp.x, pp.z, b.poly) && !b.arcade.length) inside++; });
    console.log(`[ply001] kerb 0.2 m: dy=${dy.toFixed(2)} m; wall: ticks inside building=${inside}`);
    expect(dy).toBeGreaterThan(0.15);
    expect(inside).toBe(0);
  });

  it('M1-PLY-002: 10 game minutes of random walking and riding never sink below the ground', async () => {
    const sim = await makeSim(21, 'ximending');
    sim.peds.prewarm(); sim.traffic.prewarm();
    let worst = 0; let yaw = 0;
    const check = () => {
      const p = sim.player;
      if (p.mode === 'foot') { const pp = p.pos; const g = sim.phys.groundY(pp.x, pp.z, pp.y + 0.5); worst = Math.min(worst, pp.y - 0.85 - g); }
      else if (p.vehicle) { const q = p.vehicle.position(); const g = sim.phys.groundY(q.x, q.z, q.y + 0.5); worst = Math.min(worst, q.y - g); }
    };
    // timeScale 60: 1 real second = 1 game minute. 150 s on foot + 150 s riding = 300 game minutes (≥ 10 required);
    // random input changes every 0.5 s
    for (let i = 0; i < 300; i++) {
      yaw += sim.rng.range(-0.8, 0.8);
      const fr = { ...inp, moveY: 1, sprint: (i & 3) === 0, lookYaw: yaw, jump: (i % 7) === 0 };
      for (let k = 0; k < 30; k++) { sim.step(fr); check(); }
    }
    const footTicks = sim.tick;
    const v = sim.spawnVehicle('scooter', sim.player.pos.x, sim.player.pos.z, sim.player.heading); sim.player.mount(v);
    for (let i = 0; i < 300; i++) { const fr = { ...inp, throttle: 0.8, steer: sim.rng.range(-0.6, 0.6) }; for (let k = 0; k < 30; k++) { sim.step(fr); check(); } }
    const minutes = (sim.tick / 60) * (sim.clock.state.timeScale / 60);
    console.log(`[ply002] ${(footTicks / 60).toFixed(0)} s on foot + ${((sim.tick - footTicks) / 60).toFixed(0)} s riding = ${minutes.toFixed(0)} game minutes: worst height above ground = ${worst.toFixed(3)} m`);
    expect(minutes).toBeGreaterThanOrEqual(10);
    expect(worst).toBeGreaterThan(-0.1);
  }, 400000);

  it('M1-PLY-003: switching leads keeps positions and money separate, with a subtitle', async () => {
    const sim = quiet(await makeSim(21, 'ximending'));
    const k0 = { ...sim.player.pos }, mk = sim.player.chars.kai.money, my = sim.player.chars.yun.money;
    const ev: SimEvent[] = [];
    run(sim, 1, { ...inp, moveY: 1, lookYaw: 0 });
    run(sim, 0.1, { ...inp, switchChar: true }, (e) => ev.push(e));
    const y1 = { ...sim.player.pos };
    run(sim, 0.1, { ...inp, switchChar: false });
    run(sim, 0.1, { ...inp, switchChar: true }, (e) => ev.push(e));
    const k1 = { ...sim.player.pos };
    console.log(`[ply003] kai ${k0.x.toFixed(1)},${k0.z.toFixed(1)} → walked → yun at ${y1.x.toFixed(1)},${y1.z.toFixed(1)} → back to kai at ${k1.x.toFixed(1)},${k1.z.toFixed(1)}; money kai ${mk} yun ${my}; events=${ev.filter((e) => e.type === 'characterSwitch' || e.type === 'subtitle').map((e) => e.type).join(',')}`);
    expect(sim.player.active).toBe('kai');
    expect(Math.hypot(y1.x - k1.x, y1.z - k1.z)).toBeGreaterThan(1);
    expect(sim.player.chars.kai.money).toBe(mk); expect(sim.player.chars.yun.money).toBe(my);
    expect(ev.filter((e) => e.type === 'characterSwitch').length).toBe(2);
    expect(ev.some((e) => e.type === 'subtitle' && (e as { key: string }).key.startsWith('switch.'))).toBe(true);
  });

  it('M1-PLY-004 / PLY-006: sprint ≥ 1.6× walk, stamina drains and recovers; jump onto a 0.5 m box', async () => {
    const sim = quiet(await makeSim(3, 'zhonghua'));
    const s = laneSpot(sim, sim.player.pos.x, sim.player.pos.z, 120);
    sim.player.teleport(s.x, 1, s.z, s.h); run(sim, 0.5);
    run(sim, 2, { ...inp, moveY: 0.5, lookYaw: s.h }); const walk = sim.player.speed;
    run(sim, 2, { ...inp, moveY: 1, sprint: true, lookYaw: s.h }); const sprint = sim.player.speed;
    run(sim, 8, { ...inp, moveY: 1, sprint: true, lookYaw: s.h }); const drained = sim.player.stamina;
    run(sim, 8, inp); const recovered = sim.player.stamina;
    // jump onto a 0.5 m box 1.6 m ahead
    sim.player.teleport(s.x, 1, s.z, s.h); run(sim, 0.5);
    const fx = Math.sin(s.h), fz = Math.cos(s.h);
    addBox(sim, s.x + fx * 2.2, s.z + fz * 2.2, 1.0, 0.25, 1.0, s.h);
    run(sim, 0.2, { ...inp, moveY: 1, lookYaw: s.h });
    run(sim, 0.1, { ...inp, moveY: 1, jump: true, lookYaw: s.h });
    run(sim, 1.2, { ...inp, moveY: 0.6, lookYaw: s.h });
    const feet = sim.player.pos.y - 0.85;
    console.log(`[ply004] walk=${walk.toFixed(2)} sprint=${sprint.toFixed(2)} (×${(sprint / walk).toFixed(2)}) stamina drained=${drained.toFixed(2)} recovered=${recovered.toFixed(2)} | [ply006] feet on box at y=${feet.toFixed(2)}`);
    expect(sprint).toBeGreaterThanOrEqual(walk * 1.6);
    expect(drained).toBeLessThan(0.3);
    expect(recovered).toBeGreaterThan(drained + 0.3);
    expect(feet).toBeGreaterThan(0.4);
  });

  it('M1-PLY-007: buying a drink at a convenience store costs money, restores stamina and rings the door chime', async () => {
    const sim = quiet(await makeSim(1, 'store'));
    const pois = [...W.chunks.values()].flatMap((c) => c.pois).filter((p) => p.kind === 'convenience');
    const pos = sim.player.pos;
    const poi = pois.sort((a, b) => Math.hypot(a.x - pos.x, a.z - pos.z) - Math.hypot(b.x - pos.x, b.z - pos.z))[0];
    sim.player.teleport(poi.x + Math.sin(poi.heading) * 2.5, 1, poi.z + Math.cos(poi.heading) * 2.5); run(sim, 0.3);
    sim.player.stamina = 0.1;
    const m0 = sim.player.chars[sim.player.active].money;
    let chime = false;
    run(sim, 0.1, { ...inp, interact: true }, (e) => { if (e.type === 'sfx' && e.name === 'store_chime') chime = true; });
    console.log(`[ply007] ${poi.nameZh}: money ${m0}→${sim.player.chars[sim.player.active].money} stamina→${sim.player.stamina.toFixed(2)} chime=${chime}`);
    expect(sim.player.chars[sim.player.active].money).toBe(m0 - 25);
    expect(sim.player.stamina).toBeGreaterThan(0.95);
    expect(chime).toBe(true);
  });
});

describe('vehicles in the city', () => {
  it('M1-VEH-013: a scooter (≤ 0.8 m wide) threads a 1.2 m gap between two rows of waiting cars', async () => {
    const sim = quiet(await makeSim(3, 'zhonghua'));
    const s = laneSpot(sim, sim.player.pos.x, sim.player.pos.z, 120);
    const fx = Math.sin(s.h), fz = Math.cos(s.h), rx = Math.cos(s.h), rz = -Math.sin(s.h);
    const sep = (1.2 + 2 * 0.86) / 2;
    for (let i = 0; i < 3; i++) for (const side of [-1, 1]) sim.spawnVehicle('car', s.x + fx * (14 + i * 6) + rx * sep * side, s.z + fz * (14 + i * 6) + rz * sep * side, s.h);
    run(sim, 1);
    const v = sim.spawnVehicle('scooter', s.x, s.z, s.h); sim.player.mount(v);
    let crashes = 0;
    run(sim, 6, () => { const q = v.position(); const lat = (q.x - s.x) * rx + (q.z - s.z) * rz; return { ...inp, throttle: 0.55, steer: Math.max(-1, Math.min(1, lat * 0.8)) }; }, (e) => { if (e.type === 'crash' && e.vehicleId === v.id) crashes++; });
    const q = v.position(); const along = (q.x - s.x) * fx + (q.z - s.z) * fz;
    console.log(`[veh013] scooter width=${(v.def.half[0] * 2).toFixed(2)} m; travelled ${along.toFixed(1)} m past 3 car pairs (end at 32 m); crashes=${crashes}`);
    expect(v.def.half[0] * 2).toBeLessThanOrEqual(0.8);
    expect(along).toBeGreaterThan(34);
    expect(crashes).toBe(0);
  });

  it('M1-VEH-014: interact to get on, hold to get off; taking an occupied traffic car is a steal', async () => {
    const sim = quiet(await makeSim(3, 'zhonghua'));
    const s = laneSpot(sim, sim.player.pos.x, sim.player.pos.z, 80);
    sim.player.teleport(s.x, 1, s.z, s.h); run(sim, 0.3);
    const v = sim.spawnVehicle('scooter', s.x + Math.cos(s.h) * 1.5, s.z - Math.sin(s.h) * 1.5, s.h);
    run(sim, 0.1, { ...inp, interact: true }); run(sim, 0.1);
    const on = sim.player.vehicle === v;
    run(sim, 0.1, { ...inp, interact: true }); run(sim, 0.1);
    const tapStays = sim.player.mode === 'vehicle';
    run(sim, 0.6, { ...inp, interact: true }); run(sim, 0.1);
    const holdOff = sim.player.mode === 'foot';
    const car = sim.traffic.spawnOnLane(s.lane.id, Math.min(s.lane.len - 2, sim.query.nearestLane(s.x, s.z, 10)!.s + 6), 'car'); car.v = 0;
    sim.player.teleport(car.x + Math.cos(car.h) * 2.0, 1, car.z - Math.sin(car.h) * 2.0); run(sim, 0.1);
    let steal = false;
    run(sim, 0.1, { ...inp, interact: true }, (e) => { if (e.type === 'crime' && e.crime === 'steal') steal = true; });
    console.log(`[veh014] on=${on} tapStaysOn=${tapStays} holdGetsOff=${holdOff} hijack=${sim.player.mode === 'vehicle'} steal=${steal}`);
    expect(on && tapStays && holdOff).toBe(true);
    expect(sim.player.mode).toBe('vehicle');
    expect(steal).toBe(true);
  });

  it('M1-VEH-016: the handbrake swings a car (yaw rate up) and it straightens out after', async () => {
    const sim = quiet(await makeSim(3, 'zhonghua'));
    const s = laneSpot(sim, sim.player.pos.x, sim.player.pos.z, 200);
    const v = sim.spawnVehicle('car', s.x, s.z, s.h); sim.player.mount(v);
    run(sim, 4, { ...inp, throttle: 0.8 });
    const yaw = () => Math.abs(v.body.angvel().y);
    run(sim, 0.8, { ...inp, throttle: 0.3, steer: 0.4 }); const r1 = yaw();
    let r2 = 0; run(sim, 0.7, () => ({ ...inp, steer: 0.4, handbrake: true }), () => { r2 = Math.max(r2, yaw()); });
    run(sim, 2.5, { ...inp, throttle: 0.2, steer: 0 }); const r3 = yaw();
    console.log(`[veh016] yaw rate steer=${r1.toFixed(2)} handbrake peak=${r2.toFixed(2)} rad/s, after release=${r3.toFixed(2)}`);
    expect(r2).toBeGreaterThan(r1 * 1.2);
    expect(r3).toBeLessThan(0.25);
  });

  it('M1-VEH-020: the horn is an event and pedestrians in front step aside', async () => {
    const sim = quiet(await makeSim(21, 'zhonghua'));
    const s = laneSpot(sim, sim.player.pos.x, sim.player.pos.z, 80);
    const v = sim.spawnVehicle('scooter', s.x, s.z, s.h); sim.player.mount(v);
    const ped = sim.peds.spawnNear(s.x + Math.sin(s.h) * 8, s.z + Math.cos(s.h) * 8)!;
    sim.peds.displace(ped, s.x + Math.sin(s.h) * 8 - ped.x, s.z + Math.cos(s.h) * 8 - ped.z);
    const side0 = Math.abs((ped.x - s.x) * Math.cos(s.h) - (ped.z - s.z) * Math.sin(s.h));
    let horn = false;
    run(sim, 0.1, { ...inp, horn: true }, (e) => { if (e.type === 'horn' && e.source === 'player') horn = true; });
    const side1 = Math.abs((ped.x - s.x) * Math.cos(s.h) - (ped.z - s.z) * Math.sin(s.h));
    console.log(`[veh020] horn event=${horn}; pedestrian lateral offset ${side0.toFixed(2)} → ${side1.toFixed(2)} m, state=${ped.state}`);
    expect(horn).toBe(true);
    expect(side1).toBeGreaterThan(side0 + 1);
  });
});

describe('navigation and traffic around the player', () => {
  it('M1-PHN-003: GPS routes follow drivable lanes and respect one-way streets', async () => {
    const sim = await makeSim(21, 'ximending');
    const gps = new Gps(W.roads, sim.query);
    const pairs: [string, string][] = [['zhonghua', 'longfu'], ['wuchang', 'nightmarket'], ['kunming', 'redbrick'], ['mrt_ximen', 'arcade_kangding']];
    const out: string[] = [];
    for (const [a, b] of pairs) {
      const A = W.manifest.places.find((p) => p.id === a)!, B = W.manifest.places.find((p) => p.id === b)!;
      const r = gps.route(A.x, A.z, null, B.x, B.z)!;
      expect(r).not.toBeNull();
      let ok = true, oneway = 0;
      for (let i = 0; i + 1 < r.lanes.length; i++) {
        const l = W.roads.lanes[r.lanes[i]];
        if (!l.out.some((ci) => W.roads.connections[ci].to === r.lanes[i + 1])) ok = false;
        if (W.roads.segments[l.seg].oneway) oneway++;
        expect(W.roads.segments[l.seg].cls).not.toBe('service');
      }
      out.push(`${a}→${b} ${r.length.toFixed(0)} m, ${r.lanes.length} lanes (${oneway} on one-way streets, all with the flow)`);
      expect(ok).toBe(true);
    }
    console.log(`[phn003] ${out.join(' | ')}`);
  });

  it('M1-TRF-012: 10–20% of the cars are yellow taxis', async () => {
    // count distinct vehicles (not the same cars in repeated snapshots) over two neighbourhoods
    let car = 0, taxi = 0;
    for (const [spawn, seed] of [['zhonghua', 23], ['kunming', 24]] as [string, number][]) {
      const sim = await makeSim(21, spawn, seed);
      sim.traffic.prewarm();
      // ride across town so the population turns over (more independent samples)
      const s0 = laneSpot(sim, sim.player.pos.x, sim.player.pos.z, 100);
      const v = sim.spawnVehicle('scooter', s0.x, s0.z, s0.h); sim.player.teleport(s0.x, 1, s0.z, s0.h); sim.player.mount(v);
      const ap = new MissionBot(sim).ap; const far = W.manifest.places.find((p) => p.id === (spawn === 'zhonghua' ? 'longfu' : 'ximending'))!;
      ap.goTo(far.x, far.z);
      const seen = new Set<number>();
      for (let t = 0; t < 120 * 60; t++) {
        sim.step(ap.drive());
        if (t % 30 === 0) for (const a of sim.traffic.agents) if (!a.scripted && !seen.has(a.id)) { seen.add(a.id); if (a.kind === 'car') car++; if (a.kind === 'taxi') taxi++; }
      }
    }
    const share = taxi / (car + taxi);
    console.log(`[trf012] samples car=${car} taxi=${taxi} taxi share=${(share * 100).toFixed(1)}%`);
    expect(car + taxi).toBeGreaterThan(120); // distinct vehicles (21:00 is off-peak: ~1 in 3 vehicles is a car)
    expect(share).toBeGreaterThanOrEqual(0.1); expect(share).toBeLessThanOrEqual(0.2);
  }, 200000);

  it('M1-TRF-013: AI brakes and honks at a player blocking the lane', async () => {
    const sim = await makeSim(18, 'zhonghua', 29);
    sim.traffic.prewarm();
    // the player parks a car across a long through lane; an AI car comes up behind it in the same lane
    const nl = sim.query.nearestLane(sim.player.pos.x, sim.player.pos.z, 250, (l) => l.len > 150 && !W.roads.segments[l.seg].pedOnly && W.roads.segments[l.seg].cls !== 'service' && W.roads.segments[l.seg].cls !== 'alley')!;
    const sBlock = Math.min(nl.lane.len - 30, Math.max(70, nl.s));
    const s = { x: 0, z: 0, h: 0 }; sim.traffic.paths.lane[nl.lane.id].sample(sBlock, s);
    const block = sim.spawnVehicle('car', s.x, s.z, s.h); sim.player.teleport(s.x, 1, s.z, s.h); sim.player.mount(block);
    const ai = sim.traffic.spawnOnLane(nl.lane.id, sBlock - 55, 'car');
    let honk = 0;
    // handbrake, not brake: brake at a standstill means reverse (CLAUDE.md pitfalls)
    run(sim, 20, { ...inp, handbrake: true }, (e) => { if (e.type === 'horn' && e.source === 'ai' && e.vehicleId === ai.id) honk++; });
    const gap = Math.hypot(ai.x - s.x, ai.z - s.z);
    console.log(`[trf013] AI car behind the parked blocker: stopped=${ai.v < 0.5} state=${ai.state} gap=${gap.toFixed(1)} m horns=${honk}`);
    expect(ai.dead).toBe(false); expect(ai.state).toBe('drive');
    expect(ai.v).toBeLessThan(0.5);
    expect(gap).toBeGreaterThan(3);
    expect(honk).toBeGreaterThan(0);
  });

  it('M1-TRF-014: an AI car rammed by the player is shoved, then recycled', async () => {
    const sim = quiet(await makeSim(3, 'zhonghua', 30));
    const nl = sim.query.nearestLane(sim.player.pos.x, sim.player.pos.z, 300, (l) => l.len > 200 && !W.roads.segments[l.seg].pedOnly && W.roads.segments[l.seg].cls !== 'service' && W.roads.segments[l.seg].cls !== 'alley')!;
    const at = (sl: number) => { const o = { x: 0, z: 0, h: 0 }; sim.traffic.paths.lane[nl.lane.id].sample(sl, o); return o; };
    // an AI car stops behind a car left in the lane; the player then rams it from behind at speed
    const b0 = at(130); sim.spawnVehicle('car', b0.x, b0.z, b0.h);
    const ai = sim.traffic.spawnOnLane(nl.lane.id, 70, 'car');
    run(sim, 10);
    expect(ai.v).toBeLessThan(0.5);
    const r0 = at(Math.max(5, ai.s - 35));
    const rammer = sim.spawnVehicle('car', r0.x, r0.z, r0.h); sim.player.teleport(r0.x, 1, r0.z, r0.h); sim.player.mount(rammer);
    let hitAt: { x: number; z: number; h: number } | null = null;
    for (let i = 0; i < 8 * 60 && !hitAt; i++) { sim.step({ ...inp, throttle: 1 }); if (ai.state === 'hit') hitAt = { x: ai.x, z: ai.z, h: ai.h }; }
    expect(hitAt).not.toBeNull();
    run(sim, 1.5, { ...inp, handbrake: true });
    const moved = Math.hypot(ai.x - hitAt!.x, ai.z - hitAt!.z);
    let dh = Math.abs(ai.h - hitAt!.h); if (dh > Math.PI) dh = 2 * Math.PI - dh;
    run(sim, 10, { ...inp, handbrake: true });
    console.log(`[trf014] rammed AI car: pushed ${moved.toFixed(1)} m, yaw ${dh.toFixed(2)} rad in 1.5 s; recycled after 10 s=${ai.dead}`);
    expect(moved + dh).toBeGreaterThan(0.5);
    expect(ai.dead).toBe(true);
  });

  it('M1-TRF-015: traffic recycles outside the radius, stays under the cap and never pops in right in front of you', async () => {
    const sim = await makeSim(18, 'zhonghua', 31);
    sim.traffic.prewarm();
    const s = laneSpot(sim, sim.player.pos.x, sim.player.pos.z, 200);
    const v = sim.spawnVehicle('scooter', s.x, s.z, s.h); sim.player.mount(v);
    const ap = new MissionBot(sim).ap;
    const far = W.manifest.places.find((p) => p.id === 'longfu')!;
    ap.goTo(far.x, far.z);
    const seen = new Set<number>(); for (const a of sim.traffic.agents) seen.add(a.id);
    let maxN = 0, popIns = 0, spawns = 0, beyond = 0, resets = 0;
    for (let i = 0; i < 90 * 60; i++) {
      sim.step(ap.drive());
      maxN = Math.max(maxN, sim.traffic.agents.filter((a) => !a.dead && !a.scripted).length);
      // the traffic centre is the player (who may have been knocked off the scooter and taken to the clinic)
      const pp = sim.player.pos, h = sim.player.mode === 'vehicle' && sim.player.vehicle ? sim.player.vehicle.heading() : sim.player.heading;
      for (const e of sim.events) if (e.type === 'hospital' || e.type === 'arrest') resets++;
      for (const a of sim.traffic.agents) {
        if (seen.has(a.id)) continue; seen.add(a.id); spawns++;
        const dx = a.x - pp.x, dz = a.z - pp.z, ahead = dx * Math.sin(h) + dz * Math.cos(h), lat = Math.abs(dx * Math.cos(h) - dz * Math.sin(h));
        if (!a.scripted && ahead > 0 && ahead < 30 && lat < ahead) popIns++;
      }
      if (i % 600 === 0) for (const a of sim.traffic.agents) if (!a.scripted && Math.hypot(a.x - pp.x, a.z - pp.z) > sim.traffic.spawnRadius + 120) beyond++;
    }
    console.log(`[trf015] 90 s ride: spawns=${spawns} popIns(<30 m ahead in view)=${popIns} maxAgents=${maxN} cap=${sim.traffic.cap} beyondRadius=${beyond} hospital/arrest=${resets}`);
    expect(maxN).toBeLessThanOrEqual(sim.traffic.cap);
    expect(popIns).toBe(0);
    expect(beyond).toBe(0);
  }, 200000);
});

describe('police and temples', () => {
  it('M1-WNT-015: a level-2 rider loses the police by ducking into alleys within 120 s', async () => {
    const results: string[] = [];
    let wins = 0;
    for (const [spawn, seed] of [['kunming', 41], ['wuchang', 43], ['arcade_kangding', 47]] as [string, number][]) {
      const sim = await makeSim(21, spawn, seed);
      sim.peds.prewarm(); sim.traffic.prewarm();
      const s = laneSpot(sim, sim.player.pos.x, sim.player.pos.z, 60);
      const v = sim.spawnVehicle('scooter', s.x, s.z, s.h); sim.player.teleport(s.x, 1, s.z, s.h); sim.player.mount(v);
      run(sim, 1);
      sim.wanted.setLevel(2);
      const bot = new MissionBot(sim);
      let t = 0;
      for (; t < 120 * 60 && sim.wanted.level > 0; t++) sim.step(bot.evade());
      const ok = sim.wanted.level === 0 && sim.wanted.stats.arrests === 0;
      if (ok) wins++;
      results.push(`${spawn}:${ok ? 'lost them' : 'still wanted'} in ${(t / 60).toFixed(0)} s (arrests ${sim.wanted.stats.arrests})`);
    }
    console.log(`[wnt015] ${results.join(' | ')}`);
    expect(wins).toBe(3);
  }, 300000);

  it('M1-WNT-017: in a temple square a scooter cannot knock anyone down', async () => {
    const sim = quiet(await makeSim(19, 'longfu'));
    const lf = W.manifest.places.find((p) => p.id === 'longfu')!;
    const tz = W.zones.filter((z) => z.kind === 'temple').sort((a, b) => Math.hypot(a.poly[0][0] - lf.x, a.poly[0][1] - lf.z) - Math.hypot(b.poly[0][0] - lf.x, b.poly[0][1] - lf.z))[0];
    let P: [number, number] | null = null;
    const cx = tz.poly.reduce((s, p) => s + p[0], 0) / tz.poly.length, cz = tz.poly.reduce((s, p) => s + p[1], 0) / tz.poly.length;
    for (let k = 0; k < 600 && !P; k++) { const a = k * 2.4, r = (k % 20) * 1.5, x = cx + Math.sin(a) * r, z = cz + Math.cos(a) * r; if (sim.query.inZone(x, z, 'temple') && !sim.query.buildingAt(x, z) && sim.query.inZone(x + 6, z, 'temple') && !sim.query.buildingAt(x + 6, z)) P = [x, z]; }
    expect(P).not.toBeNull();
    const v = sim.spawnVehicle('scooter', P![0], P![1], Math.PI / 2); sim.player.mount(v);
    const ped = sim.peds.spawnNear(P![0] + 5, P![1])!; sim.peds.displace(ped, P![0] + 5 - ped.x, P![1] - ped.z);
    let fell = false, hint = false;
    run(sim, 2.5, { ...inp, throttle: 0.7 }, (e) => { if (e.type === 'toast' && e.key === 'hint.templeRespect') hint = true; });
    if (ped.state === 'fall') fell = true;
    console.log(`[wnt017b] scooter through a temple square: pedestrian fell=${fell} state=${ped.state} hint=${hint} crimes=${sim.wanted.crimes.length}`);
    expect(fell).toBe(false);
    expect(sim.wanted.crimes.filter((c) => c.kind === 'hitPed').length).toBe(0);
  });
});
