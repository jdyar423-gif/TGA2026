import { describe, expect, it } from 'vitest';
import { hardClipCurve, safetyCurve, softClipCurve, speakerCurve } from '../../src/audio/dsp/curves';
import { generateImpulse } from '../../src/audio/dsp/impulse';
import { brownNoise, peakAbs, pinkNoise, rms, seamlessLoop, whiteNoise } from '../../src/audio/dsp/noise';
import {
  renderCrashDebris, renderFirecrackers, renderRainDrops, renderSizzle, renderThunder, renderTinRain, renderVinyl,
} from '../../src/audio/dsp/textures';
import { engineShape, engineWaveCoefficients, fourierSeries, pulseCoefficients } from '../../src/audio/dsp/waves';
import { VOWEL_FORMANTS, TONE_CONTOURS } from '../../src/audio/dsp/formants';
import { hash32, Random } from '../../src/audio/util/rng';

const SR = 16000; // small sample rate keeps these tests fast

function allFinite(a: ArrayLike<number>): boolean {
  for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false;
  return true;
}

describe('seeded RNG and hashing', () => {
  it('is deterministic and uniform-ish', () => {
    const a = new Random(42);
    const b = new Random(42);
    const xs = Array.from({ length: 2000 }, () => a.next());
    expect(Array.from({ length: 2000 }, () => b.next())).toEqual(xs);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThan(1);
    const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
    expect(mean).toBeGreaterThan(0.45);
    expect(mean).toBeLessThan(0.55);
    expect(new Random(43).next()).not.toBe(new Random(42).next());
  });

  it('hashes argument lists stably', () => {
    expect(hash32(1, 2, 3)).toBe(hash32(1, 2, 3));
    expect(hash32(1, 2, 3)).not.toBe(hash32(3, 2, 1));
    expect(hash32(5)).toBeGreaterThanOrEqual(0);
    const r = new Random(1);
    for (let i = 0; i < 200; i++) {
      const v = r.int(2, 5);
      expect(v).toBeGreaterThanOrEqual(2);
      expect(v).toBeLessThanOrEqual(5);
    }
  });
});

describe('noise generators', () => {
  for (const [name, gen] of [['white', whiteNoise], ['pink', pinkNoise], ['brown', brownNoise]] as const) {
    it(`${name} noise is bounded, centred and seeded`, () => {
      const a = gen(SR, 7);
      expect(a.length).toBe(SR);
      expect(allFinite(a)).toBe(true);
      expect(peakAbs(a)).toBeLessThanOrEqual(1);
      expect(rms(a)).toBeGreaterThan(0.05);
      const mean = a.reduce((s, x) => s + x, 0) / a.length;
      expect(Math.abs(mean)).toBeLessThan(0.05);
      expect(gen(SR, 7)).toEqual(a);
    });
  }

  it('makes a seamless loop (the sample after the end continues the waveform)', () => {
    const a = brownNoise(4000, 3);
    const fade = 400;
    const l = seamlessLoop(a, fade);
    expect(l.length).toBe(4000 - fade);
    expect(l[0]).toBeCloseTo(a[4000 - fade], 6);
    expect(l[l.length - 1]).toBe(a[4000 - fade - 1]);
  });
});

describe('waveshaper curves', () => {
  for (const [name, c] of [['soft', softClipCurve(1025, 2)], ['speaker', speakerCurve(1025)], ['hard', hardClipCurve(1025)], ['safety', safetyCurve(1025)]] as const) {
    it(`${name} curve is monotonic, bounded and passes near zero at the centre`, () => {
      expect(allFinite(c)).toBe(true);
      for (let i = 1; i < c.length; i++) expect(c[i]).toBeGreaterThanOrEqual(c[i - 1] - 1e-7);
      expect(peakAbs(c)).toBeLessThanOrEqual(1 + 1e-6);
      expect(Math.abs(c[512])).toBeLessThan(1e-6);
    });
  }

  it('safety curve is transparent below the knee', () => {
    const c = safetyCurve(2001, 0.8);
    expect(c[1000 + 500]).toBeCloseTo(0.5, 3);
    expect(c[2000]).toBeLessThan(1);
  });
});

describe('periodic engine waves', () => {
  it('Fourier series of a sine recovers its single partial', () => {
    const { real, imag } = fourierSeries((p) => Math.sin(2 * Math.PI * p), 8, 512);
    expect(imag[1]).toBeCloseTo(1, 4);
    for (let k = 2; k <= 8; k++) expect(Math.abs(imag[k]) + Math.abs(real[k])).toBeLessThan(1e-6);
  });

  it('inline-4 wave concentrates energy at the firing order (4th harmonic of the cycle)', () => {
    const { real, imag } = engineWaveCoefficients('inline4', 32);
    const mag = (k: number) => Math.hypot(real[k], imag[k]);
    expect(mag(4)).toBeGreaterThan(mag(1) * 2);
    expect(mag(4)).toBeGreaterThan(mag(3));
    expect(mag(1)).toBeGreaterThan(0); // uneven firing gives the 4-cyl "throb"
  });

  it('diesel wave fires six times per cycle and the single once', () => {
    const d = engineWaveCoefficients('diesel6', 24);
    const s = engineWaveCoefficients('single', 24);
    const mag = (c: typeof d, k: number) => Math.hypot(c.real[k], c.imag[k]);
    expect(mag(d, 6)).toBeGreaterThan(mag(d, 5));
    expect(mag(s, 1)).toBeGreaterThan(0.01);
    for (const kind of ['single', 'inline4', 'diesel6'] as const) {
      const c = engineWaveCoefficients(kind, 160);
      expect(c.real.length).toBe(161);
      expect(allFinite(c.real) && allFinite(c.imag)).toBe(true);
      expect(Number.isFinite(engineShape(kind)(0.37))).toBe(true);
    }
    expect(allFinite(pulseCoefficients(0.25).real)).toBe(true);
  });
});

describe('impulse response', () => {
  it('is a stereo, decaying street-canyon tail', () => {
    const [l, r] = generateImpulse({ sampleRate: SR, seconds: 1.2, rt60: 1, preDelay: 0.01, damping: 0.6, seed: 9 });
    expect(l.length).toBe(Math.floor(SR * 1.2));
    expect(r.length).toBe(l.length);
    expect(allFinite(l) && allFinite(r)).toBe(true);
    expect(peakAbs(l)).toBeLessThanOrEqual(0.9 + 1e-6);
    const n = l.length;
    expect(rms(l, Math.floor(n * 0.8), n)).toBeLessThan(rms(l, 0, Math.floor(n * 0.2)) * 0.1);
    expect(l).not.toEqual(r);
  });
});

describe('pre-rendered textures', () => {
  const cases: [string, () => Float32Array, number][] = [
    ['sizzle', () => renderSizzle(SR, 1, 1), SR],
    ['tin rain', () => renderTinRain(SR, 1, 2), SR],
    ['rain drops', () => renderRainDrops(SR, 1, 3), SR],
    ['vinyl', () => renderVinyl(SR, 1, 4), SR],
    ['firecrackers', () => renderFirecrackers(SR, 5, 0.5), -1],
    ['thunder near', () => renderThunder(SR, 6, true), -1],
    ['thunder far', () => renderThunder(SR, 7, false), -1],
    ['crash debris', () => renderCrashDebris(SR, 8), -1],
  ];
  for (const [name, make, len] of cases) {
    it(`${name} is finite, normalised and audible`, () => {
      const a = make();
      if (len > 0) expect(a.length).toBe(len);
      expect(allFinite(a)).toBe(true);
      expect(peakAbs(a)).toBeLessThanOrEqual(0.951);
      expect(peakAbs(a)).toBeGreaterThan(0.5);
      expect(rms(a)).toBeGreaterThan(0.005);
    });
  }

  it('firecracker strings get longer with intensity', () => {
    expect(renderFirecrackers(SR, 1, 1).length).toBeGreaterThan(renderFirecrackers(SR, 1, 0).length);
  });
});

describe('formant tables', () => {
  it('has ordered formants and five tone contours', () => {
    for (const f of Object.values(VOWEL_FORMANTS)) {
      expect(f[0]).toBeLessThan(f[1]);
      expect(f[1]).toBeLessThan(f[2]);
    }
    expect(TONE_CONTOURS.length).toBe(5);
  });
});
