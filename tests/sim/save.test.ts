// Save games (M1-SAV-001..003): byte-identical round trip, deterministic continuation after a load, autosave on
// mission / delivery completion into an injected storage (Node: in-memory shim), Continue, versioned migration.
// Real world data, fixed seeds.
import { describe, it, expect, beforeAll } from 'vitest';
import { join, resolve } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import type { WorldData } from '../../src/sim/world/types';
import { Sim, type SimSystem } from '../../src/sim/Sim';
import { neutralInput, type InputFrame } from '../../src/sim/input';
import {
  serializeSim, loadSim, migrate, stateHash, canonicalJSON, summarizeSave, isAutosaveEvent, SaveSlot, Autosaver, SaveError,
  SAVE_KEY, SAVE_VERSION, type SaveData, type SaveStorage,
} from '../../src/sim/save/Save';

const ROOT = resolve(import.meta.dirname, '../..');
let W: WorldData;
beforeAll(async () => { W = await loadWorld(nodeLoader(join(ROOT, 'public'))); }, 120000);
const SEED = 11;
const AT = '2026-11-28T12:00:00.000Z';
const inp = neutralInput();
const json = (d: SaveData): string => JSON.stringify(d);

function memStorage(): SaveStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v); }, removeItem: (k) => { map.delete(k); } };
}
/** No pedestrians, no ambient traffic (as in wanted.test.ts): ambient life is not persisted, so it must not run. */
function quiet(sim: Sim): Sim {
  sim.peds.maxPeds = 0; sim.peds.peds.length = 0;
  sim.traffic.densityScale = 0;
  for (const a of [...sim.traffic.agents]) sim.traffic.despawn(a);
  const i = sim.systems.findIndex((s) => s.name === 'peds'); if (i >= 0) sim.systems.splice(i, 1);
  return sim;
}
function run(sim: Sim, ticks: number, input: InputFrame = inp): void { for (let i = 0; i < ticks; i++) sim.step(input); }

/** Middle of a long residential street inside the slice, ≥ 60 m from every CCTV camera, with its direction. */
function quietStreet(w: WorldData): { x: number; z: number; h: number } {
  const cams = [...w.chunks.values()].flatMap((c) => c.props.filter((p) => p.kind === 'cctv'));
  const b = w.manifest.bounds;
  for (const s of w.roads.segments) {
    if (s.cls !== 'residential' || s.pts.length < 2) continue;
    let len = 0; for (let i = 1; i < s.pts.length; i++) len += Math.hypot(s.pts[i][0] - s.pts[i - 1][0], s.pts[i][1] - s.pts[i - 1][1]);
    if (len < 60) continue;
    const i = Math.max(1, Math.floor(s.pts.length / 2)), p = s.pts[i], q = s.pts[i - 1];
    if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 20) continue;
    const x = (p[0] + q[0]) / 2, z = (p[1] + q[1]) / 2;
    if (x < b.minX + 100 || x > b.maxX - 100 || z < b.minZ + 100 || z > b.maxZ - 100) continue;
    if (cams.some((c) => Math.hypot(c.x - x, c.z - z) < 60)) continue;
    return { x, z, h: Math.atan2(p[0] - q[0], p[1] - q[1]) };
  }
  throw new Error('no quiet street');
}

/** Stand-in for the mission system (written in parallel): completes a mission at a set tick through the regular
 *  event path and pays the reward; persists its own state through serialize/load like any SimSystem. */
class MissionStub implements SimSystem {
  readonly name = 'stubMissions';
  done: string[] = [];
  constructor(private readonly at: number, private readonly id: string, private readonly reward: number) {}
  step(sim: Sim): void {
    if (sim.tick !== this.at || this.done.includes(this.id)) return;
    this.done.push(this.id);
    sim.player.chars[sim.player.active].money += this.reward;
    sim.emit({ type: 'money', delta: this.reward, reason: 'mission' });
    sim.emit({ type: 'missionComplete', id: this.id, reward: this.reward });
  }
  serialize(): unknown { return { done: [...this.done] }; }
  load(d: unknown): void { const o = d as { done?: unknown } | null; this.done = Array.isArray(o?.done) ? o.done.filter((x): x is string => typeof x === 'string') : []; }
}
/** Stand-in for the BURP delivery system: picks up, then completes an order (activity events). Not persistent. */
class DeliveryStub implements SimSystem {
  readonly name = 'stubDelivery';
  constructor(private readonly pickupAt: number, private readonly doneAt: number, private readonly pay: number) {}
  step(sim: Sim): void {
    if (sim.tick === this.pickupAt) sim.emit({ type: 'activity', kind: 'delivery', state: 'pickup' });
    if (sim.tick === this.doneAt) { sim.player.chars[sim.player.active].money += this.pay; sim.emit({ type: 'activity', kind: 'delivery', state: 'complete', value: this.pay }); }
  }
}

describe('M1-SAV-001 round trip and determinism', () => {
  it('M1-SAV-001: serialize → load into a fresh sim → serialize is byte-identical (both leads, vehicles, wanted, weather)', async () => {
    const a = await Sim.create({ seed: SEED, world: W, startTime: 22.5, weather: 'storm', spawn: 'zhonghua' });
    a.peds.prewarm(); a.traffic.prewarm();
    run(a, 90);
    const p = a.player;
    // 阿凱 rides a scooter and hands over to 小芸 while riding it (the scooter stays parked as his last ride)
    const p0 = p.pos;
    const sc = a.spawnVehicle('scooter', p0.x + 1.5, p0.z + 1.5, 1.0); sc.color = 3; sc.damage = 0.125;
    p.mount(sc);
    run(a, 30, { ...inp, throttle: 0.5 });
    a.switchCharacter('yun');
    // 小芸 drives off in a car and is still moving when the game saves; a taxi stands abandoned somewhere else
    const y0 = p.pos;
    const car = a.spawnVehicle('car', y0.x + 2.5, y0.z, p.heading); car.damage = 0.4;
    const taxi = a.spawnVehicle('taxi', y0.x - 40, y0.z + 25, -2.2);
    p.mount(car);
    run(a, 45, { ...inp, throttle: 0.7, steer: 0.25 });
    p.chars.yun.money += 1234; p.chars.kai.debt -= 5000;
    a.wanted.setLevel(2);
    a.wanted.commit('steal', p.pos.x, p.pos.z);
    run(a, 20, { ...inp, throttle: 0.3 });
    expect(p.mode).toBe('vehicle');
    expect(Math.abs(car.speed)).toBeGreaterThan(0.5);
    const s1 = serializeSim(a, { savedAt: AT });
    expect(s1.vehicles.map((v) => v.id)).toEqual([sc.id, car.id, taxi.id]);

    // a fresh sim with different options (seed, start time, weather, spawn) becomes exactly the saved game
    const b = await Sim.create({ seed: 999, world: W });
    loadSim(b, s1);
    const s2 = serializeSim(b, { savedAt: AT });
    expect(json(s2)).toBe(json(s1));
    expect(canonicalJSON(s2)).toBe(canonicalJSON(s1));
    expect(stateHash(s2)).toBe(stateHash(s1));
    expect(b.player.active).toBe('yun');
    expect(b.player.mode).toBe('vehicle');
    expect(b.player.vehicle?.id).toBe(car.id);
    expect(b.player.chars.kai.vehicleId).toBe(sc.id);
    expect(b.vehicles.get(sc.id)?.kind).toBe('scooter');
    expect(b.vehicles.get(sc.id)?.driver).toBe('none');
    expect(b.wanted.level).toBe(2);
    expect(b.wanted.memory).toEqual(a.wanted.memory);
    expect(b.wanted.lastSeen).toEqual(a.wanted.lastSeen);
    expect(b.clock.weather.kind).toBe('storm');
    expect(b.clock.state.hours).toBe(a.clock.state.hours);
    expect(b.signals.time).toBe(a.signals.time);
    expect(b.traffic.agents.length).toBeGreaterThan(20); // ambient life re-populated around the restored player
    expect(b.rng.state()).toEqual(a.rng.state());     // ...without consuming the restored RNG stream

    // through the stored text as well (what the save slot writes)
    const c = await Sim.create({ seed: 3, world: W, startTime: 8, weather: 'clear', character: 'yun' });
    loadSim(c, canonicalJSON(s1));
    expect(json(serializeSim(c, { savedAt: AT }))).toBe(json(s1));

    // and into the running game after playing on (quit to title → 繼續): back to exactly the saved state
    run(a, 120, { ...inp, throttle: 1 });
    p.chars.yun.money += 50000;
    a.switchCharacter('kai');
    loadSim(a, s1);
    expect(json(serializeSim(a, { savedAt: AT }))).toBe(json(s1));
    console.log(`[sav001] roundtrip byte-identical: ${json(s1).length} B (fresh sim, stored text, running sim); vehicles=${s1.vehicles.map((v) => v.kind).join(',')} systems=${Object.keys(s1.systems).join(',')} active=${s1.player.active}/${s1.player.mode} wanted=${b.wanted.level} hash=${stateHash(s1)}`);
  });

  it('M1-SAV-001: after a load, 600 more ticks with neutral input give the same state hash as the original', async () => {
    const make = async (seed: number) => quiet(await Sim.create({ seed, world: W, startTime: 16.9, weather: 'storm', spawn: 'zhonghua' }));
    const a = await make(SEED);
    const st = quietStreet(W);
    const fx = Math.sin(st.h), fz = Math.cos(st.h);
    const p = a.player;
    // 阿凱's last ride (a car) and a dented scooter parked on the street; he stands still between them
    const car = a.spawnVehicle('car', st.x + fx * 9, st.z + fz * 9, st.h);
    const sc = a.spawnVehicle('scooter', st.x - fx * 7, st.z - fz * 7, st.h + Math.PI); sc.damage = 0.3; sc.color = 5;
    p.mount(car); p.dismount();
    p.teleport(st.x, 1, st.z, st.h + 0.4);
    for (const q of [car.position(), sc.position(), p.pos]) expect(a.query.buildingAt(q.x, q.z)).toBeFalsy();
    run(a, 300); // vehicles settle on their suspension, the player on the ground
    // residual heat below level 1 (decays every tick), police memory of the car, and a weather roll (clock RNG) due
    // 4 game minutes in, i.e. inside the 600-tick window
    a.wanted.heat = 9.5; a.wanted.lastSeen = [st.x + 30, st.z - 12]; a.wanted.memory = { vehicleId: car.id, character: 'kai', offenses: 2 };
    a.clock.weather.nextChange = 4;
    const save = serializeSim(a, { savedAt: AT });
    expect(save.player.chars.kai.vehicleId).toBe(car.id);

    const b = await make(SEED + 1);
    loadSim(b, save);
    expect(json(serializeSim(b, { savedAt: AT }))).toBe(json(save));
    run(a, 600); run(b, 600);
    const ea = serializeSim(a, { savedAt: AT }), eb = serializeSim(b, { savedAt: AT });
    expect(eb).toEqual(ea); // readable diff if anything diverged
    expect(stateHash(eb)).toBe(stateHash(ea));
    // the window really moved the persistent state: time, signals, heat decay, thunder and a weather roll
    expect(stateHash(ea)).not.toBe(stateHash(save));
    expect(ea.tick).toBe(save.tick + 600);
    expect(ea.clock.hours).toBeGreaterThan(save.clock.hours);
    expect(ea.clock.rng).not.toEqual(save.clock.rng);
    expect(ea.clock.nextChange).toBeGreaterThan(4);
    const wa = ea.systems.wanted as { heat: number }, w0 = save.systems.wanted as { heat: number };
    expect(wa.heat).toBeLessThan(w0.heat);
    expect(ea.vehicles).toEqual(save.vehicles); // parked vehicles stay put (no creeping)
    console.log(`[sav001] continuation: 600 ticks after load hashA=${stateHash(ea)} hashB=${stateHash(eb)} (from ${stateHash(save)}; weather ${save.clock.weather}→${ea.clock.weather}, heat ${w0.heat}→${wa.heat.toFixed(3)}, vehicles=${ea.vehicles.length} parked)`);
  });
});

describe('M1-SAV-001 vehicles kept in a save', () => {
  it('keeps the ridden vehicle and each lead\'s last ride, then the newest (max 8); forgets rides that are gone', async () => {
    const sim = quiet(await Sim.create({ seed: SEED, world: W }));
    const p = sim.player, o = p.pos;
    const vs = Array.from({ length: 12 }, (_, i) => sim.spawnVehicle(i % 3 ? 'scooter' : 'car', o.x + 40 + i * 6, o.z + 30, 0));
    p.mount(vs[1]); sim.switchCharacter('yun');   // 阿凱 leaves the oldest scooter parked
    p.mount(vs[4]); sim.switchCharacter('kai');   // 小芸 leaves hers; 阿凱 is back on vs[1]
    p.chars.yun.vehicleId = 999;                   // a ride that no longer exists
    const s = serializeSim(sim, { savedAt: AT });
    expect(s.vehicles.map((v) => v.id)).toEqual([vs[1], ...vs.slice(5)].map((v) => v.id)); // ridden + the 7 newest
    expect(s.player.mode).toBe('vehicle');
    expect(s.player.chars.kai.vehicleId).toBe(vs[1].id);
    expect(s.player.chars.yun.vehicleId).toBeNull();
    p.chars.yun.vehicleId = vs[4].id;
    const s2 = serializeSim(sim, { savedAt: AT });
    expect(s2.vehicles.map((v) => v.id)).toEqual([vs[1], vs[4], ...vs.slice(6)].map((v) => v.id)); // + 小芸's ride, 6 newest
    const b = quiet(await Sim.create({ seed: SEED, world: W }));
    loadSim(b, s2);
    expect(json(serializeSim(b, { savedAt: AT }))).toBe(json(s2));
    expect(b.nextEntityId).toBe(sim.nextEntityId);
    expect(b.spawnVehicle('taxi', o.x, o.z, 0).id).toBe(sim.nextEntityId); // new ids continue after the saved ones
  });
});

describe('M1-SAV-002 autosave and continue', () => {
  it('M1-SAV-002: autosave when a mission or a delivery completes; Continue restores that state', async () => {
    const storage = memStorage();
    const slot = new SaveSlot(storage);
    const auto = new Autosaver(slot, () => AT);
    const withStubs = (sim: Sim) => { sim.systems.push(new MissionStub(40, 'main1', 2600), new DeliveryStub(90, 180, 185)); return sim; };
    const a = withStubs(await Sim.create({ seed: SEED, world: W, startTime: 20, weather: 'clear', spawn: 'ximending' }));
    a.peds.prewarm(); a.traffic.prewarm();
    const saves: number[] = [];
    let toasts = 0, emptyBefore = false, money = 0, savedHash = '';
    for (let i = 0; i < 260; i++) {
      a.step({ ...inp, moveY: i < 150 ? 0.6 : 0 });
      if (a.tick === 40) emptyBefore = !slot.has() && !storage.map.has(SAVE_KEY);
      if (auto.afterStep(a)) {
        saves.push(a.tick);
        toasts += a.events.filter((e) => e.type === 'toast' && e.key === 'toast.autosaved').length;
        money = a.player.chars.kai.money;
        savedHash = stateHash(serializeSim(a, { savedAt: AT }));
      }
    }
    expect(emptyBefore).toBe(true);
    expect(saves).toEqual([41, 181]); // the tick of the mission completion and of the delivery completion (pickup: no save)
    expect(toasts).toBe(2);
    expect(auto.saves).toBe(2);
    const saved = slot.read()!;
    expect(saved).not.toBeNull();
    expect(saved.tick).toBe(181);
    expect(saved.savedAt).toBe(AT);
    expect(stateHash(saved)).toBe(savedHash);
    expect(saved.systems.stubMissions).toEqual({ done: ['main1'] });
    expect(saved.player.chars.kai.money).toBe(money);
    expect(money).toBe(820 + 2600 + 185);

    // play on, then reload the page (a fresh game) and press 繼續 on the title screen
    run(a, 200, { ...inp, moveY: 1, sprint: true });
    a.player.chars.kai.money -= 600;
    const fresh = withStubs(await Sim.create({ seed: 1337, world: W }));
    const defaults = serializeSim(fresh, { savedAt: AT }); // the new-game snapshot (Game keeps one)
    expect(slot.has()).toBe(true);
    loadSim(fresh, slot.read(), { defaults });
    expect(stateHash(serializeSim(fresh, { savedAt: AT }))).toBe(savedHash);
    expect(fresh.player.chars.kai.money).toBe(money);
    expect((fresh.systems.find((s) => s.name === 'stubMissions') as MissionStub).done).toEqual(['main1']);
    const sp = fresh.player.pos, ap = saved.player.chars.kai;
    expect(Math.hypot(sp.x - ap.x, sp.z - ap.z)).toBeLessThan(0.01);
    // ...and in the running game (pause → quit to title → 繼續)
    loadSim(a, slot.read(), { defaults });
    expect(stateHash(serializeSim(a, { savedAt: AT }))).toBe(savedHash);

    // the title-screen slip
    const sum = summarizeSave(saved);
    expect(sum).toMatchObject({ character: 'kai', money, debt: 1280000, day: 0, weather: 'clear', progress: 0 });
    expect(sum.playedS).toBeCloseTo(181 / 60, 9);
    expect(summarizeSave({ ...saved, systems: { ...saved.systems, missions: { progress: 1 / 3 } } }).progress).toBeCloseTo(1 / 3, 9);
    console.log(`[sav002] autosave at ticks ${saves.join(',')} (missionComplete main1, delivery complete; pickup ignored) → '${SAVE_KEY}' ${storage.map.get(SAVE_KEY)!.length} B, toast.autosaved x${toasts}; continue (fresh sim + running sim) hash=${savedHash} kai NT$${money}`);
  });

  it('M1-SAV-002: autosave triggers, disabled autosave, and a slot that survives missing, blocked, full or corrupt storage', async () => {
    expect(isAutosaveEvent({ type: 'missionComplete', id: 'x', reward: 1 })).toBe(true);
    expect(isAutosaveEvent({ type: 'activity', kind: 'delivery', state: 'complete', value: 120 })).toBe(true);
    expect(isAutosaveEvent({ type: 'activity', kind: 'delivery', state: 'pickup' })).toBe(false);
    expect(isAutosaveEvent({ type: 'activity', kind: 'race', state: 'complete' })).toBe(false);
    expect(isAutosaveEvent({ type: 'missionFail', id: 'x', reason: 'busted' })).toBe(false);
    expect(isAutosaveEvent({ type: 'missionStart', id: 'x' })).toBe(false);

    const sim = await Sim.create({ seed: SEED, world: W });
    const data = serializeSim(sim, { savedAt: AT });
    const off = new Autosaver(new SaveSlot(memStorage()));
    off.enabled = false;
    sim.emit({ type: 'missionComplete', id: 'x', reward: 1 });
    expect(off.afterStep(sim)).toBe(false);

    const none = new SaveSlot(null);
    expect(none.has()).toBe(false); expect(none.read()).toBeNull(); expect(none.write(data)).toBe(false);
    expect(new Autosaver(none).afterStep(sim)).toBe(false); // nowhere to write: no toast either
    const broken: SimSystem = { name: 'broken', step: () => {}, serialize: () => { throw new Error('boom'); }, load: () => {} };
    sim.systems.push(broken);
    const failing = new Autosaver(new SaveSlot(memStorage()));
    expect(failing.afterStep(sim)).toBe(false); // a system that cannot serialize never takes the game loop down
    expect(failing.lastError).toContain('boom');
    sim.systems.splice(sim.systems.indexOf(broken), 1);
    const blocked = new SaveSlot({ getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('SecurityError'); }, removeItem: () => { throw new Error('SecurityError'); } });
    expect(blocked.has()).toBe(false); expect(blocked.write(data)).toBe(false); blocked.clear();
    const full = memStorage(); full.setItem = () => { throw new Error('QuotaExceededError'); };
    expect(new SaveSlot(full).write(data)).toBe(false);
    const mem = memStorage(), slot = new SaveSlot(mem);
    mem.map.set(SAVE_KEY, '{"version":1,"tick":'); // truncated write
    expect(slot.has()).toBe(false); expect(slot.read()).toBeNull();
    mem.map.set(SAVE_KEY, JSON.stringify({ ...data, version: SAVE_VERSION + 1 })); // from a newer build
    expect(slot.has()).toBe(false);
    expect(slot.write(data)).toBe(true); expect(slot.has()).toBe(true);
    expect(mem.map.get(SAVE_KEY)).toBe(canonicalJSON(data)); // stored as canonical (sorted-key) JSON
    expect(canonicalJSON(slot.read()!)).toBe(canonicalJSON(data));
    const r = slot.read()!; r.player.chars.kai.money = -1; // callers get copies
    expect(slot.read()!.player.chars.kai.money).toBe(data.player.chars.kai.money);
    slot.clear(); expect(slot.has()).toBe(false); expect(mem.map.has(SAVE_KEY)).toBe(false);
    console.log('[sav002] triggers: missionComplete + delivery complete only; slot: no storage / blocked / quota / truncated / newer-version → no save, copies on read');
  });
});

describe('M1-SAV-003 versioning', () => {
  it('M1-SAV-003: saves carry a version; a v0 (M0 prototype layout) save loads through migrate', async () => {
    const sim = await Sim.create({ seed: SEED, world: W, startTime: 9, weather: 'clear' });
    sim.systems.push(new MissionStub(-1, 'never', 0));
    const fresh = serializeSim(sim, { savedAt: AT }); // new-game snapshot: stubMissions = { done: [] }
    expect(fresh.version).toBe(SAVE_VERSION);
    expect(SAVE_VERSION).toBe(1);
    const stub = sim.systems.find((s) => s.name === 'stubMissions') as MissionStub;
    stub.done.push('from-this-session');
    run(sim, 30);

    const place = W.manifest.places.find((q) => q.id === 'longfu')!;
    const v0 = {
      savedAt: '2026-11-01T09:30:00.000Z', tick: 54321, seed: 7, hours: 23.25, day: 2, weather: 'rain', character: 'yun',
      player: { x: place.x, z: place.z, heading: 1.25, money: 4567, debt: 12000, health: 0.6 },
      systems: { wanted: { heat: 22, level: 1, memory: { vehicleId: -1, character: 'yun', offenses: 3 }, lastSeen: [place.x + 10, place.z] }, signals: { time: 812.5 }, traffic: { n: 143 }, peds: { n: 2210 } },
    };
    const m = migrate(v0);
    expect(m.version).toBe(1);
    expect(m.tick).toBe(54321);
    expect(m.player.active).toBe('yun');
    expect(m.player.mode).toBe('foot');
    expect(m.player.chars.yun).toMatchObject({ money: 4567, debt: 12000, health: 0.6, heading: 1.25, vehicleId: null });
    expect(m.player.chars.kai).toMatchObject({ money: 820, debt: 1280000 }); // the lead v0 did not store starts fresh
    expect(m.clock).toMatchObject({ hours: 23.25, day: 2, weather: 'rain' });
    expect(m.vehicles).toEqual([]);
    expect(Object.keys(m.systems).sort()).toEqual(['signals', 'wanted']); // ambient stubs dropped

    // loads (from its stored text) into the running game; systems the old save lacks fall back to the new-game state
    loadSim(sim, JSON.stringify(v0), { defaults: fresh });
    expect(sim.player.active).toBe('yun');
    expect(Math.hypot(sim.player.pos.x - place.x, sim.player.pos.z - place.z)).toBeLessThan(0.01);
    expect(sim.player.chars.yun.money).toBe(4567);
    expect(sim.player.health).toBe(0.6);
    expect(sim.wanted.heat).toBe(22);
    expect(sim.wanted.level).toBe(1);
    expect(sim.wanted.memory.offenses).toBe(3); // loading never counts as a new offence
    expect(sim.wanted.lastSeen).toEqual([place.x + 10, place.z]);
    expect(sim.signals.time).toBe(812.5);
    expect(sim.clock.state.hours).toBe(23.25);
    expect(sim.clock.weather.kind).toBe('rain');
    expect(sim.tick).toBe(54321);
    expect(stub.done).toEqual([]);
    const w = { heat: sim.wanted.heat, level: sim.wanted.level, offenses: sim.wanted.memory.offenses };
    const up = serializeSim(sim, { savedAt: AT });
    expect(up.version).toBe(1);
    expect(canonicalJSON(migrate(up))).toBe(canonicalJSON(up)); // a current save passes migrate unchanged
    run(sim, 60); // and the migrated game runs

    // unreadable or newer saves are refused (the title screen then offers no 繼續)
    expect(() => migrate({ ...fresh, version: 99 })).toThrow(SaveError);
    expect(() => migrate({ ...fresh, version: -1 })).toThrow(SaveError);
    expect(() => migrate('{not json')).toThrow(SaveError);
    expect(() => migrate({ version: 1 })).toThrow(SaveError);
    expect(() => migrate(null)).toThrow(SaveError);
    expect(() => migrate({ ...fresh, player: { ...fresh.player, mode: 'vehicle' } })).toThrow(SaveError); // rides nothing
    console.log(`[sav003] version=${up.version}; v0 (no version, flat clock, one lead, ambient stubs) → v1: ${m.player.active} @ (${m.player.chars.yun.x}, ${m.player.chars.yun.z}) NT$${m.player.chars.yun.money}, ${m.clock.hours}h ${m.clock.weather}, wanted heat ${w.heat} lv${w.level} offenses ${w.offenses}, systems ${Object.keys(m.systems).join('+')} (traffic/peds dropped); newer/corrupt → SaveError`);
  });
});
