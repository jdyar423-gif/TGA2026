// Seeded generative song sequencer (pure, deterministic per seed, random access per bar).
// planSong() draws key/tempo/form/progressions; renderBar() expands one bar into note events for the
// instruments. Repeated section kinds reuse the same motif and progression (coherence) while each
// occurrence varies a little and every song seed is different (non-repeating).

import { clamp, clamp01 } from '../util/math';
import { Random, hash32 } from '../util/rng';
import { SECTION_KINDS, STYLES, type ProgSpec, type SectionKind, type StationId, type StationStyle } from './styles';
import {
  CHORD_INTERVALS, MAJOR_PENTATONIC, MINOR_PENTATONIC, nearestWithPc, parseChordSymbol, pc, resolveChord,
  scalePcs, scaleSteps, stepInScale, voiceChord, type Chord, type Mode,
} from './theory';

export type InstrumentId =
  | 'ep' | 'pad' | 'bass' | 'kick' | 'snare' | 'rim' | 'hat' | 'ohat' | 'clap' | 'shaker' | 'tom' | 'crash'
  | 'lead' | 'arp' | 'stab' | 'bell' | 'sweep';

export interface NoteEvent {
  t: number;        // beats from song (or jingle) start
  d: number;        // beats
  inst: InstrumentId;
  midi: number;     // pitch (0 for unpitched drums)
  vel: number;      // 0..1
  slide?: number;   // semitones to glide up from (ornament)
}

export interface ChordSlot {
  beat: number;     // absolute song beat
  beats: number;
  chord: Chord;
}

export interface SectionPlan {
  index: number;
  kind: SectionKind;
  startBar: number;
  bars: number;
  energy: number;
  occurrence: number;   // 0 for the first verse, 1 for the second...
  slots: ChordSlot[];
}

export interface Groove {
  kick: number;
  bass: number;
  comp: number[];       // per section kind
  hat16: boolean;
  arpUpDown: boolean;
}

export interface SongPlan {
  station: StationId;
  seed: number;
  bpm: number;
  key: number;          // tonic pitch class
  mode: Mode;
  swing: number;        // 0..0.33 of a 16th
  beatsPerBar: 4;
  totalBars: number;
  sections: SectionPlan[];
  groove: Groove;
}

export const BEATS_PER_BAR = 4;

function tonicSymbol(station: StationId, mode: Mode): string {
  if (station === 0) return mode === 'major' ? 'Imaj9' : 'i9';
  return mode === 'major' ? 'I' : 'i';
}

export function planSong(station: StationId, seed: number): SongPlan {
  const style = STYLES[station];
  const rng = new Random(hash32(seed, station, 0x50a6));
  const bpm = Math.round(rng.range(style.bpm[0], style.bpm[1]));
  const mode: Mode = rng.chance(style.minorChance) ? 'minor' : 'major';
  const key = rng.pick(style.keys);
  const swing = rng.range(style.swing[0], style.swing[1]);
  const form = rng.pick(style.forms);
  const lib = style.progressions[mode];
  const progs = new Map<SectionKind, ProgSpec>();
  for (const f of form) {
    if (!progs.has(f.kind)) progs.set(f.kind, rng.pick(lib[f.kind] ?? lib.verse ?? []));
  }
  const groove: Groove = {
    kick: rng.int(0, 99),
    bass: rng.int(0, 99),
    comp: SECTION_KINDS.map(() => rng.int(0, 99)),
    hat16: rng.chance(0.5),
    arpUpDown: rng.chance(0.5),
  };
  const sections: SectionPlan[] = [];
  const occ = new Map<SectionKind, number>();
  let bar = 0;
  form.forEach((f, index) => {
    const occurrence = occ.get(f.kind) ?? 0;
    occ.set(f.kind, occurrence + 1);
    const prog = progs.get(f.kind)!;
    const symbols = prog.chords.map(parseChordSymbol);
    const slotBeats = BEATS_PER_BAR / prog.perBar;
    const slots: ChordSlot[] = [];
    for (let i = 0; i < f.bars * prog.perBar; i++) {
      slots.push({ beat: bar * BEATS_PER_BAR + i * slotBeats, beats: slotBeats, chord: resolveChord(key, mode, symbols[i % symbols.length]) });
    }
    if (index === form.length - 1 && slots.length) slots[slots.length - 1].chord = resolveChord(key, mode, tonicSymbol(station, mode));
    sections.push({ index, kind: f.kind, startBar: bar, bars: f.bars, energy: clamp01(style.energy[f.kind] + occurrence * 0.05), occurrence, slots });
    bar += f.bars;
  });
  return { station, seed, bpm, key, mode, swing, beatsPerBar: 4, totalBars: bar, sections, groove };
}

export function songSeconds(plan: SongPlan): number {
  return (plan.totalBars * BEATS_PER_BAR * 60) / plan.bpm;
}

export function sectionAtBar(plan: SongPlan, bar: number): SectionPlan {
  for (const s of plan.sections) if (bar >= s.startBar && bar < s.startBar + s.bars) return s;
  return plan.sections[plan.sections.length - 1];
}

export function chordInSection(sec: SectionPlan, beat: number): Chord {
  for (const s of sec.slots) if (beat >= s.beat - 1e-9 && beat < s.beat + s.beats - 1e-9) return s.chord;
  return beat < sec.slots[0].beat ? sec.slots[0].chord : sec.slots[sec.slots.length - 1].chord;
}

export function chordAtBeat(plan: SongPlan, beat: number): Chord {
  const bar = clamp(Math.floor(beat / BEATS_PER_BAR), 0, plan.totalBars - 1);
  return chordInSection(sectionAtBar(plan, bar), beat);
}

// ---------------------------------------------------------------------------------------------------------
// Bar rendering

interface BarCtx {
  plan: SongPlan;
  sec: SectionPlan;
  bar: number;
  barIn: number;
  t0: number;
  rng: Random;
  out: NoteEvent[];
  next: SectionPlan | null;
  last: boolean;
}

type BassRole = 'R' | '5' | '8' | '3' | 'A';

// City-pop EP comping rhythms [16th position, length in 16ths].
const CITY_COMP: readonly (readonly (readonly [number, number])[])[] = [
  [[0, 6], [6, 2], [10, 6]],
  [[0, 8], [8, 8]],
  [[2, 2], [6, 2], [10, 2], [14, 2]],
  [[0, 3], [3, 3], [6, 4], [12, 4]],
  [[0, 16]],
  [[0, 4], [6, 2], [8, 4], [14, 2]],
];
const CITY_COMP_SOFT = [CITY_COMP[4], CITY_COMP[1]];

const CITY_BASS: readonly (readonly (readonly [number, number, BassRole])[])[] = [
  [[0, 6, 'R'], [6, 2, 'R'], [8, 6, '5'], [14, 2, 'A']],
  [[0, 4, 'R'], [4, 2, '8'], [7, 3, 'R'], [10, 4, '5'], [14, 2, 'A']],
  [[0, 8, 'R'], [8, 6, '5'], [14, 2, 'A']],
  [[0, 3, 'R'], [3, 3, 'R'], [6, 2, '8'], [8, 6, '3'], [14, 2, 'A']],
];

const CITY_KICK: readonly (readonly number[])[] = [[0, 10], [0, 7, 10], [0, 8, 11], [0, 6, 10]];

const MARKET_BASS: readonly (readonly (readonly [number, number, BassRole])[])[] = [
  [[0, 2, 'R'], [2, 2, '8'], [4, 2, 'R'], [6, 2, '8'], [8, 2, 'R'], [10, 2, '8'], [12, 2, 'R'], [14, 2, '8']],
  [[2, 2, 'R'], [6, 2, 'R'], [10, 2, 'R'], [14, 2, '5']],
  [[0, 3, 'R'], [3, 1, 'R'], [6, 2, '8'], [8, 3, '5'], [11, 1, '5'], [14, 2, '8']],
];

function barEnergy(sec: SectionPlan, barIn: number): number {
  if (sec.kind === 'outro') return sec.energy * (1 - (barIn / sec.bars) * 0.5);
  if (sec.kind === 'intro') return sec.energy * (0.7 + (0.3 * barIn) / sec.bars);
  return sec.energy;
}

function push(c: BarCtx, inst: InstrumentId, p16: number, vel: number, midi = 0, d = 0.1): void {
  c.out.push({ t: c.t0 + p16 / 4, d, inst, midi, vel: clamp(vel, 0.03, 1) });
}

function bassNote(chord: Chord, role: BassRole, next: Chord, rng: Random, lo = 31, hi = 50): number {
  const root = nearestWithPc(40, [chord.root], lo, hi);
  switch (role) {
    case 'R': return root;
    case '5': return root + 7 <= hi + 5 ? root + 7 : root - 5;
    case '8': return root + 12;
    case '3': return root + CHORD_INTERVALS[chord.quality][1];
    case 'A': {
      const nr = nearestWithPc(root, [next.root], lo, hi + 2);
      return nr + (rng.chance(0.6) ? -1 : 1);
    }
  }
}

function cityBar(c: BarCtx): void {
  const { plan, sec, barIn, t0, rng, out } = c;
  const e = barEnergy(sec, barIn);
  const kind = sec.kind;
  const ki = SECTION_KINDS.indexOf(kind);
  const soft = kind === 'intro' || kind === 'outro';
  // FM electric piano comping (rootless voicings, slight strum)
  const lib = soft ? CITY_COMP_SOFT : CITY_COMP;
  const comp = c.last ? CITY_COMP[4] : lib[plan.groove.comp[ki] % lib.length];
  for (const [p16, l] of comp) {
    const t = t0 + p16 / 4;
    const voicing = voiceChord(chordInSection(sec, t), 64, 53, 76, 4);
    const vel = clamp(0.38 + 0.3 * e + (p16 === 0 ? 0.06 : 0) + rng.range(-0.04, 0.04), 0.1, 1);
    voicing.forEach((m, i) => {
      out.push({ t: t + i * 0.012, d: Math.max(0.2, l / 4 - 0.06), inst: 'ep', midi: m, vel: vel * (i === voicing.length - 1 ? 1 : 0.88) });
    });
  }
  // warm pad under choruses and bridges
  if (kind === 'chorus' || kind === 'bridge') {
    for (const s of sec.slots) {
      if (s.beat + s.beats <= t0 || s.beat >= t0 + 4) continue;
      const start = Math.max(s.beat, t0);
      const end = Math.min(s.beat + s.beats, t0 + 4);
      for (const m of voiceChord(s.chord, 60, 48, 72, 3)) out.push({ t: start, d: end - start, inst: 'pad', midi: m, vel: 0.3 * e + 0.1 });
    }
  }
  // bass (enters on the 3rd bar of the intro)
  if (!(kind === 'intro' && barIn < 2)) {
    const pat: readonly (readonly [number, number, BassRole])[] = soft || c.last ? [[0, 14, 'R']] : CITY_BASS[plan.groove.bass % CITY_BASS.length];
    for (const [p16, l, role] of pat) {
      const t = t0 + p16 / 4;
      const m = bassNote(chordInSection(sec, t), role, chordAtBeat(plan, t + l / 4), rng);
      out.push({ t, d: (l / 4) * 0.9, inst: 'bass', midi: m, vel: 0.62 + 0.25 * e });
    }
  }
  cityDrums(c, e);
}

function cityDrums(c: BarCtx, e: number): void {
  const { plan, sec, barIn, rng } = c;
  const kind = sec.kind;
  if (c.last) {
    push(c, 'kick', 0, 0.5);
    push(c, 'crash', 0, 0.22, 0, 3);
    return;
  }
  const sixteen = plan.groove.hat16 && (kind === 'chorus' || kind === 'pre');
  for (let p16 = 0; p16 < 16; p16 += sixteen ? 1 : 2) {
    const acc = p16 % 4 === 0 ? 1 : p16 % 2 === 0 ? 0.7 : 0.45;
    push(c, 'hat', p16, (0.28 + 0.22 * e) * acc + rng.range(-0.03, 0.03));
  }
  if (kind === 'intro' && barIn < 2) return;
  const fill = barIn === sec.bars - 1 && c.next !== null && kind !== 'outro';
  for (const p16 of CITY_KICK[plan.groove.kick % CITY_KICK.length]) if (!(fill && p16 >= 12)) push(c, 'kick', p16, 0.6 + 0.25 * e);
  const backbeat: InstrumentId = kind === 'verse' || kind === 'intro' || kind === 'break' ? 'rim' : 'snare';
  for (const p16 of [4, 12]) if (!(fill && p16 === 12)) push(c, backbeat, p16, 0.5 + 0.25 * e);
  if (rng.chance(0.35)) push(c, 'snare', rng.pick([7, 9, 15]), 0.12);
  if (kind === 'pre' || kind === 'chorus') for (let p16 = 0; p16 < 16; p16++) push(c, 'shaker', p16, p16 % 2 ? 0.1 : 0.16);
  if (fill) {
    const toms = rng.chance(0.5);
    for (let i = 0; i < 4; i++) {
      if (toms) push(c, 'tom', 12 + i, 0.4 + i * 0.08, [50, 47, 45, 43][i], 0.3);
      else push(c, 'snare', 12 + i, 0.25 + i * 0.1);
    }
  }
  if (barIn === 0 && kind === 'chorus') push(c, 'crash', 0, 0.3, 0, 2);
}

function marketBar(c: BarCtx): void {
  const { plan, sec, barIn, t0, out } = c;
  const kind = sec.kind;
  const e = barEnergy(sec, barIn);
  if (c.last) {
    push(c, 'kick', 0, 0.9);
    push(c, 'crash', 0, 0.6, 0, 3);
    for (const m of voiceChord(chordInSection(sec, t0), 67, 60, 76, 3)) out.push({ t: t0, d: 2, inst: 'stab', midi: m, vel: 0.5 });
    out.push({ t: t0, d: 2, inst: 'bass', midi: nearestWithPc(40, [chordInSection(sec, t0).root], 31, 50), vel: 0.8 });
    return;
  }
  const fill = barIn === sec.bars - 1 && c.next !== null;
  // four-on-the-floor
  if (!(kind === 'intro' && barIn < 1)) for (const p16 of [0, 4, 8, 12]) if (!(fill && p16 === 12 && kind !== 'chorus')) push(c, 'kick', p16, 0.88 + 0.1 * e);
  if (kind !== 'intro' || barIn >= 2) {
    for (const p16 of [4, 12]) {
      push(c, 'clap', p16, 0.55 + 0.3 * e);
      if (kind === 'chorus') push(c, 'snare', p16, 0.45);
    }
  }
  for (const p16 of [2, 6, 10, 14]) push(c, 'ohat', p16, 0.3 + 0.2 * e);
  if (kind === 'chorus' || kind === 'bridge') for (let p16 = 0; p16 < 16; p16++) if (p16 % 2 === 1 || p16 % 4 === 0) push(c, 'hat', p16, p16 % 4 === 0 ? 0.25 : 0.18);
  // octave disco / offbeat bass
  if (!(kind === 'intro' && barIn < 2)) {
    const pat = MARKET_BASS[plan.groove.bass % MARKET_BASS.length];
    for (const [p16, l, role] of pat) {
      const t = t0 + p16 / 4;
      out.push({ t, d: (l / 4) * 0.8, inst: 'bass', midi: bassNote(chordInSection(sec, t), role, chordAtBeat(plan, t + l / 4), c.rng), vel: 0.7 + 0.2 * e });
    }
  }
  // bright square arps
  if (kind === 'chorus' || kind === 'bridge' || kind === 'intro') {
    for (let p16 = 0; p16 < 16; p16++) {
      const t = t0 + p16 / 4;
      const ch = chordInSection(sec, t);
      const tones: number[] = [];
      for (let m = 60; m < 84; m++) if (ch.pcs.slice(0, 3).includes(pc(m))) tones.push(m);
      const n = tones.length;
      let idx = p16 % n;
      if (plan.groove.arpUpDown && n > 1) {
        const i = p16 % (2 * n - 2);
        idx = i < n ? i : 2 * n - 2 - i;
      }
      out.push({ t, d: 0.22, inst: 'arp', midi: tones[idx], vel: (p16 % 4 === 0 ? 0.32 : 0.24) * (0.7 + 0.4 * e) });
    }
  }
  // offbeat chord stabs in verses
  if (kind === 'verse' || kind === 'pre' || kind === 'break') {
    for (const p16 of [0, 6, 10]) {
      const t = t0 + p16 / 4;
      for (const m of voiceChord(chordInSection(sec, t), 67, 60, 76, 3)) out.push({ t, d: 0.35, inst: 'stab', midi: m, vel: 0.3 + 0.2 * e });
    }
  }
  if (fill) for (let i = 0; i < 4; i++) push(c, 'tom', 12 + i, 0.5 + i * 0.1, [52, 50, 47, 45][i], 0.3);
  if (barIn === 0 && kind !== 'intro') push(c, 'crash', 0, kind === 'chorus' ? 0.6 : 0.4, 0, 2);
  if (barIn === sec.bars - 1 && c.next?.kind === 'chorus') out.push({ t: t0, d: 4, inst: 'sweep', midi: 0, vel: 0.4 });
}

function swingTime(t: number, swing: number): number {
  const s16 = t * 4;
  const i = Math.round(s16);
  if (Math.abs(s16 - i) < 1e-6 && (i & 1) === 1) return t + swing * 0.25;
  return t;
}

/** All note events of one bar (absolute song beats, sorted). Deterministic for (plan, bar). */
export function renderBar(plan: SongPlan, bar: number): NoteEvent[] {
  if (bar < 0 || bar >= plan.totalBars) return [];
  const sec = sectionAtBar(plan, bar);
  const c: BarCtx = {
    plan, sec, bar, barIn: bar - sec.startBar, t0: bar * BEATS_PER_BAR,
    rng: new Random(hash32(plan.seed, plan.station, bar, 0xba7)),
    out: [], next: plan.sections[sec.index + 1] ?? null, last: bar === plan.totalBars - 1,
  };
  if (plan.station === 0) cityBar(c);
  else marketBar(c);
  for (const n of melodyFor(plan, sec)) {
    if (n.t >= c.t0 - 1e-9 && n.t < c.t0 + BEATS_PER_BAR - 1e-9) c.out.push({ ...n });
  }
  if (plan.swing > 0) for (const ev of c.out) ev.t = swingTime(ev.t, plan.swing);
  c.out.sort((a, b) => a.t - b.t || a.midi - b.midi);
  return c.out;
}

export function renderSong(plan: SongPlan): NoteEvent[] {
  const all: NoteEvent[] = [];
  for (let b = 0; b < plan.totalBars; b++) all.push(...renderBar(plan, b));
  return all;
}

// ---------------------------------------------------------------------------------------------------------
// Melody

interface RhythmNote {
  pos: number;  // 16th within a 2-bar phrase (0..31)
  len: number;  // 16ths
}

interface Cell {
  c: readonly (readonly [number, number])[];
  d: number;
  sync: boolean;
}

const CELLS: readonly Cell[] = [
  { c: [], d: 0, sync: false },
  { c: [[0, 4]], d: 1, sync: false },
  { c: [[0, 2], [2, 2]], d: 2, sync: false },
  { c: [[0, 3], [3, 1]], d: 2, sync: false },
  { c: [[2, 2]], d: 1, sync: true },
  { c: [[0, 1], [1, 1], [2, 2]], d: 3, sync: false },
  { c: [[0, 2], [2, 1], [3, 1]], d: 3, sync: false },
  { c: [[1, 3]], d: 1, sync: true },
  { c: [[0, 1], [1, 1], [2, 1], [3, 1]], d: 4, sync: false },
  { c: [[3, 1]], d: 1, sync: true },
];

function makeRhythm(rng: Random, density: number, sync: number, legato: boolean): RhythmNote[] {
  const weights = CELLS.map((cell) => Math.exp(-((cell.d - density) ** 2) / 1.1) * (cell.sync ? 0.4 + sync * 1.6 : 1));
  const notes: RhythmNote[] = [];
  for (let beat = 0; beat < 8; beat++) {
    if (beat === 7 && rng.chance(0.75)) continue;
    if (beat === 3 && rng.chance(0.3)) continue;
    const cell = rng.weighted(CELLS, weights);
    for (const [o, l] of cell.c) notes.push({ pos: beat * 4 + o, len: l });
  }
  if (notes.length === 0 || notes[0].pos >= 4) notes.unshift({ pos: 0, len: 4 });
  if (legato) {
    for (let i = 0; i < notes.length; i++) {
      const next = i + 1 < notes.length ? notes[i + 1].pos : 32;
      notes[i].len = Math.max(notes[i].len, Math.min(next - notes[i].pos, 8));
    }
  }
  for (const n of notes) n.len = Math.max(1, Math.min(n.len, 32 - n.pos));
  return notes;
}

function makeContour(rng: Random, n: number): number[] {
  const out: number[] = [];
  let dir = 1;
  for (let i = 0; i < n; i++) {
    if (i % 6 === 0) dir = rng.sign();
    const r = rng.next();
    const mag = r < 0.18 ? 0 : r < 0.7 ? 1 : r < 0.92 ? 2 : 3;
    out.push(mag * dir * (rng.chance(0.28) ? -1 : 1));
  }
  return out;
}

export function melodyScale(plan: SongPlan, style: StationStyle = STYLES[plan.station]): number[] {
  if (style.pentatonic) return scalePcs(plan.key, plan.mode === 'major' ? MAJOR_PENTATONIC : MINOR_PENTATONIC);
  return scalePcs(plan.key, scaleSteps(plan.mode));
}

const melodyCache = new WeakMap<SongPlan, Map<number, NoteEvent[]>>();

/** Lead melody of one section (cached per plan; absolute song beats, before swing). */
export function melodyFor(plan: SongPlan, sec: SectionPlan): NoteEvent[] {
  let byPlan = melodyCache.get(plan);
  if (!byPlan) {
    byPlan = new Map();
    melodyCache.set(plan, byPlan);
  }
  let notes = byPlan.get(sec.index);
  if (!notes) {
    notes = buildMelody(plan, sec);
    byPlan.set(sec.index, notes);
  }
  return notes;
}

function buildMelody(plan: SongPlan, sec: SectionPlan): NoteEvent[] {
  const style = STYLES[plan.station];
  if (!style.melodyKinds.includes(sec.kind)) return [];
  const ki = SECTION_KINDS.indexOf(sec.kind);
  const motifRng = new Random(hash32(plan.seed, plan.station, ki, 0x3e1));
  const density = style.melodyDensity[sec.kind] ?? 1.5;
  const rhythmA = makeRhythm(motifRng, density, style.syncopation, style.legato);
  const rhythmB = makeRhythm(motifRng, density * 0.9, style.syncopation, style.legato);
  const contour = makeContour(motifRng, 24);
  const varRng = new Random(hash32(plan.seed, plan.station, ki, sec.occurrence, 0x7a2));
  const scale = melodyScale(plan, style);
  const [lo, hi] = style.melodyRange;
  const inScale = (pcs: readonly number[]) => {
    const f = pcs.filter((x) => scale.includes(x));
    return f.length ? f : scale;
  };
  const out: NoteEvent[] = [];
  let prev = nearestWithPc((lo + hi) / 2, inScale(sec.slots[0].chord.pcs), lo, hi);
  const phrases = Math.max(1, Math.floor(sec.bars / 2));
  for (let ph = 0; ph < phrases; ph++) {
    const base = (sec.startBar + ph * 2) * BEATS_PER_BAR;
    const lastPhrase = ph === phrases - 1;
    const rhythm = ph % 2 === 0 ? rhythmA : rhythmB;
    let ci = 0;
    for (const r of rhythm) {
      if (lastPhrase && r.pos >= 24) break;
      const t = base + r.pos / 4;
      const chord = chordInSection(sec, t);
      const strong = r.pos % 8 === 0;
      let delta = contour[(ci + ph * 3) % contour.length];
      ci++;
      if ((prev > hi - 3 && delta > 0) || (prev < lo + 3 && delta < 0)) delta = -delta;
      const target = stepInScale(prev, delta, scale);
      let m = nearestWithPc(target, strong ? inScale(chord.pcs) : scale, lo, hi);
      if (sec.occurrence > 0 && !strong && varRng.chance(0.22)) m = nearestWithPc(stepInScale(m, varRng.sign(), scale), scale, lo, hi);
      const len = lastPhrase ? Math.min(r.len, 24 - r.pos) : r.len;
      const ev: NoteEvent = {
        t,
        d: Math.max(0.12, (len / 4) * (style.legato ? 0.95 : 0.8)),
        inst: 'lead',
        midi: m,
        vel: clamp((strong ? 0.78 : 0.66) + varRng.range(-0.05, 0.05), 0.2, 1),
      };
      if (style.pentatonic && strong && r.len >= 3 && varRng.chance(0.4)) ev.slide = varRng.chance(0.6) ? 2 : 1;
      out.push(ev);
      prev = m;
    }
    if (lastPhrase) {
      const t = base + 6;
      const chord = chordInSection(sec, t);
      const stable = [chord.root, chord.pcs[1]].filter((x) => scale.includes(x));
      const m = nearestWithPc(prev, stable.length ? stable : inScale(chord.pcs), lo, hi);
      const ev: NoteEvent = { t, d: 1.9, inst: 'lead', midi: m, vel: 0.72 };
      if (style.pentatonic) ev.slide = 1;
      out.push(ev);
    }
  }
  return out;
}
