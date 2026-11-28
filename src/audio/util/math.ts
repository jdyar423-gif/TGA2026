// Small pure math helpers shared by the audio module (Node-safe, no WebAudio).

export const TAU = Math.PI * 2;
export const SPEED_OF_SOUND = 343;

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Inverse lerp clamped to 0..1. */
export function invLerp(a: number, b: number, v: number): number {
  return b === a ? 0 : clamp01((v - a) / (b - a));
}

/** `v` when it is a finite number, else `fallback` (guards NaN/undefined coming from the game). */
export function finite(v: number | undefined | null, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function midiToFreq(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

export function freqToMidi(f: number): number {
  return 69 + 12 * Math.log2(f / 440);
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

export function gainToDb(g: number): number {
  return 20 * Math.log10(Math.max(1e-9, g));
}

export function centsToRatio(c: number): number {
  return Math.pow(2, c / 1200);
}

export function ratioToCents(r: number): number {
  return 1200 * Math.log2(r);
}

/** One-pole smoothing factor for time constant `tau` over `dt` seconds. */
export function smoothFactor(dt: number, tau: number): number {
  return tau <= 0 ? 1 : 1 - Math.exp(-Math.max(0, dt) / tau);
}

/** Exponential approach of `cur` towards `target` (frame-rate independent). */
export function approach(cur: number, target: number, dt: number, tau: number): number {
  return cur + (target - cur) * smoothFactor(dt, tau);
}

export function distance3(ax: number, ay: number, az: number, bx: number, by: number, bz: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  const dz = az - bz;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Doppler pitch ratio for a source whose distance grows at `radialVelocity` m/s
 * (positive = receding = lower pitch). Clamped so glitches in positions never warble.
 */
export function dopplerRatio(radialVelocity: number, maxShift = 0.08): number {
  const v = clamp(radialVelocity, -80, 80);
  return clamp(SPEED_OF_SOUND / (SPEED_OF_SOUND + v), 1 - maxShift, 1 + maxShift);
}

/** Lowpass cutoff modelling air absorption + building occlusion for a source `d` metres away. */
export function distanceCutoff(d: number, near = 16000, scale = 70, floor = 700): number {
  return clamp(near * Math.exp(-Math.max(0, d) / scale), floor, near);
}

/** Same law as a PannerNode with distanceModel 'inverse'. */
export function inverseDistanceGain(d: number, ref: number, rolloff: number): number {
  return ref / (ref + rolloff * (Math.max(d, ref) - ref));
}

/** Forward vector of the game heading convention: (sin h, 0, cos h). */
export function headingForward(h: number): [number, number, number] {
  return [Math.sin(h), 0, Math.cos(h)];
}
