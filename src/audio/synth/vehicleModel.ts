// Pure vehicle sound models (Node-testable): per-kind engine tuning, a virtual automatic gearbox that
// implies gear shifts for cars/buses, a scooter CVT model, decel-burble and bus air-brake detection.

import type { VehicleSoundKind } from '../types';
import type { EngineWaveKind } from '../dsp/waves';
import { approach, clamp01, lerp } from '../util/math';

export interface EngineSpec {
  wave: EngineWaveKind;
  idleRpm: number;
  maxRpm: number;
  // player voice -----------------------------------------------------------
  cutBase: number; cutRpm: number; cutLoad: number; q: number;  // muffler lowpass
  bodyFreq: number; bodyGainDb: number;                           // intake honk / body resonance (peaking)
  drive: number;                                                  // pre-gain into the soft clipper
  idleGain: number; loadGain: number; rpmGain: number;
  exhaustNoise: number; exhaustAm: number; exhaustBand: readonly [number, number];
  whine: number; whineBase: number; whineRange: number; whineBy: 'rpm' | 'rpm2' | 'speed';
  gearWhine: number; gearHzPerMs: number;
  road: number; wind: number; wet: number;
  burble: number;
  jitter: number;                                                 // idle irregularity
  starter: number;                                                // seconds of starter cranking
  // AI voice ---------------------------------------------------------------
  aiGain: number; aiCut: number; aiRef: number;
}

const CAR: EngineSpec = {
  wave: 'inline4', idleRpm: 780, maxRpm: 6400,
  cutBase: 220, cutRpm: 1500, cutLoad: 700, q: 1.1,
  bodyFreq: 110, bodyGainDb: 4, drive: 1.3,
  idleGain: 0.14, loadGain: 0.12, rpmGain: 0.06,
  exhaustNoise: 0.035, exhaustAm: 0.5, exhaustBand: [300, 1500],
  whine: 0, whineBase: 0, whineRange: 0, whineBy: 'rpm',
  gearWhine: 0.006, gearHzPerMs: 30,
  road: 0.07, wind: 0.05, wet: 0.06,
  burble: 0.3, jitter: 0.01, starter: 0.6,
  aiGain: 0.4, aiCut: 1200, aiRef: 5,
};

const BUS: EngineSpec = {
  wave: 'diesel6', idleRpm: 620, maxRpm: 2300,
  cutBase: 160, cutRpm: 700, cutLoad: 500, q: 1.4,
  bodyFreq: 75, bodyGainDb: 6, drive: 2.2,
  idleGain: 0.16, loadGain: 0.14, rpmGain: 0.05,
  exhaustNoise: 0.06, exhaustAm: 1, exhaustBand: [1400, 2600],
  whine: 0.01, whineBase: 1800, whineRange: 3200, whineBy: 'rpm2',
  gearWhine: 0.004, gearHzPerMs: 18,
  road: 0.08, wind: 0.04, wet: 0.06,
  burble: 0, jitter: 0.02, starter: 0.9,
  aiGain: 0.55, aiCut: 900, aiRef: 8,
};

export const ENGINE_SPECS: Readonly<Record<VehicleSoundKind, EngineSpec>> = {
  // 125cc 4-stroke single with CVT: putt-putt idle at ~1100 rpm (9 Hz firing), CVT whine.
  scooter: {
    wave: 'single', idleRpm: 1100, maxRpm: 8600,
    cutBase: 380, cutRpm: 2600, cutLoad: 900, q: 2.2,
    bodyFreq: 170, bodyGainDb: 7, drive: 1.8,
    idleGain: 0.28, loadGain: 0.16, rpmGain: 0.08,
    exhaustNoise: 0.1, exhaustAm: 0.8, exhaustBand: [500, 2600],
    whine: 0.028, whineBase: 260, whineRange: 1500, whineBy: 'rpm',
    gearWhine: 0.012, gearHzPerMs: 44,
    road: 0.05, wind: 0.28, wet: 0.08,
    burble: 1, jitter: 0.035, starter: 0.45,
    aiGain: 0.55, aiCut: 1800, aiRef: 4,
  },
  car: CAR,
  // Taipei taxis are mostly hybrids: quieter engine plus a faint inverter whine with speed.
  taxi: { ...CAR, idleGain: 0.11, loadGain: 0.1, whine: 0.006, whineBase: 2200, whineRange: 1600, whineBy: 'speed', aiGain: 0.34 },
  police: { ...CAR, idleRpm: 820, idleGain: 0.15, loadGain: 0.15, cutLoad: 900, aiGain: 0.45 },
  bus: BUS,
  garbageTruck: { ...BUS, idleRpm: 700, aiGain: 0.5 },
};

/** Oscillator frequency for an engine wave that spans one full 4-stroke cycle (2 revolutions). */
export function engineCycleHz(rpm: number): number {
  return Math.max(0, rpm) / 120;
}

export function rpm01ToRpm(rpm01: number, idle: number, max: number): number {
  return idle + clamp01(rpm01) * (max - idle);
}

export function rpmNorm(rpm: number, spec: Pick<EngineSpec, 'idleRpm' | 'maxRpm'>): number {
  return clamp01((rpm - spec.idleRpm) / (spec.maxRpm - spec.idleRpm));
}

export interface GearboxSpec {
  kmhPer1000: readonly number[];   // road speed per 1000 rpm in each gear
  idleRpm: number;
  maxRpm: number;
  upLow: number;                   // upshift rpm at light throttle
  upHigh: number;                  // upshift rpm at full throttle
  down: number;                    // downshift rpm at light throttle (rises with throttle: kickdown)
  shiftTime: number;               // seconds
  stallRpm: number;                // torque-converter stall speed at full throttle
}

export const CAR_GEARBOX: GearboxSpec = {
  kmhPer1000: [7.4, 13.2, 19.5, 26.5, 34], idleRpm: 780, maxRpm: 6400,
  upLow: 2300, upHigh: 5800, down: 1350, shiftTime: 0.28, stallRpm: 2200,
};

export const BUS_GEARBOX: GearboxSpec = {
  kmhPer1000: [4.2, 7.6, 12, 17, 23, 30], idleRpm: 620, maxRpm: 2300,
  upLow: 1400, upHigh: 2150, down: 900, shiftTime: 0.55, stallRpm: 1300,
};

export function gearboxFor(kind: VehicleSoundKind): GearboxSpec | null {
  if (kind === 'scooter') return null;
  if (kind === 'bus' || kind === 'garbageTruck') return { ...BUS_GEARBOX, idleRpm: ENGINE_SPECS[kind].idleRpm };
  return { ...CAR_GEARBOX, idleRpm: ENGINE_SPECS[kind].idleRpm };
}

/** Automatic gearbox that turns road speed + throttle into an rpm with audible, implied gear changes. */
export class VirtualGearbox {
  gear = 0;
  rpm: number;
  /** 0..1 while a shift is in progress (engine torque is cut → level dip). */
  cut = 0;
  shifts = 0;
  private shiftT = 0;

  constructor(readonly spec: GearboxSpec) {
    this.rpm = spec.idleRpm;
  }

  rpmInGear(speed: number, gear: number): number {
    return ((Math.max(0, speed) * 3.6) / this.spec.kmhPer1000[gear]) * 1000;
  }

  reset(speed: number): void {
    const s = this.spec;
    this.gear = 0;
    while (this.gear < s.kmhPer1000.length - 1 && this.rpmInGear(speed, this.gear) > (s.upLow + s.upHigh) / 2) this.gear++;
    this.rpm = Math.min(s.maxRpm, Math.max(s.idleRpm, this.rpmInGear(speed, this.gear)));
    this.shiftT = 0;
    this.cut = 0;
  }

  update(speed: number, throttle: number, dt: number): number {
    const s = this.spec;
    const thr = clamp01(throttle);
    const v = Math.max(0, speed);
    if (this.shiftT > 0) this.shiftT = Math.max(0, this.shiftT - dt);
    if (this.shiftT === 0) {
      const r = this.rpmInGear(v, this.gear);
      const up = lerp(s.upLow, s.upHigh, thr);
      const down = lerp(s.down, s.down + (s.upLow - s.down) * 0.8, thr * thr);
      if (r > up && this.gear < s.kmhPer1000.length - 1) {
        this.gear++;
        this.shiftT = s.shiftTime;
        this.shifts++;
      } else if (this.gear > 0 && r < down) {
        this.gear--;
        this.shiftT = s.shiftTime * 0.7;
        this.shifts++;
      }
    }
    const base = Math.max(this.rpmInGear(v, this.gear), s.idleRpm + thr * 250);
    const slip = this.gear === 0 ? clamp01(1 - v / 6) : 0;
    const target = Math.min(s.maxRpm, Math.max(base, lerp(base, lerp(s.idleRpm, s.stallRpm, thr), slip)));
    const shifting = this.shiftT > 0;
    this.cut = shifting ? clamp01(this.shiftT / s.shiftTime) : 0;
    const tau = shifting ? 0.09 : target > this.rpm ? 0.12 : 0.18;
    this.rpm = approach(this.rpm, target, dt, tau);
    return this.rpm;
  }
}

/** Scooter CVT: rpm jumps up with throttle and then plateaus while the variator does the work. */
export class CvtModel {
  rpm: number;

  constructor(readonly idle = 1100, readonly max = 8600) {
    this.rpm = idle;
  }

  target(speed: number, throttle: number): number {
    const v = Math.max(0, speed);
    const thr = clamp01(throttle);
    let t: number;
    if (thr > 0.04) {
      const plateau = lerp(4600, 7400, thr) + clamp01(v / 26) * 900 * thr;
      t = v < 1 ? lerp(this.idle + 600, plateau, thr) : plateau;
    } else {
      t = this.idle + clamp01(v / 22) * 2200;
    }
    return Math.min(t, this.max);
  }

  update(speed: number, throttle: number, dt: number): number {
    const t = this.target(speed, throttle);
    this.rpm = approach(this.rpm, t, dt, t > this.rpm ? 0.11 : 0.32);
    return this.rpm;
  }
}

/** Off-throttle overrun "burble": strongest right after snapping the throttle shut at high rpm. */
export class BurbleModel {
  intensity = 0;
  private prevThr = 0;
  private kick = 0;

  update(throttle: number, rpmN: number, speed: number, dt: number): number {
    const thr = clamp01(throttle);
    if (this.prevThr > 0.35 && thr < 0.12) this.kick = 1;
    this.prevThr = thr;
    this.kick = Math.max(0, this.kick - dt * 1.4);
    const base = thr < 0.12 ? clamp01((rpmN - 0.18) / 0.5) * clamp01(speed / 5) * 0.35 : 0;
    const target = Math.min(1, base + (thr < 0.12 ? this.kick * clamp01(rpmN * 1.5) : 0));
    this.intensity = approach(this.intensity, target, dt, target > this.intensity ? 0.04 : 0.25);
    return this.intensity;
  }
}

/** Fires once each time a vehicle comes to a stop after moving (bus air-brake "pssh"). */
export class StopDetector {
  private armed = false;

  update(speed: number): boolean {
    if (speed > 2.5) this.armed = true;
    if (this.armed && speed < 0.4) {
      this.armed = false;
      return true;
    }
    return false;
  }
}
