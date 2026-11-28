// Garbage-truck tunes. Both compositions are in the public domain:
//  - Für Elise (Bagatelle WoO 59), Ludwig van Beethoven (1810).
//  - A Maiden's Prayer / Modlitwa dziewicy, Op. 4, Tekla Bądarzewska-Baranowska (1856).
// The arrangements below are our own: a square-wave "melody IC" lead doubled by music-box tines,
// an octave-up music-box sparkle, our own broken-chord accompaniment and interlude bar for the prayer,
// and our own bridge bar returning from the Elise B section. Like Taiwanese garbage trucks, they loop.
//
// Notation: bars separated by "|", tokens NOTE/units ("r" = rest). Every bar must add up to the meter,
// which the parser enforces (so a typo fails loudly in tests instead of silently drifting out of time).

export interface TuneNote {
  t: number;   // beats from loop start
  d: number;   // beats
  m: number;   // MIDI note (after transposition)
}

export type TuneVoice = 'lead' | 'tine' | 'sparkle' | 'bass';

export interface Tune {
  id: 'elise' | 'prayer';
  title: string;
  composer: string;
  year: number;
  bpm: number;              // beats per minute; beat = 1/unitsPerBeat of the notation unit grid
  beatsPerBar: number;
  unitsPerBeat: number;
  transpose: number;
  bars: number;
  lengthBeats: number;
  voices: Readonly<Record<TuneVoice, readonly TuneNote[]>>;
  chords: readonly (readonly number[] | null)[]; // pitch classes per bar (null = not annotated)
}

const NOTE_BASE: Readonly<Record<string, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "C4" → 60, "D#5" → 75, "Bb4" → 70. */
export function parseNote(name: string): number {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name.trim());
  if (!m) throw new Error(`bad note "${name}"`);
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return (Number(m[3]) + 1) * 12 + NOTE_BASE[m[1]] + acc;
}

/** Parses one voice; throws if any bar does not add up to `unitsPerBar`. */
export function parseVoice(text: string, unitsPerBar: number, unitsPerBeat: number, transpose = 0): { notes: TuneNote[]; bars: number } {
  const bars = text.split('|').map((s) => s.trim()).filter((s) => s.length > 0);
  const notes: TuneNote[] = [];
  let t = 0;
  bars.forEach((bar, bi) => {
    let sum = 0;
    for (const tok of bar.split(/\s+/)) {
      const slash = tok.indexOf('/');
      if (slash < 0) throw new Error(`bar ${bi + 1}: token "${tok}" has no duration`);
      const name = tok.slice(0, slash);
      const units = Number(tok.slice(slash + 1));
      if (!(units > 0) || !Number.isFinite(units)) throw new Error(`bar ${bi + 1}: bad duration in "${tok}"`);
      if (name !== 'r') notes.push({ t: t / unitsPerBeat, d: units / unitsPerBeat, m: parseNote(name) + transpose });
      t += units;
      sum += units;
    }
    if (sum !== unitsPerBar) throw new Error(`bar ${bi + 1}: ${sum} units, expected ${unitsPerBar}`);
  });
  return { notes, bars: bars.length };
}

function pcsOf(names: string): number[] | null {
  if (names === '-') return null;
  return names.split(' ').map((n) => ((parseNote(`${n}4`) % 12) + 12) % 12);
}

interface TuneSource {
  id: 'elise' | 'prayer';
  title: string;
  composer: string;
  year: number;
  bpm: number;
  beatsPerBar: number;
  unitsPerBeat: number;
  transpose: number;
  voices: Record<TuneVoice, string[]>;
  chords: string[];
}

function buildTune(src: TuneSource): Tune {
  const unitsPerBar = src.beatsPerBar * src.unitsPerBeat;
  const voices = {} as Record<TuneVoice, TuneNote[]>;
  let bars = -1;
  for (const v of ['lead', 'tine', 'sparkle', 'bass'] as const) {
    const parsed = parseVoice(src.voices[v].join(' | '), unitsPerBar, src.unitsPerBeat, src.transpose);
    if (bars >= 0 && parsed.bars !== bars) throw new Error(`${src.id}.${v}: ${parsed.bars} bars, expected ${bars}`);
    bars = parsed.bars;
    voices[v] = parsed.notes;
  }
  if (src.chords.length !== bars) throw new Error(`${src.id}: ${src.chords.length} chord annotations for ${bars} bars`);
  return {
    id: src.id, title: src.title, composer: src.composer, year: src.year, bpm: src.bpm,
    beatsPerBar: src.beatsPerBar, unitsPerBeat: src.unitsPerBeat, transpose: src.transpose,
    bars, lengthBeats: bars * src.beatsPerBar, voices, chords: src.chords.map(pcsOf),
  };
}

// --- Für Elise: 3/8, beat = eighth note, unit = sixteenth. Written at concert pitch, played an octave up.
const E_PICK = { lead: 'r/4 E5/1 D#5/1', tine: 'r/6', sparkle: 'r/6', bass: 'r/6', chord: '-' };
const E_A = [
  { lead: 'E5/1 D#5/1 E5/1 B4/1 D5/1 C5/1', tine: 'r/6', sparkle: 'r/6', bass: 'r/6', chord: '-' },
  { lead: 'A4/2 r/1 C4/1 E4/1 A4/1', tine: 'r/1 E3/1 A3/1 r/3', sparkle: 'A5/2 r/4', bass: 'A2/2 r/4', chord: 'A C E' },
  { lead: 'B4/2 r/1 E4/1 G#4/1 B4/1', tine: 'r/1 E3/1 G#3/1 r/3', sparkle: 'B5/2 r/4', bass: 'E2/2 r/4', chord: 'E G# B' },
  { lead: 'C5/2 r/1 E4/1 E5/1 D#5/1', tine: 'r/1 E3/1 A3/1 r/3', sparkle: 'C6/2 r/4', bass: 'A2/2 r/4', chord: 'A C E' },
  { lead: 'E5/1 D#5/1 E5/1 B4/1 D5/1 C5/1', tine: 'r/6', sparkle: 'r/6', bass: 'r/6', chord: '-' },
  { lead: 'A4/2 r/1 C4/1 E4/1 A4/1', tine: 'r/1 E3/1 A3/1 r/3', sparkle: 'A5/2 r/4', bass: 'A2/2 r/4', chord: 'A C E' },
  { lead: 'B4/2 r/1 E4/1 C5/1 B4/1', tine: 'r/1 E3/1 G#3/1 r/3', sparkle: 'B5/2 r/4', bass: 'E2/2 r/4', chord: 'E G# B' },
];
const E_END_REPEAT = { lead: 'A4/2 r/1 r/1 E5/1 D#5/1', tine: 'r/1 E3/1 A3/1 r/3', sparkle: 'A5/2 r/4', bass: 'A2/2 r/4', chord: 'A C E' };
const E_END_TO_B = { lead: 'A4/2 r/1 B4/1 C5/1 D5/1', tine: 'r/1 E3/1 A3/1 r/3', sparkle: 'r/6', bass: 'A2/2 r/4', chord: 'A C E' };
const E_B = [
  { lead: 'E5/3 G4/1 F5/1 E5/1', tine: 'r/1 G3/1 C4/1 r/3', sparkle: 'r/6', bass: 'C3/2 r/4', chord: 'C E G' },
  { lead: 'D5/3 F4/1 E5/1 D5/1', tine: 'r/1 G3/1 B3/1 r/3', sparkle: 'r/6', bass: 'G2/2 r/4', chord: 'G B D' },
  { lead: 'C5/3 E4/1 D5/1 C5/1', tine: 'r/1 E3/1 A3/1 r/3', sparkle: 'r/6', bass: 'A2/2 r/4', chord: 'A C E' },
  // our own bridge back to the theme: dominant arpeggio, then the E-D# pickup
  { lead: 'B4/2 r/1 E4/1 E5/1 D#5/1', tine: 'r/1 E3/1 G#3/1 r/3', sparkle: 'B5/2 r/4', bass: 'E2/2 r/4', chord: 'E G# B' },
];
const E_FINAL = { lead: 'A4/2 r/4', tine: 'r/1 E3/1 A3/1 r/3', sparkle: 'A5/2 r/4', bass: 'A2/2 r/4', chord: 'A C E' };
const ELISE_BARS = [E_PICK, ...E_A, E_END_REPEAT, ...E_A, E_END_TO_B, ...E_B, ...E_A, E_FINAL];

// --- A Maiden's Prayer: 4/4, unit = 1/24 beat (triplet eighth = 8, sixteenth = 6). Concert pitch (E-flat major).
const P_ARP_UP = 'r/8 Bb4/8 Eb5/8 G5/8 Bb5/8 Eb6/8 G6/36 F6/12';
const P_FALL = 'F6/18 Eb6/6 Eb6/8 D6/8 C6/8 C6/24 r/24';
const P_BARS = [
  { lead: P_ARP_UP, tine: 'r/24 G4/12 Bb4/12 Eb5/12 Bb4/12 G4/12 Bb4/12', sparkle: 'r/48 G5/48', bass: 'Eb3/24 r/72', chord: 'Eb G Bb' },
  { lead: P_FALL, tine: 'r/24 F4/12 Ab4/12 C5/12 Ab4/12 F4/12 Ab4/12', sparkle: 'r/96', bass: 'Ab3/24 r/72', chord: 'F Ab C' },
  { lead: 'r/8 D4/8 F4/8 Bb4/8 D5/8 F5/8 D6/36 C6/12', tine: 'r/24 F4/12 Ab4/12 D5/12 Ab4/12 F4/12 Ab4/12', sparkle: 'r/48 D5/48', bass: 'Bb3/24 r/72', chord: 'Bb D F Ab' },
  { lead: 'C6/18 Bb5/6 Bb5/8 Ab5/8 G5/8 G5/24 r/24', tine: 'r/24 G4/12 Bb4/12 Eb5/12 Bb4/12 G4/12 Bb4/12', sparkle: 'r/96', bass: 'Eb3/24 r/72', chord: 'Eb G Bb' },
  { lead: P_ARP_UP, tine: 'r/24 G4/12 Bb4/12 Eb5/12 Bb4/12 G4/12 Bb4/12', sparkle: 'r/48 G5/48', bass: 'Eb3/24 r/72', chord: 'Eb G Bb' },
  { lead: P_FALL, tine: 'r/24 F4/12 Ab4/12 C5/12 Ab4/12 F4/12 Ab4/12', sparkle: 'r/96', bass: 'Ab3/24 r/72', chord: 'F Ab C' },
  { lead: 'r/8 D4/8 F4/8 Ab4/8 D5/8 F5/8 r/8 G4/8 Bb4/8 Eb5/8 G5/8 Bb5/8', tine: 'r/24 F4/12 Ab4/12 r/24 G4/12 Bb4/12', sparkle: 'r/96', bass: 'Bb3/48 Eb3/48', chord: 'Bb D F Ab Eb G' },
  { lead: 'Bb4/4 C5/4 Bb4/4 C5/4 Bb4/4 C5/4 A4/6 Bb4/6 G5/9 F5/3 Eb5/24 r/24', tine: 'r/24 F4/12 Ab4/12 r/24 G4/12 Bb4/12', sparkle: 'r/72 Eb6/24', bass: 'Bb3/48 Eb3/48', chord: 'Bb D F Ab Eb G' },
  // our own interlude bar: a music-box E-flat arpeggio before the loop starts again
  { lead: 'r/96', tine: 'G4/12 Bb4/12 Eb5/12 G5/12 Eb5/12 Bb4/12 G4/12 Bb4/12', sparkle: 'Bb5/48 r/48', bass: 'Eb3/96', chord: 'Eb G Bb' },
];

function collect(bars: { lead: string; tine: string; sparkle: string; bass: string; chord: string }[]): { voices: Record<TuneVoice, string[]>; chords: string[] } {
  return {
    voices: {
      lead: bars.map((b) => b.lead),
      tine: bars.map((b) => b.tine),
      sparkle: bars.map((b) => b.sparkle),
      bass: bars.map((b) => b.bass),
    },
    chords: bars.map((b) => b.chord),
  };
}

export const TUNES: Readonly<Record<'elise' | 'prayer', Tune>> = {
  elise: buildTune({
    id: 'elise', title: 'Für Elise', composer: 'Ludwig van Beethoven', year: 1810,
    bpm: 190, beatsPerBar: 3, unitsPerBeat: 2, transpose: 12, ...collect(ELISE_BARS),
  }),
  prayer: buildTune({
    id: 'prayer', title: "A Maiden's Prayer (Modlitwa dziewicy)", composer: 'Tekla Bądarzewska-Baranowska', year: 1856,
    bpm: 88, beatsPerBar: 4, unitsPerBeat: 24, transpose: 0, ...collect(P_BARS),
  }),
};

export interface FlatTuneNote extends TuneNote {
  voice: TuneVoice;
}

/** All voices merged and sorted by time (what the garbage-truck player schedules). */
export function flattenTune(tune: Tune): FlatTuneNote[] {
  const out: FlatTuneNote[] = [];
  for (const v of ['lead', 'tine', 'sparkle', 'bass'] as const) for (const n of tune.voices[v]) out.push({ ...n, voice: v });
  return out.sort((a, b) => a.t - b.t || a.m - b.m);
}
