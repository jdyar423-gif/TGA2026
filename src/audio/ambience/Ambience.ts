// Ambience root: drives every bed from the frame (crowd, night market, temple, cicadas, rain, wind, city).

import type { AudioEnv } from '../env';
import type { AudioFrame } from '../types';
import { clamp01, finite } from '../util/math';
import { CityBed } from './CityBed';
import { CicadaLayer, RainLayer, WindLayer } from './nature';
import { CrowdLayer, MarketLayer } from './people';
import { TempleLayer } from './TempleLayer';

const NO_AMBIENCE: AudioFrame['ambience'] = { traffic: 0, crowd: 0, market: 0, temple: 0, cicadas: 0 };
const NO_WEATHER: AudioFrame['weather'] = { rain: 0, wind: 0 };

export class Ambience {
  readonly crowd: CrowdLayer;
  readonly market: MarketLayer;
  readonly temple: TempleLayer;
  readonly cicadas: CicadaLayer;
  readonly rain: RainLayer;
  readonly wind: WindLayer;
  readonly city: CityBed;

  constructor(env: AudioEnv) {
    this.crowd = new CrowdLayer(env);
    this.market = new MarketLayer(env);
    this.temple = new TempleLayer(env);
    this.cicadas = new CicadaLayer(env);
    this.rain = new RainLayer(env);
    this.wind = new WindLayer(env);
    this.city = new CityBed(env);
  }

  update(frame: AudioFrame, interior: boolean, now: number, dt: number): void {
    const a = frame.ambience ?? NO_AMBIENCE;
    const w = frame.weather ?? NO_WEATHER;
    this.crowd.tick(a.crowd, now, dt);
    this.market.tick(a.market, now, dt);
    this.temple.setHours(finite(frame.clock?.hours, 12));
    this.temple.tick(a.temple, now, dt);
    this.cicadas.tick(a.cicadas, now, dt);
    this.rain.setContext(frame.player.underArcade === true, interior);
    this.rain.tick(w.rain, now, dt);
    this.wind.tick(w.wind, now, dt);
    this.city.setTraffic(clamp01(finite(a.traffic, 0)));
    this.city.tick(1, now, dt);
  }

  levels(): Record<string, number> {
    const r = (v: number) => Math.round(v * 1000) / 1000;
    return {
      crowd: r(this.crowd.level),
      market: r(this.market.level),
      temple: r(this.temple.level),
      cicadas: r(this.cicadas.level),
      rain: r(this.rain.level),
      wind: r(this.wind.level),
      city: r(this.city.level),
    };
  }

  dispose(now: number): void {
    for (const l of [this.crowd, this.market, this.temple, this.cicadas, this.rain, this.wind, this.city]) l.dispose(now);
  }
}
