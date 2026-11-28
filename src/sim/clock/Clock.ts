// Game clock and weather. 1 real second = 1 game minute by default (timeScale 60).
import type { Rng } from '../../core/rng';
import { clamp, DT } from '../../core/math';

export type WeatherKind = 'clear' | 'cloudy' | 'rain' | 'storm' | 'afterRain';

export interface ClockState { hours: number; day: number; timeScale: number }
export interface WeatherState { kind: WeatherKind; rain: number; wetness: number; wind: number; cloud: number; lightning: number; nextChange: number }
export const WEATHER_KINDS: readonly WeatherKind[] = ['clear', 'cloudy', 'rain', 'storm', 'afterRain'];

/** Persistent clock + weather (save games): everything needed to continue the day and the weather exactly,
 *  including the weather RNG. Plain doubles survive JSON unchanged, so nothing here is rounded. */
export interface ClockSave {
  hours: number; day: number; timeScale: number;
  weather: WeatherKind; rain: number; wetness: number; wind: number; cloud: number; lightning: number; nextChange: number;
  locked: boolean; thunderT: number; rng: number[];
}

export class Clock {
  state: ClockState;
  weather: WeatherState;
  /** When true the weather never changes by itself (debug/bookmarks). */
  weatherLocked = false;
  private thunderTimer = 0;

  constructor(hours: number, weather: WeatherKind, private rng: Rng) {
    this.state = { hours, day: 0, timeScale: 60 };
    this.weather = { kind: weather, rain: 0, wetness: 0, wind: 0.1, cloud: 0.3, lightning: 0, nextChange: 0 };
    this.setWeather(weather);
  }

  setTime(h: number): void { this.state.hours = ((h % 24) + 24) % 24; }

  setWeather(kind: WeatherKind, intensity = 1): void {
    const w = this.weather;
    w.kind = kind;
    const i = clamp(intensity, 0, 1);
    if (kind === 'clear') { w.rain = 0; w.cloud = 0.2; w.wetness = Math.min(w.wetness, 0.1); }
    if (kind === 'cloudy') { w.rain = 0; w.cloud = 0.75; }
    if (kind === 'rain') { w.rain = 0.55 * i + 0.1; w.cloud = 0.9; w.wetness = Math.max(w.wetness, 0.8); }
    if (kind === 'storm') { w.rain = 1 * i; w.cloud = 1; w.wetness = 1; w.wind = 0.7; }
    if (kind === 'afterRain') { w.rain = 0; w.cloud = 0.7; w.wetness = 0.85 * i + 0.1; }
    w.nextChange = 20 + this.rng.range(30, 90); // game minutes
  }

  get isNight(): boolean { const h = this.state.hours; return h < 6 || h >= 18.5; }
  /** 0 = full day, 1 = full night (smooth around dusk/dawn). */
  get night(): number {
    const h = this.state.hours;
    if (h >= 7 && h <= 17) return 0;
    if (h >= 19.2 || h <= 4.8) return 1;
    if (h > 17) return clamp((h - 17) / 2.2, 0, 1);
    return clamp((7 - h) / 2.2, 0, 1);
  }

  /** Advance one sim tick. Emits 'thunder' via callback. */
  tick(onThunder?: () => void): void {
    const gameMinutes = (this.state.timeScale * DT) / 60;
    let h = this.state.hours + gameMinutes / 60;
    if (h >= 24) { h -= 24; this.state.day++; }
    this.state.hours = h;
    const w = this.weather;
    // wetness follows rain; dries ~ 0.3 per 20 game minutes after rain stops
    if (w.rain > 0.05) w.wetness = Math.min(1, w.wetness + gameMinutes * 0.05 * (0.5 + w.rain));
    else w.wetness = Math.max(0, w.wetness - gameMinutes * 0.035);
    if (w.kind === 'afterRain' && w.wetness < 0.2) w.kind = 'cloudy';
    if (!this.weatherLocked) {
      w.nextChange -= gameMinutes;
      if (w.nextChange <= 0) this.rollWeather();
    }
    if (w.kind === 'storm') {
      this.thunderTimer -= DT;
      if (this.thunderTimer <= 0) { w.lightning = 1; this.thunderTimer = this.rng.range(6, 18); onThunder?.(); }
    }
    w.lightning = Math.max(0, w.lightning - DT * 3);
  }

  serialize(): ClockSave {
    const s = this.state, w = this.weather;
    return {
      hours: s.hours, day: s.day, timeScale: s.timeScale,
      weather: w.kind, rain: w.rain, wetness: w.wetness, wind: w.wind, cloud: w.cloud, lightning: w.lightning, nextChange: w.nextChange,
      locked: this.weatherLocked, thunderT: this.thunderTimer, rng: this.rng.state(),
    };
  }

  /** Restore in place (state/weather objects keep their identity for readers holding them). */
  load(c: ClockSave): void {
    Object.assign(this.state, { hours: c.hours, day: c.day, timeScale: c.timeScale });
    Object.assign(this.weather, { kind: c.weather, rain: c.rain, wetness: c.wetness, wind: c.wind, cloud: c.cloud, lightning: c.lightning, nextChange: c.nextChange });
    this.weatherLocked = c.locked;
    this.thunderTimer = c.thunderT;
    this.rng.setState(c.rng);
  }

  private rollWeather(): void {
    const h = this.state.hours, w = this.weather;
    const afternoon = h >= 13.5 && h <= 17.5;
    const r = this.rng.next();
    let next: WeatherKind;
    if (w.kind === 'storm' || w.kind === 'rain') next = r < 0.6 ? 'afterRain' : r < 0.8 ? 'rain' : 'cloudy';
    else if (afternoon) next = r < 0.35 ? 'storm' : r < 0.5 ? 'rain' : r < 0.75 ? 'cloudy' : 'clear';
    else next = r < 0.12 ? 'rain' : r < 0.45 ? 'cloudy' : 'clear';
    this.setWeather(next, this.rng.range(0.6, 1));
  }
}
