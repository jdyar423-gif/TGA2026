// Garbage-truck music (垃圾車): our arrangements of Für Elise / A Maiden's Prayer played like the trucks'
// melody chip — a slightly detuned square lead doubled by music-box tines — through a cheap horn loudspeaker
// (band-limited, peaky, asymmetrically clipped), then distance lowpass + equal-power panning at the truck.

import type { AudioEnv } from './env';
import type { AudioFrame } from './types';
import { distance3, distanceCutoff, finite, midiToFreq } from './util/math';
import { mkFilter, mkGain, mkPanner, mkShaper, NodeBag, setPannerPos } from './util/nodes';
import { ParamDriver, envAD, rampTo, setAt, setTarget } from './util/params';
import { Shot } from './util/shots';
import { flattenTune, TUNES, type FlatTuneNote } from './tunes';

const LOOKAHEAD = 0.3;

interface TruckNodes {
  bag: NodeBag;
  input: GainNode;
  fade: GainNode;
  pan: PannerNode;
  distLp: ParamDriver;
}

export class GarbageTruck {
  private sourceId: number | null = null;
  private tune: 'elise' | 'prayer' = 'elise';
  private n: TruckNodes | null = null;
  private notes: FlatTuneNote[] = [];
  private idx = 0;
  private loopStart = 0;
  private spb = 0.3;
  private loopLen = 10;
  private active = false;
  private releaseAt = 0;
  private pos = { x: 0, y: 0, z: 0 };
  private known = false;
  private distance: number | null = null;

  constructor(private readonly env: AudioEnv) {}

  set(sourceId: number | null, tune: 'elise' | 'prayer', now: number): void {
    if (sourceId === null) {
      if (this.active && this.n) {
        setTarget(this.n.fade.gain, 0, now, 0.6);
        this.releaseAt = now + 3;
      }
      this.active = false;
      this.sourceId = null;
      return;
    }
    if (sourceId !== this.sourceId) this.known = false;
    const restart = !this.active || tune !== this.tune;
    this.sourceId = sourceId;
    this.tune = tune;
    if (!restart) return;
    const t = TUNES[tune];
    this.notes = flattenTune(t);
    this.spb = 60 / t.bpm;
    this.loopLen = t.lengthBeats * this.spb;
    this.idx = 0;
    this.loopStart = now + 0.15;
    if (!this.n) this.n = this.build(now);
    setTarget(this.n.fade.gain, 1, now, 0.3);
    this.active = true;
    this.releaseAt = 0;
  }

  private build(now: number): TruckNodes {
    const ctx = this.env.ctx;
    const b = new NodeBag();
    const input = b.add(mkGain(ctx, 1));
    const hp = b.add(mkFilter(ctx, 'highpass', 380, 0.7));
    const peak = b.add(mkFilter(ctx, 'peaking', 1800, 1, 6));
    const drive = b.add(mkGain(ctx, 1.6));
    const shaper = b.add(mkShaper(ctx, this.env.res.curves.speaker));
    const lp = b.add(mkFilter(ctx, 'lowpass', 4200, 0.8));
    const distLp = b.add(mkFilter(ctx, 'lowpass', 6000, 0.6));
    const fade = b.add(mkGain(ctx, 0));
    const pan = b.add(mkPanner(ctx, 14, 0.85));
    const send = b.add(mkGain(ctx, 0.4));
    input.connect(hp);
    hp.connect(peak);
    peak.connect(drive);
    drive.connect(shaper);
    shaper.connect(lp);
    lp.connect(distLp);
    distLp.connect(fade);
    fade.connect(pan);
    pan.connect(this.env.mix.sfxFar);
    pan.connect(send);
    send.connect(this.env.mix.sfxWet);
    const L = this.env.listener;
    setPannerPos(pan, L.x + Math.sin(L.heading) * 60, L.y, L.z + Math.cos(L.heading) * 60, now, 0);
    return { bag: b, input, fade, pan, distLp: new ParamDriver(distLp.frequency, 0.2, 0.02, true) };
  }

  update(frame: AudioFrame, now: number): void {
    const n = this.n;
    if (!n) return;
    if (!this.active) {
      if (this.releaseAt > 0 && now >= this.releaseAt) {
        n.bag.release(now);
        this.n = null;
        this.releaseAt = 0;
      }
      return;
    }
    const L = this.env.listener;
    const src = Array.isArray(frame.sources) ? frame.sources.find((s) => s && s.id === this.sourceId) : undefined;
    if (src && Number.isFinite(src.x) && Number.isFinite(src.z)) {
      this.pos = { x: src.x, y: finite(src.y, 0) + 2.2, z: src.z };
      setPannerPos(n.pan, this.pos.x, this.pos.y, this.pos.z, now, this.known ? 0.08 : 0);
      this.known = true;
    } else if (!this.known) {
      // not among the nearest vehicles yet: somewhere up the street, far away
      this.pos = { x: L.x + Math.sin(L.heading) * 70, y: L.y + 2, z: L.z + Math.cos(L.heading) * 70 };
      setPannerPos(n.pan, this.pos.x, this.pos.y, this.pos.z, now, 0.5);
    }
    const d = distance3(this.pos.x, this.pos.y, this.pos.z, L.x, L.y, L.z);
    this.distance = d;
    n.distLp.set(distanceCutoff(d, 7000, 55, 600), now);
    this.schedule(now);
  }

  private schedule(now: number): void {
    if (this.notes.length === 0) return;
    const horizon = now + LOOKAHEAD;
    if (this.loopStart + this.notes[this.idx].t * this.spb < now - 0.5) {
      // stalled (hidden tab): restart the phrase instead of firing a backlog
      this.idx = 0;
      this.loopStart = now + 0.05;
    }
    for (let guard = 0; guard < 64; guard++) {
      const note = this.notes[this.idx];
      const at = this.loopStart + note.t * this.spb;
      if (at > horizon) break;
      if (at >= now - 0.01) this.play(note, Math.max(at, now + 0.002));
      this.idx++;
      if (this.idx >= this.notes.length) {
        this.idx = 0;
        this.loopStart += this.loopLen;
      }
    }
  }

  private play(note: FlatTuneNote, t: number): void {
    const n = this.n;
    const env = this.env;
    if (!n || !env.shots.allow('truck', 24)) return;
    const shot = new Shot(env, 'truck');
    const f = midiToFreq(note.m);
    const dur = Math.max(0.05, note.d * this.spb);
    const g = shot.gain(0);
    g.connect(n.input);
    switch (note.voice) {
      case 'lead': {
        for (const cents of [-6, 6]) {
          const o = shot.osc('square', f * Math.pow(2, cents / 1200));
          o.connect(g);
          shot.play(o, t, t + dur + 0.25);
        }
        setAt(g.gain, 0, t);
        rampTo(g.gain, 0.12, t + 0.004);
        setTarget(g.gain, 0.06, t + 0.004, 0.15);
        setTarget(g.gain, 0, t + dur, 0.04);
        break;
      }
      case 'tine':
      case 'sparkle': {
        const o = shot.osc('sine', f);
        const o2 = shot.osc('sine', f * 4.07);
        const g2 = shot.gain(0.15);
        o.connect(g);
        o2.connect(g2);
        g2.connect(g);
        const lvl = note.voice === 'tine' ? 0.1 : 0.05;
        const decay = note.voice === 'tine' ? 0.9 : 0.6;
        envAD(g.gain, t, lvl, 0.002, decay);
        shot.play(o, t, t + decay + 0.05);
        shot.play(o2, t, t + decay * 0.4);
        break;
      }
      case 'bass': {
        const o = shot.osc('triangle', f);
        o.connect(g);
        envAD(g.gain, t, 0.14, 0.003, Math.min(1.6, 0.5 + dur));
        shot.play(o, t, t + Math.min(1.6, 0.5 + dur) + 0.05);
        break;
      }
    }
    shot.seal();
  }

  info(): { sourceId: number | null; tune: 'elise' | 'prayer'; distance: number | null } {
    return { sourceId: this.active ? this.sourceId : null, tune: this.tune, distance: this.active ? this.distance : null };
  }

  dispose(now: number): void {
    this.n?.bag.release(now);
    this.n = null;
    this.active = false;
  }
}
