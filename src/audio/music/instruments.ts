// Radio instruments: every note is a short-lived Shot. Station 0 (city-pop/lo-fi) gets a 2-op FM electric
// piano, finger bass, soft brushy drums, a flute-like lead and gentle tape wobble; station 1 (night-market
// electric float) gets square synth bass, punchy four-on-the-floor drums, a detuned square lead with slides
// and vibrato, 25%-pulse arps and chord stabs.

import type { AudioEnv } from '../env';
import { midiToFreq } from '../util/math';
import { envAD, expTo, rampTo, setAt, setTarget } from '../util/params';
import { Shot } from '../util/shots';
import type { InstrumentId, NoteEvent } from './sequencer';
import type { StationId } from './styles';

export type Channel = 'keys' | 'bass' | 'drums' | 'lead' | 'arp' | 'fx';

export interface InstrumentRig {
  readonly env: AudioEnv;
  readonly station: StationId;
  readonly ch: Readonly<Record<Channel, AudioNode>>;
}

const LIMITS: Readonly<Record<InstrumentId, number>> = {
  ep: 28, pad: 9, bass: 6, kick: 4, snare: 4, rim: 4, hat: 6, ohat: 4, clap: 4, shaker: 6, tom: 4, crash: 3,
  lead: 6, arp: 8, stab: 9, bell: 8, sweep: 2,
};

/** Slow tape wow + flutter for the lo-fi station, applied as per-note detune automation (no shared LFO). */
function wobble(r: InstrumentRig, o: OscillatorNode, t0: number, t1: number): void {
  if (r.station !== 0) return;
  const w = (t: number) => 7 * Math.sin(2 * Math.PI * 0.55 * t + 1.3) + 2.5 * Math.sin(2 * Math.PI * 3.7 * t);
  setAt(o.detune, w(t0), t0);
  if (t1 - t0 > 1) rampTo(o.detune, w((t0 + t1) / 2), (t0 + t1) / 2);
  rampTo(o.detune, w(t1), t1);
}

export function playEvent(r: InstrumentRig, ev: NoteEvent, at: number, spb: number): void {
  const type = `note:${ev.inst}`;
  if (!r.env.shots.allow(type, LIMITS[ev.inst])) return;
  const s = new Shot(r.env, type);
  const dur = Math.max(0.03, ev.d * spb);
  const v = Math.min(1, Math.max(0.02, ev.vel));
  const f = midiToFreq(ev.midi);
  switch (ev.inst) {
    case 'ep': ep(r, s, f, v, at, dur); break;
    case 'pad': pad(r, s, f, v, at, dur); break;
    case 'bass': bass(r, s, f, v, at, dur); break;
    case 'kick': kick(r, s, v, at); break;
    case 'snare': snare(r, s, v, at); break;
    case 'rim': rim(r, s, v, at); break;
    case 'hat': hat(r, s, v, at, false); break;
    case 'ohat': hat(r, s, v, at, true); break;
    case 'clap': clap(r, s, v, at); break;
    case 'shaker': shaker(r, s, v, at); break;
    case 'tom': tom(r, s, ev.midi > 0 ? f : 110, v, at); break;
    case 'crash': crash(r, s, v, at); break;
    case 'lead': lead(r, s, f, v, at, dur, ev.slide ?? 0); break;
    case 'arp': arp(r, s, f, v, at, dur); break;
    case 'stab': stab(r, s, f, v, at, dur); break;
    case 'bell': bell(r, s, f, v, at); break;
    case 'sweep': sweep(r, s, v, at, dur); break;
  }
  s.seal();
}

function ep(r: InstrumentRig, s: Shot, f: number, v: number, at: number, dur: number): void {
  const end = at + dur;
  const car = s.osc('sine', f);
  const mod = s.osc('sine', f);
  const mg = s.gain(0);
  setAt(mg.gain, f * (1.2 + 2.6 * v), at);
  setTarget(mg.gain, f * 0.25, at, 0.25);
  mod.connect(mg);
  mg.connect(car.frequency);
  const amp = s.gain(0);
  setAt(amp.gain, 0, at);
  rampTo(amp.gain, 0.2 * v, at + 0.004);
  setTarget(amp.gain, 0.09 * v, at + 0.004, 0.6);
  setTarget(amp.gain, 0, end, 0.09);
  car.connect(amp);
  amp.connect(r.ch.keys);
  const tine = s.osc('sine', Math.min(f * 7.02, 7500));
  const tg = s.gain(0);
  setAt(tg.gain, 0.03 * v, at);
  setTarget(tg.gain, 0, at, 0.02);
  tine.connect(tg);
  tg.connect(r.ch.keys);
  wobble(r, car, at, end + 0.5);
  wobble(r, mod, at, end + 0.5);
  s.play(car, at, end + 0.5);
  s.play(mod, at, end + 0.5);
  s.play(tine, at, at + 0.15);
}

function pad(r: InstrumentRig, s: Shot, f: number, v: number, at: number, dur: number): void {
  const end = at + dur;
  const lp = s.filter('lowpass', 1100, 0.6);
  const g = s.gain(0);
  lp.connect(g);
  g.connect(r.ch.keys);
  for (const m of [1, 1.004]) {
    const o = s.osc('sawtooth', f * m);
    o.connect(lp);
    wobble(r, o, at, end + 1.2);
    s.play(o, at, end + 1.2);
  }
  setAt(g.gain, 0, at);
  rampTo(g.gain, 0.05 * v, at + 0.35);
  setTarget(g.gain, 0, end, 0.25);
}

function bass(r: InstrumentRig, s: Shot, f: number, v: number, at: number, dur: number): void {
  const end = at + dur;
  const g = s.gain(0);
  g.connect(r.ch.bass);
  if (r.station === 0) {
    const o = s.osc('triangle', f);
    const sub = s.osc('sine', f);
    const sg = s.gain(0.7);
    const lp = s.filter('lowpass', 300 + 1100 * v, 0.9);
    setAt(lp.frequency, 300 + 1100 * v, at);
    setTarget(lp.frequency, 280, at + 0.01, 0.12);
    o.connect(lp);
    lp.connect(g);
    sub.connect(sg);
    sg.connect(g);
    setAt(g.gain, 0, at);
    rampTo(g.gain, 0.3 * v, at + 0.005);
    setTarget(g.gain, 0.2 * v, at + 0.005, 0.3);
    setTarget(g.gain, 0, end, 0.04);
    wobble(r, o, at, end + 0.3);
    s.play(o, at, end + 0.3);
    s.play(sub, at, end + 0.3);
  } else {
    const o = s.osc('square', f);
    const lp = s.filter('lowpass', 900 + 1600 * v, 3);
    setAt(lp.frequency, 900 + 1600 * v, at);
    setTarget(lp.frequency, 380, at + 0.005, 0.08);
    o.connect(lp);
    lp.connect(g);
    setAt(g.gain, 0, at);
    rampTo(g.gain, 0.22 * v, at + 0.003);
    setTarget(g.gain, 0.15 * v, at + 0.003, 0.1);
    setTarget(g.gain, 0, end, 0.03);
    s.play(o, at, end + 0.2);
  }
}

function kick(r: InstrumentRig, s: Shot, v: number, at: number): void {
  const night = r.station === 1;
  const o = s.osc('sine', night ? 150 : 115);
  setAt(o.frequency, night ? 150 : 115, at);
  expTo(o.frequency, night ? 48 : 52, at + 0.09);
  const g = s.gain(0);
  setAt(g.gain, 0, at);
  rampTo(g.gain, 0.9 * v, at + 0.002);
  expTo(g.gain, 0.001, at + (night ? 0.32 : 0.28));
  o.connect(g);
  g.connect(r.ch.drums);
  s.play(o, at, at + 0.36);
  if (night) {
    const n = s.noise('white');
    const hp = s.filter('highpass', 3000, 0.7);
    const cg = s.gain(0);
    setAt(cg.gain, 0.25 * v, at);
    expTo(cg.gain, 0.001, at + 0.012);
    n.connect(hp);
    hp.connect(cg);
    cg.connect(r.ch.drums);
    s.playBuffer(n, at, at + 0.02);
  }
}

function snare(r: InstrumentRig, s: Shot, v: number, at: number): void {
  const night = r.station === 1;
  const n = s.noise('white');
  const f = night ? s.filter('bandpass', 1900, 0.8) : s.filter('lowpass', 3600, 0.5);
  const ng = s.gain(0);
  envAD(ng.gain, at, (night ? 0.5 : 0.32) * v, 0.001, night ? 0.2 : 0.16);
  n.connect(f);
  f.connect(ng);
  ng.connect(r.ch.drums);
  s.playBuffer(n, at, at + 0.25);
  const o = s.osc('triangle', 185);
  const og = s.gain(0);
  envAD(og.gain, at, 0.3 * v, 0.001, 0.08);
  o.connect(og);
  og.connect(r.ch.drums);
  s.play(o, at, at + 0.12);
}

function rim(r: InstrumentRig, s: Shot, v: number, at: number): void {
  const g = s.gain(0);
  envAD(g.gain, at, 0.22 * v, 0.0005, 0.03);
  g.connect(r.ch.drums);
  for (const [f, type] of [[1700, 'triangle'], [520, 'sine']] as const) {
    const o = s.osc(type, f);
    o.connect(g);
    s.play(o, at, at + 0.05);
  }
}

function hat(r: InstrumentRig, s: Shot, v: number, at: number, open: boolean): void {
  const n = s.noise('white');
  const hp = s.filter('highpass', r.station === 1 ? 8000 : 7500, 0.7);
  const g = s.gain(0);
  envAD(g.gain, at, (open ? 0.14 : 0.16) * v, 0.001, open ? 0.22 : 0.045);
  n.connect(hp);
  hp.connect(g);
  g.connect(r.ch.drums);
  s.playBuffer(n, at, at + (open ? 0.3 : 0.07));
}

function clap(r: InstrumentRig, s: Shot, v: number, at: number): void {
  const n = s.noise('white');
  const bp = s.filter('bandpass', 1150, 1.1);
  const g = s.gain(0);
  const p = g.gain;
  setAt(p, 0, at);
  rampTo(p, 0.45 * v, at + 0.001);
  rampTo(p, 0.06 * v, at + 0.009);
  rampTo(p, 0.4 * v, at + 0.012);
  rampTo(p, 0.06 * v, at + 0.02);
  rampTo(p, 0.38 * v, at + 0.023);
  expTo(p, 0.001, at + 0.2);
  n.connect(bp);
  bp.connect(g);
  g.connect(r.ch.drums);
  s.playBuffer(n, at, at + 0.22);
}

function shaker(r: InstrumentRig, s: Shot, v: number, at: number): void {
  const n = s.noise('white');
  const bp = s.filter('bandpass', 6000, 1.5);
  const g = s.gain(0);
  setAt(g.gain, 0, at);
  rampTo(g.gain, 0.1 * v, at + 0.012);
  expTo(g.gain, 0.001, at + 0.07);
  n.connect(bp);
  bp.connect(g);
  g.connect(r.ch.drums);
  s.playBuffer(n, at, at + 0.09);
}

function tom(r: InstrumentRig, s: Shot, f: number, v: number, at: number): void {
  const o = s.osc('sine', f * 1.5);
  setAt(o.frequency, f * 1.5, at);
  expTo(o.frequency, f, at + 0.1);
  const g = s.gain(0);
  envAD(g.gain, at, 0.5 * v, 0.002, 0.32);
  o.connect(g);
  g.connect(r.ch.drums);
  s.play(o, at, at + 0.36);
}

function crash(r: InstrumentRig, s: Shot, v: number, at: number): void {
  const n = s.noise('white');
  const hp = s.filter('highpass', 4200, 0.7);
  const g = s.gain(0);
  setAt(g.gain, 0.22 * v, at);
  setTarget(g.gain, 0, at, 0.45);
  n.connect(hp);
  hp.connect(g);
  g.connect(r.ch.drums);
  s.playBuffer(n, at, at + 2.3);
}

function lead(r: InstrumentRig, s: Shot, f: number, v: number, at: number, dur: number, slide: number): void {
  const end = at + dur;
  const g = s.gain(0);
  g.connect(r.ch.lead);
  if (r.station === 0) {
    const o1 = s.osc('triangle', f);
    const o2 = s.osc('sine', f * 2);
    const g2 = s.gain(0.18);
    const lp = s.filter('lowpass', 3200, 0.5);
    o1.connect(lp);
    o2.connect(g2);
    g2.connect(lp);
    lp.connect(g);
    setAt(g.gain, 0, at);
    rampTo(g.gain, 0.16 * v, at + 0.03);
    setTarget(g.gain, 0.13 * v, at + 0.03, 0.3);
    setTarget(g.gain, 0, end, 0.08);
    wobble(r, o1, at, end + 0.4);
    if (dur > 0.35) {
      const lfo = s.osc('sine', 5.2);
      const vg = s.gain(0);
      setAt(vg.gain, 0, at);
      rampTo(vg.gain, 0, at + 0.18);
      rampTo(vg.gain, 14, at + 0.45);
      lfo.connect(vg);
      vg.connect(o1.detune);
      vg.connect(o2.detune);
      s.play(lfo, at, end + 0.4);
    }
    s.play(o1, at, end + 0.4);
    s.play(o2, at, end + 0.4);
    return;
  }
  const detune = Math.pow(2, 8 / 1200);
  const o1 = s.osc('square', f);
  const o2 = s.osc('square', f * detune);
  const g2 = s.gain(0.5);
  const lp = s.filter('lowpass', 2600 + 1800 * v, 1.2);
  setAt(lp.frequency, 4000 + 1800 * v, at);
  setTarget(lp.frequency, 2400 + 1200 * v, at + 0.006, 0.15);
  o1.connect(lp);
  o2.connect(g2);
  g2.connect(lp);
  lp.connect(g);
  if (slide > 0) {
    const from = Math.pow(2, -slide / 12);
    setAt(o1.frequency, f * from, at);
    expTo(o1.frequency, f, at + 0.07);
    setAt(o2.frequency, f * detune * from, at);
    expTo(o2.frequency, f * detune, at + 0.07);
  }
  if (dur > 0.3) {
    const lfo = s.osc('sine', 6.2);
    const vg = s.gain(0);
    setAt(vg.gain, 0, at);
    rampTo(vg.gain, 0, at + 0.12);
    rampTo(vg.gain, 22, at + 0.3);
    lfo.connect(vg);
    vg.connect(o1.detune);
    vg.connect(o2.detune);
    s.play(lfo, at, end + 0.2);
  }
  setAt(g.gain, 0, at);
  rampTo(g.gain, 0.11 * v, at + 0.006);
  setTarget(g.gain, 0.085 * v, at + 0.006, 0.2);
  setTarget(g.gain, 0, end, 0.04);
  s.play(o1, at, end + 0.2);
  s.play(o2, at, end + 0.2);
}

function arp(r: InstrumentRig, s: Shot, f: number, v: number, at: number, dur: number): void {
  const o = s.wave(r.env.res.pulse25, f);
  const lp = s.filter('lowpass', 5200, 0.7);
  const g = s.gain(0);
  envAD(g.gain, at, 0.07 * v, 0.002, Math.min(0.16, dur * 1.2));
  o.connect(lp);
  lp.connect(g);
  g.connect(r.ch.arp);
  s.play(o, at, at + 0.25);
}

function stab(r: InstrumentRig, s: Shot, f: number, v: number, at: number, dur: number): void {
  const lp = s.filter('lowpass', 2400, 1);
  setAt(lp.frequency, 2400, at);
  setTarget(lp.frequency, 900, at, 0.08);
  const g = s.gain(0);
  envAD(g.gain, at, 0.09 * v, 0.003, Math.max(0.12, dur));
  lp.connect(g);
  g.connect(r.ch.keys);
  for (const m of [1, 1.006]) {
    const o = s.osc('sawtooth', f * m);
    o.connect(lp);
    s.play(o, at, at + dur + 0.3);
  }
}

function bell(r: InstrumentRig, s: Shot, f: number, v: number, at: number): void {
  const car = s.osc('sine', f);
  const mod = s.osc('sine', f * 3.5);
  const mg = s.gain(0);
  setAt(mg.gain, f * 3 * v, at);
  setTarget(mg.gain, 0, at, 0.4);
  mod.connect(mg);
  mg.connect(car.frequency);
  const g = s.gain(0);
  setAt(g.gain, 0, at);
  rampTo(g.gain, 0.15 * v, at + 0.002);
  setTarget(g.gain, 0, at + 0.002, 0.5);
  car.connect(g);
  g.connect(r.ch.lead);
  s.play(car, at, at + 2.6);
  s.play(mod, at, at + 2.6);
}

function sweep(r: InstrumentRig, s: Shot, v: number, at: number, dur: number): void {
  const n = s.noise('white');
  const bp = s.filter('bandpass', 400, 2.5);
  setAt(bp.frequency, 400, at);
  expTo(bp.frequency, 6500, at + dur);
  const g = s.gain(0);
  setAt(g.gain, 0, at);
  rampTo(g.gain, 0.1 * v, at + dur * 0.85);
  rampTo(g.gain, 0, at + dur);
  n.connect(bp);
  bp.connect(g);
  g.connect(r.ch.fx);
  s.playBuffer(n, at, at + dur + 0.05);
}
