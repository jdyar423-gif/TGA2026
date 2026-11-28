import { describe, expect, it } from 'vitest';
import { SIREN_HIGH, SIREN_LOW, SIREN_PATTERN, SIREN_PERIOD, sirenFreqAt } from '../../src/audio/synth/siren';
import {
  BurbleModel, CAR_GEARBOX, CvtModel, ENGINE_SPECS, engineCycleHz, rpm01ToRpm, StopDetector, VirtualGearbox,
} from '../../src/audio/synth/vehicleModel';
import { VoiceAllocator } from '../../src/audio/synth/voiceAlloc';
import { distanceCutoff, dopplerRatio, headingForward, inverseDistanceGain } from '../../src/audio/util/math';

const DT = 1 / 60;

describe('engine models', () => {
  it('has a spec for every vehicle kind', () => {
    for (const kind of ['scooter', 'car', 'taxi', 'bus', 'police', 'garbageTruck'] as const) {
      const s = ENGINE_SPECS[kind];
      expect(s.idleRpm).toBeLessThan(s.maxRpm);
      expect(s.aiGain).toBeGreaterThan(0);
    }
    expect(ENGINE_SPECS.scooter.wave).toBe('single');
    expect(ENGINE_SPECS.bus.wave).toBe('diesel6');
  });

  it('scooter idles at ~1100 rpm = ~9 Hz firing pulses (4-stroke single)', () => {
    const s = ENGINE_SPECS.scooter;
    expect(s.idleRpm).toBe(1100);
    expect(engineCycleHz(s.idleRpm)).toBeCloseTo(9.17, 2);
    expect(rpm01ToRpm(0, s.idleRpm, s.maxRpm)).toBe(1100);
    expect(rpm01ToRpm(1, s.idleRpm, s.maxRpm)).toBe(s.maxRpm);
  });

  it('virtual gearbox implies upshifts with audible rpm drops under acceleration', () => {
    const gb = new VirtualGearbox(CAR_GEARBOX);
    let speed = 0;
    let prevGear = 0;
    let drops = 0;
    let prevRpm = gb.rpm;
    for (let i = 0; i < 60 * 20; i++) {
      speed = Math.min(40, speed + 2.6 * DT);
      const rpm = gb.update(speed, 1, DT);
      expect(rpm).toBeLessThanOrEqual(CAR_GEARBOX.maxRpm + 1e-6);
      expect(gb.gear).toBeGreaterThanOrEqual(prevGear);
      if (gb.gear > prevGear) prevGear = gb.gear;
      if (rpm < prevRpm - 40) drops++;
      prevRpm = rpm;
    }
    expect(gb.gear).toBeGreaterThanOrEqual(3);
    expect(gb.shifts).toBeGreaterThanOrEqual(3);
    expect(drops).toBeGreaterThan(0);
  });

  it('virtual gearbox idles when stopped and stays deterministic', () => {
    const a = new VirtualGearbox(CAR_GEARBOX);
    const b = new VirtualGearbox(CAR_GEARBOX);
    for (let i = 0; i < 120; i++) {
      a.update(0, 0, DT);
      b.update(0, 0, DT);
    }
    expect(a.rpm).toBeCloseTo(CAR_GEARBOX.idleRpm, 0);
    expect(a.gear).toBe(0);
    expect(b.rpm).toBe(a.rpm);
    a.reset(25);
    expect(a.gear).toBeGreaterThan(1);
  });

  it('scooter CVT rises fast then plateaus while speed builds, and falls off-throttle', () => {
    const cvt = new CvtModel(1100, 8600);
    let speed = 0;
    for (let i = 0; i < 60; i++) cvt.update(speed, 1, DT);
    expect(cvt.rpm).toBeGreaterThan(5000);
    const plateau: number[] = [];
    for (let i = 0; i < 60 * 8; i++) {
      speed = Math.min(26, speed + 3 * DT);
      plateau.push(cvt.update(speed, 1, DT));
    }
    const tail = plateau.slice(60);
    expect(Math.max(...tail) - Math.min(...tail)).toBeLessThan(1400);
    for (let i = 0; i < 120; i++) cvt.update(speed, 0, DT);
    expect(cvt.rpm).toBeLessThan(4000);
    for (let i = 0; i < 240; i++) cvt.update(0, 0, DT);
    expect(cvt.rpm).toBeLessThan(1300);
  });

  it('burbles on a throttle snap at high rpm, not under steady throttle', () => {
    const b = new BurbleModel();
    for (let i = 0; i < 120; i++) b.update(1, 0.8, 15, DT);
    expect(b.intensity).toBeLessThan(0.05);
    let peak = 0;
    for (let i = 0; i < 30; i++) peak = Math.max(peak, b.update(0, 0.8, 15, DT));
    expect(peak).toBeGreaterThan(0.4);
    for (let i = 0; i < 180; i++) b.update(0, 0.2, 2, DT);
    expect(b.intensity).toBeLessThan(0.15);
  });

  it('detects each stop once (bus air brakes)', () => {
    const d = new StopDetector();
    const speeds = [0, 0, 5, 8, 3, 0.2, 0.1, 0, 0.3, 4, 0.1];
    const fired = speeds.map((s) => d.update(s));
    expect(fired.filter(Boolean).length).toBe(2);
  });
});

describe('original siren pattern', () => {
  it('alternates two tones a fifth apart, then whoops', () => {
    expect(SIREN_HIGH / SIREN_LOW).toBeCloseTo(1.5, 6);
    expect(SIREN_PERIOD).toBeGreaterThan(2);
    const holds = SIREN_PATTERN.filter((s) => !s.glide).map((s) => s.from);
    expect(new Set(holds)).toEqual(new Set([SIREN_LOW, SIREN_HIGH]));
    for (let i = 1; i < holds.length; i++) expect(holds[i]).not.toBe(holds[i - 1]);
    let maxF = 0;
    for (let t = 0; t < SIREN_PERIOD; t += 0.01) {
      const f = sirenFreqAt(t);
      expect(f).toBeGreaterThanOrEqual(SIREN_LOW - 1e-6);
      expect(f).toBeLessThanOrEqual(1400);
      maxF = Math.max(maxF, f);
    }
    expect(maxF).toBeGreaterThan(SIREN_HIGH * 1.2);
    expect(sirenFreqAt(SIREN_PERIOD + 0.1)).toBeCloseTo(sirenFreqAt(0.1), 9);
    expect(sirenFreqAt(-0.1)).toBeCloseTo(sirenFreqAt(SIREN_PERIOD - 0.1), 9);
  });
});

describe('voice allocation', () => {
  const cands = (ids: number[], step = 5) => ids.map((id, i) => ({ id, d: 3 + i * step }));

  it('voices the nearest sources and keeps them stable', () => {
    const a = new VoiceAllocator(4);
    const r1 = [...a.assign(cands([1, 2, 3, 4, 5, 6]), 100)];
    expect(r1.filter((x) => x >= 0).sort()).toEqual([0, 1, 2, 3]);
    const ids1 = [...a.ids];
    // same set in a different order: no voice changes owner
    a.assign([{ id: 3, d: 2 }, { id: 1, d: 4 }, { id: 4, d: 5 }, { id: 2, d: 6 }], 100);
    expect([...a.ids]).toEqual(ids1);
  });

  it('never assigns a source twice and respects max distance', () => {
    const a = new VoiceAllocator(6);
    const res = a.assign(cands([1, 2, 3, 4, 5, 6, 7, 8], 30), 100);
    const used = res.filter((x) => x >= 0);
    expect(new Set(used).size).toBe(used.length);
    expect(used.length).toBe(4); // 3, 33, 63, 93 m; 123 m is too far
  });

  it('does not thrash when two sources swap ranks at almost the same distance', () => {
    const a = new VoiceAllocator(2, 1, 4);
    a.assign(cands([1, 2, 3]), 100);
    const owner2 = a.ids.indexOf(2);
    // newcomer 9 is only 1 m nearer than voiced id 2 (now rank 3, inside the keep slack): no steal
    for (let i = 0; i < 5; i++) {
      a.assign([{ id: 1, d: 3 }, { id: 9, d: 4 }, { id: 2, d: 5 }], 100);
      a.assign([{ id: 1, d: 3 }, { id: 2, d: 4 }, { id: 9, d: 5 }], 100);
    }
    expect(a.ids[owner2]).toBe(2);
    expect(a.ids).not.toContain(9);
  });

  it('steals from a clearly farther source and frees voices that leave the keep window', () => {
    const a = new VoiceAllocator(2, 1, 4);
    a.assign(cands([1, 2]), 100);
    a.assign([{ id: 1, d: 3 }, { id: 9, d: 4 }, { id: 2, d: 20 }], 100);
    expect(a.ids).toContain(9);
    expect(a.ids).not.toContain(2);
    const b = new VoiceAllocator(2, 1, 4);
    b.assign(cands([1, 2]), 100);
    b.assign([{ id: 1, d: 3 }, { id: 9, d: 4 }, { id: 8, d: 5 }, { id: 2, d: 6 }], 100);
    expect(b.ids).toContain(9);
    expect(b.ids).not.toContain(2);
  });
});

describe('spatial helpers', () => {
  it('doppler raises approaching and lowers receding sources, clamped', () => {
    expect(dopplerRatio(-20)).toBeGreaterThan(1);
    expect(dopplerRatio(20)).toBeLessThan(1);
    expect(dopplerRatio(0)).toBe(1);
    expect(dopplerRatio(-1000)).toBeLessThanOrEqual(1.08);
    expect(dopplerRatio(Number.MAX_VALUE)).toBeGreaterThanOrEqual(0.92);
  });

  it('distance filtering and attenuation fall off monotonically', () => {
    let prev = Infinity;
    for (let d = 0; d < 400; d += 10) {
      const c = distanceCutoff(d);
      expect(c).toBeLessThanOrEqual(prev);
      prev = c;
    }
    expect(inverseDistanceGain(2, 4, 1)).toBe(1);
    expect(inverseDistanceGain(20, 4, 1)).toBeCloseTo(0.2, 9);
  });

  it('uses the game heading convention forward = (sin h, 0, cos h)', () => {
    const [x, , z] = headingForward(Math.PI / 2);
    expect(x).toBeCloseTo(1, 9);
    expect(z).toBeCloseTo(0, 9);
    expect(headingForward(0)[2]).toBe(1);
  });
});
