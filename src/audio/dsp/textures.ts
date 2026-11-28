// Offline-rendered texture buffers (pure, seeded). Dense or complex noisy sounds are synthesised once in JS
// and then played as a single AudioBufferSourceNode, which is far cheaper than hundreds of live nodes.

import { clamp01 } from '../util/math';
import { Random } from '../util/rng';
import { OfflineBiquad, OnePole } from './biquad';
import { normalizePeak, type F32 } from './noise';

function makeBuf(sr: number, seconds: number): F32 {
  return new Float32Array(Math.max(1, Math.floor(sr * seconds)));
}

/** Adds a damped sinusoid A·r^k·sin(wk + φ) (2-pole recursion, no Math.sin per sample). */
export function addRing(
  out: F32, start: number, freq: number, sr: number, tau: number, amp: number, phase: number, wrap: boolean,
): void {
  const n = out.length;
  if (freq <= 0 || freq >= sr * 0.49 || tau <= 0) return;
  const len = Math.min(n, Math.ceil(tau * sr * 5));
  const w = (2 * Math.PI * freq) / sr;
  const r = Math.exp(-1 / (tau * sr));
  const c = 2 * r * Math.cos(w);
  const r2 = r * r;
  let y2 = amp * Math.sin(phase);
  let y1 = amp * r * Math.sin(phase + w);
  for (let k = 0; k < len; k++) {
    let y: number;
    if (k === 0) y = y2;
    else if (k === 1) y = y1;
    else {
      y = c * y1 - r2 * y2;
      y2 = y1;
      y1 = y;
    }
    let idx = start + k;
    if (idx >= n) {
      if (!wrap) break;
      idx -= n;
    }
    out[idx] += y;
  }
}

function addNoiseBurst(out: F32, start: number, len: number, amp: number, decayFrac: number, rnd: Random, wrap: boolean): void {
  const n = out.length;
  const tau = Math.max(1, len * decayFrac);
  for (let k = 0; k < len; k++) {
    let idx = start + k;
    if (idx >= n) {
      if (!wrap) break;
      idx -= n;
    }
    out[idx] += (rnd.next() * 2 - 1) * amp * Math.exp(-k / tau);
  }
}

/** Night-market frying: dense micro-crackles over hiss with occasional oil spits. Loopable. */
export function renderSizzle(sr: number, seconds: number, seed: number): F32 {
  const out = makeBuf(sr, seconds);
  const n = out.length;
  const rnd = new Random(seed);
  for (let i = 0; i < n; i++) out[i] = (rnd.next() * 2 - 1) * 0.04;
  const count = Math.floor(seconds * 1100);
  for (let c = 0; c < count; c++) {
    addNoiseBurst(out, Math.floor(rnd.next() * n), 6 + Math.floor(rnd.next() * 50), 0.06 + 0.94 * Math.pow(rnd.next(), 4), 0.3, rnd, true);
  }
  const spits = Math.floor(seconds * 6);
  for (let c = 0; c < spits; c++) {
    addNoiseBurst(out, Math.floor(rnd.next() * n), 200 + Math.floor(rnd.next() * 400), 0.5 + 0.5 * rnd.next(), 0.25, rnd, true);
  }
  new OfflineBiquad('highpass', 2200, 0.7, sr).run(out, true);
  return normalizePeak(out, 0.9);
}

/** Mixes `tpl` scaled by `amp` into `out` at `pos`, wrapping around the end (seamless loops). */
function addTemplate(out: F32, tpl: F32, pos: number, amp: number): void {
  const n = out.length;
  const first = Math.min(tpl.length, n - pos);
  for (let k = 0; k < first; k++) out[pos + k] += tpl[k] * amp;
  for (let k = first; k < tpl.length && k - first < n; k++) out[k - first] += tpl[k] * amp;
}

/**
 * Rain on the corrugated tin roof of a 騎樓 / market awning: dense metallic ticks. Loopable.
 * Ticks come from a bank of pre-synthesised templates (3 inharmonic partials + click) mixed at random
 * positions/levels, which keeps rendering to a few milliseconds.
 */
export function renderTinRain(sr: number, seconds: number, seed: number, density = 380): F32 {
  const out = makeBuf(sr, seconds);
  const n = out.length;
  const rnd = new Random(seed);
  const ratios = [1, 1.83, 2.71];
  const amps = [1, 0.45, 0.22];
  const bank: F32[] = [];
  for (let b = 0; b < 24; b++) {
    const f = 1700 + rnd.next() * rnd.next() * 4200;
    const tau = 0.004 + rnd.next() * 0.012;
    const tpl = new Float32Array(Math.ceil(tau * sr * 5));
    for (let p = 0; p < 3; p++) addRing(tpl, 0, f * (ratios[p] + rnd.next() * 0.15), sr, tau * (1 - p * 0.25), amps[p], rnd.next() * 0.5, false);
    addNoiseBurst(tpl, 0, 24, 0.35, 0.5, rnd, false);
    bank.push(tpl);
  }
  const count = Math.floor(seconds * density);
  for (let i = 0; i < count; i++) {
    addTemplate(out, bank[Math.floor(rnd.next() * bank.length)], Math.floor(rnd.next() * n), 0.15 + 0.85 * Math.pow(rnd.next(), 2.2));
  }
  new OfflineBiquad('highpass', 900, 0.7, sr).run(out, true);
  return normalizePeak(out, 0.9);
}

/** Drops hitting puddles and pavement: short rising "plinks" (bubble resonance) + soft splashes. Loopable. */
export function renderRainDrops(sr: number, seconds: number, seed: number, density = 70): F32 {
  const out = makeBuf(sr, seconds);
  const n = out.length;
  const rnd = new Random(seed);
  const bank: F32[] = [];
  for (let b = 0; b < 16; b++) {
    const f0 = 900 + rnd.next() * 1800;
    const tau = 0.005 + rnd.next() * 0.01;
    const tpl = new Float32Array(Math.floor(tau * sr * 5));
    const decay = Math.exp(-1 / (tau * sr));
    let env = 1;
    let ph = rnd.next() * 0.3;
    for (let k = 0; k < tpl.length; k++) {
      const f = f0 * (1 + 1.6 * Math.min(1, k / sr / 0.018));
      ph += (2 * Math.PI * f) / sr;
      tpl[k] = Math.sin(ph) * env;
      env *= decay;
    }
    addNoiseBurst(tpl, 0, Math.floor(0.003 * sr), 0.35, 0.4, rnd, false);
    bank.push(tpl);
  }
  const count = Math.floor(seconds * density);
  for (let i = 0; i < count; i++) {
    addTemplate(out, bank[Math.floor(rnd.next() * bank.length)], Math.floor(rnd.next() * n), 0.2 + 0.8 * rnd.next() * rnd.next());
  }
  new OfflineBiquad('highpass', 350, 0.7, sr).run(out, true);
  return normalizePeak(out, 0.9);
}

/** Vinyl/tape surface noise for the lo-fi station: faint hiss, pops and crackle clusters. Loopable. */
export function renderVinyl(sr: number, seconds: number, seed: number): F32 {
  const out = makeBuf(sr, seconds);
  const n = out.length;
  const rnd = new Random(seed);
  const lp = new OnePole(0.3);
  for (let i = 0; i < n; i++) out[i] = lp.process((rnd.next() * 2 - 1) * 0.012);
  const pops = Math.floor(seconds * 7);
  for (let i = 0; i < pops; i++) {
    addNoiseBurst(out, Math.floor(rnd.next() * n), 10 + Math.floor(rnd.next() * 60), 0.3 + 0.7 * rnd.next() * rnd.next(), 0.2, rnd, true);
  }
  const clusters = Math.floor(seconds * 1.5);
  for (let i = 0; i < clusters; i++) {
    const base = Math.floor(rnd.next() * n);
    const m = 4 + Math.floor(rnd.next() * 5);
    for (let j = 0; j < m; j++) addNoiseBurst(out, (base + Math.floor(rnd.next() * 0.03 * sr)) % n, 4 + Math.floor(rnd.next() * 8), 0.15 + 0.2 * rnd.next(), 0.3, rnd, true);
  }
  new OfflineBiquad('highpass', 300, 0.7, sr).run(out, true);
  return normalizePeak(out, 0.9);
}

/** A string of 鞭炮 firecrackers with alley echoes. Not loopable; length grows with intensity. */
export function renderFirecrackers(sr: number, seed: number, intensity: number): F32 {
  const I = clamp01(intensity);
  const dur = 1.5 + 3 * I;
  const out = makeBuf(sr, dur + 0.9);
  const n = out.length;
  const rnd = new Random(seed);
  let t = 0.03;
  let rate = 22;
  while (t < dur) {
    rate = Math.min(40, Math.max(12, rate + (rnd.next() - 0.5) * 6));
    t += rnd.exp(rate);
    if (t >= dur) break;
    const big = rnd.chance(0.07);
    const amp = big ? 0.85 + 0.15 * rnd.next() : 0.22 + 0.58 * rnd.next();
    const len = Math.floor((big ? 0.05 : 0.004 + rnd.next() * 0.01) * sr);
    const pos = Math.floor(t * sr);
    addNoiseBurst(out, pos, len, amp, big ? 0.22 : 0.35, rnd, false);
    if (big) addRing(out, pos, 140 + rnd.next() * 80, sr, 0.03, amp * 0.6, 0, false);
  }
  const sparks = Math.floor(dur * 40);
  for (let i = 0; i < sparks; i++) {
    addNoiseBurst(out, Math.floor(rnd.next() * dur * sr), 3 + Math.floor(rnd.next() * 5), 0.05 + 0.08 * rnd.next(), 0.5, rnd, false);
  }
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const x = out[i];
    out[i] = x - 0.55 * prev;
    prev = x;
  }
  const d1 = Math.floor(0.083 * sr);
  const d2 = Math.floor(0.141 * sr);
  for (let i = 0; i < n; i++) {
    if (i >= d1) out[i] += 0.3 * out[i - d1];
    if (i >= d2) out[i] += 0.16 * out[i - d2];
  }
  const fade = Math.floor(0.3 * sr);
  for (let k = 0; k < fade; k++) out[n - 1 - k] *= k / fade;
  return normalizePeak(out, 0.95);
}

/** Thunder: optional close crack, then a lowpassed brown-noise rumble made of several swells. */
export function renderThunder(sr: number, seed: number, near: boolean): F32 {
  const dur = near ? 6.5 : 7.5;
  const out = makeBuf(sr, dur);
  const n = out.length;
  const rnd = new Random(seed);
  const swells: [number, number, number][] = [];
  if (near) swells.push([0.12, 0.25, 1]);
  else swells.push([0.9, 1.2, 0.9]);
  const extra = 3 + Math.floor(rnd.next() * 4);
  for (let i = 0; i < extra; i++) {
    swells.push([(near ? 0.4 : 0.6) + rnd.next() * dur * 0.55, 0.35 + rnd.next(), (near ? 0.35 : 0.5) + rnd.next() * 0.5]);
  }
  const lp = new OfflineBiquad('lowpass', near ? 900 : 380, 0.7, sr);
  const envAt = (t: number) => {
    let e = 0;
    for (const [t0, w, a] of swells) {
      const z = (t - t0) / w;
      e += a * (z < 0 ? Math.exp(-z * z * 4) : Math.exp(-z * 1.3));
    }
    return e * Math.min(1, Math.max(0, (dur - t) / 0.8));
  };
  // the envelope is evaluated at a control rate (every 32 samples) and linearly interpolated
  const BLOCK = 32;
  let b = 0;
  let e0 = envAt(0);
  for (let i0 = 0; i0 < n; i0 += BLOCK) {
    const t = i0 / sr;
    const e1 = envAt((i0 + BLOCK) / sr);
    if ((i0 & 255) === 0) lp.set('lowpass', near ? 120 + 900 * Math.exp(-t / 1.6) : 90 + 330 * Math.exp(-t / 2.4), 0.7, sr);
    const end = Math.min(n, i0 + BLOCK);
    for (let i = i0; i < end; i++) {
      b = (b + 0.02 * (rnd.next() * 2 - 1)) / 1.02;
      const env = e0 + ((e1 - e0) * (i - i0)) / BLOCK;
      out[i] = lp.process(b * env * 8);
    }
    e0 = e1;
  }
  if (near) {
    const start = Math.floor(0.01 * sr);
    const len = Math.min(n - start, Math.floor(0.3 * sr));
    const hp = new OfflineBiquad('highpass', 1200, 0.7, sr);
    for (let k = 0; k < len; k++) {
      const t = k / sr;
      const e = Math.exp(-t / 0.05) + (rnd.next() < 0.08 ? 0.3 : 0.06) * Math.exp(-t / 0.12);
      out[start + k] += hp.process((rnd.next() * 2 - 1) * e * 0.9);
    }
  }
  return normalizePeak(out, 0.95);
}

/** Vehicle crash debris: crumple impacts, glass tinkles and a short metal ring. */
export function renderCrashDebris(sr: number, seed: number): F32 {
  const dur = 1.3;
  const out = makeBuf(sr, dur);
  const n = out.length;
  const rnd = new Random(seed);
  const crunch = new Float32Array(n);
  const impacts = 10 + rnd.int(0, 8);
  for (let i = 0; i < impacts; i++) {
    const t = Math.pow(rnd.next(), 1.5) * 0.28;
    const len = Math.floor((0.005 + rnd.next() * 0.02) * sr);
    addNoiseBurst(crunch, Math.floor(t * sr), len, (1 - t / 0.35) * (0.5 + 0.5 * rnd.next()), 0.3, rnd, false);
  }
  const bp = new OfflineBiquad('bandpass', 1300, 0.8, sr);
  for (let i = 0; i < n; i++) out[i] += bp.process(crunch[i]) * 2.2;
  const tinkles = 22 + rnd.int(0, 20);
  for (let i = 0; i < tinkles; i++) {
    const t = 0.03 + rnd.next() * rnd.next() * 0.8;
    const f = 2800 + rnd.next() * 5200;
    const amp = (0.12 + 0.3 * rnd.next()) * (1 - t);
    const tau = 0.003 + rnd.next() * 0.008;
    addRing(out, Math.floor(t * sr), f, sr, tau, amp, 0, false);
    addRing(out, Math.floor(t * sr), f * 1.47, sr, tau * 0.7, amp * 0.5, 0, false);
  }
  const f0 = 260 + rnd.next() * 180;
  const rr = [1, 2.41, 3.93];
  for (let i = 0; i < rr.length; i++) addRing(out, Math.floor(0.004 * sr), f0 * rr[i], sr, 0.18 - i * 0.04, 0.35 / (i + 1), 0, false);
  return normalizePeak(out, 0.95);
}
