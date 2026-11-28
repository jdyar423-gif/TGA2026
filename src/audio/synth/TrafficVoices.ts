// Positional pool for AI vehicles (frame.sources): ~12 light voices (engine-wave oscillator → lowpass → gain
// → equal-power PannerNode), each reused for the same entity while it stays near, with per-kind rpm models
// (scooter CVT / implied car and bus gear shifts), doppler from the range rate, distance filtering, AI police
// sirens (up to 2) and air-brake hisses when buses stop. Idle voices are torn down after a few seconds.

import type { AudioEnv } from '../env';
import type { AudioFrame, AudioSource, VehicleSoundKind } from '../types';
import { approach, clamp01, distance3, distanceCutoff, dopplerRatio, finite, ratioToCents } from '../util/math';
import { mkFilter, mkGain, mkOsc, mkPanner, mkWaveOsc, NodeBag, setPannerPos } from '../util/nodes';
import { ParamDriver, setNow } from '../util/params';
import { airBrake } from '../sfx/vehicle';
import { SIREN_PERIOD } from './siren';
import { SirenVoice } from './SirenVoice';
import { VoiceAllocator, type AllocCandidate } from './voiceAlloc';
import { CvtModel, ENGINE_SPECS, engineCycleHz, gearboxFor, rpmNorm, StopDetector, VirtualGearbox } from './vehicleModel';

export const TRAFFIC_VOICES = 12;
export const MAX_VOICE_DISTANCE = 110;
const MAX_SIRENS = 2;
const SIREN_DISTANCE = 380;

interface VoiceNodes {
  bag: NodeBag;
  osc: OscillatorNode;
  pan: PannerNode;
  dF: ParamDriver;
  dCut: ParamDriver;
  dG: ParamDriver;
  dWF: ParamDriver;
  dWG: ParamDriver;
}

class AiVoice {
  id = -1;
  kind: VehicleSoundKind = 'car';
  private n: VoiceNodes | null = null;
  private cvt = new CvtModel(1300, 8200);
  private gearbox: VirtualGearbox | null = null;
  private stopper = new StopDetector();
  private prevD = -1;
  private vr = 0;
  private idle = 0;

  constructor(private readonly env: AudioEnv, private readonly send: AudioNode) {}

  private build(now: number): VoiceNodes {
    const ctx = this.env.ctx;
    const bag = new NodeBag();
    const osc = bag.add(mkWaveOsc(ctx, this.env.res.engineWaves.inline4, 20));
    const lp = bag.add(mkFilter(ctx, 'lowpass', 1200, 0.9));
    const g = bag.add(mkGain(ctx, 0));
    const whine = bag.add(mkOsc(ctx, 'triangle', 400));
    const wg = bag.add(mkGain(ctx, 0));
    const pan = bag.add(mkPanner(ctx, 5, 1));
    osc.connect(lp);
    lp.connect(g);
    g.connect(pan);
    whine.connect(wg);
    wg.connect(pan);
    pan.connect(this.env.mix.sfxFar);
    pan.connect(this.send);
    bag.start(osc, now);
    bag.start(whine, now);
    return {
      bag, osc, pan,
      dF: new ParamDriver(osc.frequency, 0.04, 0.003, true),
      dCut: new ParamDriver(lp.frequency, 0.08, 0.02, true),
      dG: new ParamDriver(g.gain, 0.08, 0.001),
      dWF: new ParamDriver(whine.frequency, 0.06, 0.005, true),
      dWG: new ParamDriver(wg.gain, 0.08, 0.0005),
    };
  }

  assign(src: AudioSource, d: number, now: number): void {
    const n = this.n ?? (this.n = this.build(now));
    if (src.kind !== this.kind || this.id < 0) {
      this.kind = src.kind;
      n.osc.setPeriodicWave(this.env.res.engineWaves[ENGINE_SPECS[src.kind].wave]);
      const gb = gearboxFor(src.kind);
      this.gearbox = gb ? new VirtualGearbox(gb) : null;
      const spec = ENGINE_SPECS[src.kind];
      this.cvt = new CvtModel(spec.idleRpm + 200, spec.maxRpm - 400);
      n.pan.refDistance = spec.aiRef;
    }
    const speed = Math.max(0, finite(src.speed, 0));
    if (this.gearbox) this.gearbox.reset(speed);
    else this.cvt.rpm = this.cvt.target(speed, clamp01(finite(src.throttle, 0)));
    this.stopper = new StopDetector();
    this.id = src.id;
    this.prevD = d;
    this.vr = 0;
    this.idle = 0;
    setPannerPos(n.pan, src.x, finite(src.y, 0), src.z, now, 0);
    n.dG.jump(0, now);
  }

  drive(src: AudioSource, d: number, dt: number, now: number): void {
    const n = this.n;
    if (!n) return;
    const spec = ENGINE_SPECS[this.kind];
    const speed = Math.max(0, finite(src.speed, 0));
    const thr = clamp01(finite(src.throttle, 0));
    const rpm = this.gearbox ? this.gearbox.update(speed, thr, dt) : this.cvt.update(speed, thr, dt);
    const rn = rpmNorm(rpm, spec);
    if (this.prevD >= 0 && dt > 0) this.vr = approach(this.vr, (d - this.prevD) / dt, dt, 0.15);
    this.prevD = d;
    const ratio = dopplerRatio(this.vr, 0.06);
    n.dF.set(engineCycleHz(rpm) * ratio, now);
    n.dCut.set(Math.min(distanceCutoff(d, 12000, 60, 500), spec.aiCut * (0.55 + 0.6 * thr + 0.5 * rn)), now);
    const cut = this.gearbox ? this.gearbox.cut : 0;
    n.dG.set(spec.aiGain * (0.5 + 0.45 * thr + 0.25 * rn) * (1 - 0.5 * cut), now);
    if (this.kind === 'scooter') {
      n.dWF.set((260 + rn * 1500) * ratio, now);
      n.dWG.set(0.018 * (0.3 + 0.7 * thr) * clamp01(speed / 4), now);
    } else if (this.kind === 'bus' || this.kind === 'garbageTruck') {
      n.dWF.set((1800 + rn * rn * 3000) * ratio, now);
      n.dWG.set(0.006 * rn, now);
    } else {
      n.dWG.set(0, now);
    }
    setPannerPos(n.pan, src.x, finite(src.y, 0), src.z, now, 0.04);
    if ((this.kind === 'bus' || this.kind === 'garbageTruck') && this.stopper.update(speed)) {
      airBrake(this.env, now + 0.02, 0.3, { x: src.x, y: finite(src.y, 0), z: src.z });
    }
  }

  get dopplerCents(): number {
    return ratioToCents(dopplerRatio(this.vr, 0.06));
  }

  silence(now: number): void {
    if (this.n && this.id >= 0) this.n.dG.set(0, now, 0.06);
    this.id = -1;
  }

  tickIdle(dt: number, now: number): void {
    if (!this.n || this.id >= 0) return;
    this.idle += dt;
    if (this.idle > 3) {
      this.n.bag.release(now + 0.05);
      this.n = null;
      this.idle = 0;
    }
  }

  dispose(now: number): void {
    this.n?.bag.release(now);
    this.n = null;
    this.id = -1;
  }
}

interface SirenTrack {
  voice: SirenVoice;
  prevD: number;
  vr: number;
}

interface Candidate extends AllocCandidate {
  i: number;
}

export class TrafficVoices {
  private readonly voices: AiVoice[];
  private readonly alloc = new VoiceAllocator(TRAFFIC_VOICES);
  private readonly send: GainNode;
  private readonly sirens = new Map<number, SirenTrack>();

  constructor(private readonly env: AudioEnv) {
    this.send = mkGain(env.ctx, 0.15);
    this.send.connect(env.mix.sfxWet);
    this.voices = Array.from({ length: TRAFFIC_VOICES }, () => new AiVoice(env, this.send));
  }

  /** True for the player's own vehicle, which PlayerVehicle already voices. */
  private isPlayerVehicle(frame: AudioFrame, s: AudioSource, d: number): boolean {
    const p = frame.player;
    if (p.mode !== 'vehicle') return false;
    if (typeof p.vehicleId === 'number') return s.id === p.vehicleId;
    return d < 1.6 && s.kind === p.vehicleKind && Math.abs(finite(s.speed, 0) - finite(p.speed, 0)) < 1.5;
  }

  update(frame: AudioFrame, now: number, dt: number): void {
    const L = this.env.listener;
    const cands: Candidate[] = [];
    const sources = Array.isArray(frame.sources) ? frame.sources : [];
    for (let i = 0; i < sources.length && cands.length < 32; i++) {
      const s = sources[i];
      if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.z) || !(s.kind in ENGINE_SPECS)) continue;
      const d = distance3(s.x, finite(s.y, 0), s.z, L.x, L.y, L.z);
      if (this.isPlayerVehicle(frame, s, d)) continue;
      cands.push({ id: s.id, d, i });
    }
    cands.sort((a, b) => a.d - b.d);
    const res = this.alloc.assign(cands, MAX_VOICE_DISTANCE);
    for (let v = 0; v < this.voices.length; v++) {
      const voice = this.voices[v];
      const ci = res[v];
      if (ci < 0) {
        if (voice.id >= 0) voice.silence(now);
        voice.tickIdle(dt, now);
        continue;
      }
      const c = cands[ci];
      const src = sources[c.i];
      if (voice.id !== src.id) voice.assign(src, c.d, now);
      voice.drive(src, c.d, dt, now);
    }
    this.updateSirens(sources, cands, now, dt);
  }

  private updateSirens(sources: readonly AudioSource[], cands: readonly Candidate[], now: number, dt: number): void {
    const wanted: Candidate[] = [];
    for (const c of cands) {
      const s = sources[c.i];
      if (s.siren === true && c.d < SIREN_DISTANCE) wanted.push(c);
      if (wanted.length >= MAX_SIRENS) break;
    }
    for (const [id, tr] of this.sirens) {
      if (!wanted.some((c) => sources[c.i].id === id)) {
        tr.voice.release(now);
        this.sirens.delete(id);
      }
    }
    for (const c of wanted) {
      const s = sources[c.i];
      let tr = this.sirens.get(s.id);
      if (!tr) {
        const phase = ((s.id * 0.7311) % 1) * SIREN_PERIOD;
        tr = { voice: new SirenVoice(this.env, this.env.mix.sfxFar, true, phase, now), prevD: c.d, vr: 0 };
        tr.voice.setPosition(s.x, finite(s.y, 0), s.z, now, true);
        this.sirens.set(s.id, tr);
      }
      if (dt > 0) tr.vr = approach(tr.vr, (c.d - tr.prevD) / dt, dt, 0.15);
      tr.prevD = c.d;
      tr.voice.setPosition(s.x, finite(s.y, 0), s.z, now);
      tr.voice.update(now, ratioToCents(dopplerRatio(tr.vr, 0.06)));
    }
  }

  voicedIds(): number[] {
    return this.voices.filter((v) => v.id >= 0).map((v) => v.id);
  }

  sirenIds(): number[] {
    return [...this.sirens.keys()];
  }

  dispose(now: number): void {
    for (const v of this.voices) v.dispose(now);
    for (const tr of this.sirens.values()) tr.voice.release(now);
    this.sirens.clear();
    setNow(this.send.gain, 0, now);
  }
}
