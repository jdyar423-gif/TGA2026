// Temple sounds (treated respectfully: no comic processing): a large bronze bell (梵鐘) with beating
// partials, the small bowl bell (引磬), the barrel drum (堂鼓) and the wooden fish (木魚) that keeps time
// for chanting. Builders write into a Shot so the ambience bed and events share them.

import type { AudioEnv } from '../env';
import type { AudioEvent } from '../types';
import { envAD, expTo, rampTo, setAt, setTarget } from '../util/params';
import type { Shot } from '../util/shots';
import { begin, eventPos, intensityOf, variantOf } from './common';

const BIG_BELL: readonly (readonly [number, number, number])[] = [
  // [ratio to strike tone, amplitude, decay time constant (s)]
  [0.5, 0.6, 2.2],
  [0.502, 0.35, 2.0],
  [1, 1, 1.7],
  [1.003, 0.5, 1.6],
  [1.19, 0.45, 1.2],
  [1.5, 0.3, 1.0],
  [2, 0.5, 0.9],
  [2.52, 0.22, 0.6],
  [2.66, 0.18, 0.5],
];

export function bigBellInto(shot: Shot, input: AudioNode, t: number, level: number, f0: number): number {
  const sum = shot.gain(level);
  sum.connect(input);
  let end = t;
  for (const [r, a, tau] of BIG_BELL) {
    const o = shot.osc('sine', f0 * r);
    const g = shot.gain(0);
    setAt(g.gain, 0, t);
    rampTo(g.gain, a * 0.18, t + 0.004);
    setTarget(g.gain, 0, t + 0.004, tau);
    o.connect(g);
    g.connect(sum);
    const stop = t + 0.004 + tau * 4.5;
    shot.play(o, t, stop);
    end = Math.max(end, stop);
  }
  const strike = shot.noise('pink');
  const sl = shot.filter('lowpass', 1500, 0.7);
  const sg = shot.gain(0);
  envAD(sg.gain, t, 0.25, 0.001, 0.03);
  strike.connect(sl);
  sl.connect(sg);
  sg.connect(sum);
  shot.playBuffer(strike, t, t + 0.06);
  return end;
}

export function bowlBellInto(shot: Shot, input: AudioNode, t: number, level: number, f0: number): number {
  const modes: [number, number, number][] = [[1, 1, 2.4], [1.0023, 0.6, 2.2], [2.71, 0.45, 1.2], [5.15, 0.2, 0.6]];
  let end = t;
  for (const [r, a, tau] of modes) {
    const o = shot.osc('sine', f0 * r);
    const g = shot.gain(0);
    setAt(g.gain, 0, t);
    rampTo(g.gain, a * level, t + 0.002);
    setTarget(g.gain, 0, t + 0.002, tau);
    o.connect(g);
    g.connect(input);
    const stop = t + tau * 4.5;
    shot.play(o, t, stop);
    end = Math.max(end, stop);
  }
  return end;
}

export function drumInto(shot: Shot, input: AudioNode, t: number, level: number, f: number): number {
  const o = shot.osc('sine', f * 1.3);
  setAt(o.frequency, f * 1.3, t);
  expTo(o.frequency, f, t + 0.08);
  const g = shot.gain(0);
  envAD(g.gain, t, level, 0.003, 0.9);
  o.connect(g);
  g.connect(input);
  shot.play(o, t, t + 0.95);
  const n = shot.noise('white');
  const bp = shot.filter('bandpass', 900, 1.1);
  const ng = shot.gain(0);
  envAD(ng.gain, t, level * 0.3, 0.001, 0.07);
  n.connect(bp);
  bp.connect(ng);
  ng.connect(input);
  shot.playBuffer(n, t, t + 0.1);
  const th = shot.noise('brown');
  const lp = shot.filter('lowpass', 200, 0.7);
  const tg = shot.gain(0);
  envAD(tg.gain, t, level * 0.5, 0.002, 0.18);
  th.connect(lp);
  lp.connect(tg);
  tg.connect(input);
  shot.playBuffer(th, t, t + 0.22);
  return t + 0.95;
}

export function woodfishInto(shot: Shot, input: AudioNode, t: number, level: number): number {
  const o = shot.osc('sine', 860);
  setAt(o.frequency, 860, t);
  expTo(o.frequency, 760, t + 0.015);
  const g = shot.gain(0);
  envAD(g.gain, t, level, 0.001, 0.06);
  o.connect(g);
  g.connect(input);
  const o2 = shot.osc('sine', 1806);
  const g2 = shot.gain(0);
  envAD(g2.gain, t, level * 0.35, 0.001, 0.03);
  o2.connect(g2);
  g2.connect(input);
  const n = shot.noise('white');
  const bp = shot.filter('bandpass', 2500, 1.5);
  const ng = shot.gain(0);
  envAD(ng.gain, t, level * 0.4, 0.0005, 0.01);
  n.connect(bp);
  bp.connect(ng);
  ng.connect(input);
  shot.play(o, t, t + 0.1);
  shot.play(o2, t, t + 0.06);
  shot.playBuffer(n, t, t + 0.03);
  return t + 0.1;
}

export function templeBell(env: AudioEnv, ev: AudioEvent, now: number): void {
  const pos = eventPos(ev, env);
  const variant = variantOf(ev, env);
  const I = intensityOf(ev, 0.8);
  const h = begin(env, 'bell', 3, pos, { ref: 20, send: 0.5, bus: 'amb', cull: 700 });
  if (!h) return;
  if (variant % 3 === 2) bowlBellInto(h.shot, h.input, now + 0.01, 0.12 * (0.5 + 0.5 * I), 1180 + (variant % 5) * 60);
  else bigBellInto(h.shot, h.input, now + 0.01, 0.9 * (0.5 + 0.5 * I), 128 + (variant % 4) * 9);
  h.shot.seal();
}

export function templeDrum(env: AudioEnv, ev: AudioEvent, now: number): void {
  const pos = eventPos(ev, env);
  const variant = variantOf(ev, env);
  const I = intensityOf(ev, 0.8);
  const h = begin(env, 'drum', 3, pos, { ref: 15, send: 0.45, bus: 'amb', cull: 600 });
  if (!h) return;
  const hits = variant % 2 === 0 ? 1 : 3 + (variant % 4);
  let t = now + 0.01;
  for (let i = 0; i < hits; i++) {
    drumInto(h.shot, h.input, t, 0.55 * (0.5 + 0.5 * I) * (i === hits - 1 ? 1 : 0.8), 72 + (variant % 3) * 4);
    t += Math.max(0.12, 0.42 - i * 0.06);
  }
  h.shot.seal();
}
