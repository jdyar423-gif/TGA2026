// Side activities: street races (M1-ACT-004/005) and the claw machine (M1-ACT-006). Real world data, fixed seeds.
import { describe, it, expect, beforeAll } from 'vitest';
import { join, resolve } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import type { WorldData } from '../../src/sim/world/types';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
import { RACE_TRACKS } from '../../src/sim/activities/Race';
import { Autopilot } from '../../src/sim/nav/Autopilot';

const ROOT = resolve(import.meta.dirname, '../..');
let W: WorldData;
beforeAll(async () => { W = await loadWorld(nodeLoader(join(ROOT, 'public'))); }, 120000);

async function makeSim(hours: number, spawn: string, seed = 9): Promise<Sim> {
  const sim = await Sim.create({ seed, world: W, startTime: hours, weather: 'clear', spawn });
  sim.clock.weatherLocked = true;
  sim.peds.prewarm(); sim.traffic.prewarm();
  return sim;
}

describe('street races', () => {
  it('M1-ACT-004: two courses through alleys, 3 AI opponents, positions and finish time', async () => {
    const sim = await makeSim(22, 'wuchang');
    const info: string[] = [];
    for (const t of RACE_TRACKS) {
      const c = sim.race.course(t);
      let len = 0; for (let i = 1; i < c.line.length; i++) len += Math.hypot(c.line[i][0] - c.line[i - 1][0], c.line[i][1] - c.line[i - 1][1]);
      info.push(`${t.id}:len=${len.toFixed(0)}m alleys=${c.alleyLen.toFixed(0)}m`);
      expect(len).toBeGreaterThan(400);
      expect(c.alleyLen).toBeGreaterThan(30);
    }
    // race the first course with the autopilot (a law-abiding racer: stops at red lights, so it rarely wins)
    const t = RACE_TRACKS[0];
    const [sx, sz] = sim.race.startPos(t);
    const nl = sim.query.nearestLane(sx, sz, 40)!; const o = { x: 0, z: 0, h: 0 }; sim.traffic.paths.lane[nl.lane.id].sample(nl.s, o);
    const v = sim.spawnVehicle('scooter', o.x, o.z, o.h); sim.player.teleport(o.x, 1, o.z, o.h); sim.player.mount(v);
    expect(sim.race.start(t.id)).toBe(true);
    const run = sim.race.active!;
    expect(run.racers.length).toBe(3);
    const ap = new Autopilot(sim);
    let lastCp = -1; const rankSeen = new Set<number>();
    for (let i = 0; i < 400 * 60 && sim.race.active; i++) {
      const r = sim.race.active;
      if (r.next !== lastCp) {
        lastCp = r.next;
        const cs = r.checkpoints[r.next]; let acc = 0, tx = r.line[0][0], tz = r.line[0][1];
        for (let k = 1; k < r.line.length; k++) { const L = Math.hypot(r.line[k][0] - r.line[k - 1][0], r.line[k][1] - r.line[k - 1][1]); if (acc + L >= cs) { const f = (cs - acc) / (L || 1); tx = r.line[k - 1][0] + (r.line[k][0] - r.line[k - 1][0]) * f; tz = r.line[k - 1][1] + (r.line[k][1] - r.line[k - 1][1]) * f; break; } acc += L; }
        ap.goTo(tx, tz, { obeySignals: true, maxSpeed: 17, arriveR: 3 });
      }
      sim.step(r.countdown > 0 ? { ...neutralInput(), brake: 1 } : ap.drive());
      if (sim.race.active) rankSeen.add(sim.race.rank());
    }
    const res = sim.race.lastResult!;
    console.log(`[act004] ${info.join(' ')} | result rank=${res.rank} time=${res.time.toFixed(1)}s aiFinished=${res.aiFinished} ranksSeen=${[...rankSeen].sort().join(',')}`);
    expect(res.rank).toBeGreaterThanOrEqual(1);
    expect(res.rank).toBeLessThanOrEqual(4);
    expect(res.time).toBeGreaterThan(20);

  }, 300000);

  it('M1-ACT-005: AI racers finish 100% of the time without player interference', async () => {
    const results: string[] = [];
    for (const t of RACE_TRACKS) {
      const sim = await makeSim(22, t.start, 13);
      const [sx, sz] = sim.race.startPos(t);
      const nl = sim.query.nearestLane(sx, sz, 40)!; const o = { x: 0, z: 0, h: 0 }; sim.traffic.paths.lane[nl.lane.id].sample(nl.s, o);
      const v = sim.spawnVehicle('scooter', o.x, o.z, o.h); sim.player.teleport(o.x, 1, o.z, o.h); sim.player.mount(v);
      expect(sim.race.start(t.id)).toBe(true);
      const len = sim.race.active!.length;
      let times: number[] = [];
      // the player waits at the start on the handbrake (brake at a standstill means reverse — CLAUDE.md pitfalls)
      for (let i = 0; i < (len / 5 + 20) * 60 && sim.race.active; i++) { sim.step({ ...neutralInput(), handbrake: true }); times = sim.race.aiFinishTimes(); if (times.every((x) => x >= 0)) break; }
      results.push(`${t.id}:${times.map((x) => x.toFixed(0)).join('/')}`);
      expect(times.length).toBe(3);
      for (const x of times) expect(x).toBeGreaterThan(0);
    }
    console.log(`[act005] aiFinishTimes ${results.join(' ')}`);
  }, 300000);
});

describe('claw machine', () => {
  it('M1-ACT-006: NT$10 a play; steer + drop; win chance tunable and never 0% or 100%', async () => {
    const sim = await makeSim(21, 'claw');
    const [cx, cz] = sim.claw.spot();
    sim.player.teleport(cx, 1, cz);
    for (let i = 0; i < 10; i++) sim.step(neutralInput());
    sim.player.chars[sim.player.active].money = 100000;
    const playMany = (n: number, grip: number) => {
      sim.claw.gripChance = grip;
      let wins = 0, spent = 0;
      for (let k = 0; k < n; k++) {
        const m0 = sim.player.chars[sim.player.active].money;
        // press interact at the machine (same path as a player)
        sim.step({ ...neutralInput(), interact: true }); sim.step(neutralInput());
        const r = sim.claw.active; if (!r) throw new Error('claw did not start');
        spent += m0 - sim.player.chars[sim.player.active].money;
        // aim at the nearest prize with the same commands the UI sends
        const target = r.prizes[0];
        for (let s = 0; s < 60; s++) {
          const dx = target.x - r.x, dy = target.y - r.y;
          if (Math.abs(dx) > 0.03) sim.claw.input(dx > 0 ? 'right' : 'left'); else if (Math.abs(dy) > 0.03) sim.claw.input(dy > 0 ? 'down' : 'up'); else break;
        }
        sim.claw.input('drop');
        let won = false;
        for (let s = 0; s < 6 * 60 && sim.claw.active; s++) { sim.step(neutralInput()); for (const e of sim.events) if (e.type === 'activity' && e.kind === 'claw' && e.state === 'win') won = true; }
        if (won) wins++;
      }
      return { rate: wins / n, spent };
    };
    const normal = playMany(60, 0.45), generous = playMany(60, 0.8), stingy = playMany(60, 0.1);
    console.log(`[act006] cost/play=${normal.spent / 60} winRate grip0.45=${normal.rate.toFixed(2)} grip0.8=${generous.rate.toFixed(2)} grip0.1=${stingy.rate.toFixed(2)} prizes=${new Set(sim.claw.won).size}`);
    expect(normal.spent / 60).toBe(10);
    expect(normal.rate).toBeGreaterThan(0); expect(normal.rate).toBeLessThan(1);
    expect(generous.rate).toBeGreaterThan(normal.rate);
    expect(stingy.rate).toBeLessThan(normal.rate);
    expect(generous.rate).toBeLessThan(1);
  }, 200000);

  it('M1-ACT-006: the stick / scripted input steers the claw and a button drops it — not only the arrow keys (playtest M1 r2 N-8)', async () => {
    const sim = await makeSim(21, 'claw');
    const [cx, cz] = sim.claw.spot();
    sim.player.teleport(cx, 1, cz);
    for (let i = 0; i < 10; i++) sim.step(neutralInput());
    sim.player.chars[sim.player.active].money = 1000;
    sim.step({ ...neutralInput(), interact: true }); sim.step(neutralInput());
    const r = sim.claw.active!; expect(r).toBeTruthy();
    const p0 = { ...sim.player.pos }, x0 = r.x, y0 = r.y;
    for (let i = 0; i < 60; i++) sim.step({ ...neutralInput(), moveX: 1, moveY: -1 });   // right + down for 1 s
    const walked = Math.hypot(sim.player.pos.x - p0.x, sim.player.pos.z - p0.z);
    console.log(`[act006b] claw ${x0.toFixed(2)},${y0.toFixed(2)} -> ${r.x.toFixed(2)},${r.y.toFixed(2)} player moved ${walked.toFixed(3)} m`);
    expect(r.x).toBeGreaterThan(x0 + 0.3); expect(r.y).toBeGreaterThan(y0 + 0.3);
    expect(walked).toBeLessThan(0.05);   // the stick drives the claw, not the player
    sim.step({ ...neutralInput(), jump: true });
    expect(r.phase).toBe('drop');
  }, 120000);
});
