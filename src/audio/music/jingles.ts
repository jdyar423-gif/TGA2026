// Short original station-ID jingles played between songs (no voice). The motifs spell the dial positions:
//  FM 91.3 → scale degrees 9-1-3 on FM bells over a maj9 swell;
//  AM 1062 → 1-(0 = rest)-6-2 as square-lead stabs after a tom lead-in, ending on a big tonic hit.
// Each seed transposes and re-rhythms the motif so the ID is recognisable but never identical.

import { Random, hash32 } from '../util/rng';
import type { NoteEvent } from './sequencer';
import type { StationId } from './styles';
import { nearestWithPc, resolveChord, voiceChord } from './theory';

export interface Jingle {
  station: StationId;
  seed: number;
  bpm: number;
  beats: number;
  key: number;
  events: NoteEvent[];
}

const FM_RHYTHMS: readonly (readonly (readonly [number, number])[])[] = [
  [[0, 0.5], [0.5, 0.5], [1, 2.5]],
  [[0, 0.75], [0.75, 0.25], [1, 2.5]],
  [[0, 1 / 3], [1 / 3, 1 / 3], [2 / 3, 2.8]],
];

const AM_RHYTHMS: readonly (readonly number[])[] = [
  [1, 1.5, 2, 2.5],
  [1, 1.75, 2, 2.75],
  [1, 1.5, 1.75, 2.5],
];

export function generateJingle(station: StationId, seed: number): Jingle {
  const rng = new Random(hash32(seed, station, 0x91e));
  const events: NoteEvent[] = [];
  if (station === 0) {
    const key = rng.pick([0, 2, 3, 5, 7, 8, 10]);
    const top = 72 + key;
    const motif = [top + 2, top, top + 4];
    const rh = rng.pick(FM_RHYTHMS);
    motif.forEach((m, i) => events.push({ t: rh[i][0], d: rh[i][1], inst: 'bell', midi: m, vel: 0.5 + i * 0.08 }));
    const at = rh[2][0];
    const chord = resolveChord(key, 'major', 'Imaj9');
    for (const m of voiceChord(chord, 64, 53, 76, 4)) events.push({ t: at, d: 2.6, inst: 'ep', midi: m, vel: 0.42 });
    events.push({ t: at, d: 2.6, inst: 'bass', midi: nearestWithPc(40, [chord.root], 31, 50), vel: 0.55 });
    events.push({ t: 0, d: 1, inst: 'sweep', midi: 0, vel: 0.22 });
    if (rng.chance(0.5)) motif.forEach((m, i) => events.push({ t: 2 + rh[i][0] * 0.5, d: 0.5, inst: 'bell', midi: m + 12, vel: 0.22 }));
    events.sort((a, b) => a.t - b.t || a.midi - b.midi);
    return { station, seed, bpm: 96, beats: 4, key, events };
  }
  const key = rng.pick([0, 2, 5, 7, 9]);
  const root = 72 + key;
  if (rng.chance(0.5)) [52, 50, 47, 45].forEach((m, i) => events.push({ t: i * 0.25, d: 0.25, inst: 'tom', midi: m, vel: 0.5 + i * 0.1 }));
  else [0, 0.25, 0.5, 0.75].forEach((t, i) => events.push({ t, d: 0.1, inst: 'clap', midi: 0, vel: 0.4 + i * 0.12 }));
  const rh = rng.pick(AM_RHYTHMS);
  // "1 0 6 2": root, a rest for the zero, sixth, second (an octave up)
  const motif: (number | null)[] = [root, null, root + 9, root + 14];
  motif.forEach((m, i) => {
    if (m === null) return;
    events.push({ t: rh[i], d: 0.4, inst: 'lead', midi: m, vel: 0.75 });
    events.push({ t: rh[i], d: 0.2, inst: 'arp', midi: m + 12 > 96 ? m : m + 12, vel: 0.25 });
  });
  const hit = 3;
  const chord = resolveChord(key, 'major', 'I');
  for (const m of voiceChord(chord, 67, 60, 76, 3)) events.push({ t: hit, d: 1.5, inst: 'stab', midi: m, vel: 0.55 });
  events.push({ t: hit, d: 1.5, inst: 'lead', midi: root + 4, vel: 0.8, slide: 2 });
  events.push({ t: hit, d: 1.5, inst: 'bass', midi: nearestWithPc(40, [chord.root], 31, 50), vel: 0.85 });
  events.push({ t: hit, d: 0.2, inst: 'kick', midi: 0, vel: 0.95 });
  events.push({ t: hit, d: 2, inst: 'crash', midi: 0, vel: 0.55 });
  events.sort((a, b) => a.t - b.t || a.midi - b.midi);
  return { station, seed, bpm: 128, beats: 5, key, events };
}
