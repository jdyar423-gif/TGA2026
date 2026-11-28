// Pure music theory helpers: scales, roman-numeral chord symbols, voicing and scale stepping.

import { clamp } from '../util/math';

export type Mode = 'major' | 'minor';

export const MAJOR_SCALE: readonly number[] = [0, 2, 4, 5, 7, 9, 11];
export const MINOR_SCALE: readonly number[] = [0, 2, 3, 5, 7, 8, 10];
export const MAJOR_PENTATONIC: readonly number[] = [0, 2, 4, 7, 9];
export const MINOR_PENTATONIC: readonly number[] = [0, 3, 5, 7, 10];
export const NOTE_NAMES: readonly string[] = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

export function pc(m: number): number {
  return ((Math.round(m) % 12) + 12) % 12;
}

export function scaleSteps(mode: Mode): readonly number[] {
  return mode === 'major' ? MAJOR_SCALE : MINOR_SCALE;
}

/** Sorted pitch classes of `steps` transposed to `key`. */
export function scalePcs(key: number, steps: readonly number[]): number[] {
  return steps.map((s) => pc(key + s)).sort((a, b) => a - b);
}

export type ChordQuality =
  | 'maj' | 'min' | 'dim' | 'maj7' | 'm7' | '7' | 'm7b5' | 'sus4' | '7sus4' | 'maj9' | 'm9' | '9' | '6' | 'm6' | 'add9';

export const CHORD_INTERVALS: Readonly<Record<ChordQuality, readonly number[]>> = {
  maj: [0, 4, 7],
  min: [0, 3, 7],
  dim: [0, 3, 6],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  '7': [0, 4, 7, 10],
  m7b5: [0, 3, 6, 10],
  sus4: [0, 5, 7],
  '7sus4': [0, 5, 7, 10],
  maj9: [0, 4, 7, 11, 14],
  m9: [0, 3, 7, 10, 14],
  '9': [0, 4, 7, 10, 14],
  '6': [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
  add9: [0, 4, 7, 14],
};

export interface ChordSymbol {
  degree: number;  // 0..6 scale degree of the root
  alter: number;   // semitone alteration of the root (bVII = -1)
  quality: ChordQuality;
  text: string;
}

export interface Chord {
  root: number;                 // pitch class
  quality: ChordQuality;
  pcs: readonly number[];       // chord tones, root first
  symbol: string;
}

const NUMERALS = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii'];

/**
 * Parses roman-numeral symbols relative to the key: case gives the triad quality ("IV" major, "vi" minor),
 * suffixes: maj7 maj9 7 9 6 sus4 7sus4 add9 o (dim) 7b5, optional b/# prefix ("bVII", "bVImaj7").
 */
export function parseChordSymbol(text: string): ChordSymbol {
  let s = text.trim();
  let alter = 0;
  if (s.startsWith('b')) {
    alter = -1;
    s = s.slice(1);
  } else if (s.startsWith('#')) {
    alter = 1;
    s = s.slice(1);
  }
  const m = /^(VII|VI|IV|V|III|II|I|vii|vi|iv|v|iii|ii|i)(.*)$/.exec(s);
  if (!m) throw new Error(`bad chord symbol "${text}"`);
  const numeral = m[1];
  const suffix = m[2];
  const upper = numeral === numeral.toUpperCase();
  const degree = NUMERALS.indexOf(numeral.toLowerCase());
  let quality: ChordQuality;
  switch (suffix) {
    case '': quality = upper ? 'maj' : 'min'; break;
    case 'maj7': quality = 'maj7'; break;
    case 'maj9': quality = 'maj9'; break;
    case '7': quality = upper ? '7' : 'm7'; break;
    case '9': quality = upper ? '9' : 'm9'; break;
    case '6': quality = upper ? '6' : 'm6'; break;
    case 'sus4': quality = 'sus4'; break;
    case '7sus4': quality = '7sus4'; break;
    case 'add9': quality = 'add9'; break;
    case 'o': quality = 'dim'; break;
    case '7b5': quality = 'm7b5'; break;
    default: throw new Error(`bad chord suffix "${text}"`);
  }
  return { degree, alter, quality, text };
}

export function resolveChord(key: number, mode: Mode, sym: ChordSymbol | string): Chord {
  const s = typeof sym === 'string' ? parseChordSymbol(sym) : sym;
  const root = pc(key + scaleSteps(mode)[s.degree] + s.alter);
  return { root, quality: s.quality, pcs: CHORD_INTERVALS[s.quality].map((i) => pc(root + i)), symbol: s.text };
}

/** Nearest MIDI note to `target` whose pitch class is in `pcs`, within [lo, hi] (ties prefer the lower note). */
export function nearestWithPc(target: number, pcs: readonly number[], lo = 0, hi = 127): number {
  const t = Math.round(target);
  for (let d = 0; d <= 24; d++) {
    const dn = t - d;
    if (dn >= lo && dn <= hi && pcs.includes(pc(dn))) return dn;
    const up = t + d;
    if (up >= lo && up <= hi && pcs.includes(pc(up))) return up;
  }
  return clamp(t, lo, hi);
}

/** Moves `m` (snapped into the scale first) by `steps` scale degrees. */
export function stepInScale(m: number, steps: number, pcs: readonly number[]): number {
  let cur = nearestWithPc(m, pcs);
  const dir = steps > 0 ? 1 : -1;
  for (let s = 0; s < Math.abs(steps); s++) {
    let next = cur + dir;
    let guard = 0;
    while (!pcs.includes(pc(next)) && guard++ < 12) next += dir;
    cur = next;
  }
  return cur;
}

/**
 * Close-position voicing nearest to `center` inside [lo, hi]. Chords with 4+ tones are voiced rootless
 * (3-5-7-9 style, the bass plays the root), which is how city-pop keyboards comp.
 */
export function voiceChord(chord: Chord, center: number, lo: number, hi: number, maxNotes: number): number[] {
  const iv = CHORD_INTERVALS[chord.quality];
  const tones = (iv.length >= 4 ? iv.slice(1) : iv.slice()).slice(0, Math.max(1, maxNotes));
  const use = tones.map((i) => pc(chord.root + i));
  let best: number[] = [];
  let bestScore = Number.POSITIVE_INFINITY;
  for (let inv = 0; inv < use.length; inv++) {
    const order = [...use.slice(inv), ...use.slice(0, inv)];
    for (let base = lo; base <= hi; base++) {
      if (pc(base) !== order[0]) continue;
      const v = [base];
      for (let j = 1; j < order.length; j++) {
        let n = v[j - 1] + 1;
        while (pc(n) !== order[j]) n++;
        v.push(n);
      }
      if (v[v.length - 1] > hi) continue;
      const avg = v.reduce((a, b) => a + b, 0) / v.length;
      const score = Math.abs(avg - center) + (v[v.length - 1] - v[0]) * 0.05;
      if (score < bestScore) {
        bestScore = score;
        best = v;
      }
    }
  }
  return best.length ? best : [nearestWithPc(center, [chord.root], lo, hi)];
}

export function keyName(key: number, mode: Mode): string {
  return `${NOTE_NAMES[pc(key)]}${mode === 'minor' ? 'm' : ''}`;
}
