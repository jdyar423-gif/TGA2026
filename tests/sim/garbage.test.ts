// 倒垃圾儀式 — the garbage-truck ritual (M1-PED-009). Real world data, fixed seed, Node; the audio side runs the real
// engine on the fake WebAudio context used by the unit tests.
import { describe, it, expect, beforeAll } from 'vitest';
import { join, resolve } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import type { WorldData } from '../../src/sim/world/types';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
import type { SimEvent } from '../../src/sim/events';
import { garbageTruckAudio, garbageTruckEventAudio } from '../../src/AudioBridge';
import { AudioEngine } from '../../src/audio';
import { FakeAudioContext } from '../unit/helpers/fakeWebAudio';
import { makeFrame } from '../unit/helpers/frames';
import { pedLook } from '../../src/render/appearance';

const ROOT = resolve(import.meta.dirname, '../..');
let W: WorldData;
beforeAll(async () => { W = await loadWorld(nodeLoader(join(ROOT, 'public'))); }, 120000);
const inp = neutralInput();

type TruckEvent = Extract<SimEvent, { type: 'garbageTruck' }>;

describe('garbage truck ritual', () => {
  it('M1-PED-009: ~19:30 the truck plays its tune through Wanhua, ≥ 3 stops, residents with bags gather before and go home after', async () => {
    const sim = await Sim.create({ seed: 141, world: W, startTime: 18.85, weather: 'clear', spawn: 'longfu' });
    sim.clock.weatherLocked = true;
    const g = sim.garbage;
    const route = g.route!;
    expect(route).toBeTruthy();
    // the round: residential streets of Wanhua, well away from the Ximending pedestrian zone
    const net = W.roads;
    const ped = W.zones.filter((z) => z.kind === 'pedestrian');
    const stopStreets = route.stops.map((s) => net.segments[net.lanes[route.elems[s.elem].id].seg]);
    for (const s of route.stops) expect(ped.every((z) => z.poly.every((p) => Math.hypot(p[0] - s.x, p[1] - s.z) > 200))).toBe(true);
    // a resident follows the truck on foot (the crowd only turns out where someone can see it)
    const follow = (k: number) => { const st = route.stops[Math.min(k, route.stops.length - 1)]; sim.player.teleport(st.x + Math.sin(st.h + 1.6) * 9, 1, st.z + Math.cos(st.h + 1.6) * 9, 0); };
    follow(0);
    sim.peds.prewarm(); sim.traffic.prewarm();
    const events: (TruckEvent & { t: number; h: number })[] = [];
    const before: number[] = [], after: number[] = [], tossedAt: number[] = [];
    const truckId = { v: -1 };
    let overlaps = 0, maxSpeed = 0, sources = 0, audioMismatch = 0, tossedBefore = 0;
    const leaveTick = new Map<number, number>();
    for (let i = 0; i < 60 * 420; i++) {
      sim.step(inp);
      const a = g.truck;
      if (a) {
        truckId.v = a.id;
        maxSpeed = Math.max(maxSpeed, a.v);
        expect(a.kind).toBe('garbageTruck');
        expect(a.scripted).toBe(true);
        // nobody drives through the truck: others see it through the proximity grid
        for (const o of sim.traffic.agents) if (o !== a && !o.dead && o.state !== 'hit' && Math.hypot(o.x - a.x, o.z - a.z) < Math.min(a.spec.halfW + o.spec.halfW, (a.spec.len + o.spec.len) / 2) * 0.6) overlaps++;
        // the audio frame carries the truck and its tune while it is out
        const au = garbageTruckAudio(g, sim.player.pos.x, sim.player.pos.z);
        if (au.source) sources++;
        if (!au.music || au.music.id !== a.id || au.music.tune !== g.tune) audioMismatch++;
      }
      for (const e of sim.events) {
        if (e.type !== 'garbageTruck') continue;
        events.push({ ...e, t: i / 60, h: sim.clock.state.hours });
        const st = route.stops[e.stop!];
        const near = sim.peds.peds.filter((p) => Math.hypot(p.x - st.x, p.z - st.z) < 12);
        if (e.state === 'arrive') { before[e.stop!] = near.filter((p) => p.carrying === 1).length; tossedBefore = g.stats.tossed; }
        else { tossedAt[e.stop!] = g.stats.tossed - tossedBefore; leaveTick.set(e.stop!, i); follow(e.stop! + 1); }
      }
      // 25 s after the truck has left a stop, its residents have gone back inside
      for (const [k, t0] of leaveTick) if (i === t0 + 25 * 60) {
        const st = route.stops[k];
        after[k] = sim.peds.peds.filter((p) => Math.hypot(p.x - st.x, p.z - st.z) < 12 && (p.carrying === 1 || p.state === 'gather' || (p.task?.site === -1))).length + g.residents.filter((r) => r.stop === k).length;
      }
      if (!g.active && g.stats.runs > 0 && [...leaveTick.values()].every((t0) => i > t0 + 25 * 60)) break;
    }
    const arrivals = events.filter((e) => e.state === 'arrive'), leaves = events.filter((e) => e.state === 'leave');
    const fmt = (h: number) => `${Math.floor(h)}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;
    console.log(`[ped009] route=${stopStreets.map((s) => s.name).join('→')} stops=${route.stops.length} tune=${g.tune} arrivals=${arrivals.map((e) => fmt(e.h)).join(',')} gatheredWithBags=${before.join(',')} bagsTossed=${tossedAt.join(',')} leftBehind25sAfter=${after.join(',')} maxSpeed=${maxSpeed.toFixed(1)}m/s overlaps=${overlaps} audioFrames(source=${sources}, mismatch=${audioMismatch})`);
    expect(route.stops.length).toBeGreaterThanOrEqual(3);
    expect(stopStreets.every((s) => s.cls === 'residential')).toBe(true);
    expect(arrivals.length).toBe(route.stops.length);
    expect(leaves.length).toBe(route.stops.length);
    expect(leaves[leaves.length - 1].final).toBe(true);
    for (const e of events) { expect(['elise', 'prayer']).toContain(e.tune); expect(e.truckId).toBe(truckId.v); }
    // arrive/leave alternate stop by stop
    events.forEach((e, i) => { expect(e.stop).toBe(Math.floor(i / 2)); expect(e.state).toBe(i % 2 ? 'leave' : 'arrive'); });
    expect(arrivals[0].h).toBeGreaterThan(19.0);
    expect(arrivals[0].h).toBeLessThan(20.0);
    for (let k = 0; k < route.stops.length; k++) {
      expect(before[k]).toBeGreaterThanOrEqual(5);
      expect(tossedAt[k]).toBeGreaterThanOrEqual(5);
      expect(after[k]).toBe(0);
    }
    expect(overlaps).toBe(0);
    expect(audioMismatch).toBe(0);
    expect(sources).toBeGreaterThan(0);
    // once the round is over the music stops
    expect(garbageTruckAudio(g, 0, 0).music).toBeNull();
  }, 300000);

  it('M1-PED-009: the AudioBridge mapping drives the real garbage-truck player (positional, the event tune)', async () => {
    const ctx = new FakeAudioContext();
    const eng = new AudioEngine({ seed: 3, strict: true, createContext: () => ctx as unknown as AudioContext });
    await eng.resume();
    const e: TruckEvent = { type: 'garbageTruck', state: 'arrive', x: 30, z: 40, tune: 'prayer', stop: 0, truckId: 777 };
    const cmd = garbageTruckEventAudio(e)!;
    expect(cmd).toEqual({ id: 777, tune: 'prayer' });
    expect(garbageTruckEventAudio({ ...e, state: 'leave' })).toBeNull();
    eng.setGarbageTruck(cmd.id, cmd.tune);
    const fake = { truck: { id: 777, x: 30, z: 40, v: 3, braking: false } as never, tune: 'prayer' as const, active: true };
    for (let t = 0; t < 2; t += 1 / 30) {
      const au = garbageTruckAudio(fake, 0, 0);
      eng.update({ ...makeFrame({ sources: au.source ? [au.source] : [] }), dt: 1 / 30 });
      ctx.advance(1 / 30);
    }
    const info = eng.debugInfo().garbageTruck;
    console.log(`[ped009] audio: truck source=${info.sourceId} tune=${info.tune} distance=${info.distance?.toFixed(1)}m oneShots=${eng.debugInfo().oneShots}`);
    expect(info.sourceId).toBe(777);
    expect(info.tune).toBe('prayer');
    expect(info.distance).toBeCloseTo(50, 0);
    expect(eng.debugInfo().oneShots).toBeGreaterThan(0);
    // residents render with the bag accessory while they carry one
    expect(pedLook({ type: 'resident', look: 99, carrying: 1 }).acc).toBe(3);
    expect(pedLook({ type: 'resident', look: 99, carrying: 0 }).acc).not.toBe(3);
    eng.dispose();
  });
});
