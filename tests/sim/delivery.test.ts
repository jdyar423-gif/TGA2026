// 飽嗝外送 BURP delivery side activity (M1-ACT-001, M1-ACT-002, M1-ACT-003, M1-ACT-008 view data). Real world data,
// fixed seeds, no GPU: the player walks/rides (or is teleported) to the real shopfronts and doors.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { join, resolve } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import type { Building, Poi, WorldData } from '../../src/sim/world/types';
import { Sim } from '../../src/sim/Sim';
import { neutralInput, type InputFrame } from '../../src/sim/input';
import type { SimEvent } from '../../src/sim/events';
import type { Game } from '../../src/Game';
import type { UIView } from '../../src/ui/types';
import { buildUIView } from '../../src/ui/viewModel';
import { setLang, t } from '../../src/ui/i18n';
import { ARRIVE_R, DROP_MAX, DROP_MIN, type DeliveryOrder } from '../../src/sim/activities/Delivery';

const ROOT = resolve(import.meta.dirname, '../..');
let W: WorldData;
let POIS: Map<number, Poi>;
let BUILDINGS: Map<number, Building>;
beforeAll(async () => {
  W = await loadWorld(nodeLoader(join(ROOT, 'public')));
  POIS = new Map([...W.chunks.values()].flatMap((c) => c.pois).map((p) => [p.id, p]));
  BUILDINGS = new Map([...W.chunks.values()].flatMap((c) => c.buildings).map((b) => [b.id, b]));
}, 120000);
afterAll(() => setLang('zh-TW'));
const inp = neutralInput();
const EATERY = ['restaurant', 'fastfood', 'drinks', 'cafe', 'stall'];
const HOMES = ['apartment70', 'apartment90', 'tower', 'shophouse'];

async function makeSim(hours = 20, spawn = 'ximending', seed = 3): Promise<Sim> {
  const sim = await Sim.create({ seed, world: W, startTime: hours, weather: 'clear', spawn });
  sim.clock.weatherLocked = true;
  // nobody in the way: the test moves the player itself
  sim.peds.maxPeds = 0; sim.peds.peds.length = 0;
  sim.traffic.densityScale = 0;
  for (const a of [...sim.traffic.agents]) sim.traffic.despawn(a);
  const i = sim.systems.findIndex((s) => s.name === 'peds'); if (i >= 0) sim.systems.splice(i, 1);
  return sim;
}
function run(sim: Sim, secs: number, onEvent?: (e: SimEvent) => void, input: InputFrame = inp, each?: () => void): void {
  const n = Math.round(secs * 60);
  for (let i = 0; i < n; i++) { each?.(); sim.step(input); if (onEvent) for (const e of sim.events) onEvent(e); }
}
function view(sim: Sim, lang: 'zh-TW' | 'en' = 'zh-TW'): UIView {
  setLang(lang);
  const game = { sim, world: sim.world, paused: false, waypoint: null, input: { bindings: { interact: ['KeyE'] } }, gfx: undefined, audio: null, onTick: [] } as unknown as Game;
  return buildUIView(game);
}
/** A point d m from (x,z) that is outside buildings. */
function near(sim: Sim, x: number, z: number, d: number): [number, number] {
  for (let k = 0; k < 64; k++) { const a = k * 0.7; const px = x + Math.sin(a) * d, pz = z + Math.cos(a) * d; if (!sim.query.buildingAt(px, pz)) return [px, pz]; }
  throw new Error('no free point');
}
const tp = (sim: Sim, p: [number, number]): void => sim.player.teleport(p[0], 1, p[1]);
/** World-data provenance of an order: the pickup is an eatery POI, the dropoff a residential door or a shop POI. */
function provenance(o: DeliveryOrder): string {
  const poi = POIS.get(o.pickup.poiId);
  expect(poi, `pickup poi ${o.pickup.poiId}`).toBeDefined();
  expect(EATERY).toContain(poi!.kind);
  expect(poi!.nameZh).toBe(o.pickup.name);
  expect(Math.hypot(poi!.x - o.pickup.x, poi!.z - o.pickup.z)).toBeLessThan(40);
  const d = Math.hypot(o.dropoff.x - o.pickup.x, o.dropoff.z - o.pickup.z);
  expect(d).toBeGreaterThanOrEqual(DROP_MIN); expect(d).toBeLessThanOrEqual(DROP_MAX);
  if (o.dropoff.kind === 'home') {
    const [, bid, edge] = o.dropoff.key.split(':').map(Number);
    const b = BUILDINGS.get(bid)!;
    expect(HOMES).toContain(b.style);
    expect(b.front).toContain(edge);
    return `${poi!.kind}#${poi!.id} → ${b.style}#${b.id} ${d.toFixed(0)} m`;
  }
  const dp = POIS.get(o.dropoff.poiId)!;
  expect(dp.nameZh).toBe(o.dropoff.name);
  expect(EATERY).not.toContain(dp.kind);
  return `${poi!.kind}#${poi!.id} → ${dp.kind}#${dp.id} ${d.toFixed(0)} m`;
}
/** Pick up and deliver the active order on foot, waiting `waitS` before arriving at the door. */
function deliver(sim: Sim, waitS = 0): { payout: number; events: SimEvent[] } {
  const a = sim.delivery.active!;
  const events: SimEvent[] = [];
  const grab = (e: SimEvent) => { if (e.type === 'activity' || e.type === 'money') events.push(e); };
  tp(sim, near(sim, a.pickup.x, a.pickup.z, ARRIVE_R - 1.5));
  run(sim, 1, grab);
  expect(sim.delivery.active?.stage).toBe('dropoff');
  if (waitS) run(sim, waitS, grab);
  tp(sim, near(sim, a.dropoff.x, a.dropoff.z, ARRIVE_R - 1.5));
  run(sim, 1, grab);
  const m = events.find((e) => e.type === 'money');
  return { payout: m && m.type === 'money' ? m.delta : 0, events };
}

describe('飽嗝外送 BURP', () => {
  it('M1-ACT-001: accept an order from a real eatery POI, pick it up at the shopfront, deliver to an address; pay by distance, time left and condition to the active lead', async () => {
    const sim = await makeSim(20, 'ximending', 3);
    run(sim, 0.5);
    expect(sim.delivery.offers.length).toBeGreaterThanOrEqual(3);
    for (const o of sim.delivery.offers) provenance(o);
    const o = sim.delivery.offers[0];
    const prov = provenance(o);
    expect(sim.delivery.accept(o.id)).toBe(true);
    expect(sim.delivery.accept(sim.delivery.offers[0]?.id ?? -1)).toBe(false); // one order at a time
    const a = sim.delivery.active!;
    expect(a.stage).toBe('pickup');
    // standing 9 m from the shop is not a pickup; 4.5 m on foot is
    tp(sim, near(sim, a.pickup.x, a.pickup.z, 9));
    run(sim, 1);
    expect(sim.delivery.active!.stage).toBe('pickup');
    tp(sim, near(sim, a.pickup.x, a.pickup.z, 4.5));
    const ev: SimEvent[] = [];
    run(sim, 1, (e) => { if (e.type === 'activity' || e.type === 'subtitle') ev.push(e); });
    expect(sim.delivery.active!.stage).toBe('dropoff');
    expect(ev.some((e) => e.type === 'activity' && e.state === 'pickup')).toBe(true);
    expect(ev.some((e) => e.type === 'subtitle' && e.speaker === 'npc.vendor')).toBe(true);
    // riding past the door at speed does not count: on a scooter held at 8 m/s right at the dropoff
    const [dx, dz] = near(sim, a.dropoff.x, a.dropoff.z, 2);
    const nl = sim.query.nearestLane(dx, dz, 40)!;
    const h = Math.atan2(nl.lane.pts[1][0] - nl.lane.pts[0][0], nl.lane.pts[1][1] - nl.lane.pts[0][1]);
    const scooter = sim.spawnVehicle('scooter', dx, dz, h);
    sim.player.mount(scooter);
    let minSpeed = Infinity, ticks = 0;
    run(sim, 1, undefined, { ...inp, throttle: 1 }, () => {
      if (ticks++ > 1) minSpeed = Math.min(minSpeed, Math.abs(scooter.speed));
      scooter.setPose(dx, dz, h);
      scooter.body.setLinvel({ x: Math.sin(h) * 8, y: 0, z: Math.cos(h) * 8 }, true);
    });
    expect(minSpeed).toBeGreaterThan(3);
    expect(sim.delivery.active?.stage).toBe('dropoff');
    sim.player.dismount();
    sim.removeVehicle(scooter.id);
    const kai0 = sim.player.chars.kai.money;
    const left = sim.delivery.active!.timeLeftS;
    tp(sim, near(sim, a.dropoff.x, a.dropoff.z, 4.5));
    const done: SimEvent[] = [];
    run(sim, 1, (e) => { if (e.type === 'money' || e.type === 'activity') done.push(e); });
    expect(sim.delivery.active).toBeNull();
    const money = done.find((e) => e.type === 'money') as Extract<SimEvent, { type: 'money' }>;
    expect(money.reason).toBe('delivery');
    expect(done.some((e) => e.type === 'activity' && e.state === 'deliver' && e.value === money.delta)).toBe(true);
    const rec = sim.delivery.history[sim.delivery.history.length - 1];
    expect(rec.payout).toBe(money.delta);
    expect(sim.player.chars.kai.money - kai0).toBe(money.delta);
    // distance base (NT$40 + 8 per 100 m) at full condition, plus a tip for the time left
    expect(money.delta).toBeGreaterThanOrEqual(a.base + a.bonus);
    expect(rec.tip).toBeGreaterThan(0);
    // the same order delivered 40 s later pays a smaller tip; delivered after the deadline: no tip, 60 % of the fare
    const slow = await makeSim(20, 'ximending', 3); run(slow, 0.5);
    expect(slow.delivery.offers[0].id).toBe(o.id);
    slow.delivery.accept(slow.delivery.offers[0].id);
    const sl = deliver(slow, 40);
    const late = await makeSim(20, 'ximending', 3); run(late, 0.5);
    late.delivery.accept(late.delivery.offers[0].id);
    const lt = deliver(late, late.delivery.active!.timeLimitS + 5);
    const recSlow = slow.delivery.history[0], recLate = late.delivery.history[0];
    expect(recSlow.tip).toBeLessThan(rec.tip);
    expect(sl.payout).toBeLessThan(money.delta);
    expect(recLate.late).toBe(true);
    expect(recLate.tip).toBe(0);
    expect(lt.payout).toBe(Math.round((a.base + a.bonus) * 0.6));
    expect(lt.events.some((e) => e.type === 'activity' && e.state === 'late')).toBe(true);
    // money goes to whoever is playing: 小芸 delivers the next one
    const y = await makeSim(20, 'ximending', 3); run(y, 0.5);
    y.delivery.accept(y.delivery.offers[0].id);
    y.switchCharacter('yun');
    const yun0 = y.player.chars.yun.money, kaiY = y.player.chars.kai.money;
    const yd = deliver(y);
    expect(y.player.chars.yun.money - yun0).toBe(yd.payout);
    expect(y.player.chars.kai.money).toBe(kaiY);
    console.log(`[act001] #${o.id} ${o.pickup.name} @ ${o.pickupLabel.zh} → ${o.dropoffLabel.zh} (${prov}) limit ${a.timeLimitS}s; paid fast NT$${money.delta} (tip ${rec.tip}, ${left.toFixed(0)}s left) / +40s NT$${sl.payout} (tip ${recSlow.tip}) / late NT$${lt.payout}; kai ${kai0}→${sim.player.chars.kai.money}; yun +${yd.payout}`);
  });

  it('M1-ACT-002: orders repeat: 5 consecutive orders have distinct pickup/dropoff pairs, all from world POIs and buildings', async () => {
    const sim = await makeSim(19.5, 'kunming', 17);
    run(sim, 0.5);
    const done: string[] = [];
    for (let k = 0; k < 5; k++) {
      let id = sim.delivery.start();
      for (let tries = 0; tries < 30 && id === null; tries++) { run(sim, 1); id = sim.delivery.start(); }
      expect(id, `order ${k}`).not.toBeNull();
      const a = sim.delivery.active!;
      done.push(provenance(a));
      deliver(sim);
      expect(sim.delivery.active).toBeNull();
      run(sim, 3);
    }
    const h = sim.delivery.history;
    expect(h.length).toBe(5);
    const pairs = new Set(h.map((r) => `${r.pickupKey}>${r.dropoffKey}`));
    expect(pairs.size).toBe(5);
    expect(new Set(h.map((r) => r.pickupKey)).size).toBe(5);
    expect(new Set(h.map((r) => r.dropoffKey)).size).toBe(5);
    expect(new Set(h.map((r) => r.name)).size).toBe(5); // not even two shops sharing a pooled name
    for (const r of h) expect(r.pickupKey).not.toBe(r.dropoffKey);
    expect(sim.delivery.offers.length).toBeGreaterThan(0); // and more keep coming
    console.log(`[act002] 5 orders, ${pairs.size} distinct pairs: ${h.map((r, i) => `${r.name} NT$${r.payout} [${done[i]}]`).join(' | ')}`);
  });

  it('M1-ACT-003: crashing the scooter into a wall on the way spills the food: lower condition, lower payout', async () => {
    const mk = async () => { const s = await makeSim(20, 'ximending', 23); run(s, 0.5); s.delivery.accept(s.delivery.offers[0].id); return s; };
    const crash = await mk(), clean = await mk();
    expect(crash.delivery.active!.id).toBe(clean.delivery.active!.id);
    const a = crash.delivery.active!;
    for (const s of [crash, clean]) { tp(s, near(s, a.pickup.x, a.pickup.z, 3)); run(s, 1); expect(s.delivery.active!.stage).toBe('dropoff'); }
    // a wall: a long building edge with 9 m of open ground in front of it
    let start: { x: number; z: number; h: number } | null = null;
    const pp = crash.player.pos;
    for (const b of crash.query.buildingsNear(pp.x, pp.z, 60)) {
      for (let i = 0; i < b.poly.length && !start; i++) {
        const p = b.poly[i], q = b.poly[(i + 1) % b.poly.length];
        const el = Math.hypot(q[0] - p[0], q[1] - p[1]); if (el < 6) continue;
        const nx = (q[1] - p[1]) / el, nz = -(q[0] - p[0]) / el;
        const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
        let clear = true; for (let k = 1; k <= 10; k++) if (crash.query.buildingAt(mx + nx * k, mz + nz * k)) clear = false;
        if (clear) start = { x: mx + nx * 9, z: mz + nz * 9, h: Math.atan2(-nx, -nz) };
      }
      if (start) break;
    }
    expect(start).not.toBeNull();
    const v = crash.spawnVehicle('scooter', start!.x, start!.z, start!.h);
    crash.player.mount(v);
    v.body.setLinvel({ x: Math.sin(start!.h) * 9, y: 0, z: Math.cos(start!.h) * 9 }, true);
    let force = 0; const toasts: string[] = [];
    run(crash, 2, (e) => {
      if (e.type === 'crash' && e.vehicleId === v.id) force = Math.max(force, e.force);
      if (e.type === 'toast') toasts.push(e.key);
    }, { ...inp, throttle: 1 });
    crash.player.dismount();
    run(clean, 2);
    expect(force).toBeGreaterThan(0);
    const cond = crash.delivery.active!.condition;
    expect(cond).toBeLessThan(1);
    expect(clean.delivery.active!.condition).toBe(1);
    expect(toasts).toContain('toast.foodDamaged');
    // the receipt total drops right away
    expect(crash.delivery.payoutNow().total).toBeLessThan(clean.delivery.payoutNow().total);
    const pc = deliver(crash), pk = deliver(clean);
    console.log(`[act003] crash force=${force.toFixed(2)} crashes=${crash.delivery.stats.crashes} condition 1.00→${cond.toFixed(2)}; payout clean NT$${pk.payout} vs crashed NT$${pc.payout}`);
    expect(pc.payout).toBeLessThan(pk.payout);
    expect(crash.delivery.history[0].condition).toBeCloseTo(cond, 5);
  });

  it('M1-ACT-008 (view data): offers are map markers and phone offers; the active order is a BURP receipt with stage, timer and payout', async () => {
    const sim = await makeSim(20, 'ximending', 3);
    run(sim, 0.5);
    let v = view(sim);
    const offerMarkers = v.markers.filter((m) => m.kind === 'delivery');
    expect(v.phone.offers.length).toBeGreaterThanOrEqual(3);
    expect(offerMarkers.length).toBe(v.phone.offers.length);
    for (const o of v.phone.offers) {
      expect(o.restaurantName).not.toBe('');
      expect(o.pickupStreet).toMatch(/號$/);
      expect(o.payout).toBeGreaterThan(40);
      expect(o.timeLimitS).toBeGreaterThan(30);
      expect(offerMarkers.some((m) => m.x === o.pickup[0] && m.z === o.pickup[1])).toBe(true);
    }
    const en = view(sim, 'en').phone.offers[0];
    expect(en.pickupStreet).toMatch(/^No\. \d+, /);
    sim.delivery.accept(v.phone.offers[0].id);
    run(sim, 2);
    v = view(sim);
    const d = v.phone.activeDelivery!;
    expect(d.stage).toBe('pickup');
    expect(d.timeLeftS!).toBeLessThan(d.timeLimitS);
    expect(v.markers.filter((m) => m.kind === 'delivery').length).toBe(0); // the active order draws its own pins
    const o = v.objective!;
    expect(o.storeKey).toBe('brand.burp');
    expect(o.titleKey).toBe('obj.delivery.title');
    expect(o.target).toEqual(d.pickup);
    expect(o.payout).toBe(d.payout);
    expect(o.timerS!).toBeCloseTo(d.timeLeftS!, 5);
    expect(o.lines[0].state).toBe('active');
    expect(v.activity.kind).toBe('delivery');
    const a = sim.delivery.active!;
    sim.player.teleport(a.pickup.x, 1, a.pickup.z);
    run(sim, 1);
    v = view(sim);
    expect(v.phone.activeDelivery!.stage).toBe('dropoff');
    expect(v.objective!.target).toEqual(v.phone.activeDelivery!.dropoff);
    expect(v.objective!.lines.map((l) => l.state)).toEqual(['done', 'active', 'todo']);
    const receipt = v.objective!.lines.map((l) => t(l.key, l.vars)).join(' / ');
    sim.player.teleport(a.dropoff.x, 1, a.dropoff.z);
    run(sim, 1);
    v = view(sim);
    expect(v.phone.activeDelivery).toBeNull();
    expect(v.phone.earnings!.orders).toBe(1);
    expect(v.phone.earnings!.today).toBe(sim.delivery.history[0].payout);
    expect(v.phone.earnings!.log[0].name).toBe(a.pickup.name);
    setLang('zh-TW');
    console.log(`[act008] offers=${offerMarkers.length} markers; receipt "${t(o.titleKey, o.vars)}": ${receipt}; earnings today NT$${v.phone.earnings!.today} (${v.phone.earnings!.orders} order)`);
  });
});
