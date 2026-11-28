// Original police siren pattern for TAIPEI RUSH (pure). Not modelled on any real device:
// three hi-lo two-tone pairs a perfect fifth apart, then a rising "whoop" that falls back to the low tone.

export interface SirenSegment {
  from: number;   // Hz at segment start
  to: number;     // Hz at segment end
  dur: number;    // seconds
  glide: boolean; // exponential glide from → to (else hold `from`)
}

export const SIREN_LOW = 650;
export const SIREN_HIGH = 975;
export const SIREN_PEAK = 1320;

function pattern(): SirenSegment[] {
  const out: SirenSegment[] = [];
  for (let i = 0; i < 3; i++) {
    out.push({ from: SIREN_HIGH, to: SIREN_HIGH, dur: 0.34, glide: false });
    out.push({ from: SIREN_HIGH, to: SIREN_LOW, dur: 0.04, glide: true });
    out.push({ from: SIREN_LOW, to: SIREN_LOW, dur: 0.34, glide: false });
    out.push({ from: SIREN_LOW, to: SIREN_HIGH, dur: 0.04, glide: true });
  }
  out.push({ from: SIREN_HIGH, to: SIREN_PEAK, dur: 0.45, glide: true });
  out.push({ from: SIREN_PEAK, to: SIREN_LOW, dur: 0.75, glide: true });
  out.push({ from: SIREN_LOW, to: SIREN_HIGH, dur: 0.04, glide: true });
  return out;
}

export const SIREN_PATTERN: readonly SirenSegment[] = pattern();
export const SIREN_PERIOD: number = SIREN_PATTERN.reduce((s, seg) => s + seg.dur, 0);

/** Segment index and offset into it for time `t` (seconds, any sign) within the looping pattern. */
export function sirenSegmentAt(t: number): { index: number; offset: number } {
  let tt = ((t % SIREN_PERIOD) + SIREN_PERIOD) % SIREN_PERIOD;
  for (let i = 0; i < SIREN_PATTERN.length; i++) {
    const d = SIREN_PATTERN[i].dur;
    if (tt < d) return { index: i, offset: tt };
    tt -= d;
  }
  return { index: 0, offset: 0 };
}

export function sirenFreqAt(t: number): number {
  const { index, offset } = sirenSegmentAt(t);
  const s = SIREN_PATTERN[index];
  if (!s.glide) return s.from;
  return s.from * Math.pow(s.to / s.from, offset / s.dur);
}
