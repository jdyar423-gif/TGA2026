// Clock and weather (M1-CLK-001/004/006/007/008). Pure sim, fixed seeds.
import { describe, it, expect } from 'vitest';
import { Clock } from '../../src/sim/clock/Clock';
import { Rng } from '../../src/core/rng';
import { wetGrip } from '../../src/sim/vehicles/tuning';
import { PedSystem } from '../../src/sim/peds/PedSystem';
import { DT } from '../../src/core/math';

describe('clock', () => {
  it('M1-CLK-001: default timeScale 60 — one game day is 24 real minutes', () => {
    const c = new Clock(6, 'clear', new Rng(1));
    expect(c.state.timeScale).toBe(60);
    const ticksPerDay = 24 * 60 * 60 / DT / 60; // real seconds per day / DT
    for (let i = 0; i < 60 * 60; i++) c.tick(); // one real minute
    const gameMinutes = (c.state.hours - 6) * 60;
    console.log(`[clk001] 1 real minute = ${gameMinutes.toFixed(2)} game minutes; game day = ${(ticksPerDay * DT / 60).toFixed(1)} real minutes`);
    expect(Math.abs(gameMinutes - 60)).toBeLessThan(0.01);
  });
});

describe('weather', () => {
  it('M1-CLK-004: weather moves between clear/cloudy/rain/storm, with afternoon thunderstorms more likely', () => {
    const c = new Clock(0, 'clear', new Rng(7));
    const kinds = new Set<string>(); const stormByHour = new Array(24).fill(0);
    let prev = c.weather.kind;
    for (let i = 0; i < 60 * 60 * 24 * 20; i++) { // 20 game days
      c.tick();
      const k = c.weather.kind; kinds.add(k);
      if (k === 'storm' && prev !== 'storm') stormByHour[Math.floor(c.state.hours)]++;
      prev = k;
    }
    const afternoon = stormByHour.slice(14, 17).reduce((a, b) => a + b, 0) / 3;
    const other = (stormByHour.reduce((a, b) => a + b, 0) - stormByHour.slice(14, 17).reduce((a, b) => a + b, 0)) / 21;
    console.log(`[clk004] kinds=${[...kinds].sort().join(',')} storms/hour 14–17h=${afternoon.toFixed(2)} other=${other.toFixed(2)}`);
    for (const k of ['clear', 'cloudy', 'rain', 'storm']) expect(kinds.has(k)).toBe(true);
    expect(afternoon).toBeGreaterThan(other * 2);
  });

  it('M1-CLK-006: heavy rain cuts grip below 0.8 and thins the crowds', () => {
    const grip = wetGrip(1);
    const dry = PedSystem.zoneDensity('pedestrian', 20, 0), wet = PedSystem.zoneDensity('pedestrian', 20, 0.8);
    console.log(`[clk006] wetGrip(1)=${grip.toFixed(2)} pedestrian density 20:00 dry=${dry.toFixed(2)} rain0.8=${wet.toFixed(2)} (police tactics: see [wnt012])`);
    expect(grip).toBeLessThan(0.8);
    expect(wet).toBeLessThan(dry * 0.7);
  });

  it('M1-CLK-007: storms flash lightning and emit thunder', () => {
    const c = new Clock(15, 'storm', new Rng(3)); c.weatherLocked = true;
    let thunder = 0, maxFlash = 0;
    for (let i = 0; i < 60 * 120; i++) { c.tick(() => thunder++); maxFlash = Math.max(maxFlash, c.weather.lightning); }
    console.log(`[clk007] 2 real minutes of storm: thunder events=${thunder} max lightning=${maxFlash.toFixed(2)}`);
    expect(thunder).toBeGreaterThan(3);
    expect(maxFlash).toBeGreaterThan(0.9);
  });

  it('M1-CLK-008: after the rain stops the road dries below 0.3 within 20 game minutes', () => {
    const c = new Clock(16, 'storm', new Rng(5)); c.weatherLocked = true;
    for (let i = 0; i < 600; i++) c.tick();
    c.setWeather('clear');
    c.weather.wetness = 1;
    let minutes = 0;
    while (c.weather.wetness >= 0.3 && minutes < 120) { c.tick(); minutes = (c.state.hours - 16) * 60 - 10; }
    console.log(`[clk008] wetness 1.0 → <0.3 after ${minutes.toFixed(1)} game minutes`);
    expect(minutes).toBeLessThan(20);
  });
});
