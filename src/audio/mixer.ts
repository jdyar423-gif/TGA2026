// Pure mixer math (Node-testable): volume curves, bus gains, music ducking envelope and the
// vehicle-dependent cabin / radio colouration tables. MixerGraph.ts applies these to WebAudio nodes.

import type { AudioVolumes, VehicleSoundKind } from './types';
import { clamp, clamp01 } from './util/math';

export const VOLUME_KEYS = ['master', 'music', 'sfx', 'ambience', 'voice'] as const;

export const DEFAULT_VOLUMES: Readonly<AudioVolumes> = { master: 0.85, music: 0.7, sfx: 0.9, ambience: 0.8, voice: 0.9 };

/** Perceptual slider → linear gain (square law: 0.5 ≈ -12 dB). Non-finite or ≤ 0 is silence. */
export function volumeToGain(v: number): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  const c = v >= 1 ? 1 : v;
  return c * c;
}

/** Merges a partial update; out-of-range values are clamped, non-numbers/NaN keep the previous value. */
export function mergeVolumes(prev: Readonly<AudioVolumes>, patch: Partial<AudioVolumes>): AudioVolumes {
  const out: AudioVolumes = { ...prev };
  for (const k of VOLUME_KEYS) {
    const v = patch[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = clamp01(v);
  }
  return out;
}

export interface BusGains {
  master: number;
  music: number;
  sfx: number;      // world sound effects (paused with the game)
  ui: number;       // interface / feedback sounds (sfx volume, never paused)
  ambience: number;
  voice: number;
}

export function computeBusGains(v: Readonly<AudioVolumes>, paused: boolean): BusGains {
  const p = paused ? 0 : 1;
  return {
    master: volumeToGain(v.master),
    music: volumeToGain(v.music),
    sfx: volumeToGain(v.sfx) * p,
    ui: volumeToGain(v.sfx),
    ambience: volumeToGain(v.ambience) * p,
    voice: volumeToGain(v.voice) * p,
  };
}

/**
 * Music ducking under mission stingers. Mirrors exactly what MixerGraph schedules with setTargetAtTime:
 * exponential approach to `depth` (attack), hold, then exponential recovery to 1 (release).
 * `attack` / `release` are ~95% settling times.
 */
export class Ducker {
  private start = Number.NEGATIVE_INFINITY;
  private holdEnd = Number.NEGATIVE_INFINITY;
  private depth = 1;
  private g0 = 1;

  constructor(readonly attack = 0.06, readonly release = 1.1) {}

  get tauAttack(): number {
    return this.attack / 3;
  }

  get tauRelease(): number {
    return this.release / 3;
  }

  get holdUntil(): number {
    return this.holdEnd;
  }

  get target(): number {
    return this.depth;
  }

  duck(now: number, hold: number, depth: number): void {
    const d = clamp(depth, 0, 1);
    const cur = this.gainAt(now);
    if (now <= this.holdEnd) {
      this.holdEnd = Math.max(this.holdEnd, now + Math.max(0, hold));
      if (d < this.depth) {
        this.g0 = cur;
        this.start = now;
        this.depth = d;
      }
      return;
    }
    this.g0 = cur;
    this.start = now;
    this.holdEnd = now + Math.max(0, hold);
    this.depth = d;
  }

  gainAt(t: number): number {
    if (this.start === Number.NEGATIVE_INFINITY || !Number.isFinite(t)) return 1;
    if (t < this.start) return this.g0;
    const ta = this.tauAttack;
    if (t <= this.holdEnd) return this.depth + (this.g0 - this.depth) * Math.exp(-(t - this.start) / ta);
    const gH = this.depth + (this.g0 - this.depth) * Math.exp(-(this.holdEnd - this.start) / ta);
    return 1 + (gH - 1) * Math.exp(-(t - this.holdEnd) / this.tauRelease);
  }
}

export interface CabinSetting {
  interior: boolean;
  cutoff: number;   // lowpass applied to exterior world sounds
  gain: number;
}

/** Inside a closed vehicle the outside world is muffled; on foot or on a scooter it is open. */
export function cabinFor(mode: 'foot' | 'vehicle', kind: VehicleSoundKind | null): CabinSetting {
  if (mode !== 'vehicle' || kind === null || kind === 'scooter') return { interior: false, cutoff: 20000, gain: 1 };
  if (kind === 'bus' || kind === 'garbageTruck') return { interior: true, cutoff: 2600, gain: 0.7 };
  return { interior: true, cutoff: 1500, gain: 0.58 };
}

export interface RadioTone {
  hp: number;      // highpass Hz
  lp: number;      // lowpass Hz
  drive: number;   // pre-gain into the speaker saturation
  level: number;
  buffet: number;  // 0..1 wind buffeting depth at speed (scooter: phone/handlebar speaker in the wind)
}

export function radioToneFor(kind: VehicleSoundKind | null): RadioTone {
  switch (kind) {
    case 'scooter':
      return { hp: 280, lp: 2600, drive: 1.6, level: 0.85, buffet: 0.35 };
    case 'bus':
    case 'garbageTruck':
      return { hp: 130, lp: 6000, drive: 1.1, level: 0.8, buffet: 0 };
    case 'car':
    case 'taxi':
    case 'police':
      return { hp: 45, lp: 14000, drive: 1, level: 1, buffet: 0 };
    default:
      return { hp: 45, lp: 14000, drive: 1, level: 0, buffet: 0 };
  }
}

/** The radio is heard only inside a vehicle (and when a station is tuned). */
export function radioAudible(mode: 'foot' | 'vehicle', station: number | null, paused = false): boolean {
  return mode === 'vehicle' && station !== null && !paused;
}
