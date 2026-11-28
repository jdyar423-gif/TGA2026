// Periodic waveforms defined in the time domain and converted to Fourier coefficients for
// BaseAudioContext.createPeriodicWave(). One engine oscillator then produces a whole firing pattern.

import type { F32 } from './noise';

export type EngineWaveKind = 'single' | 'inline4' | 'diesel6';

export interface WaveCoefficients {
  real: F32;
  imag: F32;
}

/**
 * Fourier series of `shape` (phase 0..1 → value) up to `harmonics` partials.
 * Matches the PeriodicWave convention x(t) = Σ real[k]·cos(2πkft) + imag[k]·sin(2πkft).
 */
export function fourierSeries(shape: (phase: number) => number, harmonics: number, samples = 2048): WaveCoefficients {
  const n = Math.max(16, Math.floor(samples));
  const h = Math.max(1, Math.min(Math.floor(harmonics), Math.floor(n / 2) - 1));
  const x = new Float64Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) {
    x[i] = shape(i / n);
    mean += x[i];
  }
  mean /= n;
  const cos = new Float64Array(n);
  const sin = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    x[i] -= mean;
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = Math.sin((2 * Math.PI * i) / n);
  }
  const real = new Float32Array(h + 1);
  const imag = new Float32Array(h + 1);
  for (let k = 1; k <= h; k++) {
    let re = 0;
    let im = 0;
    let idx = 0;
    for (let i = 0; i < n; i++) {
      re += x[i] * cos[idx];
      im += x[i] * sin[idx];
      idx += k;
      if (idx >= n) idx -= n;
    }
    real[k] = (2 * re) / n;
    imag[k] = (2 * im) / n;
  }
  return { real, imag };
}

function wrap01(x: number): number {
  return x - Math.floor(x);
}

/** Exhaust blowdown pulse at phase `at`: fast rise then exponential decay over `width` (fraction of a cycle). */
function pulse(p: number, at: number, width: number, amp: number): number {
  const x = wrap01(p - at);
  if (x > width * 9) return 0;
  return amp * (1 - Math.exp(-x / (width * 0.15))) * Math.exp(-x / width);
}

const I4_AMPS = [1, 0.84, 0.95, 0.8];
const D6_AMPS = [1, 0.9, 0.96, 0.86, 0.93, 0.88];

/**
 * Pressure pattern over one full 4-stroke cycle (two crank revolutions). The oscillator runs at rpm/120 Hz,
 * so a single fires once per period, an inline-4 four times (uneven amplitudes give the 4-cyl "throb"),
 * and a 6-cylinder diesel six times with sharp combustion-knock spikes.
 */
export function engineShape(kind: EngineWaveKind): (phase: number) => number {
  switch (kind) {
    case 'single':
      return (p) => pulse(p, 0, 0.05, 1) - 0.3 * pulse(p, 0.085, 0.09, 1) + 0.15 * pulse(p, 0.52, 0.06, 1);
    case 'inline4':
      return (p) => {
        let s = 0;
        for (let i = 0; i < 4; i++) {
          const at = i / 4;
          s += pulse(p, at, 0.05, I4_AMPS[i]) - 0.22 * pulse(p, at + 0.07, 0.06, I4_AMPS[i]);
        }
        return s;
      };
    case 'diesel6':
      return (p) => {
        let s = 0;
        for (let i = 0; i < 6; i++) {
          const at = i / 6;
          s += pulse(p, at, 0.03, D6_AMPS[i]) + 0.45 * pulse(p, at + 0.004, 0.006, D6_AMPS[i]);
        }
        return s;
      };
  }
}

export function engineWaveCoefficients(kind: EngineWaveKind, harmonics = 160): WaveCoefficients {
  return fourierSeries(engineShape(kind), harmonics, 2048);
}

/** Band-limited rectangular pulse with the given duty cycle (25% = bright "chip" arps). */
export function pulseCoefficients(duty: number, harmonics = 48): WaveCoefficients {
  const d = Math.min(0.95, Math.max(0.05, duty));
  return fourierSeries((p) => (p < d ? 1 : 0), harmonics, 1024);
}
