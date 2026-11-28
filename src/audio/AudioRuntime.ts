// Owns the WebAudio graph once an AudioContext exists and runs every module each frame.

import { Ambience } from './ambience/Ambience';
import type { AudioEnv, ListenerState, WorldState } from './env';
import { GarbageTruck } from './GarbageTruck';
import { cabinFor } from './mixer';
import { MixerGraph } from './MixerGraph';
import { Radio } from './music/Radio';
import { SharedResources } from './resources';
import { Sfx } from './sfx/Sfx';
import { PlayerVehicle } from './synth/PlayerVehicle';
import { ScooterSwarm } from './synth/ScooterSwarm';
import { TrafficVoices } from './synth/TrafficVoices';
import type { AudioDebugInfo, AudioEvent, AudioFrame, AudioVolumes } from './types';
import { clamp, clamp01, finite, headingForward } from './util/math';
import { setNow, setTarget } from './util/params';
import { Random, hash32 } from './util/rng';
import { ShotTracker } from './util/shots';

export interface RuntimeOptions {
  seed: number;
  volumes: AudioVolumes;
}

export class AudioRuntime {
  readonly env: AudioEnv;
  private readonly res: SharedResources;
  private readonly mix: MixerGraph;
  private readonly player: PlayerVehicle;
  private readonly traffic: TrafficVoices;
  private readonly swarm: ScooterSwarm;
  private readonly ambience: Ambience;
  private readonly sfx: Sfx;
  private readonly truck: GarbageTruck;
  private readonly radio: Radio;
  private paused = false;
  private listenerInit = false;

  constructor(private readonly ctx: BaseAudioContext, opts: RuntimeOptions) {
    this.res = new SharedResources(ctx, hash32(opts.seed, 1));
    this.mix = new MixerGraph(ctx, this.res, opts.volumes);
    const listener: ListenerState = { x: 0, y: 0, z: 0, heading: 0 };
    const world: WorldState = { mode: 'foot', kind: null, speed: 0, rain: 0, underArcade: false, hours: 12, sources: [] };
    this.env = { ctx, res: this.res, mix: this.mix, shots: new ShotTracker(160), rng: new Random(hash32(opts.seed, 2)), listener, world };
    this.player = new PlayerVehicle(this.env);
    this.traffic = new TrafficVoices(this.env);
    this.swarm = new ScooterSwarm(this.env);
    this.ambience = new Ambience(this.env);
    this.sfx = new Sfx(this.env);
    this.truck = new GarbageTruck(this.env);
    this.radio = new Radio(this.env, hash32(opts.seed, 3), ctx.currentTime);
  }

  update(frame: AudioFrame): void {
    const now = this.ctx.currentTime;
    const dt = clamp(finite(frame.dt, 1 / 60), 0, 0.25);
    this.res.warmup();
    this.updateListener(frame, now);
    const p = frame.player;
    const w = this.env.world;
    w.mode = p.mode === 'vehicle' ? 'vehicle' : 'foot';
    w.kind = p.vehicleKind ?? null;
    w.speed = Math.max(0, finite(p.speed, 0));
    w.rain = clamp01(finite(frame.weather?.rain, 0));
    w.underArcade = p.underArcade === true;
    w.hours = finite(frame.clock?.hours, 12);
    w.sources = Array.isArray(frame.sources) ? frame.sources : [];
    const cabin = cabinFor(w.mode, w.kind);
    this.mix.setCabin(cabin, now);
    this.mix.setReverbBoost(w.underArcade ? 1.35 : 1, now);
    this.player.update(frame, now, dt);
    this.traffic.update(frame, now, dt);
    this.swarm.tick(finite(frame.ambience?.traffic, 0), now, dt);
    this.ambience.update(frame, cabin.interior, now, dt);
    this.truck.update(frame, now);
    this.radio.update(frame, now, this.paused);
  }

  private updateListener(frame: AudioFrame, now: number): void {
    const l = frame.listener;
    const s = this.env.listener;
    s.x = finite(l?.x, s.x);
    s.y = finite(l?.y, s.y);
    s.z = finite(l?.z, s.z);
    s.heading = finite(l?.heading, s.heading);
    const L = this.ctx.listener;
    const [fx, fy, fz] = headingForward(s.heading);
    if (L.positionX) {
      if (!this.listenerInit) {
        setNow(L.positionX, s.x, now);
        setNow(L.positionY, s.y, now);
        setNow(L.positionZ, s.z, now);
        setNow(L.upX, 0, now);
        setNow(L.upY, 1, now);
        setNow(L.upZ, 0, now);
      } else {
        setTarget(L.positionX, s.x, now, 0.02);
        setTarget(L.positionY, s.y, now, 0.02);
        setTarget(L.positionZ, s.z, now, 0.02);
      }
      setTarget(L.forwardX, fx, now, 0.02);
      setTarget(L.forwardY, fy, now, 0.02);
      setTarget(L.forwardZ, fz, now, 0.02);
    } else {
      L.setPosition(s.x, s.y, s.z);
      L.setOrientation(fx, fy, fz, 0, 1, 0);
    }
    this.listenerInit = true;
  }

  trigger(ev: AudioEvent): void {
    this.sfx.trigger(ev);
  }

  setVolumes(v: AudioVolumes): void {
    this.mix.setVolumes(v, this.ctx.currentTime);
  }

  setRadio(station: number | null): void {
    this.radio.setStation(station, this.ctx.currentTime);
  }

  setGarbageTruck(sourceId: number | null, tune: 'elise' | 'prayer'): void {
    this.truck.set(sourceId, tune, this.ctx.currentTime);
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.mix.setPaused(paused, this.ctx.currentTime);
  }

  debugInfo(): Omit<AudioDebugInfo, 'state'> {
    const now = this.ctx.currentTime;
    return {
      oneShots: this.env.shots.active,
      aiVoices: this.traffic.voicedIds(),
      sirens: this.traffic.sirenIds(),
      playerEngine: this.player.info(),
      radio: this.radio.info(now),
      garbageTruck: this.truck.info(),
      layers: { ...this.ambience.levels(), swarm: Math.round(this.swarm.level * 1000) / 1000 },
      duck: Math.round(this.mix.duckGain(now) * 1000) / 1000,
    };
  }

  dispose(): void {
    const now = this.ctx.currentTime;
    this.player.dispose(now);
    this.traffic.dispose(now);
    this.swarm.dispose(now);
    this.ambience.dispose(now);
    this.truck.dispose(now);
    this.radio.dispose(now);
    this.mix.dispose();
  }
}
