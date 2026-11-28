// Radio: two "live" procedural stations. Each station's programme (song, jingle, song...) runs on its own
// timeline whether or not you listen, so tuning back in lands mid-song. Notes are scheduled only while the
// station is audible (player in a vehicle, station selected), with a short lookahead on the audio clock.
// The vehicle colours the sound: full range in cars/taxis, boxy in buses, a small band-limited speaker
// fighting the wind on a scooter.

import type { AudioEnv } from '../env';
import { radioAudible, radioToneFor } from '../mixer';
import type { AudioFrame, VehicleSoundKind } from '../types';
import { clamp, clamp01, finite } from '../util/math';
import { mkFilter, mkGain, mkShaper, mkSource, mkStereo, NodeBag, panParam, mkOsc } from '../util/nodes';
import { ParamDriver, expTo, rampTo, setAt, setTarget } from '../util/params';
import { hash32 } from '../util/rng';
import { Shot } from '../util/shots';
import { playEvent, type Channel, type InstrumentRig } from './instruments';
import { RadioProgram } from './program';
import { renderBar, sectionAtBar, type NoteEvent } from './sequencer';
import { isStationId, type StationId } from './styles';
import { keyName } from './theory';

const LOOKAHEAD = 0.25;

export interface RadioInfo {
  station: number | null;
  audible: boolean;
  item: 'song' | 'jingle' | null;
  section: string | null;
  bpm: number;
  key: string;
  bar: number;
}

interface Queued {
  at: number;
  ev: NoteEvent;
  spb: number;
}

class StationRuntime {
  readonly out: GainNode;
  private readonly program: RadioProgram;
  private bag: NodeBag | null = null;
  private rig: InstrumentRig | null = null;
  private active = false;
  private needResync = true;
  private schedItem = 0;
  private schedStart: number;
  private schedBar = 0;
  private jingleDone = false;
  private joinAt = 0;
  private queue: Queued[] = [];
  private qi = 0;

  constructor(private readonly env: AudioEnv, readonly id: StationId, seed: number, dest: AudioNode, now: number) {
    this.out = mkGain(env.ctx, 0);
    this.out.connect(dest);
    this.program = new RadioProgram(id, seed);
    // the station has been on air for a while: tune in mid-song
    this.schedStart = now - (15 + env.rng.next() * 75);
  }

  activate(now: number): void {
    if (this.active) return;
    this.active = true;
    this.needResync = true;
    if (!this.bag) this.build(now);
    setTarget(this.out.gain, 1.6, now, 0.08);
  }

  deactivate(now: number): void {
    if (!this.active) return;
    this.active = false;
    setTarget(this.out.gain, 0, now, 0.06);
    this.queue = [];
    this.qi = 0;
    this.bag?.release(now + 0.6);
    this.bag = null;
    this.rig = null;
  }

  private build(now: number): void {
    const ctx = this.env.ctx;
    const b = (this.bag = new NodeBag());
    const mix = b.add(mkGain(ctx, 1));
    const gains: Record<Channel, number> = { keys: 0.4, bass: 0.55, drums: 0.5, lead: 0.5, arp: 0.3, fx: 0.4 };
    const pans: Record<Channel, number> = { keys: -0.12, bass: 0, drums: 0, lead: 0.18, arp: -0.25, fx: 0 };
    const ch = {} as Record<Channel, AudioNode>;
    for (const k of Object.keys(gains) as Channel[]) {
      const g = b.add(mkGain(ctx, gains[k]));
      const p = b.add(mkStereo(ctx, pans[k]));
      g.connect(p);
      p.connect(mix);
      ch[k] = g;
      if (k === 'keys' && this.id === 0) {
        // Rhodes-style slow auto-pan on the electric piano
        const pp = panParam(p);
        if (pp) {
          const lfo = b.add(mkOsc(ctx, 'sine', 0.17));
          const depth = b.add(mkGain(ctx, 0.3));
          lfo.connect(depth);
          depth.connect(pp);
          b.start(lfo, now);
        }
      }
    }
    const res = this.env.res;
    if (this.id === 0) {
      // warm lo-fi FM: gentle top cut + vinyl surface noise
      const lp = b.add(mkFilter(ctx, 'lowpass', 9500, 0.5));
      mix.connect(lp);
      lp.connect(this.out);
      const vinyl = b.add(mkSource(ctx, res.texture('vinyl'), true));
      const hp = b.add(mkFilter(ctx, 'highpass', 1500, 0.7));
      const vg = b.add(mkGain(ctx, 0.05));
      vinyl.connect(hp);
      hp.connect(vg);
      vg.connect(this.out);
      b.start(vinyl, now, this.env.rng.next() * 3);
    } else {
      // AM band: narrow, mono, driven, with static and crackle
      const hp = b.add(mkFilter(ctx, 'highpass', 220, 0.7));
      const lp = b.add(mkFilter(ctx, 'lowpass', 3800, 0.8));
      const drive = b.add(mkGain(ctx, 1.4));
      const shaper = b.add(mkShaper(ctx, res.curves.soft));
      const mono = b.add(mkGain(ctx, 0.62));
      mono.channelCount = 1;
      mono.channelCountMode = 'explicit';
      mix.connect(hp);
      hp.connect(lp);
      lp.connect(drive);
      drive.connect(shaper);
      shaper.connect(mono);
      mono.connect(this.out);
      const st = b.add(mkSource(ctx, res.noise('white'), true));
      const sb = b.add(mkFilter(ctx, 'bandpass', 2500, 0.5));
      const sg = b.add(mkGain(ctx, 0.012));
      st.connect(sb);
      sb.connect(sg);
      sg.connect(this.out);
      const cr = b.add(mkSource(ctx, res.texture('vinyl'), true, 1.3));
      const cg = b.add(mkGain(ctx, 0.03));
      cr.connect(cg);
      cg.connect(this.out);
      b.start(st, now, this.env.rng.next());
      b.start(cr, now, this.env.rng.next() * 3);
    }
    this.rig = { env: this.env, station: this.id, ch };
  }

  /** Advances the live timeline to `now` (cheaply jumping far ahead after a long break). */
  private resync(now: number): void {
    if (now - this.schedStart > 1800) {
      this.schedItem += Math.floor((now - this.schedStart) / 150) * 2;
      this.schedStart = now - 30;
    }
    for (let guard = 0; guard < 400; guard++) {
      const it = this.program.item(this.schedItem);
      if (now < this.schedStart + it.seconds) break;
      this.schedStart += it.seconds;
      this.schedItem++;
    }
    const it = this.program.item(this.schedItem);
    if (it.song) this.schedBar = clamp(Math.floor((now - this.schedStart) / (240 / it.bpm)), 0, it.song.totalBars);
    else this.jingleDone = false;
    this.queue = [];
    this.qi = 0;
    this.joinAt = now + 0.03;
  }

  private fill(horizon: number): void {
    for (let guard = 0; guard < 6; guard++) {
      const it = this.program.item(this.schedItem);
      const spb = 60 / it.bpm;
      if (it.song) {
        const plan = it.song;
        while (this.schedBar < plan.totalBars) {
          const barStart = this.schedStart + this.schedBar * 4 * spb;
          if (barStart > horizon) return;
          for (const ev of renderBar(plan, this.schedBar)) this.queue.push({ at: this.schedStart + ev.t * spb, ev, spb });
          this.schedBar++;
        }
      } else if (it.jingle && !this.jingleDone) {
        if (this.schedStart > horizon) return;
        for (const ev of it.jingle.events) this.queue.push({ at: this.schedStart + ev.t * spb, ev, spb });
        this.jingleDone = true;
      }
      const end = this.schedStart + it.seconds;
      if (end > horizon) return;
      this.schedStart = end;
      this.schedItem++;
      this.schedBar = 0;
      this.jingleDone = false;
    }
  }

  pump(now: number): void {
    if (!this.active || !this.rig) return;
    if (this.needResync) {
      this.resync(now);
      this.needResync = false;
    }
    const horizon = now + LOOKAHEAD;
    this.fill(horizon);
    while (this.qi < this.queue.length && this.queue[this.qi].at <= horizon) {
      const q = this.queue[this.qi++];
      if (q.at >= this.joinAt) playEvent(this.rig, q.ev, Math.max(q.at, now + 0.005), q.spb);
    }
    if (this.qi > 256) {
      this.queue.splice(0, this.qi);
      this.qi = 0;
    }
  }

  info(now: number): Omit<RadioInfo, 'station' | 'audible'> {
    const it = this.program.item(this.schedItem);
    if (it.song) {
      const bar = clamp(Math.floor((now - this.schedStart) / (240 / it.bpm)), 0, it.song.totalBars - 1);
      return { item: 'song', section: sectionAtBar(it.song, bar).kind, bpm: it.bpm, key: keyName(it.song.key, it.song.mode), bar };
    }
    return { item: 'jingle', section: null, bpm: it.bpm, key: it.jingle ? keyName(it.jingle.key, 'major') : '', bar: 0 };
  }

  dispose(now: number): void {
    this.deactivate(now);
    this.out.disconnect();
  }
}

export class Radio {
  private station: StationId | null = null;
  private readonly stations: StationRuntime[];
  private readonly hp: ParamDriver;
  private readonly lp: ParamDriver;
  private readonly level: ParamDriver;
  private readonly buffet: ParamDriver;
  private readonly gate: GainNode;
  private readonly input: GainNode;
  private readonly bag = new NodeBag();
  private audible = false;
  private kind: VehicleSoundKind | null = null;
  private gust = 1;
  private nextGust = 0;

  constructor(private readonly env: AudioEnv, seed: number, now: number) {
    const ctx = env.ctx;
    const b = this.bag;
    this.input = b.add(mkGain(ctx, 1));
    const hp = b.add(mkFilter(ctx, 'highpass', 45, 0.7));
    const lp = b.add(mkFilter(ctx, 'lowpass', 14000, 0.7));
    const level = b.add(mkGain(ctx, 1));
    const buffet = b.add(mkGain(ctx, 1));
    this.gate = b.add(mkGain(ctx, 0));
    this.input.connect(hp);
    hp.connect(lp);
    lp.connect(level);
    level.connect(buffet);
    buffet.connect(this.gate);
    this.gate.connect(env.mix.radioIn);
    this.hp = new ParamDriver(hp.frequency, 0.1, 0.01, true);
    this.lp = new ParamDriver(lp.frequency, 0.1, 0.01, true);
    this.level = new ParamDriver(level.gain, 0.1, 0.005);
    this.buffet = new ParamDriver(buffet.gain, 0.05, 0.01);
    this.stations = [0, 1].map((id) => new StationRuntime(env, id as StationId, hash32(seed, id, 0x4ad10), this.input, now));
  }

  setStation(id: number | null, now: number): void {
    const next = isStationId(id) ? id : null;
    if (next === this.station) return;
    if (this.station !== null) this.stations[this.station].deactivate(now);
    this.station = next;
    if (next !== null && this.audible) {
      this.stations[next].activate(now);
      this.tuneNoise(now, next);
    }
  }

  get current(): StationId | null {
    return this.station;
  }

  update(frame: AudioFrame, now: number, paused: boolean): void {
    const aud = radioAudible(frame.player.mode, this.station, paused);
    if (aud !== this.audible) {
      this.audible = aud;
      setTarget(this.gate.gain, aud ? 1 : 0, now, aud ? 0.12 : 0.08);
      if (this.station !== null) {
        if (aud) this.stations[this.station].activate(now);
        else this.stations[this.station].deactivate(now);
      }
    }
    const kind = frame.player.mode === 'vehicle' ? frame.player.vehicleKind : null;
    if (kind !== this.kind) {
      this.kind = kind;
      const tone = radioToneFor(kind);
      this.hp.set(tone.hp, now);
      this.lp.set(tone.lp, now);
      this.level.set(tone.level || 1, now);
    }
    if (!this.audible || this.station === null) return;
    // scooter: the little speaker gets buffeted by the wind at speed
    const tone = radioToneFor(kind);
    if (tone.buffet > 0) {
      if (now >= this.nextGust) {
        this.gust = this.env.rng.next();
        this.nextGust = now + 0.08 + this.env.rng.next() * 0.2;
      }
      const depth = tone.buffet * clamp01(finite(frame.player.speed, 0) / 22);
      this.buffet.set(1 - depth * this.gust, now);
    } else this.buffet.set(1, now);
    this.stations[this.station].pump(now);
  }

  private tuneNoise(now: number, station: StationId): void {
    const env = this.env;
    if (!env.shots.allow('tune', 2)) return;
    const s = new Shot(env, 'tune');
    const t = now + 0.005;
    const n = s.noise('white');
    const bp = s.filter('bandpass', 3000, 1.5);
    setAt(bp.frequency, station === 0 ? 3000 : 1800, t);
    expTo(bp.frequency, station === 0 ? 900 : 600, t + 0.35);
    const g = s.gain(0);
    setAt(g.gain, 0, t);
    rampTo(g.gain, 0.12, t + 0.03);
    rampTo(g.gain, 0, t + 0.38);
    n.connect(bp);
    bp.connect(g);
    g.connect(this.input);
    s.playBuffer(n, t, t + 0.4);
    if (station === 1) {
      const o = s.osc('sine', 2000);
      setAt(o.frequency, 2000, t);
      expTo(o.frequency, 800, t + 0.3);
      const og = s.gain(0);
      setAt(og.gain, 0, t);
      rampTo(og.gain, 0.03, t + 0.05);
      rampTo(og.gain, 0, t + 0.32);
      o.connect(og);
      og.connect(this.input);
      s.play(o, t, t + 0.34);
    }
    s.seal();
  }

  info(now: number): RadioInfo {
    if (this.station === null) return { station: null, audible: false, item: null, section: null, bpm: 0, key: '', bar: 0 };
    return { station: this.station, audible: this.audible, ...this.stations[this.station].info(now) };
  }

  dispose(now: number): void {
    for (const s of this.stations) s.dispose(now);
    this.bag.release(now);
  }
}
