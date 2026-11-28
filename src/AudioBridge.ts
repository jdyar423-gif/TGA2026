// Game -> audio adapter: builds an AudioFrame from the sim each rendered frame and maps SimEvents to AudioEvents.
// The audio engine never reads sim internals (src/audio/types.ts contract).
import { createAudioEngine } from './audio';
import type { IAudioEngine, AudioFrame, AudioSource, VehicleSoundKind } from './audio/types';
import type { Game } from './Game';
import type { GarbageSystem } from './sim/peds/Garbage';
import type { SimEvent } from './sim/events';
import { groundRing } from './sim/world/buildingGeom';
import { pointInPolygon } from './core/geom';
import { EventCursor } from './sim/EventCursor';

type Tune = 'elise' | 'prayer';
/** Garbage-truck audio for one frame: the truck as a positional source and the tune it plays (null = no round on). */
export function garbageTruckAudio(g: Pick<GarbageSystem, 'truck' | 'tune' | 'active'> | undefined, lx: number, lz: number): { source: AudioSource | null; music: { id: number; tune: Tune } | null } {
  const a = g?.truck;
  if (!g || !a || !g.active) return { source: null, music: null };
  // the jingle carries for blocks: keep the truck in the source list well beyond engine-noise range
  const near = Math.hypot(a.x - lx, a.z - lz) < 400;
  return {
    source: near ? { id: a.id, kind: 'garbageTruck', x: a.x, y: 1.2, z: a.z, speed: Math.abs(a.v), throttle: a.braking ? 0 : Math.min(1, 0.25 + a.v * 0.08) } : null,
    music: { id: a.id, tune: g.tune },
  };
}
/** A sim `garbageTruck` event as an audio command: arriving at a stop (re)starts the tune at the truck. */
export function garbageTruckEventAudio(e: Extract<SimEvent, { type: 'garbageTruck' }>): { id: number; tune: Tune } | null {
  return e.state === 'arrive' ? { id: e.truckId ?? -1, tune: e.tune } : null;
}

export class AudioBridge {
  readonly engine: IAudioEngine;
  private started = false;
  /** true once a user gesture has started the audio context (debug API / e2e) */
  get gestureStarted(): boolean { return this.started; }
  private sources: AudioSource[] = [];
  private ambCache = { t: 0, market: 0, temple: 0, crowd: 0, traffic: 0, cicadas: 0, underArcade: false };
  radioStation: number | null = 0;
  private truckMusic: { id: number; tune: Tune } | null = null;

  constructor(private game: Game) {
    this.engine = createAudioEngine({ seed: game.opts.seed });
    const start = () => { if (this.started) return; this.started = true; void this.engine.resume(); this.engine.setRadio(this.radioStation); };
    window.addEventListener('pointerdown', start);
    window.addEventListener('keydown', start);
  }

  private kindOf(k: string): VehicleSoundKind {
    if (k === 'scooter' || k === 'policeScooter') return 'scooter';
    if (k === 'taxi' || k === 'bus' || k === 'police' || k === 'garbageTruck') return k as VehicleSoundKind;
    return 'car';
  }

  update(dt: number): void {
    const g = this.game;
    if (!g.gfx || !this.started) return;
    const sim = g.sim, p = sim.player, cam = g.gfx.rig.camera;
    const v = p.mode === 'vehicle' ? p.vehicle : null;
    const pos = p.pos;
    // ambience probes are cheap but not free: refresh 4x per second
    this.ambCache.t -= dt;
    if (this.ambCache.t <= 0) {
      this.ambCache.t = 0.25;
      const h = sim.clock.state.hours;
      const zones = sim.query.zonesAt(pos.x, pos.z);
      const near = (kind: string, r: number) => sim.query.zones.some((z) => z.kind === kind && z.poly.some(([x, zz]) => Math.hypot(x - pos.x, zz - pos.z) < r));
      const marketOpen = h >= 17 || h < 1;
      this.ambCache.market = marketOpen && (zones.some((z) => z.kind === 'nightmarket') ? 1 : near('nightmarket', 60) ? 0.45 : 0) ? (zones.some((z) => z.kind === 'nightmarket') ? 1 : 0.45) : 0;
      this.ambCache.temple = zones.some((z) => z.kind === 'temple') ? 1 : near('temple', 50) ? 0.4 : 0;
      let crowd = 0;
      for (const ped of sim.peds.peds) if (Math.abs(ped.x - pos.x) < 30 && Math.abs(ped.z - pos.z) < 30) crowd++;
      this.ambCache.crowd = Math.min(1, crowd / 40);
      this.ambCache.traffic = Math.min(1, 0.25 + (sim.vehicles.size / 40) + (h > 7 && h < 20 ? 0.3 : 0));
      this.ambCache.cicadas = h > 9 && h < 17.5 && sim.clock.weather.rain < 0.1 ? 0.6 : 0;
      const b = sim.query.buildingAt(pos.x, pos.z);
      this.ambCache.underArcade = !!b && b.arcade.length > 0 && !pointInPolygon(pos.x, pos.z, groundRing(b));
    }
    this.sources.length = 0;
    for (const o of sim.vehicles.values()) {
      if (o === v) continue;
      const op = o.position();
      const d = Math.hypot(op.x - cam.position.x, op.z - cam.position.z);
      if (d > 90) continue;
      this.sources.push({ id: o.id, kind: this.kindOf(o.def.kind), x: op.x, y: op.y, z: op.z, speed: Math.abs(o.speed), throttle: o.throttleIn, siren: o.def.kind === 'police' && sim.wantedLevel() > 0 });
    }
    // police units chasing the player (scripted traffic agents): engine + two-tone siren
    for (const a of sim.wanted.police) {
      if (a.dead) continue;
      const d = Math.hypot(a.x - cam.position.x, a.z - cam.position.z);
      if (d > 160) continue;
      this.sources.push({ id: 1_000_000 + a.id, kind: a.kind === 'policeScooter' ? 'scooter' : 'police', x: a.x, y: 1, z: a.z, speed: a.v, throttle: 0.6, siren: sim.wantedLevel() > 0 });
    }
    this.sources.sort((a, b) => Math.hypot(a.x - cam.position.x, a.z - cam.position.z) - Math.hypot(b.x - cam.position.x, b.z - cam.position.z));
    if (this.sources.length > 24) this.sources.length = 24;
    // the garbage truck (a traffic agent) is always in the list while it is out: the jingle is positioned at it
    const gt = garbageTruckAudio(sim.garbage, cam.position.x, cam.position.z);
    if (gt.source) { if (this.sources.length >= 24) this.sources.length = 23; this.sources.push(gt.source); }
    // the jingle plays for the whole round (approach, stops, driving off) and stops when the truck is gone
    const m = gt.music;
    if ((m?.id ?? null) !== (this.truckMusic?.id ?? null) || (m && this.truckMusic && m.tune !== this.truckMusic.tune)) {
      this.truckMusic = m;
      this.engine.setGarbageTruck(m ? m.id : null, m ? m.tune : 'elise');
    }
    const w = sim.clock.weather;
    const frame: AudioFrame = {
      dt,
      listener: { x: cam.position.x, y: cam.position.y, z: cam.position.z, heading: g.gfx.rig.yaw },
      player: {
        mode: p.mode, vehicleKind: v ? this.kindOf(v.def.kind) : null, speed: v ? Math.abs(v.speed) : p.speed,
        throttle: v ? v.throttleIn : 0, rpm01: v ? v.rpm01 : 0, onGround: v ? v.grounded : p.grounded, skid: v ? v.skid : 0,
        underArcade: this.ambCache.underArcade, ...(v ? { vehicleId: v.id } : {}),
      } as AudioFrame['player'],
      clock: { hours: sim.clock.state.hours },
      weather: { rain: w.rain, wind: w.wind },
      ambience: { traffic: this.ambCache.traffic, crowd: this.ambCache.crowd, market: this.ambCache.market, temple: this.ambCache.temple, cicadas: this.ambCache.cicadas },
      sources: this.sources,
    };
    this.engine.update(frame);
  }

  /** Map one tick's sim events to sounds. */
  onEvents(): void {
    const sim = this.game.sim;
    // a cursor, not sim.events: also hears events emitted between ticks (missions started from the phone, UI actions)
    if (!this.started) { this.cursor.attach(sim); return; }
    this.cursor.take(sim, (e) => {
      switch (e.type) {
        case 'crash': this.engine.trigger({ type: 'crash', x: e.x, y: e.y, z: e.z, intensity: e.force }); break;
        case 'horn': { const v = sim.vehicles.get(e.vehicleId); this.engine.trigger({ type: 'horn', x: e.x, z: e.z, intensity: 1, ...(v ? { kind: this.kindOf(v.def.kind) } : {}) } as never); break; }
        case 'vehicleEnter': case 'vehicleExit': this.engine.trigger({ type: 'door' }); break;
        case 'thunder': this.engine.trigger({ type: 'thunder', intensity: 1 }); break;
        case 'pedHit': this.engine.trigger({ type: 'ped_shout', x: e.x, z: e.z }); break;
        case 'wantedLevel': this.engine.trigger({ type: e.level > e.prev ? 'wanted_up' : 'wanted_down' }); break;
        case 'missionStart': this.engine.trigger({ type: 'mission_start' }); break;
        case 'missionComplete': this.engine.trigger({ type: 'mission_complete' }); break;
        case 'missionFail': this.engine.trigger({ type: 'mission_fail' }); break;
        case 'message': this.engine.trigger({ type: 'message' }); break;
        case 'money': if (e.delta > 0) this.engine.trigger({ type: 'cash' }); break;
        case 'sfx': this.engine.trigger({ type: e.name as never, x: e.x, y: e.y, z: e.z, intensity: e.intensity }); break;
        case 'garbageTruck': {
          const cmd = garbageTruckEventAudio(e);
          if (cmd && (cmd.id !== this.truckMusic?.id || cmd.tune !== this.truckMusic?.tune)) { this.truckMusic = cmd; this.engine.setGarbageTruck(cmd.id, cmd.tune); }
          break;
        }
        default: break;
      }
    });
  }
  private readonly cursor = new EventCursor();

  setRadio(station: number | null): void { this.radioStation = station; this.engine.setRadio(station); }
}
