// Waveshaper transfer curves (pure). Input -1..1 maps to curve index 0..n-1.

import type { F32 } from './noise';

function sample(n: number, f: (x: number) => number): F32 {
  const len = Math.max(2, Math.floor(n));
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) out[i] = f((i / (len - 1)) * 2 - 1);
  return out;
}

/** Symmetric tanh saturation normalised to ±1 at the extremes. */
export function softClipCurve(n = 2048, drive = 1.5): F32 {
  const norm = Math.tanh(drive);
  return sample(n, (x) => Math.tanh(drive * x) / norm);
}

/**
 * Asymmetric saturation of a small cone/horn loudspeaker (garbage truck, sirens, phone speaker).
 * Passes through 0 at x = 0 (no DC offset in silence) and is normalised to a peak of 1.
 */
export function speakerCurve(n = 2048, drive = 2.2, bias = 0.22): F32 {
  const f = (x: number) => Math.tanh(drive * (x + bias));
  const f0 = f(0);
  const s = Math.max(Math.abs(f(1) - f0), Math.abs(f(-1) - f0));
  return sample(n, (x) => (f(x) - f0) / s);
}

export function hardClipCurve(n = 1024, threshold = 0.6): F32 {
  const t = Math.max(1e-3, threshold);
  return sample(n, (x) => Math.max(-1, Math.min(1, x / t)));
}

/** Master safety: linear up to `knee`, then a tanh shoulder that never exceeds 1. */
export function safetyCurve(n = 4096, knee = 0.8): F32 {
  const k = Math.min(0.99, Math.max(0.1, knee));
  return sample(n, (x) => {
    const a = Math.abs(x);
    if (a <= k) return x;
    return Math.sign(x) * (k + (1 - k) * Math.tanh((a - k) / (1 - k)));
  });
}
