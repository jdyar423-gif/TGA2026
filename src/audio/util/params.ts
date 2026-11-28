// AudioParam helpers: every value is checked for finiteness and clamped to the param's nominal range,
// so the engine never produces "value outside nominal range" console warnings or NaN exceptions.

export function clampToParam(p: AudioParam, v: number): number {
  const lo = p.minValue;
  const hi = p.maxValue;
  return v < lo ? lo : v > hi ? hi : v;
}

/** Smoothly move `p` towards `v` starting at `now` with time constant `tc` seconds. */
export function setTarget(p: AudioParam, v: number, now: number, tc: number): void {
  if (!Number.isFinite(v) || !Number.isFinite(now)) return;
  p.setTargetAtTime(clampToParam(p, v), Math.max(0, now), Math.max(0.0005, tc));
}

/** Jump `p` to `v` at `now`, discarding pending automation. */
export function setNow(p: AudioParam, v: number, now: number): void {
  if (!Number.isFinite(v) || !Number.isFinite(now)) return;
  const t = Math.max(0, now);
  p.cancelScheduledValues(t);
  p.setValueAtTime(clampToParam(p, v), t);
}

/** Schedule an exact value at time `t` (no cancellation). */
export function setAt(p: AudioParam, v: number, t: number): void {
  if (!Number.isFinite(v) || !Number.isFinite(t)) return;
  p.setValueAtTime(clampToParam(p, v), Math.max(0, t));
}

export function rampTo(p: AudioParam, v: number, t: number): void {
  if (!Number.isFinite(v) || !Number.isFinite(t)) return;
  p.linearRampToValueAtTime(clampToParam(p, v), Math.max(0, t));
}

/** Exponential ramp; values are floored at 1e-4 because 0 is invalid for exponential ramps. */
export function expTo(p: AudioParam, v: number, t: number): void {
  if (!Number.isFinite(v) || !Number.isFinite(t)) return;
  p.exponentialRampToValueAtTime(clampToParam(p, Math.max(1e-4, v)), Math.max(0, t));
}

/** Linear attack to `peak`, then exponential decay to silence. Returns the end time. */
export function envAD(p: AudioParam, t: number, peak: number, attack: number, decay: number): number {
  setAt(p, 0, t);
  rampTo(p, peak, t + Math.max(0.0005, attack));
  expTo(p, 0.0002, t + Math.max(0.0005, attack) + Math.max(0.005, decay));
  return t + attack + decay;
}

/** Linear attack, hold, linear release. Returns the end time. */
export function envAHR(p: AudioParam, t: number, peak: number, attack: number, hold: number, release: number): number {
  const a = Math.max(0.0005, attack);
  setAt(p, 0, t);
  rampTo(p, peak, t + a);
  rampTo(p, peak, t + a + Math.max(0, hold));
  rampTo(p, 0, t + a + Math.max(0, hold) + Math.max(0.002, release));
  return t + a + hold + release;
}

/**
 * Drives one AudioParam from per-frame control values, skipping redundant automation events
 * (keeps the main-thread cost of ~100 continuous params per frame low).
 */
export class ParamDriver {
  private last = Number.NaN;

  constructor(
    readonly param: AudioParam,
    private readonly tc: number,
    private readonly eps: number,
    private readonly relative = false,
  ) {}

  set(v: number, now: number, tc = this.tc): void {
    if (!Number.isFinite(v)) return;
    const last = this.last;
    if (Number.isFinite(last)) {
      const thr = this.relative ? Math.abs(last) * this.eps : this.eps;
      if (Math.abs(v - last) <= thr) return;
    }
    this.last = v;
    setTarget(this.param, v, now, tc);
  }

  jump(v: number, now: number): void {
    if (!Number.isFinite(v)) return;
    this.last = v;
    setNow(this.param, v, now);
  }

  get value(): number {
    return this.last;
  }
}
