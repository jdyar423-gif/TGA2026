// Interface and game-feedback sounds (UI bus: sfx volume, never paused, no cabin filter, dry):
// clicks, pickups, cash, delivery, Guava Phone buzz/message, checkpoints, wanted level and claw machine.

import type { AudioEnv } from '../env';
import type { AudioEvent } from '../types';
import { midiToFreq } from '../util/math';
import { envAD, envAHR, expTo, rampTo, setAt } from '../util/params';
import type { Shot } from '../util/shots';
import type { BasicWave } from '../util/nodes';
import { begin, eventPos, intensityOf, variantOf } from './common';

function tone(shot: Shot, input: AudioNode, t: number, f: number, dur: number, level: number, type: BasicWave = 'sine', attack = 0.003): number {
  const o = shot.osc(type, f);
  const g = shot.gain(0);
  envAD(g.gain, t, level, attack, dur);
  o.connect(g);
  g.connect(input);
  shot.play(o, t, t + attack + dur + 0.02);
  return t + attack + dur;
}

/** Small bell: fundamental plus an inharmonic 2.76x partial. */
function bell(shot: Shot, input: AudioNode, t: number, f: number, dur: number, level: number): number {
  tone(shot, input, t, f * 2.76, dur * 0.35, level * 0.25);
  return tone(shot, input, t, f, dur, level);
}

function sweep(shot: Shot, input: AudioNode, t: number, f0: number, f1: number, dur: number, level: number): void {
  const o = shot.osc('sine', f0);
  setAt(o.frequency, f0, t);
  expTo(o.frequency, f1, t + dur);
  const g = shot.gain(0);
  envAHR(g.gain, t, level, 0.005, dur * 0.6, dur * 0.4);
  o.connect(g);
  g.connect(input);
  shot.play(o, t, t + dur + 0.03);
}

function ui(env: AudioEnv, ev: AudioEvent, type: string, max = 4): { shot: Shot; input: AudioNode } | null {
  return begin(env, type, max, eventPos(ev, env), { ref: 4, send: 0.05, bus: eventPos(ev, env) ? 'sfx' : 'ui', cull: 60 });
}

export function uiClick(env: AudioEnv, ev: AudioEvent, now: number): void {
  const h = ui(env, ev, 'ui', 6);
  if (!h) return;
  tone(h.shot, h.input, now + 0.002, 2400, 0.022, 0.07);
  h.shot.seal();
}

export function uiOpen(env: AudioEnv, ev: AudioEvent, now: number): void {
  const h = ui(env, ev, 'ui', 6);
  if (!h) return;
  sweep(h.shot, h.input, now + 0.002, 620, 1240, 0.09, 0.07);
  tone(h.shot, h.input, now + 0.08, 1860, 0.04, 0.03);
  h.shot.seal();
}

export function uiBack(env: AudioEnv, ev: AudioEvent, now: number): void {
  const h = ui(env, ev, 'ui', 6);
  if (!h) return;
  sweep(h.shot, h.input, now + 0.002, 980, 520, 0.09, 0.07);
  h.shot.seal();
}

export function pickup(env: AudioEnv, ev: AudioEvent, now: number): void {
  const h = ui(env, ev, 'pickup');
  if (!h) return;
  const t = now + 0.005;
  tone(h.shot, h.input, t, midiToFreq(88), 0.07, 0.12, 'triangle');
  tone(h.shot, h.input, t + 0.07, midiToFreq(95), 0.14, 0.12, 'triangle');
  h.shot.seal();
}

export function cash(env: AudioEnv, ev: AudioEvent, now: number): void {
  const h = ui(env, ev, 'cash');
  if (!h) return;
  const { shot, input } = h;
  const t = now + 0.005;
  const n = shot.noise('white');
  const bp = shot.filter('bandpass', 3500, 2);
  const g = shot.gain(0);
  envAD(g.gain, t, 0.12, 0.001, 0.05);
  n.connect(bp);
  bp.connect(g);
  g.connect(input);
  shot.playBuffer(n, t, t + 0.08);
  bell(shot, input, t + 0.03, 2637, 0.5, 0.09);
  bell(shot, input, t + 0.03, 3520, 0.4, 0.06);
  for (const dt of [0.06, 0.11, 0.17]) tone(shot, input, t + dt, 4000 + env.rng.next() * 2000, 0.05, 0.04);
  shot.seal();
}

export function deliver(env: AudioEnv, ev: AudioEvent, now: number): void {
  const h = ui(env, ev, 'deliver');
  if (!h) return;
  const t = now + 0.005;
  [84, 88, 91, 96].forEach((m, i) => bell(h.shot, h.input, t + i * 0.07, midiToFreq(m), i === 3 ? 0.6 : 0.25, 0.1));
  sweep(h.shot, h.input, t + 0.28, 3000, 6000, 0.3, 0.025);
  h.shot.seal();
}

export function phoneBuzz(env: AudioEnv, ev: AudioEvent, now: number): void {
  const h = ui(env, ev, 'phone', 2);
  if (!h) return;
  const { shot, input } = h;
  const t = now + 0.005;
  const count = 1 + (variantOf(ev, env) % 3);
  const o = shot.osc('sawtooth', 175);
  const lp = shot.filter('lowpass', 650, 1);
  const am = shot.gain(0.6);
  const lfo = shot.osc('square', 32);
  const depth = shot.gain(0.35);
  lfo.connect(depth);
  depth.connect(am.gain);
  const g = shot.gain(0);
  o.connect(lp);
  lp.connect(am);
  am.connect(g);
  g.connect(input);
  let end = t;
  for (let i = 0; i < count; i++) {
    const s = t + i * 0.54;
    setAt(g.gain, 0, s);
    rampTo(g.gain, 0.12, s + 0.02);
    rampTo(g.gain, 0.12, s + 0.36);
    rampTo(g.gain, 0, s + 0.38);
    end = s + 0.38;
  }
  shot.play(o, t, end + 0.02);
  shot.play(lfo, t, end + 0.02);
  shot.seal();
}

/** Guava Phone (芭樂機) message notification — original three-note motif. */
export function message(env: AudioEnv, ev: AudioEvent, now: number): void {
  const h = ui(env, ev, 'message', 2);
  if (!h) return;
  const t = now + 0.005;
  [[0, 93], [0.08, 88], [0.16, 97]].forEach(([dt, m], i) => {
    tone(h.shot, h.input, t + dt, midiToFreq(m), i === 2 ? 0.35 : 0.08, 0.1);
    tone(h.shot, h.input, t + dt, midiToFreq(m) * 4, 0.03, 0.02);
  });
  h.shot.seal();
}

export function checkpoint(env: AudioEnv, ev: AudioEvent, now: number): void {
  const h = ui(env, ev, 'checkpoint', 3);
  if (!h) return;
  const t = now + 0.005;
  const final = variantOf(ev, env) % 2 === 1;
  if (final) [88, 95, 100].forEach((m, i) => bell(h.shot, h.input, t + i * 0.08, midiToFreq(m), i === 2 ? 0.7 : 0.2, 0.1));
  else {
    bell(h.shot, h.input, t, midiToFreq(88), 0.6, 0.09);
    bell(h.shot, h.input, t, midiToFreq(95), 0.6, 0.07);
    tone(h.shot, h.input, t + 0.02, midiToFreq(100), 0.3, 0.03);
  }
  h.shot.seal();
}

export function wantedUp(env: AudioEnv, ev: AudioEvent, now: number): void {
  const h = ui(env, ev, 'wanted', 2);
  if (!h) return;
  const { shot, input } = h;
  const t = now + 0.005;
  const lvl = variantOf(ev, env) % 4;
  const thump = shot.osc('sine', 62);
  setAt(thump.frequency, 70, t);
  expTo(thump.frequency, 45, t + 0.25);
  const tg = shot.gain(0);
  envAD(tg.gain, t, 0.35, 0.003, 0.35);
  thump.connect(tg);
  tg.connect(input);
  shot.play(thump, t, t + 0.4);
  const lp = shot.filter('lowpass', 400, 2);
  setAt(lp.frequency, 400, t);
  expTo(lp.frequency, 2200, t + 0.5);
  const g = shot.gain(0);
  lp.connect(g);
  g.connect(input);
  envAHR(g.gain, t, 0.07, 0.03, 0.4, 0.2);
  for (const m of [64 + lvl * 2, 65 + lvl * 2]) {
    const o = shot.osc('sawtooth', midiToFreq(m));
    setAt(o.frequency, midiToFreq(m), t);
    expTo(o.frequency, midiToFreq(m + 1), t + 0.5);
    o.connect(lp);
    shot.play(o, t, t + 0.66);
  }
  const n = shot.noise('white');
  const bp = shot.filter('bandpass', 500, 3);
  setAt(bp.frequency, 500, t);
  expTo(bp.frequency, 3000, t + 0.5);
  const ng = shot.gain(0);
  envAHR(ng.gain, t, 0.05, 0.4, 0.05, 0.1);
  n.connect(bp);
  bp.connect(ng);
  ng.connect(input);
  shot.playBuffer(n, t, t + 0.6);
  shot.seal();
}

export function wantedDown(env: AudioEnv, ev: AudioEvent, now: number): void {
  const h = ui(env, ev, 'wanted', 2);
  if (!h) return;
  const t = now + 0.005;
  const lp = h.shot.filter('lowpass', 1800, 0.7);
  lp.connect(h.input);
  tone(h.shot, lp, t, midiToFreq(69), 0.3, 0.08, 'triangle', 0.02);
  tone(h.shot, lp, t + 0.2, midiToFreq(64), 0.6, 0.08, 'triangle', 0.02);
  h.shot.seal();
}

export function clawMove(env: AudioEnv, ev: AudioEvent, now: number): void {
  const h = ui(env, ev, 'claw', 3);
  if (!h) return;
  const { shot, input } = h;
  const t = now + 0.003;
  const dur = 0.15 + 0.35 * intensityOf(ev, 0.3);
  const o = shot.osc('sawtooth', 95);
  const o2 = shot.osc('square', 190);
  const lp = shot.filter('lowpass', 900, 1);
  const g = shot.gain(0);
  o.connect(lp);
  o2.connect(lp);
  lp.connect(g);
  g.connect(input);
  envAHR(g.gain, t, 0.06, 0.02, dur, 0.04);
  const w = shot.osc('sine', 2200);
  const wg = shot.gain(0);
  envAHR(wg.gain, t, 0.012, 0.02, dur, 0.04);
  w.connect(wg);
  wg.connect(input);
  for (const s of [o, o2, w]) shot.play(s, t, t + dur + 0.08);
  shot.seal();
}

export function clawDrop(env: AudioEnv, ev: AudioEvent, now: number): void {
  const h = ui(env, ev, 'claw', 3);
  if (!h) return;
  const { shot, input } = h;
  const t = now + 0.003;
  const o = shot.osc('sawtooth', 140);
  setAt(o.frequency, 140, t);
  expTo(o.frequency, 80, t + 0.7);
  const lp = shot.filter('lowpass', 800, 1);
  const g = shot.gain(0);
  o.connect(lp);
  lp.connect(g);
  g.connect(input);
  envAHR(g.gain, t, 0.06, 0.03, 0.62, 0.05);
  shot.play(o, t, t + 0.75);
  const clunk = shot.osc('sine', 160);
  setAt(clunk.frequency, 160, t + 0.72);
  expTo(clunk.frequency, 80, t + 0.84);
  const cg = shot.gain(0);
  envAD(cg.gain, t + 0.72, 0.18, 0.002, 0.12);
  clunk.connect(cg);
  cg.connect(input);
  shot.play(clunk, t + 0.7, t + 0.9);
  const n = shot.noise('white');
  const bp = shot.filter('bandpass', 2600, 2);
  const ng = shot.gain(0);
  n.connect(bp);
  bp.connect(ng);
  ng.connect(input);
  for (let i = 0; i < 4; i++) envAD(ng.gain, t + 0.74 + i * 0.045, 0.05 / (i + 1), 0.001, 0.03);
  shot.playBuffer(n, t + 0.7, t + 1);
  shot.seal();
}

export function clawWin(env: AudioEnv, ev: AudioEvent, now: number): void {
  const h = ui(env, ev, 'claw', 3);
  if (!h) return;
  const t = now + 0.005;
  [72, 76, 79, 84].forEach((m, i) => tone(h.shot, h.input, t + i * 0.07, midiToFreq(m), 0.06, 0.05, 'square'));
  [88, 91, 96].forEach((m, i) => tone(h.shot, h.input, t + 0.28 + i * 0.09, midiToFreq(m), 0.08, 0.05, 'square'));
  for (const m of [84, 88, 91]) tone(h.shot, h.input, t + 0.56, midiToFreq(m), 0.45, 0.035, 'square');
  tone(h.shot, h.input, t + 0.05, 110, 0.12, 0.12);
  h.shot.seal();
}
