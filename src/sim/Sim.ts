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
import type { SimEvent } from './events';
import { Rng } from '../core/rng';
import { SignalSystem } from './traffic/Signals';
import { PedSystem } from './peds/PedSystem';
import { TrafficSystem } from './traffic/Traffic';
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
  traffic!: TrafficSystem;
  events: SimEvent[] = [];
  tick = 0;
  simMs = 0;
  private nextId = 1;
  private prevInteract = false;
  private prevSwitch = false;
  private prevHorn = false;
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
    this.systems.push(this.signals, this.traffic, this.peds);
  }

  newId(): number { return this.nextId++; }

  spawnVehicle(kind: VehicleKind, x: number, z: number, heading: number): Vehicle {
    const v = new Vehicle(this.newId(), kind, this.phys, x, z, heading);
    this.vehicles.set(v.id, v);
    return v;
  }

  removeVehicle(id: number): void {
    const v = this.vehicles.get(id); if (!v) return;
    if (this.player.vehicle === v) this.player.dismount();
    v.dispose(); this.vehicles.delete(id);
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
      if (p.mode === 'vehicle' && p.vehicle && Math.abs(p.vehicle.speed) < 3) { const id = p.vehicle.id; p.dismount(); this.emit({ type: 'vehicleExit', vehicleId: id }); }
      else if (p.mode === 'foot') {
        const pos = p.pos; const v = this.nearestVehicle(pos.x, pos.z, 3.2);
        if (v) { p.mount(v); this.emit({ type: 'vehicleEnter', vehicleId: v.id }); }
      }
    }
    if (switchEdge) this.switchCharacter();
    const wet = this.clock.weather.wetness;
    for (const v of this.vehicles.values()) {
      if (v === p.vehicle) v.preStep({ throttle: input.throttle, brake: input.brake, steer: input.steer, handbrake: input.handbrake }, wet);
      else if (v.driver !== 'ai') v.preStep({ throttle: 0, brake: 0.6, steer: 0, handbrake: true }, wet);
    }
    if (hornEdge && p.vehicle) { const vp = p.vehicle.position(); this.emit({ type: 'horn', source: 'player', x: vp.x, z: vp.z, vehicleId: p.vehicle.id }); }
    for (const s of this.systems) s.step(this, input);
    if (p.mode === 'foot') p.stepFoot(input);
    this.phys.step();
    for (const v of this.vehicles.values()) v.postStep();
    this.drainContacts();
    this.clock.tick(() => this.emit({ type: 'thunder' }));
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
          const lv = pv.body.linvel();
          if (f > pv.def.mass * 9.81 * 3) {
            this.traffic.onImpact(ag, lv.x * 0.7, lv.z * 0.7, f);
            pv.damage = Math.min(1, pv.damage + Math.min(0.2, f / (pv.def.mass * 2000)));
            const p = pv.position();
            this.emit({ type: 'crash', x: p.x, y: p.y, z: p.z, force: Math.min(1, f / (pv.def.mass * 400)), vehicleId: pv.id, other: 'vehicle' });
            this.emit({ type: 'crime', crime: 'hitVehicle', severity: 2, x: p.x, z: p.z, id: this.newId() });
          }
        }
        return;
      }
      for (const v of this.vehicles.values()) {
        if (v.collider.handle !== h1 && v.collider.handle !== h2) continue;
        const f = ev.totalForceMagnitude();
        const norm = f / (v.def.mass * 9.81);
        if (norm > 8) {
          v.lastImpact = f;
          v.damage = Math.min(1, v.damage + Math.min(0.25, norm / 400));
          const p = v.position();
          this.emit({ type: 'crash', x: p.x, y: p.y, z: p.z, force: Math.min(1, norm / 80), vehicleId: v.id, other: 'static' });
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
  }

  /** Current wanted level (0 until the wanted system is registered). */
  wantedLevel(): number { return 0; }

  get dt(): number { return DT; }
}
