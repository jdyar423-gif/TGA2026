import { describe, expect, it } from 'vitest';
import {
  cabinFor, computeBusGains, DEFAULT_VOLUMES, Ducker, mergeVolumes, radioAudible, radioToneFor, volumeToGain,
} from '../../src/audio/mixer';

describe('mixer math', () => {
  it('maps sliders to gain with a perceptual square law', () => {
    expect(volumeToGain(0)).toBe(0);
    expect(volumeToGain(1)).toBe(1);
    expect(volumeToGain(0.5)).toBeCloseTo(0.25, 9);
    expect(volumeToGain(2)).toBe(1);
    expect(volumeToGain(-1)).toBe(0);
    expect(volumeToGain(Number.NaN)).toBe(0);
    let prev = -1;
    for (let v = 0; v <= 1.0001; v += 0.05) {
      const g = volumeToGain(v);
      expect(g).toBeGreaterThanOrEqual(prev);
      prev = g;
    }
  });

  it('merges partial volume updates, clamping and ignoring junk', () => {
    const v = mergeVolumes(DEFAULT_VOLUMES, { music: 2, sfx: Number.NaN, voice: -3 });
    expect(v.music).toBe(1);
    expect(v.sfx).toBe(DEFAULT_VOLUMES.sfx);
    expect(v.voice).toBe(0);
    expect(v.master).toBe(DEFAULT_VOLUMES.master);
    expect(mergeVolumes(v, {})).toEqual(v);
  });

  it('pauses world buses but not UI', () => {
    const vols = { master: 1, music: 0.5, sfx: 0.8, ambience: 0.6, voice: 1 };
    const live = computeBusGains(vols, false);
    expect(live.sfx).toBeCloseTo(0.64, 9);
    expect(live.ui).toBeCloseTo(0.64, 9);
    expect(live.music).toBeCloseTo(0.25, 9);
    const paused = computeBusGains(vols, true);
    expect(paused.sfx).toBe(0);
    expect(paused.ambience).toBe(0);
    expect(paused.voice).toBe(0);
    expect(paused.ui).toBeCloseTo(0.64, 9);
    expect(paused.master).toBe(1);
  });

  it('ducks music under stingers and recovers', () => {
    const d = new Ducker(0.06, 1.1);
    expect(d.gainAt(0)).toBe(1);
    d.duck(10, 2, 0.2);
    expect(d.gainAt(9)).toBe(1);
    expect(d.gainAt(10)).toBeCloseTo(1, 6);
    expect(d.gainAt(10.06)).toBeLessThan(0.3);
    expect(d.gainAt(11.9)).toBeCloseTo(0.2, 3);
    expect(d.gainAt(12 + 1.1)).toBeGreaterThan(0.9);
    expect(d.gainAt(12 + 5)).toBeCloseTo(1, 3);
    let prev = 0;
    for (let t = 12; t < 15; t += 0.1) {
      const g = d.gainAt(t);
      expect(g).toBeGreaterThanOrEqual(prev - 1e-12);
      prev = g;
    }
  });

  it('extends and deepens an active duck', () => {
    const d = new Ducker(0.06, 1.1);
    d.duck(0, 1, 0.4);
    d.duck(0.5, 2, 0.2);
    expect(d.holdUntil).toBeCloseTo(2.5, 9);
    expect(d.gainAt(2.4)).toBeCloseTo(0.2, 3);
    d.duck(1, 0.1, 0.9);
    expect(d.holdUntil).toBeCloseTo(2.5, 9);
    expect(d.target).toBe(0.2);
  });

  it('muffles the world inside closed vehicles only', () => {
    expect(cabinFor('foot', null).interior).toBe(false);
    expect(cabinFor('vehicle', 'scooter').interior).toBe(false);
    const car = cabinFor('vehicle', 'car');
    expect(car.interior).toBe(true);
    expect(car.cutoff).toBeLessThan(3000);
    expect(cabinFor('vehicle', 'bus').cutoff).toBeGreaterThan(car.cutoff);
  });

  it('colours the radio per vehicle and only plays it in a vehicle', () => {
    const scooter = radioToneFor('scooter');
    const car = radioToneFor('car');
    expect(scooter.lp).toBeLessThan(car.lp);
    expect(scooter.hp).toBeGreaterThan(car.hp);
    expect(scooter.buffet).toBeGreaterThan(0);
    expect(car.buffet).toBe(0);
    expect(radioAudible('foot', 0)).toBe(false);
    expect(radioAudible('vehicle', null)).toBe(false);
    expect(radioAudible('vehicle', 1)).toBe(true);
    expect(radioAudible('vehicle', 1, true)).toBe(false);
  });
});
