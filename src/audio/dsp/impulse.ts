// Generated stereo impulse response for the shared ConvolverNode: a Taipei street canyon
// (flutter echoes between facades + a darkening diffuse tail). Pure and seeded.

import { Random } from '../util/rng';
import { normalizePeak, type F32 } from './noise';

export interface ImpulseOptions {
  sampleRate: number;
  seconds: number;
  rt60: number;        // seconds to decay by 60 dB
  preDelay: number;    // seconds
  damping: number;     // 0..1, how quickly highs die in the tail
  seed: number;
  streetWidth?: number; // metres between facades (flutter echo spacing)
}

export function generateImpulse(o: ImpulseOptions): [F32, F32] {
  const sr = o.sampleRate;
  const n = Math.max(2, Math.floor(sr * o.seconds));
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const rnd = new Random(o.seed);
  const pre = Math.min(n - 1, Math.floor(o.preDelay * sr));
  const k = Math.log(1000) / Math.max(0.05, o.rt60);
  let lpL = 0;
  let lpR = 0;
  for (let i = pre; i < n; i++) {
    const t = (i - pre) / sr;
    const env = Math.exp(-k * t);
    const a = Math.min(0.95, Math.max(0.06, 0.9 - o.damping * (t / o.rt60) * 0.8));
    lpL += a * (rnd.next() * 2 - 1 - lpL);
    lpR += a * (rnd.next() * 2 - 1 - lpR);
    const fadeIn = Math.min(1, t / 0.01);
    left[i] = lpL * env * fadeIn * 0.6;
    right[i] = lpR * env * fadeIn * 0.6;
  }
  // Flutter echoes: sound bouncing between two facades `w` metres apart.
  const w = o.streetWidth ?? 14;
  const spacing = w / 343;
  for (let j = 1; j <= 8; j++) {
    const t = o.preDelay + j * spacing * (0.92 + rnd.next() * 0.16);
    const g = 0.55 * Math.pow(0.62, j);
    const iL = Math.floor(t * sr);
    const iR = Math.floor((t + 0.0007 * rnd.sign()) * sr);
    if (iL > 0 && iL < n) left[iL] += g * (j % 2 === 0 ? 1 : -1);
    if (iR > 0 && iR < n) right[iR] += g * (j % 2 === 0 ? -1 : 1) * 0.9;
  }
  normalizePeak(left, 0.9);
  normalizePeak(right, 0.9);
  return [left, right];
}
