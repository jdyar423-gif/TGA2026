// World one-shots: MRT and convenience-store chimes (original melodies, not the real ones), firecracker
// strings, footsteps, pedestrian shouts (vowel-only, no words) and thunder.

import type { AudioEnv } from '../env';
import type { AudioEvent } from '../types';
import { midiToFreq } from '../util/math';
import { envAD, envAHR, expTo, rampTo, setAt } from '../util/params';
import type { Shot } from '../util/shots';
import { speakPhrase, type PhraseSeg } from '../synth/FormantVoice';
import { begin, eventPos, intensityOf, variantOf } from './common';

/** Soft vibraphone / tubular-bell tone (sine + quickly decaying upper partial). */
export function chimeTone(shot: Shot, input: AudioNode, t: number, midi: number, level: number, decay: number): number {
  const f = midiToFreq(midi);
  const o = shot.osc('sine', f);
  const g = shot.gain(0);
  envAD(g.gain, t, level, 0.004, decay);
  o.connect(g);
  g.connect(input);
  const o2 = shot.osc('sine', f * 4);
  const g2 = shot.gain(0);
  envAD(g2.gain, t, level * 0.12, 0.002, decay * 0.25);
  o2.connect(g2);
  g2.connect(input);
  shot.play(o, t, t + decay + 0.05);
  shot.play(o2, t, t + decay * 0.25 + 0.05);
  return t + decay;
}

// Original TAIPEI RUSH metro motif: a quick rising triad, a held 4th degree, a turn and a long resolution.
const MRT_ARRIVAL: readonly (readonly [number, number])[] = [[0, 84], [0.16, 88], [0.32, 91], [0.5, 89], [0.98, 86], [1.2, 88]];

export function mrtChime(env: AudioEnv, ev: AudioEvent, now: number): void {
  const pos = eventPos(ev, env);
  const variant = variantOf(ev, env);
  const h = begin(env, 'mrt', 2, pos, { ref: 10, send: 0.35, bus: 'sfx', cull: 200 });
  if (!h) return;
  const { shot, input } = h;
  const t = now + 0.01;
  if (variant % 2 === 0) {
    for (const [dt, m] of MRT_ARRIVAL) chimeTone(shot, input, t + dt, m, dt >= 1.2 ? 0.16 : 0.13, dt >= 1.2 ? 1.4 : 0.6);
  } else {
    // door-closing warning: alternating two-tone beeps (original pattern) through a PA-speaker band
    const o = shot.osc('square', 1250);
    const lp = shot.filter('lowpass', 3500, 0.7);
    const hp = shot.filter('highpass', 500, 0.7);
    const g = shot.gain(0);
    o.connect(hp);
    hp.connect(lp);
    lp.connect(g);
    g.connect(input);
    for (let i = 0; i < 8; i++) {
      const s = t + i * 0.14;
      setAt(o.frequency, i % 2 === 0 ? 1250 : 1560, s);
      setAt(g.gain, 0, s);
      rampTo(g.gain, 0.06, s + 0.005);
      rampTo(g.gain, 0.06, s + 0.085);
      rampTo(g.gain, 0, s + 0.09);
    }
    shot.play(o, t, t + 8 * 0.14 + 0.05);
  }
  shot.seal();
}

// Original convenience-store door chimes (two variants), electronic doorbell timbre.
const STORE_CHIMES: readonly (readonly (readonly [number, number])[])[] = [
  [[0, 79], [0.14, 88], [0.28, 86], [0.42, 91]],
  [[0, 84], [0.15, 79], [0.3, 81], [0.45, 88]],
];

export function storeChime(env: AudioEnv, ev: AudioEvent, now: number): void {
  const pos = eventPos(ev, env);
  const variant = variantOf(ev, env);
  const h = begin(env, 'store', 2, pos, { ref: 5, send: 0.2, bus: 'sfx', cull: 90 });
  if (!h) return;
  const { shot, input } = h;
  const t = now + 0.01;
  const motif = STORE_CHIMES[variant % STORE_CHIMES.length];
  motif.forEach(([dt, m], i) => {
    const f = midiToFreq(m);
    const o = shot.osc('sine', f);
    const o3 = shot.osc('sine', f * 3);
    const g = shot.gain(0);
    const g3 = shot.gain(0.2);
    const last = i === motif.length - 1;
    envAD(g.gain, t + dt, 0.11, 0.003, last ? 0.9 : 0.45);
    o.connect(g);
    o3.connect(g3);
    g3.connect(g);
    g.connect(input);
    shot.play(o, t + dt, t + dt + (last ? 0.95 : 0.5));
    shot.play(o3, t + dt, t + dt + (last ? 0.95 : 0.5));
  });
  // the automatic door sliding open
  const n = shot.noise('pink');
  const bp = shot.filter('bandpass', 700, 1.2);
  const ng = shot.gain(0);
  setAt(bp.frequency, 500, t);
  expTo(bp.frequency, 1100, t + 0.45);
  envAHR(ng.gain, t, 0.05, 0.08, 0.25, 0.15);
  n.connect(bp);
  bp.connect(ng);
  ng.connect(input);
  shot.playBuffer(n, t, t + 0.55);
  shot.seal();
}

export function firecracker(env: AudioEnv, ev: AudioEvent, now: number): void {
  const pos = eventPos(ev, env);
  const I = intensityOf(ev, 0.8);
  const h = begin(env, 'fire', 2, pos, { ref: 14, send: 0.45, bus: 'sfx', cull: 600 });
  if (!h) return;
  const buf = env.res.firecracker(variantOf(ev, env));
  const src = h.shot.buffer(buf, 0.95 + env.rng.next() * 0.1);
  const g = h.shot.gain(0.75 * (0.5 + 0.5 * I));
  src.connect(g);
  g.connect(h.input);
  h.shot.playBuffer(src, now + 0.01, now + 0.01 + buf.duration + 0.05, 0);
  h.shot.seal();
}

export function footstep(env: AudioEnv, ev: AudioEvent, now: number): void {
  const pos = eventPos(ev, env);
  const I = intensityOf(ev, 0.5);
  const surface = variantOf(ev, env) % 4;
  const h = begin(env, 'step', 6, pos, { ref: 2, send: 0.08, bus: 'sfx', cull: 40 });
  if (!h) return;
  const { shot, input } = h;
  const t = now + 0.002;
  const wet = env.world.rain > 0.3 && !env.world.underArcade;
  const freq = [900, 1800, 2400, 3200][surface] * (0.9 + env.rng.next() * 0.2);
  const n = shot.noise('pink');
  const bp = shot.filter('bandpass', freq, surface === 3 ? 4 : 1.2);
  const g = shot.gain(0);
  envAD(g.gain, t, (0.1 + 0.12 * I) * (surface === 3 ? 0.7 : 1), 0.002, surface === 2 ? 0.09 : 0.055);
  n.connect(bp);
  bp.connect(g);
  g.connect(input);
  shot.playBuffer(n, t, t + 0.12);
  const o = shot.osc('sine', 70);
  const og = shot.gain(0);
  envAD(og.gain, t, 0.08 + 0.08 * I, 0.002, 0.04);
  o.connect(og);
  og.connect(input);
  shot.play(o, t, t + 0.06);
  if (wet || surface === 2) {
    const s = shot.noise('white');
    const hp = shot.filter('highpass', 2500, 0.7);
    const sg = shot.gain(0);
    envAD(sg.gain, t + 0.01, 0.06 + 0.05 * I, 0.004, 0.12);
    s.connect(hp);
    hp.connect(sg);
    sg.connect(input);
    shot.playBuffer(s, t, t + 0.16);
  }
  shot.seal();
}

/** Vowel-only exclamations ("hey!", "wa!", "ai-yo", "eh-eh!") — never real words. */
export function pedShout(env: AudioEnv, ev: AudioEvent, now: number): void {
  const pos = eventPos(ev, env);
  const variant = variantOf(ev, env);
  const I = intensityOf(ev, 0.7);
  const h = begin(env, 'shout', 3, pos, { ref: 4, send: 0.25, bus: 'voice', cull: 120 });
  if (!h) return;
  const female = variant % 2 === 1;
  const f = (female ? 270 : 155) * (1 + ((variant >> 1) % 5) * 0.05);
  const a = 0.45 + 0.35 * I;
  const shapes: PhraseSeg[][] = [
    [{ dur: 0.12, vowel: 'e', p0: f, p1: f * 1.25, amp: a * 0.8 }, { dur: 0.25, vowel: 'ae', p0: f * 1.3, p1: f * 0.9, amp: a }],
    [{ dur: 0.08, vowel: 'u', p0: f * 1.1, p1: f * 1.3, amp: a * 0.7 }, { dur: 0.3, vowel: 'a', p0: f * 1.4, p1: f, amp: a }],
    [{ dur: 0.18, vowel: 'a', p0: f * 1.2, p1: f * 1.3, amp: a * 0.9 }, { dur: 0.1, vowel: 'i', p0: f * 1.3, p1: f * 1.1, amp: a * 0.7 }, { dur: 0.35, vowel: 'o', p0: f * 1.15, p1: f * 0.8, amp: a * 0.9 }],
    [{ dur: 0.12, vowel: 'e', p0: f * 1.2, p1: f * 1.3, amp: a }, { dur: 0.06, vowel: 'e', p0: f * 1.2, p1: f * 1.2, amp: 0.02 }, { dur: 0.16, vowel: 'e', p0: f * 1.3, p1: f * 1.05, amp: a }],
  ];
  speakPhrase(h.shot, h.input, now + 0.01, shapes[(variant >> 1) % shapes.length], { fscale: female ? 1.2 : 1, breath: 0.3, vibrato: 12, vibratoRate: 6 });
  h.shot.seal();
}

export function thunder(env: AudioEnv, ev: AudioEvent, now: number): void {
  const pos = eventPos(ev, env);
  const I = intensityOf(ev, 0.7);
  const near = I >= 0.6;
  const h = begin(env, 'thunder', 2, pos, { ref: 200, send: 0.35, bus: 'amb', cull: 5000 });
  if (!h) return;
  const buf = env.res.thunder(near, variantOf(ev, env));
  const src = h.shot.buffer(buf, 0.9 + env.rng.next() * 0.15);
  const g = h.shot.gain(0.85 * (0.5 + 0.5 * I));
  src.connect(g);
  g.connect(h.input);
  h.shot.playBuffer(src, now + 0.01, now + 0.01 + buf.duration * 1.15, 0);
  h.shot.seal();
}
