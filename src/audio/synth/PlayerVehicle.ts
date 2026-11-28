// The player's own vehicle: one engine-wave oscillator (a full firing pattern per period, see dsp/waves.ts)
// through drive → soft clip → muffler lowpass → body resonance, exhaust noise amplitude-modulated by the
// firing pulses, CVT/turbo/inverter whine, final-drive gear whine, road roar, speed wind, wet-tyre hiss,
// tyre squeal, decel burble pops, a starter motor on entry and the police siren when switched on.

import type { AudioEnv } from '../env';
import type { AudioFrame, VehicleSoundKind } from '../types';
import { approach, clamp, clamp01, finite } from '../util/math';
import { mkFilter, mkGain, mkOsc, mkShaper, mkSource, mkWaveOsc, NodeBag } from '../util/nodes';
import { ParamDriver, expTo, rampTo, setAt, setTarget } from '../util/params';
import { Shot } from '../util/shots';
import { airBrake, starterMotor } from '../sfx/vehicle';
import { SirenVoice } from './SirenVoice';
import {
  BurbleModel, CvtModel, ENGINE_SPECS, engineCycleHz, gearboxFor, rpm01ToRpm, rpmNorm, StopDetector, VirtualGearbox, type EngineSpec,
} from './vehicleModel';

class EngineVoice {
  readonly spec: EngineSpec;
  rpm: number;
  private readonly bag = new NodeBag();
  private readonly out: GainNode;
  private readonly eng: OscillatorNode;
  private readonly popFilter: BiquadFilterNode;
  private readonly d: Record<string, ParamDriver> = {};
  private readonly cvt: CvtModel;
  private readonly gearbox: VirtualGearbox | null;
  private readonly burble = new BurbleModel();
  private readonly stopper = new StopDetector();
  private readonly starterDur: number;
  private siren: SirenVoice | null = null;
  private load = 0;
  private jitter = 0;
  private age = 0;

  constructor(private readonly env: AudioEnv, readonly kind: VehicleSoundKind, now: number, withStarter: boolean, speed: number) {
    const ctx = env.ctx;
    const s = (this.spec = ENGINE_SPECS[kind]);
    const b = this.bag;
    this.rpm = s.idleRpm;
    this.cvt = new CvtModel(s.idleRpm, s.maxRpm);
    const gb = gearboxFor(kind);
    this.gearbox = gb ? new VirtualGearbox(gb) : null;
    if (this.gearbox) this.gearbox.reset(speed);
    this.starterDur = withStarter ? s.starter : 0;

    this.out = b.add(mkGain(ctx, 0));
    this.out.connect(env.mix.sfxNear);
    setTarget(this.out.gain, 1, now, 0.04);

    // engine core
    this.eng = b.add(mkWaveOsc(ctx, env.res.engineWaves[s.wave], engineCycleHz(s.idleRpm)));
    const pre = b.add(mkGain(ctx, s.drive));
    const clip = b.add(mkShaper(ctx, env.res.curves.soft));
    const muffler = b.add(mkFilter(ctx, 'lowpass', s.cutBase, s.q));
    const body = b.add(mkFilter(ctx, 'peaking', s.bodyFreq, 1.2, s.bodyGainDb));
    const engGain = b.add(mkGain(ctx, 0));
    this.eng.connect(pre);
    pre.connect(clip);
    clip.connect(muffler);
    muffler.connect(body);
    body.connect(engGain);
    engGain.connect(this.out);

    // noise sources shared by several layers
    const white = b.add(mkSource(ctx, env.res.noise('white'), true));
    const pink = b.add(mkSource(ctx, env.res.noise('pink'), true));
    const brown = b.add(mkSource(ctx, env.res.noise('brown'), true));

    // exhaust noise, amplitude-modulated by the firing pulses (chuff on every combustion)
    const exBand = b.add(mkFilter(ctx, 'bandpass', s.exhaustBand[0], 1.1));
    const exAm = b.add(mkGain(ctx, 0.35));
    const exDepth = b.add(mkGain(ctx, 0.65 * s.exhaustAm));
    const exGain = b.add(mkGain(ctx, 0));
    white.connect(exBand);
    exBand.connect(exAm);
    this.eng.connect(exDepth);
    exDepth.connect(exAm.gain);
    exAm.connect(exGain);
    exGain.connect(this.out);

    // CVT belt whine (scooter), turbo whistle (bus), hybrid inverter (taxi)
    const whine = b.add(mkOsc(ctx, s.wave === 'single' ? 'triangle' : 'sine', Math.max(40, s.whineBase)));
    const whineGain = b.add(mkGain(ctx, 0));
    whine.connect(whineGain);
    whineGain.connect(this.out);

    // final drive gear whine with road speed
    const gear = b.add(mkOsc(ctx, 'sine', 60));
    const gearGain = b.add(mkGain(ctx, 0));
    gear.connect(gearGain);
    gearGain.connect(this.out);

    // road roar, speed wind, wet tyres, tyre squeal
    const roadLp = b.add(mkFilter(ctx, 'lowpass', 150, 0.7));
    const roadGain = b.add(mkGain(ctx, 0));
    brown.connect(roadLp);
    roadLp.connect(roadGain);
    roadGain.connect(this.out);
    const windBand = b.add(mkFilter(ctx, 'bandpass', 300, 0.7));
    const windGain = b.add(mkGain(ctx, 0));
    pink.connect(windBand);
    windBand.connect(windGain);
    windGain.connect(this.out);
    const wetBand = b.add(mkFilter(ctx, 'bandpass', 2800, 0.8));
    const wetGain = b.add(mkGain(ctx, 0));
    white.connect(wetBand);
    wetBand.connect(wetGain);
    wetGain.connect(this.out);
    const skidBand = b.add(mkFilter(ctx, 'bandpass', 1500, 9));
    const skidGain = b.add(mkGain(ctx, 0));
    white.connect(skidBand);
    skidBand.connect(skidGain);
    skidGain.connect(this.out);
    const skidOsc = b.add(mkOsc(ctx, 'triangle', 1150));
    const skidOscGain = b.add(mkGain(ctx, 0));
    skidOsc.connect(skidOscGain);
    skidOscGain.connect(this.out);

    // decel burble pops share one band-pass
    this.popFilter = b.add(mkFilter(ctx, 'bandpass', 500, 1.5));
    this.popFilter.connect(this.out);

    const t0 = now + 0.005;
    const off = () => env.rng.next() * 1.5;
    b.start(this.eng, t0);
    b.start(whine, t0);
    b.start(gear, t0);
    b.start(skidOsc, t0);
    b.start(white, t0, off());
    b.start(pink, t0, off());
    b.start(brown, t0, off());

    const D = (name: string, p: AudioParam, tc: number, eps: number, rel = false) => (this.d[name] = new ParamDriver(p, tc, eps, rel));
    D('engF', this.eng.frequency, 0.025, 0.002, true);
    D('engG', engGain.gain, 0.03, 0.001);
    D('pre', pre.gain, 0.05, 0.01);
    D('cut', muffler.frequency, 0.04, 0.01, true);
    D('bodyF', body.frequency, 0.08, 0.01, true);
    D('exF', exBand.frequency, 0.06, 0.01, true);
    D('exG', exGain.gain, 0.04, 0.0005);
    D('whineF', whine.frequency, 0.05, 0.003, true);
    D('whineG', whineGain.gain, 0.05, 0.0003);
    D('gearF', gear.frequency, 0.05, 0.003, true);
    D('gearG', gearGain.gain, 0.06, 0.0003);
    D('roadF', roadLp.frequency, 0.1, 0.02, true);
    D('roadG', roadGain.gain, 0.1, 0.0005);
    D('windF', windBand.frequency, 0.1, 0.02, true);
    D('windG', windGain.gain, 0.1, 0.0005);
    D('wetG', wetGain.gain, 0.15, 0.0005);
    D('skidG', skidGain.gain, 0.03, 0.0005);
    D('skidF', skidBand.frequency, 0.03, 0.01, true);
    D('skidOF', skidOsc.frequency, 0.02, 0.005, true);
    D('skidOG', skidOscGain.gain, 0.03, 0.0005);

    if (withStarter) starterMotor(env, now + 0.02, kind);
  }

  get gear(): number {
    return this.gearbox ? this.gearbox.gear + 1 : 0;
  }

  update(frame: AudioFrame, now: number, dt: number): void {
    const p = frame.player;
    const s = this.spec;
    const rng = this.env.rng;
    const d = this.d;
    this.age += dt;
    const speed = Math.max(0, finite(p.speed, 0));
    const thr = clamp01(finite(p.throttle, 0));
    const ground = p.onGround !== false;

    // rpm: virtual gearbox for cars/buses (implied shifts), sim rpm01 (CVT) for the scooter
    let rpm: number;
    if (this.gearbox) rpm = this.gearbox.update(speed, thr, dt);
    else {
      const model = this.cvt.update(speed, thr, dt);
      const r01 = finite(p.rpm01, 0);
      rpm = r01 > 0.002 ? rpm01ToRpm(r01, s.idleRpm, s.maxRpm) : model;
    }
    if (!ground && thr > 0.2) rpm = Math.min(s.maxRpm, rpm * 1.18);
    const sinceCatch = this.age - this.starterDur;
    const running = sinceCatch >= 0;
    const flare = running && this.starterDur > 0 ? Math.max(0, 1 - sinceCatch / 0.7) : 0;
    rpm = Math.min(s.maxRpm, rpm * (1 + 0.8 * flare));
    this.rpm = approach(this.rpm, rpm, dt, 0.05);
    const rn = rpmNorm(this.rpm, s);
    this.load = approach(this.load, thr, dt, 0.06);
    const cut = this.gearbox ? this.gearbox.cut : 0;
    const startGain = running ? clamp01(sinceCatch / 0.15 + (this.starterDur === 0 ? 1 : 0)) : 0;

    // idle irregularity: random walk on pitch + per-frame level flutter, strongest at idle
    const jit = s.jitter * (1 - rn);
    this.jitter = clamp(this.jitter + (rng.next() - 0.5) * jit * 0.8, -jit, jit);
    const flutter = 1 + (rng.next() - 0.5) * 0.16 * (1 - rn) * (s.wave === 'single' ? 1 : 0.5);

    d.engF.set(engineCycleHz(this.rpm) * (1 + this.jitter), now);
    d.engG.set((s.idleGain + s.loadGain * this.load + s.rpmGain * rn) * (1 - 0.55 * cut) * startGain * flutter, now);
    d.pre.set(s.drive * (0.55 + 0.75 * this.load), now);
    d.cut.set((s.cutBase + rn * s.cutRpm + this.load * s.cutLoad) * (1 - 0.25 * cut), now);
    d.bodyF.set(s.bodyFreq * (1 + 0.4 * rn), now);
    d.exF.set(s.exhaustBand[0] + (s.exhaustBand[1] - s.exhaustBand[0]) * rn, now);
    d.exG.set(s.exhaustNoise * (0.35 + 0.65 * this.load) * startGain, now);

    if (s.whine > 0) {
      const f = s.whineBy === 'speed' ? s.whineBase + clamp01(speed / 30) * s.whineRange
        : s.whineBy === 'rpm2' ? s.whineBase + rn * rn * s.whineRange
          : s.whineBase + rn * s.whineRange;
      const g = s.whineBy === 'speed' ? s.whine * clamp01(speed / 6)
        : s.wave === 'single' ? s.whine * (0.25 + 0.75 * this.load) * clamp01(speed / 4 + 0.15)
          : s.whine * rn * (0.3 + 0.7 * this.load);
      d.whineF.set(f, now);
      d.whineG.set(g * startGain, now);
    }
    d.gearF.set(Math.max(30, speed * s.gearHzPerMs), now);
    d.gearG.set(s.gearWhine * clamp01(speed / 8) * (0.4 + 0.6 * this.load), now);

    const rolling = ground ? speed : 0;
    d.roadF.set(Math.min(1400, 120 + speed * 22), now);
    d.roadG.set(s.road * Math.pow(clamp01(rolling / 28), 1.3), now);
    d.windF.set(260 + speed * 30, now);
    d.windG.set(s.wind * Math.min(1.8, (speed / 24) ** 2), now);
    d.wetG.set(s.wet * clamp01(this.env.world.rain) * clamp01(rolling / 14), now);

    const skid = clamp01(finite(p.skid, 0)) * clamp01(speed / 5) * (ground ? 1 : 0);
    d.skidG.set(0.16 * skid, now);
    d.skidOG.set(0.035 * skid, now);
    if (skid > 0.001) {
      // squeal flutter: the tyre's stick-slip makes the pitch jitter
      d.skidF.set(1400 + rng.next() * 400, now);
      d.skidOF.set(1100 + rng.next() * 160, now);
    }

    if (s.burble > 0 && running) {
      const bi = this.burble.update(thr, rn, speed, dt) * s.burble;
      let expected = bi * 13 * dt;
      while (expected > 0) {
        if (rng.next() < Math.min(1, expected)) this.pop(now + 0.01 + rng.next() * dt, bi);
        expected -= 1;
      }
    }
    if ((this.kind === 'bus' || this.kind === 'garbageTruck') && this.stopper.update(speed)) airBrake(this.env, now + 0.05, 0.2, null);

    const wantSiren = this.kind === 'police' && p.siren === true;
    if (wantSiren && !this.siren) this.siren = new SirenVoice(this.env, this.env.mix.sfxNear, false, 0, now, 0.09);
    else if (!wantSiren && this.siren) {
      this.siren.release(now);
      this.siren = null;
    }
    this.siren?.update(now, 0);
  }

  private pop(t: number, intensity: number): void {
    const env = this.env;
    if (!env.shots.allow('pop', 6)) return;
    const shot = new Shot(env, 'pop');
    const src = shot.noise('white');
    const g = shot.gain(0);
    src.connect(g);
    g.connect(this.popFilter);
    const amp = (0.12 + 0.25 * env.rng.next()) * (0.4 + 0.6 * intensity);
    const dur = 0.012 + env.rng.next() * 0.03;
    setAt(g.gain, 0, t);
    rampTo(g.gain, amp, t + 0.001);
    expTo(g.gain, 0.0005, t + dur);
    setTarget(this.popFilter.frequency, 280 + env.rng.next() * 600, t, 0.002);
    shot.playBuffer(src, t, t + dur + 0.01);
    shot.seal();
  }

  shutdown(now: number): void {
    setTarget(this.out.gain, 0, now, 0.15);
    setTarget(this.eng.frequency, engineCycleHz(this.spec.idleRpm * 0.5), now, 0.25);
    this.siren?.release(now);
    this.siren = null;
    this.bag.release(now + 0.9);
  }
}

export class PlayerVehicle {
  private voice: EngineVoice | null = null;
  private kind: VehicleSoundKind | null = null;
  private lastExit = Number.NEGATIVE_INFINITY;

  constructor(private readonly env: AudioEnv) {}

  update(frame: AudioFrame, now: number, dt: number): void {
    const kind = frame.player.mode === 'vehicle' ? frame.player.vehicleKind : null;
    if (kind !== this.kind) {
      if (this.voice) {
        this.voice.shutdown(now);
        this.voice = null;
        this.lastExit = now;
      }
      if (kind) this.voice = new EngineVoice(this.env, kind, now, now - this.lastExit > 1.5, Math.max(0, finite(frame.player.speed, 0)));
      this.kind = kind;
    }
    this.voice?.update(frame, now, dt);
  }

  info(): { kind: VehicleSoundKind | null; rpm: number; gear: number } {
    return { kind: this.kind, rpm: this.voice ? Math.round(this.voice.rpm) : 0, gear: this.voice ? this.voice.gear : 0 };
  }

  dispose(now: number): void {
    this.voice?.shutdown(now);
    this.voice = null;
    this.kind = null;
  }
}
