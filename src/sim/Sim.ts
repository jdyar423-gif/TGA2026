// Sim root: owns physics, clock, player, vehicles and (M1) traffic/peds/wanted/missions. Fixed 60 Hz.
import type { WorldData } from './world/types';
import { WorldQuery } from './world/WorldQuery';
import { initRapier, Physics } from './physics/Physics';
import { Vehicle } from './vehicles/Vehicle';
import type { VehicleKind } from './vehicles/tuning';
import { Player, type CharacterId } from './player/Player';
import { Clock, type WeatherKind } from './clock/Clock';
import type { InputFrame } from './input';
import { neutralInput } from './input';
import { groundRing } from './world/buildingGeom';
import { pointInPolygon } from '../core/geom';
import type { SimEvent } from './events';
import { Rng } from '../core/rng';
import { SignalSystem } from './traffic/Signals';
import { PedSystem } from './peds/PedSystem';
import { GarbageSystem } from './peds/Garbage';
import { TrafficSystem } from './traffic/Traffic';
import { WantedSystem } from './wanted/Wanted';
import { OffenseSystem } from './player/Offenses';
import { MissionSystem } from './missions/Missions';
import { RaceSystem } from './activities/Race';
import { ClawSystem } from './activities/Claw';
import { SocialSystem } from './social/Social';
import { DeliverySystem } from './activities/Delivery';
import { DT } from '../core/math';

export interface SimOptions { seed: number; world: WorldData; startTime?: number; weather?: WeatherKind; character?: CharacterId; spawn?: string }

export interface SimSystem {
  readonly name: string;
  step(sim: Sim, input: InputFrame): void;
  serialize?(): unknown;
  load?(data: unknown): void;
}

export class Sim {
  readonly world: WorldData;
  readonly query: WorldQuery;
  readonly phys: Physics;
  readonly clock: Clock;
  readonly rng: Rng;
  readonly player: Player;
  readonly vehicles = new Map<number, Vehicle>();
  readonly systems: SimSystem[] = [];
  signals!: SignalSystem;
  peds!: PedSystem;
  garbage!: GarbageSystem;
  traffic!: TrafficSystem;
  wanted!: WantedSystem;
  offenses!: OffenseSystem;
  missions!: MissionSystem;
  race!: RaceSystem;
  claw!: ClawSystem;
  social!: SocialSystem;
  delivery!: DeliverySystem;
  events: SimEvent[] = [];
  tick = 0;
  simMs = 0;
  private nextId = 1;
  private prevInteract = false;
  private prevSwitch = false;
  private prevHorn = false;
  private exitHold = 0;
  lastInput: InputFrame = neutralInput();

  static async create(opts: SimOptions): Promise<Sim> {
    await initRapier();
    return new Sim(opts);
  }

  private constructor(opts: SimOptions) {
    this.world = opts.world;
    this.rng = new Rng(opts.seed);
    this.query = new WorldQuery(opts.world);
    this.phys = new Physics(opts.world);
    this.clock = new Clock(opts.startTime ?? 21, opts.weather ?? 'afterRain', new Rng(opts.seed ^ 0x77));
    const sp = opts.world.manifest.places.find((p) => p.id === (opts.spawn ?? 'ximending')) ?? opts.world.manifest.places[0];
    this.player = new Player(this.phys, sp?.x ?? 0, sp?.z ?? 0, sp?.heading ?? 0);
    if (opts.character) this.player.active = opts.character;
    this.signals = new SignalSystem(this);
    this.peds = new PedSystem(this);
    this.traffic = new TrafficSystem(this);
    this.wanted = new WantedSystem(this);
    this.offenses = new OffenseSystem();
    this.garbage = new GarbageSystem(this);
    this.missions = new MissionSystem(this);
    this.race = new RaceSystem(this);
    this.claw = new ClawSystem(this);
    this.social = new SocialSystem(this);
    this.delivery = new DeliverySystem(this);
    // order: missions may post messages; social reads this tick's crime/report/mission events after them
    this.systems.push(this.signals, this.traffic, this.peds, this.garbage, this.offenses, this.wanted, this.missions, this.race, this.claw, this.social, this.delivery);
  }

  newId(): number { return this.nextId++; }
  /** Entity id counter (vehicles, crimes); save games restore it so restored ids never collide with new ones. */
  get nextEntityId(): number { return this.nextId; }
  set nextEntityId(n: number) { this.nextId = n; }

  /** `id` is only passed when restoring a saved vehicle (src/sim/save). */
  spawnVehicle(kind: VehicleKind, x: number, z: number, heading: number, id = this.newId()): Vehicle {
    const v = new Vehicle(id, kind, this.phys, x, z, heading);
    this.vehicles.set(v.id, v);
    return v;
  }

  removeVehicle(id: number): void {
    const v = this.vehicles.get(id); if (!v) return;
    if (this.player.vehicle === v) this.player.dismount();
    v.dispose(); this.vehicles.delete(id);
  }

  /** Is (x,z) inside a building's walls (an arcade's covered walkway counts as outside)? */
  insideWalls(x: number, z: number): boolean {
    const b = this.query.buildingAt(x, z);
    return !!b && (b.arcade.length === 0 || pointInPolygon(x, z, groundRing(b)));
  }

  /** Nearest point to (x,z) that is not inside walls and has room to stand — teleports never drop anyone into (or
   *  against) a building (rings of 0.75 m out to 30 m; falls back to the point itself). */
  clearSpot(x: number, z: number): [number, number] {
    // outside the footprints AND physically roomy: a capsule spawned against a wall collider sticks in it for good
    const roomy = (px: number, pz: number): boolean => {
      if (this.insideWalls(px, pz)) return false;
      for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; if (this.phys.rayStatic(px, 0.9, pz, Math.sin(a), 0, Math.cos(a), 0.65) < 0.65) return false; }
      return true;
    };
    if (roomy(x, z)) return [x, z];
    for (let r = 0.75; r <= 30; r += 0.75) {
      const n = Math.max(8, Math.round(r * 6));
      for (let k = 0; k < n; k++) { const a = (k / n) * Math.PI * 2, px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r; if (roomy(px, pz)) return [px, pz]; }
    }
    return [x, z];
  }

  nearestVehicle(x: number, z: number, maxD: number): Vehicle | null {
    let best: Vehicle | null = null, bd = maxD;
    for (const v of this.vehicles.values()) {
      if (v.driver === 'ai') continue;
      const p = v.position(); const d = Math.hypot(p.x - x, p.z - z);
      if (d < bd) { bd = d; best = v; }
    }
    return best;
  }

  emit(e: SimEvent): void { this.events.push(e); }

  step(input: InputFrame): void {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    this.events = [];
    this.lastInput = input;
    this.player.savePrev();
    for (const v of this.vehicles.values()) v.savePrevPose();
    const p = this.player;
    // edges
    const interactEdge = input.interact && !this.prevInteract; this.prevInteract = input.interact;
    const switchEdge = input.switchChar && !this.prevSwitch; this.prevSwitch = input.switchChar;
    const hornEdge = input.horn && !this.prevHorn; this.prevHorn = input.horn;
    if (interactEdge) {
      if (p.mode === 'vehicle') { /* getting off is a short hold (below; the HUD says 「按住 F 下車」), so a tap never dumps you */ }
      // standing in a mission marker the HUD says 「F 開始〈…〉」: the press is the mission's (Missions starts the run)
      else if (p.mode === 'foot' && this.missions.startable()) { /* no mount / shop / claw on the same press */ }
      else if (p.mode === 'foot' && this.claw.canPlay()) this.claw.start();
      else if (p.mode === 'foot' && this.tryBuyDrink()) { /* 全日便利: drink bought */ }
      else if (p.mode === 'foot') {
        const pos = p.pos; const v = this.nearestVehicle(pos.x, pos.z, 3.2);
        if (v) { p.mount(v); this.emit({ type: 'vehicleEnter', vehicleId: v.id }); }
        else this.tryHijack(pos.x, pos.z);
      }
    }
    // hold interact ~0.3 s to get off / out (only when slow)
    if (p.mode === 'vehicle' && p.vehicle && input.interact) {
      this.exitHold += DT;
      if (this.exitHold >= 0.3 && Math.abs(p.vehicle.speed) < 3) { const id = p.vehicle.id; p.dismount(); this.emit({ type: 'vehicleExit', vehicleId: id }); this.exitHold = -99; }
    } else if (!input.interact) this.exitHold = 0;
    if (switchEdge) this.switchCharacter();
    // horn: pedestrians in front step aside
    if (hornEdge && p.vehicle) {
      const vp = p.vehicle.position(), h = p.vehicle.heading(), fx = Math.sin(h), fz = Math.cos(h);
      for (const ped of this.peds.peds) {
        const dx = ped.x - vp.x, dz = ped.z - vp.z, ahead = dx * fx + dz * fz, side = dx * fz - dz * fx;
        if (ahead > 0 && ahead < 16 && Math.abs(side) < 2.5 && ped.state !== 'fall') { const sgn = side >= 0 ? 1 : -1; this.peds.displace(ped, fz * sgn * 1.4, -fx * sgn * 1.4); if (ped.state === 'walk' || ped.state === 'idle') { ped.state = 'shout'; ped.timer = 1.2; } }
      }
    }
    const wet = this.clock.weather.wetness;
    for (const v of this.vehicles.values()) {
      if (v === p.vehicle) v.preStep({ throttle: input.throttle, brake: input.brake, steer: input.steer, handbrake: input.handbrake }, wet);
      // parked: handbrake only (brake input at a standstill means "reverse" to Vehicle.preStep, which made parked cars
      // back away on their own); with no pedal input preStep applies its hold-still brake
      else if (v.driver !== 'ai') v.preStep({ throttle: 0, brake: 0, steer: 0, handbrake: true }, wet);
    }
    if (hornEdge && p.vehicle) { const vp = p.vehicle.position(); this.emit({ type: 'horn', source: 'player', x: vp.x, z: vp.z, vehicleId: p.vehicle.id }); }
    for (const s of this.systems) s.step(this, input);
    // at the claw machine the stick drives the claw, not the player
    if (p.mode === 'foot') p.stepFoot(this.claw.active ? neutralInput() : input);
    this.softEdge();
    this.phys.step();
    for (const v of this.vehicles.values()) v.postStep();
    this.drainContacts();
    this.clock.tick(() => this.emit({ type: 'thunder' }));
    this.stepHealth();
    this.tick++;
    if (t0) this.simMs = performance.now() - t0;
  }

  private drainContacts(): void {
    this.phys.eventQueue.drainContactForceEvents((ev) => {
      const h1 = ev.collider1(), h2 = ev.collider2();
      // player-driven vehicle ramming a traffic agent
      const ag = this.traffic.agentByCollider(h1) ?? this.traffic.agentByCollider(h2);
      if (ag) {
        const pv = this.player.vehicle;
        if (pv && (pv.collider.handle === h1 || pv.collider.handle === h2)) {
          const f = ev.totalForceMagnitude();
          // closing speed from the pre-impact velocity: by the time the contact is reported the solver has already stopped us
          const rel = Math.hypot(pv.preVx - Math.sin(ag.h) * ag.v, pv.preVz - Math.cos(ag.h) * ag.v);
          if (f > pv.def.mass * 9.81 * 3 && rel > 2.5) {
            this.traffic.onImpact(ag, pv.preVx * 0.7, pv.preVz * 0.7, f);
            pv.damage = Math.min(1, pv.damage + Math.min(0.2, f / (pv.def.mass * 2000)));
            const p = pv.position();
            const force = Math.min(1, f / (pv.def.mass * 400));
            this.emit({ type: 'crash', x: p.x, y: p.y, z: p.z, force, vehicleId: pv.id, other: 'vehicle' });
            if (pv.age > 1.5) this.hurt(Math.min(1, pv.impactLoss / 9));
            // a real collision the player drove into (≥ ~15 km/h towards the other car) is a crime witnesses report;
            // a nudge in a jam, or an AI car running into us, is not
            const dx = ag.x - p.x, dz = ag.z - p.z, dl = Math.hypot(dx, dz) || 1;
            if ((pv.preVx * dx + pv.preVz * dz) / dl > 4.2) this.wanted.commit('hitVehicle', p.x, p.z);
          } else if (f > pv.def.mass * 9.81 * 3) this.traffic.bumped(ag);
        }
        return;
      }
      for (const v of this.vehicles.values()) {
        if (v.collider.handle !== h1 && v.collider.handle !== h2) continue;
        if (this.phys.boundsHandles.has(v.collider.handle === h1 ? h2 : h1)) continue;   // the map edge is not a crash
        const f = ev.totalForceMagnitude();
        const norm = f / (v.def.mass * 9.81);
        if (norm > 8) {
          v.lastImpact = f;
          v.damage = Math.min(1, v.damage + Math.min(0.25, norm / 400));
          const p = v.position();
          this.emit({ type: 'crash', x: p.x, y: p.y, z: p.z, force: Math.min(1, norm / 80), vehicleId: v.id, other: 'static' });
          if (v === this.player.vehicle && v.age > 1.5) this.hurt(Math.min(1, v.impactLoss / 9));
        }
      }
    });
  }

  switchCharacter(to?: CharacterId): void {
    const p = this.player;
    const next: CharacterId = to ?? (p.active === 'kai' ? 'yun' : 'kai');
    if (next === p.active) return;
    const cur = p.chars[p.active];
    const pos = p.pos;
    cur.x = pos.x; cur.y = pos.y; cur.z = pos.z; cur.heading = p.mode === 'vehicle' && p.vehicle ? p.vehicle.heading() : p.heading;
    cur.vehicleId = p.mode === 'vehicle' && p.vehicle ? p.vehicle.id : null;
    if (p.mode === 'vehicle') p.dismount();
    p.active = next;
    const n = p.chars[next];
    p.teleport(n.x, n.y, n.z, n.heading);
    if (n.vehicleId !== null) { const v = this.vehicles.get(n.vehicleId); if (v && v.driver === 'none') p.mount(v); }
    this.emit({ type: 'characterSwitch', to: next });
    this.emit({ type: 'subtitle', speaker: `char.${next}`, key: `switch.${next}.${this.rng.int(0, 2)}`, duration: 2.6 });
  }

  /** Take a stopped/slow traffic car, taxi or scooter: the driver hops out shouting (crime: steal). */
  tryHijack(x: number, z: number): Vehicle | null {
    let best: (typeof this.traffic.agents)[number] | null = null, bd = 3.4;
    for (const a of this.traffic.agents) {
      if (a.dead || a.scripted || a.state === 'hit' || a.v > 4) continue;
      if (a.kind !== 'car' && a.kind !== 'taxi' && a.kind !== 'scooter') continue;
      const d = Math.hypot(a.x - x, a.z - z) - (a.kind === 'scooter' ? 0.6 : 1.6);
      if (d < bd) { bd = d; best = a; }
    }
    if (!best) return null;
    const a = best;
    this.traffic.despawn(a);
    const v = this.spawnVehicle(a.kind, a.x, a.z, a.h);
    v.color = a.color;
    // the evicted driver: a pedestrian standing beside the vehicle, yelling
    const side = a.kind === 'scooter' ? 1.0 : 1.8;
    const dx = Math.cos(a.h) * side, dz = -Math.sin(a.h) * side;
    const ped = this.peds.spawnNear(a.x - dx, a.z - dz);
    if (ped) { ped.state = 'shout'; ped.timer = 3; ped.heading = a.h + Math.PI / 2; }
    this.player.mount(v);
    this.emit({ type: 'vehicleEnter', vehicleId: v.id });
    this.emit({ type: 'subtitle', speaker: 'npc.driver', key: `bark.steal.${this.rng.int(0, 4)}`, duration: 3 });
    this.wanted.commit('steal', a.x, a.z);
    return v;
  }

  /** 全日便利 / 好厝邊: buy a drink at the door — costs NT$25, restores stamina, door chime (M1-PLY-007). */
  /** The convenience store whose door the player (on foot) is standing at, if any (4.5 m). */
  storeNear(): { x: number; z: number; nameZh: string; nameEn: string } | null {
    const p = this.player; if (p.mode !== 'foot') return null;
    const pos = p.pos;
    for (const c of this.world.chunks.values()) for (const poi of c.pois) {
      if (poi.kind === 'convenience' && Math.hypot(poi.x - pos.x, poi.z - pos.z) <= 4.5) return poi;
    }
    return null;
  }

  tryBuyDrink(): boolean {
    const p = this.player, ch = p.chars[p.active];
    if (ch.money < 25) return false;
    const poi = this.storeNear(); if (!poi) return false;
    ch.money -= 25; p.stamina = 1;
    this.emit({ type: 'money', delta: -25, reason: 'store' });
    this.emit({ type: 'sfx', name: 'store_chime', x: poi.x, y: 1.5, z: poi.z, intensity: 1 });
    this.emit({ type: 'toast', key: 'toast.drink', vars: { name: poi.nameZh } });
    return true;
  }

  /** Crash damage to the active character (helmet-and-airbag comedy, no gore). */
  hurt(force: number): void {
    const p = this.player;
    if (force < 0.3) return;
    const exposed = p.vehicle && (p.vehicle.kind === 'scooter' || p.vehicle.kind === 'policeScooter') ? 1.5 : 0.8;
    // arcade knocks: one bad crash never takes more than 40% (playtest M1: a single wall hit left 34%)
    const before = p.health;
    p.health = Math.max(0, p.health - Math.min(0.4, (force - 0.25) * 0.45 * exposed));
    p.hurtT = 0;
    if (before >= 0.4 && p.health < 0.4 && p.health > 0) this.emit({ type: 'toast', key: 'toast.hurt' });
  }

  private edgeToastT = 0;
  /** The slice ends at invisible walls 20 m past its edge: within ~45 m of one, the speed toward it is capped so a
   *  vehicle eases to a stop at the wall instead of crashing into it (playtest M1 M-1), with a one-off hint. */
  private softEdge(): void {
    this.edgeToastT = Math.max(0, this.edgeToastT - DT);
    const v = this.player.mode === 'vehicle' ? this.player.vehicle : null;
    if (!v) return;
    const b = this.world.manifest.bounds, M = 20, ZONE = 45;
    const q = v.position(), lv = v.body.linvel();
    let vx = lv.x, vz = lv.z, changed = false;
    const walls: [number, number, number][] = [[q.x - (b.minX - M), -1, 0], [b.maxX + M - q.x, 1, 0], [q.z - (b.minZ - M), 0, -1], [b.maxZ + M - q.z, 0, 1]];
    for (const [d, wx, wz] of walls) {
      if (d > ZONE) continue;
      const toward = vx * wx + vz * wz;
      const cap = Math.max(0, (d - 2.5) * 0.45);           // ~18 m/s allowed at 42 m, 0 at the wall
      if (toward > cap) { vx -= wx * (toward - cap); vz -= wz * (toward - cap); changed = true; }
      if (toward > 1.5 && d < 38 && this.edgeToastT <= 0) { this.emit({ type: 'toast', key: 'toast.edge' }); this.edgeToastT = 12; }
    }
    if (changed) v.body.setLinvel({ x: vx, y: lv.y, z: vz }, true);
  }

  private stepHealth(): void {
    const p = this.player;
    p.hurtT += DT;
    if (p.health > 0 && p.hurtT > 6 && this.wanted.level === 0) p.health = Math.min(1, p.health + DT * 0.02);
    if (p.health <= 0) {
      // knocked out: wake up at the clinic, pay the bill (NHI co-pay + ER), lose any heat
      const clinic = this.world.manifest.places.find((q) => q.id === 'clinic');
      if (p.mode === 'vehicle') p.dismount();
      if (clinic) p.teleport(clinic.x, 1, clinic.z, clinic.heading);
      const ch = p.chars[p.active];
      const bill = Math.min(ch.money, 450 + Math.round(ch.money * 0.05));
      ch.money -= bill;
      p.health = 1; p.hurtT = 0;
      this.wanted.clear();
      this.emit({ type: 'hospital' });
      this.emit({ type: 'money', delta: -bill, reason: 'hospital' });
    }
  }

  /** Current wanted level (0 until the wanted system is registered). */
  wantedLevel(): number { return this.wanted ? this.wanted.level : 0; }

  get dt(): number { return DT; }
}
