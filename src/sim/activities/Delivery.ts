// 飽嗝外送 BURP (M1-ACT-001..003, M1-ACT-008 data). Orders come from real eatery POIs — picked up at the shopfront
// that carries the POI's sign — and go to apartment doors or shops 150–700 m away. Accept in the phone, pick up
// (≤ 6 m, on foot or < 3 m/s), deliver against a timer; crashes and bumps on the way spill the food (condition 0..1)
// and cut the payout (distance base + rain/late-night bonus + tip by time left and condition). Money goes to the
// active lead. Private RNG stream seeded from sim.rng's state (offers never change what other systems roll).
import type { Sim, SimSystem } from '../Sim';
import type { InputFrame } from '../input';
import type { SimEvent } from '../events';
import type { CharacterId } from '../player/Player';
import type { PoiKind, WorldData } from '../world/types';
import type { WorldQuery } from '../world/WorldQuery';
import { Rng } from '../../core/rng';
import { DT, clamp } from '../../core/math';
import { EventCursor } from '../EventCursor';
import { addressLoc, gameMinOf, houseNumber, streetIndex, type Address, type Loc, type StreetIndex } from '../social/streets';

export interface DeliverySpot {
  /** stable id: 'p:<poiId>' (shopfront of a POI) or 'h:<buildingId>:<edge>' (apartment door) */
  key: string; kind: 'eatery' | 'home' | 'shop';
  x: number; z: number; poiId: number; buildingId: number; floors: number;
  /** POI name (shops/eateries), '' for homes */
  name: string; poiKind: PoiKind | null;
  /** opening hours [from, to) in clock hours, to may exceed 24 (eateries) */
  open: [number, number];
}
export interface DeliveryOrder {
  id: number; pickup: DeliverySpot; dropoff: DeliverySpot;
  pickupAddr: Address; dropoffAddr: Address; pickupLabel: Loc; dropoffLabel: Loc;
  /** straight-line pickup -> dropoff (m) */
  dist: number;
  /** NT$: distance base, rain / late-night / dinner-rush bonus */
  base: number; bonus: number;
  timeLimitS: number; expiresS: number; generosity: number; createdGameMin: number;
}
export interface ActiveDelivery extends DeliveryOrder {
  stage: 'pickup' | 'dropoff'; timeLeftS: number; condition: number; owner: CharacterId; acceptedS: number;
  late: boolean; pinged: boolean; dwell: number; crashes: number;
}
export interface DeliveryRecord { id: number; name: string; payout: number; tip: number; condition: number; late: boolean; atGameMin: number; day: number; pickupKey: string; dropoffKey: string; pickupPoi: number }

/** Arrival rule (acceptance M1-ACT-001): within 6 m, on foot or slower than 3 m/s, for half a second. */
export const ARRIVE_R = 6, ARRIVE_V = 3, ARRIVE_DWELL = 0.5;
export const DROP_MIN = 150, DROP_MAX = 700;
const OFFER_RADIUS = 650, OFFER_KEEP = 900, TARGET_OFFERS = 4, CANCEL_AFTER_S = 90;

const EATERY = new Set<PoiKind>(['restaurant', 'fastfood', 'drinks', 'cafe', 'stall']);
const SHOP_DROP = new Set<PoiKind>(['hotel', 'ktv', 'hair', 'clothes', 'shoes', 'toys', 'shop', 'cinema', 'massage', 'eyeglasses', 'lottery', 'clinic', 'pharmacy', 'hardware', 'bank', 'herbal', 'religious_goods']);
const HOME_STYLES = new Set(['apartment70', 'apartment90', 'tower', 'shophouse']);
// eatery-kind POIs whose (generated) name is really food; world names are pooled, so a 'fastfood' POI may carry a
// barber's name — those never become pickups
const FOOD_NAME = /麵|飯|粥|熱炒|便當|水餃|鍋貼|海產|擔仔|當歸|藥燉|豆花|豆漿|早餐|飯糰|蛋餅|麻油|雞排|炸雞|鹹酥雞|胡椒餅|割包|臭豆腐|甜不辣|魯味|肉圓|碗粿|肉粽|冰|茶|飲|奶|汁|咖啡|甜點|鬆餅|霜淇淋|漢堡|蚵仔煎|米粉|滷肉/;
const NOT_FOOD = /飯店|藥局|藥房|藥行|茶行|旅/;

/** Opening hours from what the shop sells (breakfast early, 宵夜 snacks and 熱炒 late). */
export function openHours(name: string): [number, number] {
  if (/早餐|蛋餅|飯糰|豆漿/.test(name)) return [5, 12];
  if (/粥|熱炒|海產/.test(name)) return [17, 29];
  if (/鹹酥雞|雞排|炸雞|臭豆腐|甜不辣|胡椒餅|魯味|麻油雞|當歸|藥燉/.test(name)) return [16, 28];
  if (/茶|飲|奶|汁|咖啡|冰|霜淇淋/.test(name)) return [10, 24];
  if (/豆花|甜點|鬆餅/.test(name)) return [11, 23.5];
  return [10.5, 22.5];
}
export const isOpen = (o: [number, number], h: number): boolean => (h >= o[0] && h < o[1]) || (o[1] > 24 && h < o[1] - 24);

interface Spots { eateries: DeliverySpot[]; homes: DeliverySpot[]; shops: DeliverySpot[]; grid: Map<number, number[]>; shopGrid: Map<number, number[]> }
const GCELL = 100;
const gkey = (x: number, z: number): number => (Math.floor(x / GCELL) + 512) * 1024 + (Math.floor(z / GCELL) + 512);
const spotCache = new WeakMap<WorldData, Spots>();

/** Pickup and dropoff candidates from world data (computed once per world). */
export function deliverySpots(world: WorldData, query: WorldQuery): Spots {
  const cached = spotCache.get(world);
  if (cached) return cached;
  const signs = new Map<string, { x: number; z: number; rot: number }[]>();
  for (const c of world.chunks.values()) for (const s of c.signs) {
    if (s.kind !== 'horizontal' && s.kind !== 'storefront') continue;
    const k = `${s.building}|${s.text}`; const l = signs.get(k); if (l) l.push(s); else signs.set(k, [s]);
  }
  const floorsOf = new Map<number, number>();
  for (const c of world.chunks.values()) for (const b of c.buildings) floorsOf.set(b.id, b.floors);
  const outside = (x: number, z: number) => !query.buildingAt(x, z) && query.inBounds(x, z, -15);
  const front = (poi: { building: number; nameZh: string; x: number; z: number }): [number, number] | null => {
    const l = signs.get(`${poi.building}|${poi.nameZh}`);
    if (!l) return null;
    let s = l[0];
    for (const o of l) if (Math.hypot(o.x - poi.x, o.z - poi.z) < Math.hypot(s.x - poi.x, s.z - poi.z)) s = o;
    for (const d of [1.6, 2.4, 3.4]) { const x = s.x + Math.sin(s.rot) * d, z = s.z + Math.cos(s.rot) * d; if (outside(x, z)) return [x, z]; }
    return null;
  };
  const eateries: DeliverySpot[] = [], shops: DeliverySpot[] = [], homes: DeliverySpot[] = [];
  const seen = new Set<string>();
  const pois = [...world.chunks.values()].flatMap((c) => c.pois).sort((a, b) => a.id - b.id);
  for (const p of pois) {
    if (!p.nameZh || seen.has(`${p.building}|${p.nameZh}`)) continue;
    const food = EATERY.has(p.kind) && FOOD_NAME.test(p.nameZh) && !NOT_FOOD.test(p.nameZh);
    if (!food && !SHOP_DROP.has(p.kind)) continue;
    const at = front(p);
    if (!at) continue;
    seen.add(`${p.building}|${p.nameZh}`);
    const spot: DeliverySpot = { key: `p:${p.id}`, kind: food ? 'eatery' : 'shop', x: at[0], z: at[1], poiId: p.id, buildingId: p.building, floors: floorsOf.get(p.building) ?? 2,
      name: p.nameZh, poiKind: p.kind, open: food ? openHours(p.nameZh) : [0, 24] };
    (food ? eateries : shops).push(spot);
  }
  for (const c of [...world.chunks.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) for (const b of c.buildings) {
    if (!HOME_STYLES.has(b.style) || !b.front.length) continue;
    for (const e of b.front) {
      const p = b.poly[e], q = b.poly[(e + 1) % b.poly.length];
      const el = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (el < 3) continue;
      const nx = (q[1] - p[1]) / el, nz = -(q[0] - p[0]) / el; // outward normal
      const x = (p[0] + q[0]) / 2 + nx * 1.6, z = (p[1] + q[1]) / 2 + nz * 1.6;
      if (!outside(x, z)) continue;
      homes.push({ key: `h:${b.id}:${e}`, kind: 'home', x, z, poiId: -1, buildingId: b.id, floors: b.floors, name: '', poiKind: null, open: [0, 24] });
    }
  }
  const index = (l: DeliverySpot[]) => { const g = new Map<number, number[]>(); l.forEach((s, i) => { const k = gkey(s.x, s.z); const a = g.get(k); if (a) a.push(i); else g.set(k, [i]); }); return g; };
  const out: Spots = { eateries, homes, shops, grid: index(homes), shopGrid: index(shops) };
  spotCache.set(world, out);
  return out;
}

const round5 = (v: number): number => Math.round(v / 5) * 5;
const ceil10 = (v: number): number => Math.ceil(v / 10) * 10;

export class DeliverySystem implements SimSystem {
  readonly name = 'delivery';
  offers: DeliveryOrder[] = [];
  active: ActiveDelivery | null = null;
  history: DeliveryRecord[] = [];
  stats = { offered: 0, accepted: 0, delivered: 0, late: 0, failed: 0, earned: 0, crashes: 0 };
  /** sim seconds (real time at 60 Hz) */
  simS = 0;
  readonly spots: Spots;
  private rng: Rng;
  private readonly streets: StreetIndex;
  private readonly cursor = new EventCursor();
  private nextId = 2047;
  private offerT = 0;
  private recentPick: string[] = [];
  private recentNames: string[] = [];
  private recentDrop: string[] = [];
  private hitWinS = -1e9;
  private hitWinPen = 0;

  constructor(private readonly sim: Sim) {
    const s = sim.rng.state();
    this.rng = new Rng((s[1] ^ Math.imul(s[3], 0x85ebca6b) ^ 0xb0b0) >>> 0);
    this.streets = streetIndex(sim.world, sim.query);
    this.spots = deliverySpots(sim.world, sim.query);
    for (let i = 0; i < 3; i++) this.refill();
    this.offerT = this.rng.range(6, 14);
    this.cursor.attach(sim);
  }

  // ------------------------------------------------------------------ actions (phone app / Game hooks)
  /** Accept an offer from the BURP app. */
  accept(id: number): boolean {
    if (this.active) return false;
    const i = this.offers.findIndex((o) => o.id === id);
    if (i < 0) return false;
    const o = this.offers[i];
    this.offers.splice(i, 1);
    const pp = this.sim.player.pos;
    const limit = Math.max(o.timeLimitS, this.limitFor(Math.hypot(o.pickup.x - pp.x, o.pickup.z - pp.z), o.dist));
    this.active = { ...o, timeLimitS: limit, stage: 'pickup', timeLeftS: limit, condition: 1, owner: this.sim.player.active, acceptedS: this.simS, late: false, pinged: false, dwell: 0, crashes: 0 };
    // repeat orders vary: the last 6 restaurants and 10 doors are not offered again
    this.recentPick = [...this.recentPick, o.pickup.key].slice(-6);
    this.recentNames = [...this.recentNames, o.pickup.name].slice(-4);
    this.recentDrop = [...this.recentDrop, o.dropoff.key].slice(-10);
    this.stats.accepted++;
    this.sim.emit({ type: 'activity', kind: 'delivery', state: 'accept', value: o.id });
    const k = this.rng.int(0, 3);
    this.customer(`msg.cust.accept.${k}`, k === 0 ? { place: o.dropoffLabel } : undefined);
    return true;
  }

  /** "Go online": make sure there are offers and take the nearest one. Returns the accepted order id. */
  start(): number | null {
    if (this.active) return this.active.id;
    for (let i = 0; i < 3 && this.offers.length < 3; i++) this.refill();
    const pp = this.sim.player.pos;
    let best: DeliveryOrder | null = null;
    for (const o of this.offers) if (!best || Math.hypot(o.pickup.x - pp.x, o.pickup.z - pp.z) < Math.hypot(best.pickup.x - pp.x, best.pickup.z - pp.z)) best = o;
    return best && this.accept(best.id) ? best.id : null;
  }

  /** Offer list price: base + bonus + the tip for an intact meal delivered with half the time left. */
  quote(o: DeliveryOrder): number { return Math.round(o.base + o.bonus) + Math.round(o.generosity * 24); }

  /** Current payout of the active order if it were delivered now (receipt total). */
  payoutNow(): { total: number; tip: number } {
    const a = this.active;
    return a ? this.payout(a) : { total: 0, tip: 0 };
  }

  earningsToday(): { today: number; orders: number } {
    const day = this.sim.clock.state.day;
    let today = 0, orders = 0;
    for (const r of this.history) if (r.day === day) { today += r.payout; orders++; }
    return { today, orders };
  }

  // ------------------------------------------------------------------ step
  step(sim: Sim, _input: InputFrame): void {
    void _input;
    this.simS += DT;
    this.cursor.take(sim, (e) => this.onEvent(sim, e));
    const pp = sim.player.pos;
    if (sim.tick % 30 === 0) this.offers = this.offers.filter((o) => o.expiresS > this.simS && Math.hypot(o.pickup.x - pp.x, o.pickup.z - pp.z) < OFFER_KEEP);
    this.offerT -= DT;
    if (this.offerT <= 0) { this.offerT = this.rng.range(8, 20); if (this.offers.length < TARGET_OFFERS) this.refill(); }
    const a = this.active;
    if (!a) return;
    a.timeLeftS -= DT;
    if (!a.pinged && a.stage === 'dropoff' && a.timeLeftS < a.timeLimitS * 0.25) { a.pinged = true; this.customer('msg.cust.late.0'); }
    if (!a.late && a.timeLeftS < 0) {
      a.late = true; this.stats.late++;
      sim.emit({ type: 'activity', kind: 'delivery', state: 'late', value: a.id });
      sim.emit({ type: 'toast', key: 'toast.deliveryLate' });
      this.customer('msg.cust.late.1');
    }
    if (a.timeLeftS < -CANCEL_AFTER_S) { this.fail(sim, a); return; }
    const p = sim.player;
    const speed = p.mode === 'vehicle' && p.vehicle ? Math.abs(p.vehicle.speed) : Math.abs(p.speed);
    const tg = a.stage === 'pickup' ? a.pickup : a.dropoff;
    if (Math.hypot(pp.x - tg.x, pp.z - tg.z) <= ARRIVE_R && speed < ARRIVE_V) a.dwell += DT; else a.dwell = 0;
    if (a.dwell < ARRIVE_DWELL) return;
    a.dwell = 0;
    if (a.stage === 'pickup') {
      a.stage = 'dropoff';
      sim.emit({ type: 'activity', kind: 'delivery', state: 'pickup', value: a.id });
      sim.emit({ type: 'subtitle', speaker: 'npc.vendor', key: `bark.pickup.${this.rng.int(0, 2)}`, duration: 2.6 });
    } else this.complete(sim, a);
  }

  private onEvent(sim: Sim, e: SimEvent): void {
    const a = this.active;
    if (!a || a.stage !== 'dropoff') return;
    let pen: number;
    if (e.type === 'crash') {
      const pv = sim.player.vehicle;
      if (!pv || pv.id !== e.vehicleId) return;
      // a bumpy ride through a 騎樓 jostles the bag a little; real impacts spill it
      pen = e.other === 'kerb' ? 0.01 : clamp(e.force * 0.55, 0.03, 0.45);
    } else if (e.type === 'pedHit') pen = 0.06;
    else return;
    // one impact spans several contact ticks: within half a second only the strongest one counts
    const before = a.condition;
    if (this.simS - this.hitWinS < 0.5) {
      if (pen > this.hitWinPen) { a.condition = Math.max(0, a.condition - (pen - this.hitWinPen)); this.hitWinPen = pen; }
    } else {
      this.hitWinS = this.simS; this.hitWinPen = pen;
      a.condition = Math.max(0, a.condition - pen);
      a.crashes++; this.stats.crashes++;
      sim.emit({ type: 'toast', key: 'toast.foodDamaged', vars: { pct: Math.round(a.condition * 100) } });
    }
    if (a.condition < before) sim.emit({ type: 'activity', kind: 'delivery', state: 'damage', value: a.condition });
  }

  private payout(a: ActiveDelivery): { total: number; tip: number } {
    const frac = clamp(a.timeLeftS / Math.max(1, a.timeLimitS), 0, 1);
    let pay = a.base * (0.45 + 0.55 * a.condition) + a.bonus;
    if (a.late) pay *= 0.6;
    const tip = a.late || a.condition < 0.5 ? 0 : Math.round(a.generosity * (8 + 32 * frac) * a.condition);
    return { total: Math.round(pay) + tip, tip };
  }

  private complete(sim: Sim, a: ActiveDelivery): void {
    const { total, tip } = this.payout(a);
    const ch = sim.player.chars[sim.player.active];
    ch.money += total;
    this.stats.delivered++; this.stats.earned += total;
    const c = sim.clock.state;
    this.history.push({ id: a.id, name: a.pickup.name, payout: total, tip, condition: a.condition, late: a.late, atGameMin: gameMinOf(c), day: c.day, pickupKey: a.pickup.key, dropoffKey: a.dropoff.key, pickupPoi: a.pickup.poiId });
    if (this.history.length > 40) this.history.shift();
    this.active = null;
    sim.emit({ type: 'money', delta: total, reason: 'delivery' });
    sim.emit({ type: 'activity', kind: 'delivery', state: 'deliver', value: total });
    const bad = a.condition < 0.6;
    sim.emit({ type: 'subtitle', speaker: 'char.customer', key: bad ? 'bark.dropoffBad.0' : a.late ? 'bark.dropoffLate.0' : `bark.dropoff.${this.rng.int(0, 2)}`, duration: 2.6 });
    const rain = sim.clock.weather.rain > 0.3;
    this.customer(bad ? `msg.cust.damaged.${this.rng.int(0, 1)}` : a.late ? 'msg.cust.lateDone' : rain ? 'msg.cust.thanksRain' : `msg.cust.thanks.${this.rng.int(0, 1)}`, undefined, a.owner);
    this.offerT = Math.min(this.offerT, 2);
  }

  private fail(sim: Sim, a: ActiveDelivery): void {
    this.active = null;
    this.stats.failed++;
    sim.emit({ type: 'activity', kind: 'delivery', state: 'fail', value: a.id });
    sim.emit({ type: 'toast', key: 'toast.deliveryCancel' });
    this.customer('msg.cust.cancel', undefined, a.owner);
  }

  private customer(key: string, loc?: Record<string, Loc>, owner?: CharacterId): void {
    this.sim.social?.postMessage('customer', 'char.customer', key, undefined, false, { owner: owner ?? this.active?.owner ?? this.sim.player.active, loc });
  }

  // ------------------------------------------------------------------ offers
  private limitFor(toPickup: number, leg: number): number { return ceil10(30 + ((toPickup + leg) * 1.5) / 7); }

  /** Generate one offer near the player (eatery open now -> door / shop 150–700 m away), if possible. */
  private refill(): DeliveryOrder | null {
    const sim = this.sim, pp = sim.player.pos, h = sim.clock.state.hours;
    const taken = new Set([...this.recentPick, ...this.offers.map((o) => o.pickup.key), ...(this.active ? [this.active.pickup.key] : [])]);
    // world shop names are pooled (two 「順利豆花總店」 blocks apart): recent names are skipped too
    const names = new Set([...this.recentNames, ...this.offers.map((o) => o.pickup.name), ...(this.active ? [this.active.pickup.name] : [])]);
    const cands: DeliverySpot[] = [], w: number[] = [];
    for (const r of this.spots.eateries) {
      if (taken.has(r.key) || names.has(r.name) || !isOpen(r.open, h)) continue;
      const d = Math.hypot(r.x - pp.x, r.z - pp.z);
      if (d > OFFER_RADIUS) continue;
      cands.push(r); w.push(1 / (60 + d));
    }
    if (!cands.length) return null;
    for (let tries = 0; tries < 4; tries++) {
      const r = this.rng.weighted(cands, w);
      const drop = this.pickDropoff(r);
      if (!drop) continue;
      const o = this.makeOrder(r, drop);
      this.offers.push(o);
      this.stats.offered++;
      return o;
    }
    return null;
  }

  private pickDropoff(from: DeliverySpot): DeliverySpot | null {
    const used = new Set([...this.recentDrop, ...this.offers.map((o) => o.dropoff.key), ...(this.active ? [this.active.dropoff.key] : [])]);
    const q = this.sim.query;
    for (let t = 0; t < 24; t++) {
      const D = this.rng.range(DROP_MIN + 20, DROP_MAX - 20), ang = this.rng.range(0, Math.PI * 2);
      const tx = from.x + Math.sin(ang) * D, tz = from.z + Math.cos(ang) * D;
      if (!q.inBounds(tx, tz, -20)) continue;
      const shop = this.rng.chance(0.25);
      const list = shop ? this.spots.shops : this.spots.homes, grid = shop ? this.spots.shopGrid : this.spots.grid;
      let best: DeliverySpot | null = null, bd = shop ? 140 : 90;
      for (let gx = -1; gx <= 1; gx++) for (let gz = -1; gz <= 1; gz++) for (const i of grid.get(gkey(tx + gx * GCELL, tz + gz * GCELL)) ?? []) {
        const s = list[i];
        const d = Math.hypot(s.x - tx, s.z - tz);
        if (d >= bd || s.buildingId === from.buildingId || used.has(s.key)) continue;
        const span = Math.hypot(s.x - from.x, s.z - from.z);
        if (span < DROP_MIN || span > DROP_MAX) continue;
        best = s; bd = d;
      }
      if (!best) continue;
      // reachable from the street: a lane within 30 m or a named (pedestrian) street within 18 m
      if (!q.nearestLane(best.x, best.z, 30) && (this.streets.nearest(best.x, best.z)?.d ?? 99) > 18) continue;
      return best;
    }
    return null;
  }

  private addressOf(s: DeliverySpot): Address {
    const hit = this.streets.nearest(s.x, s.z);
    const street: Loc = hit ? hit.name : { zh: '', en: '' };
    const num = hit ? houseNumber(hit) : 1 + (s.buildingId % 200);
    if (s.kind === 'home') return { street, num, floor: this.rng.int(2, clamp(s.floors, 2, 12)) };
    if (s.kind === 'shop') return { street, num, name: s.name };
    return { street, num };
  }

  private makeOrder(r: DeliverySpot, drop: DeliverySpot): DeliveryOrder {
    const sim = this.sim, pp = sim.player.pos, c = sim.clock;
    const dist = Math.hypot(drop.x - r.x, drop.z - r.z);
    const h = c.state.hours;
    const bonus = (c.weather.rain > 0.3 ? 20 : 0) + (h >= 22 || h < 2 ? 10 : 0) + (h >= 17.5 && h < 19.5 ? 10 : 0);
    const pickupAddr = this.addressOf(r), dropoffAddr = this.addressOf(drop);
    return {
      id: this.nextId++, pickup: r, dropoff: drop, pickupAddr, dropoffAddr, pickupLabel: addressLoc(pickupAddr), dropoffLabel: addressLoc(dropoffAddr),
      dist, base: round5(40 + 0.08 * dist), bonus, timeLimitS: this.limitFor(Math.hypot(r.x - pp.x, r.z - pp.z), dist),
      expiresS: this.simS + this.rng.range(150, 260), generosity: this.rng.range(0.8, 1.25), createdGameMin: gameMinOf(c.state),
    };
  }

  // ------------------------------------------------------------------ save
  serialize(): unknown {
    return JSON.parse(JSON.stringify({ v: 1, simS: this.simS, nextId: this.nextId, rng: this.rng.state(), offerT: this.offerT, offers: this.offers, active: this.active,
      history: this.history, recentPick: this.recentPick, recentNames: this.recentNames, recentDrop: this.recentDrop, stats: this.stats }));
  }

  load(d: unknown): void {
    const o = d as Partial<{ v: number; simS: number; nextId: number; rng: number[]; offerT: number; offers: DeliveryOrder[]; active: ActiveDelivery | null; history: DeliveryRecord[];
      recentPick: string[]; recentNames: string[]; recentDrop: string[]; stats: DeliverySystem['stats'] }> | null;
    if (!o || o.v !== 1) return;
    const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
    this.simS = o.simS ?? 0; this.nextId = o.nextId ?? this.nextId; this.offerT = o.offerT ?? 5;
    if (Array.isArray(o.rng) && o.rng.length === 4) this.rng.setState(o.rng);
    this.offers = copy(o.offers ?? []); this.active = o.active ? copy(o.active) : null; this.history = copy(o.history ?? []);
    this.recentPick = [...(o.recentPick ?? [])]; this.recentNames = [...(o.recentNames ?? [])]; this.recentDrop = [...(o.recentDrop ?? [])];
    if (o.stats) this.stats = { ...this.stats, ...o.stats };
  }
}
