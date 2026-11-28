// Pure noise generators (Float32Array) used to fill shared AudioBuffers. Seeded and Node-testable.

import { Random } from '../util/rng';

export type F32 = Float32Array<ArrayBuffer>;

export function whiteNoise(length: number, seed: number): F32 {
  const out = new Float32Array(Math.max(1, Math.floor(length)));
  const r = new Random(seed);
  for (let i = 0; i < out.length; i++) out[i] = r.next() * 2 - 1;
  return out;
}

/** Pink (-3 dB/oct) noise, Paul Kellet's refined filter. */
export function pinkNoise(length: number, seed: number): F32 {
  const out = new Float32Array(Math.max(1, Math.floor(length)));
  const r = new Random(seed);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < out.length; i++) {
    const w = r.next() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    out[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
  }
  return normalizePeak(removeDc(out), 0.95);
}

/** Brown (-6 dB/oct) noise via a leaky integrator. */
export function brownNoise(length: number, seed: number): F32 {
  const out = new Float32Array(Math.max(1, Math.floor(length)));
  const r = new Random(seed);
  let last = 0;
  for (let i = 0; i < out.length; i++) {
    last = (last + 0.02 * (r.next() * 2 - 1)) / 1.02;
    out[i] = last;
  }
  return normalizePeak(removeDc(out), 0.95);
}

export function removeDc(a: F32): F32 {
  let mean = 0;
  for (let i = 0; i < a.length; i++) mean += a[i];
  mean /= a.length || 1;
  for (let i = 0; i < a.length; i++) a[i] -= mean;
  return a;
}

/** Scales in place so the absolute peak equals `peak` (no-op for silence). */
export function normalizePeak(a: F32, peak = 0.95): F32 {
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    const v = Math.abs(a[i]);
    if (v > m) m = v;
  }
  if (m > 0) {
    const s = peak / m;
    for (let i = 0; i < a.length; i++) a[i] *= s;
  }
  return a;
}

/**
 * Returns a loopable copy (length n - fade): the tail is equal-power cross-faded into the head,
 * so the sample after the last one continues exactly where the waveform started.
 */
export function seamlessLoop(a: F32, fade: number): F32 {
  const n = a.length;
  const f = Math.max(1, Math.min(Math.floor(fade), Math.floor(n / 4)));
  const out = new Float32Array(n - f);
  for (let i = 0; i < n - f; i++) out[i] = a[i];
  for (let i = 0; i < f; i++) {
    const w = i / f;
    out[i] = a[i] * Math.sqrt(w) + a[n - f + i] * Math.sqrt(1 - w);
  }
  return out;
}

export function rms(a: ArrayLike<number>, from = 0, to = a.length): number {
  let s = 0;
  const n = Math.max(1, to - from);
  for (let i = from; i < to; i++) s += a[i] * a[i];
  return Math.sqrt(s / n);
}

export function peakAbs(a: ArrayLike<number>): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]));
  return m;
}
