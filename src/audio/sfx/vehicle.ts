// Vehicle one-shots: horns (thin scooter beep vs dual-tone car horn), crashes, brake squeal, doors,
// siren chirp, bus air brakes and the starter motor.

import type { AudioEnv } from '../env';
import type { AudioEvent, VehicleSoundKind } from '../types';
import { envAD, envAHR, expTo, rampTo, setAt } from '../util/params';
import type { Shot } from '../util/shots';
import { ENGINE_SPECS } from '../synth/vehicleModel';
import { begin, eventPos, inferKind, intensityOf, variantOf, type Pos } from './common';

/** Builds a horn into `shot`; returns its end time. Shared by player/AI horns and distant city horns. */
export function hornVoice(env: AudioEnv, shot: Shot, input: AudioNode, t: number, kind: VehicleSoundKind, variant: number, intensity: number, level: number): number {
  const scooter = kind === 'scooter';
  const big = kind === 'bus' || kind === 'garbageTruck';
  const I = intensity;
  const beeps: [number, number][] = scooter
    ? variant % 2 === 0 ? [[0, 0.16 + 0.3 * I]] : [[0, 0.1], [0.16, 0.13 + 0.22 * I]]
    : variant % 3 === 0 ? [[0, 0.12], [0.19, 0.3 + 0.45 * I]] : [[0, 0.28 + 0.6 * I]];
  const last = beeps[beeps.length - 1];
  const end = t + last[0] + last[1];
  const detune = 1 + ((variant % 5) - 2) * 0.025;
  const freqs = scooter ? [430 * detune] : big ? [300 * detune, 378 * detune] : [392 * detune, 494 * detune];
  const sum = shot.gain(scooter ? 0.5 : 0.32);
  for (const f of freqs) {
    const o = shot.osc('sawtooth', f);
    if (scooter) {
      setAt(o.frequency, f * 1.04, t);
      expTo(o.frequency, f, t + 0.03);
    }
    o.connect(sum);
    shot.play(o, t, end + 0.05);
  }
  const clip = shot.shaper(env.res.curves.hard);
  const bp = shot.filter('bandpass', scooter ? 1900 : big ? 900 : 1250, 0.8);
  const lp = shot.filter('lowpass', scooter ? 5200 : 4000, 0.7);
  const g = shot.gain(0);
  sum.connect(clip);
  clip.connect(bp);
  bp.connect(lp);
  lp.connect(g);
  g.connect(input);
  for (const [s, d] of beeps) {
    setAt(g.gain, 0, t + s);
    rampTo(g.gain, level, t + s + 0.006);
    rampTo(g.gain, level, t + s + Math.max(0.01, d - 0.012));
    rampTo(g.gain, 0, t + s + d);
  }
  return end;
}

export function horn(env: AudioEnv, ev: AudioEvent, now: number): void {
  const pos = eventPos(ev, env);
  const kind = ev.kind ?? inferKind(env, pos);
  const I = intensityOf(ev, 0.6);
  const h = begin(env, 'horn', 6, pos, { ref: kind === 'scooter' ? 5 : 7, send: 0.15, bus: 'sfx', cull: 320 });
  if (!h) return;
  const level = (kind === 'scooter' ? 0.3 : kind === 'bus' || kind === 'garbageTruck' ? 0.42 : 0.36) * (0.6 + 0.4 * I);
  hornVoice(env, h.shot, h.input, now + 0.005, kind, variantOf(ev, env), I, level);
  h.shot.seal();
}

export function crash(env: AudioEnv, ev: AudioEvent, now: number): void {
  const pos = eventPos(ev, env);
  const I = intensityOf(ev, 0.7);
  const variant = variantOf(ev, env);
  const h = begin(env, 'crash', 4, pos, { ref: 8, send: 0.3, bus: 'sfx', cull: 350 });
  if (!h) return;
  const { shot, input } = h;
  const t = now + 0.003;
  const deb = shot.buffer(env.res.crash(variant), 0.9 + env.rng.next() * 0.2);
  const dg = shot.gain(0.55 * (0.35 + 0.65 * I));
  deb.connect(dg);
  dg.connect(input);
  shot.playBuffer(deb, t, t + 1.5, 0);
  const o = shot.osc('sine', 90);
  setAt(o.frequency, 90, t);
  expTo(o.frequency, 38, t + 0.25);
  const og = shot.gain(0);
  envAD(og.gain, t, 0.75 * (0.3 + 0.7 * I), 0.004, 0.45);
  o.connect(og);
  og.connect(input);
  shot.play(o, t, t + 0.55);
  const n = shot.noise('white');
  const nb = shot.filter('bandpass', 900 + I * 900, 0.9);
  const ng = shot.gain(0);
  envAD(ng.gain, t, 0.1 + 0.35 * I, 0.002, 0.22);
  n.connect(nb);
  nb.connect(ng);
  ng.connect(input);
  shot.playBuffer(n, t, t + 0.3);
  shot.seal();
}

export function brake(env: AudioEnv, ev: AudioEvent, now: number): void {
  const pos = eventPos(ev, env);
  const I = intensityOf(ev, 0.6);
  const variant = variantOf(ev, env);
  const h = begin(env, 'brake', 4, pos, { ref: 6, send: 0.15, bus: 'sfx', cull: 220 });
  if (!h) return;
  const { shot, input } = h;
  const t = now + 0.005;
  const dur = 0.35 + 0.9 * I;
  const f = 2500 + (variant % 7) * 160;
  const o1 = shot.osc('sine', f);
  const o2 = shot.osc('sine', f * 2.01);
  const g2 = shot.gain(0.3);
  const lfo = shot.osc('sine', 6 + (variant % 4));
  const dev = shot.gain(f * 0.012);
  const dev2 = shot.gain(f * 0.024);
  lfo.connect(dev);
  lfo.connect(dev2);
  dev.connect(o1.frequency);
  dev2.connect(o2.frequency);
  const n = shot.noise('white');
  const nb = shot.filter('bandpass', f, 14);
  const ng = shot.gain(0.6);
  const env1 = shot.gain(0);
  o1.connect(env1);
  o2.connect(g2);
  g2.connect(env1);
  n.connect(nb);
  nb.connect(ng);
  ng.connect(env1);
  env1.connect(input);
  const end = envAHR(env1.gain, t, 0.08 + 0.1 * I, 0.04, dur, 0.15);
  shot.play(o1, t, end + 0.02);
  shot.play(o2, t, end + 0.02);
  shot.play(lfo, t, end + 0.02);
  shot.playBuffer(n, t, end + 0.02);
  shot.seal();
}

export function door(env: AudioEnv, ev: AudioEvent, now: number): void {
  const pos = eventPos(ev, env);
  const variant = variantOf(ev, env);
  const I = intensityOf(ev, 0.7);
  const h = begin(env, 'door', 4, pos, { ref: 4, send: 0.12, bus: 'sfx', cull: 120 });
  if (!h) return;
  const { shot, input } = h;
  const t = now + 0.005;
  const closing = variant % 2 === 0;
  const latch = shot.noise('white');
  const lb = shot.filter('bandpass', 3000, 2);
  const lg = shot.gain(0);
  envAD(lg.gain, closing ? t + 0.012 : t, 0.25 * (0.5 + 0.5 * I), 0.0008, 0.012);
  latch.connect(lb);
  lb.connect(lg);
  lg.connect(input);
  shot.playBuffer(latch, t, t + 0.06);
  if (closing) {
    const o = shot.osc('sine', 95);
    setAt(o.frequency, 95, t);
    expTo(o.frequency, 58, t + 0.12);
    const og = shot.gain(0);
    envAD(og.gain, t, 0.5 * (0.5 + 0.5 * I), 0.002, 0.16);
    o.connect(og);
    og.connect(input);
    shot.play(o, t, t + 0.22);
    const thud = shot.noise('brown');
    const tl = shot.filter('lowpass', 500, 0.7);
    const tg = shot.gain(0);
    envAD(tg.gain, t, 0.35 * I, 0.002, 0.08);
    thud.connect(tl);
    tl.connect(tg);
    tg.connect(input);
    shot.playBuffer(thud, t, t + 0.12);
  }
  const r = shot.osc('sine', closing ? 420 : 180);
  const rg = shot.gain(0);
  envAD(rg.gain, t + (closing ? 0.01 : 0.03), 0.06, 0.001, closing ? 0.06 : 0.05);
  r.connect(rg);
  rg.connect(input);
  shot.play(r, t, t + 0.12);
  shot.seal();
}

/** Short "whoop" chirp when a police car lights up. */
export function sirenStart(env: AudioEnv, ev: AudioEvent, now: number): void {
  const pos = eventPos(ev, env);
  const h = begin(env, 'sirenStart', 3, pos, { ref: 9, send: 0.2, bus: 'sfx', cull: 400 });
  if (!h) return;
  const { shot, input } = h;
  const t = now + 0.01;
  const o = shot.osc('square', 600);
  for (let i = 0; i < 2; i++) {
    const s = t + i * 0.7;
    setAt(o.frequency, 600, s);
    expTo(o.frequency, 1400, s + 0.35);
    expTo(o.frequency, 700, s + 0.65);
  }
  const bp = shot.filter('bandpass', 1500, 0.8);
  const clip = shot.shaper(env.res.curves.hard);
  const lp = shot.filter('lowpass', 4500, 0.7);
  const g = shot.gain(0);
  o.connect(bp);
  bp.connect(clip);
  clip.connect(lp);
  lp.connect(g);
  g.connect(input);
  const end = envAHR(g.gain, t, 0.12, 0.02, 1.3, 0.08);
  shot.play(o, t, end + 0.02);
  shot.seal();
}

/** Bus / garbage-truck air-brake release "pssssh". */
export function airBrake(env: AudioEnv, t: number, level: number, pos: Pos | null): void {
  const h = begin(env, 'airbrake', 3, pos, { ref: 7, send: 0.15, bus: 'sfx', cull: 160 });
  if (!h) return;
  const { shot, input } = h;
  const n = shot.noise('white');
  const hp = shot.filter('highpass', 2400, 0.7);
  const pk = shot.filter('peaking', 5000, 1, 4);
  const g = shot.gain(0);
  n.connect(hp);
  hp.connect(pk);
  pk.connect(g);
  g.connect(input);
  setAt(g.gain, 0, t);
  rampTo(g.gain, level, t + 0.012);
  rampTo(g.gain, level * 0.45, t + 0.12);
  rampTo(g.gain, level * 0.5, t + 0.3);
  expTo(g.gain, 0.0005, t + 1.1);
  shot.playBuffer(n, t, t + 1.15);
  shot.seal();
}

/** Electric starter cranking before the engine catches. */
export function starterMotor(env: AudioEnv, t: number, kind: VehicleSoundKind): void {
  const h = begin(env, 'starter', 2, null, { ref: 3, send: 0, bus: 'sfx' });
  if (!h) return;
  const { shot, input } = h;
  const dur = ENGINE_SPECS[kind].starter;
  const scooter = kind === 'scooter';
  const o = shot.osc('sawtooth', scooter ? 70 : 46);
  setAt(o.frequency, scooter ? 66 : 42, t);
  rampTo(o.frequency, scooter ? 78 : 52, t + dur);
  const lp = shot.filter('lowpass', scooter ? 1300 : 800, 1);
  const am = shot.gain(0.5);
  const lfo = shot.osc('square', scooter ? 13 : 9);
  const depth = shot.gain(0.45);
  lfo.connect(depth);
  depth.connect(am.gain);
  const g = shot.gain(0);
  o.connect(lp);
  lp.connect(am);
  am.connect(g);
  g.connect(input);
  const end = envAHR(g.gain, t, scooter ? 0.12 : 0.15, 0.03, dur - 0.06, 0.05);
  shot.play(o, t, end + 0.02);
  shot.play(lfo, t, end + 0.02);
  shot.seal();
}
