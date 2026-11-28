// Original mission stingers on the music bus. Each one ducks the radio while it plays.

import type { AudioEnv } from '../env';
import type { AudioEvent } from '../types';
import { midiToFreq } from '../util/math';
import { envAD, expTo, rampTo, setAt, setTarget } from '../util/params';
import type { Shot } from '../util/shots';
import { begin } from './common';

function brass(shot: Shot, input: AudioNode, t: number, midis: readonly number[], level: number, decay: number): void {
  const lp = shot.filter('lowpass', 3200, 1.2);
  setAt(lp.frequency, 3200, t);
  setTarget(lp.frequency, 700, t + 0.02, 0.25);
  const g = shot.gain(0);
  envAD(g.gain, t, level, 0.008, decay);
  lp.connect(g);
  g.connect(input);
  for (const m of midis) {
    for (const det of [0.997, 1.003]) {
      const o = shot.osc('sawtooth', midiToFreq(m) * det);
      o.connect(lp);
      shot.play(o, t, t + decay + 0.05);
    }
  }
}

function pluck(shot: Shot, input: AudioNode, t: number, midi: number, level: number, decay: number, type: 'square' | 'sine' | 'triangle'): void {
  const o = shot.osc(type, midiToFreq(midi));
  const g = shot.gain(0);
  envAD(g.gain, t, level, 0.002, decay);
  o.connect(g);
  g.connect(input);
  shot.play(o, t, t + decay + 0.03);
}

function hit(shot: Shot, input: AudioNode, t: number, level: number): void {
  const o = shot.osc('sine', 60);
  setAt(o.frequency, 62, t);
  expTo(o.frequency, 40, t + 0.4);
  const g = shot.gain(0);
  envAD(g.gain, t, level, 0.003, 0.6);
  o.connect(g);
  g.connect(input);
  shot.play(o, t, t + 0.65);
  const n = shot.noise('brown');
  const lp = shot.filter('lowpass', 250, 0.7);
  const ng = shot.gain(0);
  envAD(ng.gain, t, level * 0.6, 0.002, 0.2);
  n.connect(lp);
  lp.connect(ng);
  ng.connect(input);
  shot.playBuffer(n, t, t + 0.25);
}

export function missionStart(env: AudioEnv, _ev: AudioEvent, now: number): void {
  const h = begin(env, 'stinger', 2, null, { ref: 1, send: 0, bus: 'music' });
  if (!h) return;
  const t = now + 0.02;
  env.mix.duckMusic(now, 2.2, 0.22);
  hit(h.shot, h.input, t, 0.4);
  brass(h.shot, h.input, t, [50, 57, 64, 65, 72], 0.05, 1.1);
  [74, 77, 79, 81, 84, 86, 89, 91].forEach((m, i) => pluck(h.shot, h.input, t + 0.15 + i * 0.065, m, 0.045, 0.12, 'square'));
  brass(h.shot, h.input, t + 0.72, [62, 69, 74, 77], 0.045, 0.9);
  h.shot.seal();
}

export function missionComplete(env: AudioEnv, _ev: AudioEvent, now: number): void {
  const h = begin(env, 'stinger', 2, null, { ref: 1, send: 0, bus: 'music' });
  if (!h) return;
  const { shot, input } = h;
  const t = now + 0.02;
  env.mix.duckMusic(now, 3.0, 0.22);
  [72, 74, 76, 79, 81, 84, 86, 88].forEach((m, i) => {
    pluck(shot, input, t + i * 0.07, m, 0.07, 0.3, 'sine');
    pluck(shot, input, t + i * 0.07, m + 12, 0.015, 0.08, 'sine');
  });
  const at = t + 0.56;
  for (const m of [60, 64, 67, 71, 74]) {
    pluck(shot, input, at, m, 0.04, 2.2, 'triangle');
    pluck(shot, input, at, m + 12, 0.012, 1.2, 'sine');
  }
  pluck(shot, input, at, 48, 0.12, 1.6, 'sine');
  pluck(shot, input, at, 91, 0.05, 1.6, 'sine');
  const n = shot.noise('white');
  const hp = shot.filter('highpass', 5000, 0.7);
  const ng = shot.gain(0);
  setAt(ng.gain, 0, at - 0.2);
  rampTo(ng.gain, 0.04, at);
  expTo(ng.gain, 0.0005, at + 1.8);
  n.connect(hp);
  hp.connect(ng);
  ng.connect(input);
  shot.playBuffer(n, at - 0.2, at + 1.85);
  shot.seal();
}

export function missionFail(env: AudioEnv, _ev: AudioEvent, now: number): void {
  const h = begin(env, 'stinger', 2, null, { ref: 1, send: 0, bus: 'music' });
  if (!h) return;
  const { shot, input } = h;
  const t = now + 0.02;
  env.mix.duckMusic(now, 2.4, 0.22);
  const notes: [number, number, number][] = [[0, 67, 0.28], [0.3, 63, 0.28], [0.6, 62, 0.28], [0.9, 55, 1.0]];
  for (const [dt, m, d] of notes) {
    const s = t + dt;
    const o = shot.osc('sawtooth', midiToFreq(m));
    const lp = shot.filter('lowpass', 1800, 2.5);
    setAt(lp.frequency, 1800, s);
    expTo(lp.frequency, 500, s + d);
    const g = shot.gain(0);
    setAt(g.gain, 0, s);
    rampTo(g.gain, 0.07, s + 0.02);
    rampTo(g.gain, 0.05, s + d - 0.03);
    rampTo(g.gain, 0, s + d);
    o.connect(lp);
    lp.connect(g);
    g.connect(input);
    if (d > 0.5) {
      const lfo = shot.osc('sine', 5);
      const vg = shot.gain(0);
      setAt(vg.gain, 0, s);
      rampTo(vg.gain, 30, s + 0.4);
      lfo.connect(vg);
      vg.connect(o.detune);
      shot.play(lfo, s, s + d + 0.02);
    }
    shot.play(o, s, s + d + 0.02);
  }
  hit(shot, input, t + 0.9, 0.3);
  shot.seal();
}
