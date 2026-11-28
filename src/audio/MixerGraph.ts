// WebAudio mixer: master/music/sfx/ambience/voice buses, a shared street-canyon reverb, a cabin filter that
// muffles the outside world inside closed vehicles, music ducking for mission stingers, a gentle master
// compressor and a soft safety clipper.
//
//  sfxFar ─ cabin LP ─┐            radioIn ─ duck ─┐
//  sfxNear ───────────┴ sfxVol ─┐  stingers ───────┴ musicVol ─┐
//  ui ─────────────────── uiVol ─┤                             │
//  amb ─ cabin LP ──────── ambVol ┼── preMaster ─ compressor ─ masterVol ─ safety ─ destination
//  voiceFar ─ cabin LP ─┐         │
//  voiceNear ───────────┴ voiceVol┤
//  *Wet ─ *WetVol ─ convolver ─ return ─ cabin LP ┘

import { computeBusGains, DEFAULT_VOLUMES, Ducker, type CabinSetting } from './mixer';
import type { SharedResources } from './resources';
import type { AudioVolumes } from './types';
import { mkFilter, mkGain, mkShaper, NodeBag } from './util/nodes';
import { setNow, setTarget } from './util/params';

export class MixerGraph {
  readonly sfxNear: GainNode;
  readonly sfxFar: GainNode;
  readonly sfxWet: GainNode;
  readonly ui: GainNode;
  readonly amb: GainNode;
  readonly ambWet: GainNode;
  readonly voiceNear: GainNode;
  readonly voiceFar: GainNode;
  readonly voiceWet: GainNode;
  readonly radioIn: GainNode;
  readonly stingers: GainNode;

  private readonly ctx: BaseAudioContext;
  private readonly bag = new NodeBag();
  private readonly sfxVol: GainNode;
  private readonly uiVol: GainNode;
  private readonly ambVol: GainNode;
  private readonly voiceVol: GainNode;
  private readonly musicVol: GainNode;
  private readonly masterVol: GainNode;
  private readonly sfxWetVol: GainNode;
  private readonly ambWetVol: GainNode;
  private readonly voiceWetVol: GainNode;
  private readonly cabinFilters: BiquadFilterNode[];
  private readonly cabinGains: GainNode[];
  private readonly reverbReturn: GainNode;
  private readonly duck: GainNode;
  private readonly ducker = new Ducker(0.06, 1.1);
  private volumes: AudioVolumes = { ...DEFAULT_VOLUMES };
  private paused = false;
  private cabin: CabinSetting = { interior: false, cutoff: 20000, gain: 1 };
  private reverbBoost = 1;

  constructor(ctx: BaseAudioContext, res: SharedResources, volumes: AudioVolumes) {
    this.ctx = ctx;
    const b = this.bag;
    const g = (v = 1) => b.add(mkGain(ctx, v));
    const preMaster = g(1);
    const comp = b.add(ctx.createDynamicsCompressor());
    comp.threshold.value = -14;
    comp.knee.value = 12;
    comp.ratio.value = 2.5;
    comp.attack.value = 0.008;
    comp.release.value = 0.25;
    this.masterVol = g(0);
    const safety = b.add(mkShaper(ctx, res.curves.safety));
    preMaster.connect(comp);
    comp.connect(this.masterVol);
    this.masterVol.connect(safety);
    safety.connect(ctx.destination);

    const cabin = () => {
      const f = b.add(mkFilter(ctx, 'lowpass', 20000, 0.6));
      const cg = g(1);
      f.connect(cg);
      return { f, cg };
    };
    const cs = cabin();
    const ca = cabin();
    const cv = cabin();
    const cr = cabin();
    this.cabinFilters = [cs.f, ca.f, cv.f, cr.f];
    this.cabinGains = [cs.cg, ca.cg, cv.cg, cr.cg];

    this.sfxVol = g(0);
    this.sfxNear = g(1);
    this.sfxFar = g(1);
    this.sfxFar.connect(cs.f);
    cs.cg.connect(this.sfxVol);
    this.sfxNear.connect(this.sfxVol);
    this.sfxVol.connect(preMaster);

    this.uiVol = g(0);
    this.ui = g(1);
    this.ui.connect(this.uiVol);
    this.uiVol.connect(preMaster);

    this.ambVol = g(0);
    this.amb = g(1);
    this.amb.connect(ca.f);
    ca.cg.connect(this.ambVol);
    this.ambVol.connect(preMaster);

    this.voiceVol = g(0);
    this.voiceNear = g(1);
    this.voiceFar = g(1);
    this.voiceFar.connect(cv.f);
    cv.cg.connect(this.voiceVol);
    this.voiceNear.connect(this.voiceVol);
    this.voiceVol.connect(preMaster);

    this.musicVol = g(0);
    this.radioIn = g(1);
    this.duck = g(1);
    this.stingers = g(1);
    this.radioIn.connect(this.duck);
    this.duck.connect(this.musicVol);
    this.stingers.connect(this.musicVol);
    this.musicVol.connect(preMaster);

    const reverb = b.add(ctx.createConvolver());
    reverb.normalize = true;
    reverb.buffer = res.impulse();
    this.reverbReturn = g(0.5);
    reverb.connect(this.reverbReturn);
    this.reverbReturn.connect(cr.f);
    cr.cg.connect(preMaster);
    this.sfxWet = g(1);
    this.ambWet = g(1);
    this.voiceWet = g(1);
    this.sfxWetVol = g(0);
    this.ambWetVol = g(0);
    this.voiceWetVol = g(0);
    this.sfxWet.connect(this.sfxWetVol);
    this.ambWet.connect(this.ambWetVol);
    this.voiceWet.connect(this.voiceWetVol);
    this.sfxWetVol.connect(reverb);
    this.ambWetVol.connect(reverb);
    this.voiceWetVol.connect(reverb);

    this.setVolumes(volumes, ctx.currentTime, true);
  }

  setVolumes(v: AudioVolumes, now: number, immediate = false): void {
    this.volumes = { ...v };
    this.apply(now, immediate ? 0 : 0.05);
  }

  setPaused(paused: boolean, now: number): void {
    if (paused === this.paused) return;
    this.paused = paused;
    this.apply(now, 0.12);
  }

  get isPaused(): boolean {
    return this.paused;
  }

  setCabin(c: CabinSetting, now: number): void {
    if (c.cutoff === this.cabin.cutoff && c.gain === this.cabin.gain) return;
    this.cabin = c;
    for (const f of this.cabinFilters) setTarget(f.frequency, c.cutoff, now, 0.08);
    for (const cg of this.cabinGains) setTarget(cg.gain, c.gain, now, 0.08);
  }

  /** More reverb under a 騎樓 arcade roof (hard surfaces close by). */
  setReverbBoost(boost: number, now: number): void {
    if (Math.abs(boost - this.reverbBoost) < 1e-3) return;
    this.reverbBoost = boost;
    setTarget(this.reverbReturn.gain, 0.5 * boost, now, 0.4);
  }

  /** Ducks the radio (not stingers) to `depth` for `hold` seconds, then recovers. */
  duckMusic(now: number, hold: number, depth: number): void {
    const cur = this.ducker.gainAt(now);
    this.ducker.duck(now, hold, depth);
    const p = this.duck.gain;
    setNow(p, cur, now);
    setTarget(p, this.ducker.target, now, this.ducker.tauAttack);
    setTarget(p, 1, this.ducker.holdUntil, this.ducker.tauRelease);
  }

  duckGain(now: number): number {
    return this.ducker.gainAt(now);
  }

  dispose(): void {
    this.bag.release(this.ctx.currentTime);
  }

  private apply(now: number, tc: number): void {
    const g = computeBusGains(this.volumes, this.paused);
    const set = (n: GainNode, v: number) => (tc > 0 ? setTarget(n.gain, v, now, tc) : setNow(n.gain, v, now));
    set(this.masterVol, g.master);
    set(this.musicVol, g.music);
    set(this.sfxVol, g.sfx);
    set(this.uiVol, g.ui);
    set(this.ambVol, g.ambience);
    set(this.voiceVol, g.voice);
    set(this.sfxWetVol, g.sfx);
    set(this.ambWetVol, g.ambience);
    set(this.voiceWetVol, g.voice);
  }
}
