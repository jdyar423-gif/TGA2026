// A station's endless, deterministic programme: song, jingle, song, jingle, ... (pure).

import { hash32 } from '../util/rng';
import { generateJingle, type Jingle } from './jingles';
import { planSong, songSeconds, type SongPlan } from './sequencer';
import type { StationId } from './styles';

export const SONG_TAIL = 1.4;    // seconds of release after the last bar before the jingle
export const JINGLE_TAIL = 0.7;

export interface ProgramItem {
  kind: 'song' | 'jingle';
  index: number;      // position in the programme
  ordinal: number;    // n-th song / n-th jingle
  seconds: number;
  bpm: number;
  song: SongPlan | null;
  jingle: Jingle | null;
}

export class RadioProgram {
  private readonly cache = new Map<number, ProgramItem>();

  constructor(readonly station: StationId, readonly seed: number) {}

  item(index: number): ProgramItem {
    const i = Math.max(0, Math.floor(index));
    const hit = this.cache.get(i);
    if (hit) return hit;
    const ordinal = i >> 1;
    let it: ProgramItem;
    if (i % 2 === 0) {
      const song = planSong(this.station, hash32(this.seed, ordinal, 0x50));
      it = { kind: 'song', index: i, ordinal, seconds: songSeconds(song) + SONG_TAIL, bpm: song.bpm, song, jingle: null };
    } else {
      const jingle = generateJingle(this.station, hash32(this.seed, ordinal, 0x11));
      it = { kind: 'jingle', index: i, ordinal, seconds: (jingle.beats * 60) / jingle.bpm + JINGLE_TAIL, bpm: jingle.bpm, song: null, jingle };
    }
    this.cache.set(i, it);
    if (this.cache.size > 8) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    return it;
  }
}
