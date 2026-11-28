// Save games (M1-SAV-001..003). SaveData is the persistent sim state as plain JSON: tick, entity ids, RNG, clock and
// weather, both leads, the player's vehicles, and every SimSystem that implements both serialize() and load(),
// stored under its `name` (systems added later just implement the pair). Ambient traffic, pedestrians and police units
// are not saved: like GTA, they are re-populated around the player on load. Contract (tests/sim/save.test.ts):
//  - serialize → load into a fresh Sim of the same world → serialize is byte-identical;
//  - a loaded sim continues exactly like the original as long as only persistent state is involved;
//  - saves carry `version`; older versions are upgraded by the migrate() chain.
// Physics poses are ground poses (x, z to 1 cm, heading to 1 mrad: Rapier stores f32, so unrounded values would not
// survive a round trip); heights are not saved but re-derived from the ground on load, because settled suspension
// heights can sit within 0.1 mm of a rounding boundary. Plain doubles (clock, heat, timers) are stored exactly, which
// JSON does losslessly.
import type { Sim, SimSystem } from '../Sim';
import type { SimEvent } from '../events';
import { Clock, WEATHER_KINDS, type ClockSave, type WeatherKind } from '../clock/Clock';
import { CHARACTER_IDS, CHARACTER_START, HURT_SAVE_CAP, type CharacterId, type CharacterSave, type PlayerSave } from '../player/Player';
import type { Vehicle, VehicleSave } from '../vehicles/Vehicle';
import { VEHICLES, type VehicleKind } from '../vehicles/tuning';
import { Rng } from '../../core/rng';
import { clamp, DT, roundCm, roundMrad } from '../../core/math';

export const SAVE_VERSION = 1;
/** The single save slot in the browser's localStorage. */
export const SAVE_KEY = 'taipeirush.save.v1';
/** Vehicles kept in a save: the one being ridden, each lead's last ride, then the most recent others. */
export const MAX_SAVED_VEHICLES = 8;
export const SAVE_EPOCH = '1970-01-01T00:00:00.000Z';

export interface SaveData {
  version: number;
  /** wall-clock ISO time of the save (metadata: not part of stateHash) */
  savedAt: string;
  /** sim ticks since the new game started (= played seconds × 60) */
  tick: number;
  /** next entity id (vehicles, crimes) */
  nextId: number;
  /** sim.rng state (sfc32); the weather RNG lives in clock.rng */
  rng: number[];
  clock: ClockSave;
  player: PlayerSave;
  vehicles: VehicleSave[];
  /** SimSystem.name → its serialize() output */
  systems: Record<string, unknown>;
}

export class SaveError extends Error { override name = 'SaveError'; }

type Obj = Record<string, unknown>;
type PersistentSystem = SimSystem & { serialize(): unknown; load(d: unknown): void };
const persistent = (s: SimSystem): s is PersistentSystem => typeof s.serialize === 'function' && typeof s.load === 'function';
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown, def: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : def);
/** Deep copy through JSON: plain data only, no aliasing of live objects, no undefined. */
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

// ------------------------------------------------------------------ serialize / load

export function serializeSim(sim: Sim, opts: { savedAt?: string } = {}): SaveData {
  const vehicles = savedVehicles(sim);
  const kept = new Set(vehicles.map((v) => v.id));
  const player = sim.player.serialize();
  // a lead's "last ride" that is gone (or not kept) is forgotten rather than left dangling
  for (const id of CHARACTER_IDS) { const c = player.chars[id]; if (c.vehicleId !== null && !kept.has(c.vehicleId)) c.vehicleId = null; }
  const systems: Record<string, unknown> = {};
  // canonical key order (systems may rebuild objects on load in a different insertion order)
  for (const s of sim.systems) if (persistent(s)) systems[s.name] = canonical(s.serialize());
  return plain<SaveData>({
    version: SAVE_VERSION, savedAt: opts.savedAt ?? new Date().toISOString(), tick: sim.tick, nextId: sim.nextEntityId, rng: sim.rng.state(),
    clock: sim.clock.serialize(), player, vehicles: vehicles.map((v) => v.serialize()), systems,
  });
}

function savedVehicles(sim: Sim): Vehicle[] {
  const p = sim.player, keep = new Set<number>();
  if (p.mode === 'vehicle' && p.vehicle) keep.add(p.vehicle.id);
  for (const id of CHARACTER_IDS) { const vid = p.chars[id].vehicleId; const v = vid === null ? undefined : sim.vehicles.get(vid); if (v && v.driver !== 'ai') keep.add(v.id); }
  const rest = [...sim.vehicles.values()].filter((v) => v.driver !== 'ai' && !keep.has(v.id)).sort((a, b) => b.id - a.id);
  for (const v of rest) { if (keep.size >= MAX_SAVED_VEHICLES) break; keep.add(v.id); }
  return [...keep].sort((a, b) => a - b).map((id) => sim.vehicles.get(id)!);
}

export interface LoadOptions {
  /** Re-populate ambient traffic and pedestrians around the restored player (default true). */
  repopulate?: boolean;
  /** States for systems the save has no entry for (added after it was written): normally the new-game snapshot, so
   *  nothing from the session being replaced leaks into the loaded game. */
  defaults?: SaveData | null;
}

/** Load a save of any supported version into a Sim of the same world: a fresh one or the running game. */
export function loadSim(sim: Sim, raw: unknown, opts: LoadOptions = {}): SaveData {
  const data = migrate(raw);
  const p = sim.player;
  // transient and ambient state goes: the current ride, police and traffic, pedestrians, the player's vehicles
  if (p.mode === 'vehicle') p.dismount();
  for (const a of [...sim.traffic.agents]) sim.traffic.despawn(a);
  sim.traffic.agents.length = 0;
  sim.peds.peds.length = 0;
  for (const id of [...sim.vehicles.keys()]) sim.removeVehicle(id);
  // persistent state
  sim.tick = data.tick;
  sim.clock.load(data.clock);
  let maxId = 0;
  for (const s of data.vehicles) { sim.spawnVehicle(s.kind, s.x, s.z, s.heading, s.id).load(s); maxId = Math.max(maxId, s.id); }
  sim.nextEntityId = Math.max(data.nextId, maxId + 1);
  p.load(data.player, sim.vehicles);
  for (const s of sim.systems) {
    if (!persistent(s)) continue;
    const d = data.systems[s.name] ?? opts.defaults?.systems[s.name];
    if (d !== undefined) s.load(plain(d));
  }
  // fresh ambient life around the restored player; it draws on sim.rng, so the saved rng state is applied after it
  if (opts.repopulate !== false) { sim.peds.prewarm(); sim.traffic.prewarm(); }
  sim.rng.setState(data.rng);
  sim.events = [];
  return data;
}

// ------------------------------------------------------------------ versions

/** Parse and upgrade a save of any supported version to the current SaveData. Throws SaveError when unreadable. */
export function migrate(raw: unknown): SaveData {
  let o: unknown;
  try { o = typeof raw === 'string' ? JSON.parse(raw) : plain(raw); } catch { throw new SaveError('save is not valid JSON'); }
  if (!isObj(o)) throw new SaveError('save is not an object');
  let v = o.version === undefined ? 0 : o.version;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) throw new SaveError(`bad save version ${String(v)}`);
  if (v > SAVE_VERSION) throw new SaveError(`save version ${v} is newer than this build (${SAVE_VERSION})`);
  let cur: Obj = o;
  for (; v < SAVE_VERSION; v++) cur = MIGRATIONS[v](cur);
  return validate(cur);
}

/** MIGRATIONS[n] upgrades a version-n save to version n + 1. */
const MIGRATIONS: Record<number, (o: Obj) => Obj> = { 0: v0to1 };

/** v0 = the M0 prototype layout (no `version`): flat clock fields, one `player` (the active lead only), no vehicles, no
 *  RNG state, and `systems` with the old stubs: wanted { heat, level, memory, lastSeen }, signals { time } and the
 *  ambient traffic { n } / peds { n } counters, which are no longer persisted. */
function v0to1(o: Obj): Obj {
  const pl = isObj(o.player) ? o.player : {};
  const active: CharacterId = o.character === 'yun' ? 'yun' : 'kai';
  const weather: WeatherKind = WEATHER_KINDS.includes(o.weather as WeatherKind) ? (o.weather as WeatherKind) : 'afterRain';
  const seed = Math.trunc(num(o.seed, 1337));
  // no weather details in v0: a clock built from its fields supplies them (the same presets as a new game)
  const hours = num(o.hours, 21);
  const clock = new Clock(((hours % 24) + 24) % 24, weather, new Rng(seed ^ 0x77));
  clock.state.day = Math.max(0, Math.trunc(num(o.day, 0)));
  const x = num(pl.x, 0), z = num(pl.z, 0), heading = roundMrad(num(pl.heading, 0));
  const chars = {} as Record<CharacterId, CharacterSave>;
  for (const id of CHARACTER_IDS) {
    const me = id === active, start = CHARACTER_START[id];
    // the other lead was not stored: they wait next to you, as at the start of a new game
    chars[id] = {
      x: roundCm(me ? x : x + 3), z: roundCm(me ? z : z + 3), heading,
      money: me ? Math.round(num(pl.money, start.money)) : start.money, debt: me ? Math.round(num(pl.debt, start.debt)) : start.debt,
      stamina: 1, health: me ? clamp(num(pl.health, 1), 0, 1) : 1, vehicleId: null,
    };
  }
  const systems: Obj = {};
  for (const [name, d] of Object.entries(isObj(o.systems) ? o.systems : {})) if (name !== 'traffic' && name !== 'peds') systems[name] = d;
  return {
    version: 1, savedAt: typeof o.savedAt === 'string' ? o.savedAt : SAVE_EPOCH, tick: Math.max(0, Math.trunc(num(o.tick, 0))), nextId: 1,
    rng: new Rng(seed).state(), clock: clock.serialize(), player: { active, mode: 'foot', hurtT: HURT_SAVE_CAP, chars }, vehicles: [], systems,
  };
}

/** Shape check of a current-version save; returns a fresh object holding only the known fields. */
function validate(o: Obj): SaveData {
  const fail = (what: string): never => { throw new SaveError(`invalid save: ${what}`); };
  const fin = (v: unknown, what: string): number => (typeof v === 'number' && Number.isFinite(v) ? v : fail(what));
  const int = (v: unknown, what: string, min = 0): number => { const n = fin(v, what); return Number.isInteger(n) && n >= min ? n : fail(what); };
  const obj = (v: unknown, what: string): Obj => (isObj(v) ? v : fail(what));
  const rng4 = (v: unknown, what: string): number[] => (Array.isArray(v) && v.length === 4 ? v.map((x) => int(x, what, -0x80000000)) : fail(what));
  if (o.version !== SAVE_VERSION) fail('version');
  const c = obj(o.clock, 'clock');
  const h = fin(c.hours, 'clock.hours');
  const clock: ClockSave = {
    hours: h >= 0 && h < 24 ? h : ((h % 24) + 24) % 24, day: int(c.day, 'clock.day'), timeScale: fin(c.timeScale, 'clock.timeScale'),
    weather: WEATHER_KINDS.includes(c.weather as WeatherKind) ? (c.weather as WeatherKind) : fail('clock.weather'),
    rain: fin(c.rain, 'clock.rain'), wetness: fin(c.wetness, 'clock.wetness'), wind: fin(c.wind, 'clock.wind'), cloud: fin(c.cloud, 'clock.cloud'),
    lightning: fin(c.lightning, 'clock.lightning'), nextChange: fin(c.nextChange, 'clock.nextChange'),
    locked: c.locked === true, thunderT: fin(c.thunderT, 'clock.thunderT'), rng: rng4(c.rng, 'clock.rng'),
  };
  const p = obj(o.player, 'player');
  const active: CharacterId = p.active === 'kai' || p.active === 'yun' ? p.active : fail('player.active');
  const mode = p.mode === 'foot' || p.mode === 'vehicle' ? p.mode : fail('player.mode');
  const pc = obj(p.chars, 'player.chars');
  const chars = {} as Record<CharacterId, CharacterSave>;
  for (const id of CHARACTER_IDS) {
    const d = obj(pc[id], `player.chars.${id}`), w = `player.chars.${id}`;
    chars[id] = {
      x: fin(d.x, w), z: fin(d.z, w), heading: fin(d.heading, w), money: fin(d.money, w), debt: fin(d.debt, w),
      stamina: fin(d.stamina, w), health: fin(d.health, w), vehicleId: d.vehicleId === null ? null : int(d.vehicleId, w, 1),
    };
  }
  if (!Array.isArray(o.vehicles)) fail('vehicles');
  const vehicles: VehicleSave[] = (o.vehicles as unknown[]).map((raw, i) => {
    const v = obj(raw, `vehicles[${i}]`), w = `vehicles[${i}]`;
    const kind = typeof v.kind === 'string' && Object.prototype.hasOwnProperty.call(VEHICLES, v.kind) ? (v.kind as VehicleKind) : fail(`${w}.kind`);
    return { id: int(v.id, w, 1), kind, x: fin(v.x, w), z: fin(v.z, w), heading: fin(v.heading, w), color: int(v.color, w), damage: fin(v.damage, w) };
  });
  if (new Set(vehicles.map((v) => v.id)).size !== vehicles.length) fail('duplicate vehicle ids');
  const riding = chars[active].vehicleId;
  if (mode === 'vehicle' && (riding === null || !vehicles.some((v) => v.id === riding))) fail('player rides a vehicle that is not in the save');
  return {
    version: SAVE_VERSION, savedAt: typeof o.savedAt === 'string' ? o.savedAt : SAVE_EPOCH, tick: int(o.tick, 'tick'), nextId: int(o.nextId, 'nextId', 1),
    rng: rng4(o.rng, 'rng'), clock, player: { active, mode, hurtT: fin(p.hurtT, 'player.hurtT'), chars }, vehicles, systems: obj(o.systems, 'systems'),
  };
}

// ------------------------------------------------------------------ hashing

/** JSON with object keys sorted at every level: equal states give equal strings whatever the key insertion order. */
export function canonicalJSON(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined || typeof x === 'function' ? 'null' : canonicalJSON(x))).join(',')}]`;
  const o = v as Obj, parts: string[] = [];
  for (const k of Object.keys(o).sort()) { const x = o[k]; if (x !== undefined && typeof x !== 'function') parts.push(`${JSON.stringify(k)}:${canonicalJSON(x)}`); }
  return `{${parts.join(',')}}`;
}

/** Stable 64-bit hash (16 hex digits) of a save's canonical JSON, ignoring the wall-clock `savedAt`. */
export function stateHash(save: SaveData): string {
  const { savedAt: _savedAt, ...state } = save;
  const s = canonicalJSON(state);
  // cyrb53-style: two multiplicative 32-bit lanes with a cross-mixing finaliser
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const ch = s.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

// ------------------------------------------------------------------ storage, autosave, title-screen summary

/** Minimal key-value storage: window.localStorage in the browser, an in-memory shim in Node tests. */
export interface SaveStorage { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }

/** window.localStorage when usable; null in Node, in sandboxed iframes or with site data blocked. */
export function browserStorage(): SaveStorage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/** The single save slot on a storage backend. The stored text is parsed + migrated once per distinct string. */
export class SaveSlot {
  private cache: { raw: string; data: SaveData | null } | null = null;
  constructor(private readonly storage: SaveStorage | null, readonly key = SAVE_KEY) {}

  private parsed(): SaveData | null {
    let raw: string | null;
    try { raw = this.storage?.getItem(this.key) ?? null; } catch { return null; }
    if (raw === null) return null;
    if (this.cache?.raw !== raw) {
      let data: SaveData | null;
      try { data = migrate(raw); } catch { data = null; } // corrupt, or written by a newer build: treated as no save
      this.cache = { raw, data };
    }
    return this.cache.data;
  }

  /** The stored save upgraded to the current version (a copy), or null when there is none or it is unreadable. */
  read(): SaveData | null { const d = this.parsed(); return d ? plain(d) : null; }
  has(): boolean { return this.parsed() !== null; }
  /** False when storage is missing, blocked or full. */
  write(data: SaveData): boolean {
    if (!this.storage) return false;
    try { this.storage.setItem(this.key, canonicalJSON(data)); return true; } catch { return false; }
  }
  clear(): void { try { this.storage?.removeItem(this.key); } catch { /* blocked */ } this.cache = null; }
}

/** `activity` states of the delivery system that mean an order was completed (canonical: 'complete'). */
const DELIVERY_DONE = new Set(['complete', 'completed', 'delivered', 'deliver']);

/** Autosave triggers (M1-SAV-002): a completed mission, or a completed delivery order. */
export function isAutosaveEvent(e: SimEvent): boolean {
  return e.type === 'missionComplete' || (e.type === 'activity' && e.kind === 'delivery' && DELIVERY_DONE.has(e.state));
}

/** Writes the slot at the end of every tick whose events contain an autosave trigger. Call right after Sim.step()
 *  (before anything consumes the tick's events: a successful save adds a 'toast.autosaved' toast event). */
export class Autosaver {
  enabled = true;
  saves = 0;
  /** Why the last autosave failed (a system's serialize() threw); the game keeps running either way. */
  lastError: string | null = null;
  constructor(private readonly slot: SaveSlot, private readonly now: () => string = () => new Date().toISOString()) {}

  afterStep(sim: Sim): boolean {
    if (!this.enabled || !sim.events.some(isAutosaveEvent)) return false;
    let data: SaveData;
    try { data = serializeSim(sim, { savedAt: this.now() }); } catch (e) { this.lastError = String(e); return false; }
    if (!this.slot.write(data)) return false;
    this.saves++;
    sim.emit({ type: 'toast', key: 'toast.autosaved' });
    return true;
  }
}

/** Title-screen save slip data (src/ui SaveSummaryView minus the street name, which the game looks up on the map).
 *  `progress` is systems.missions.progress (0..1 main story) when the mission system provides it. */
export interface SaveSummary { character: CharacterId; x: number; z: number; day: number; hours: number; weather: WeatherKind; money: number; debt: number; playedS: number; progress: number }

export function summarizeSave(d: SaveData): SaveSummary {
  const me = d.player.chars[d.player.active];
  const m = d.systems.missions;
  const progress = isObj(m) ? clamp(num(m.progress, 0), 0, 1) : 0;
  return { character: d.player.active, x: me.x, z: me.z, day: d.clock.day, hours: d.clock.hours, weather: d.clock.weather, money: me.money, debt: me.debt, playedS: d.tick * DT, progress };
}

/** Deep copy with object keys sorted, so save JSON is byte-identical whatever order a system built its objects in. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]));
  return v;
}
