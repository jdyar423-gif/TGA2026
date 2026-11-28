import { describe, expect, it } from 'vitest';
import { generateJingle } from '../../src/audio/music/jingles';
import { RadioProgram } from '../../src/audio/music/program';
import {
  BEATS_PER_BAR, chordAtBeat, melodyFor, melodyScale, planSong, renderBar, renderSong, songSeconds, type NoteEvent,
} from '../../src/audio/music/sequencer';
import { RADIO_STATIONS, STYLES, type StationId } from '../../src/audio/music/styles';
import { CHORD_INTERVALS, nearestWithPc, parseChordSymbol, pc, resolveChord, stepInScale, voiceChord } from '../../src/audio/music/theory';

const STATIONS: StationId[] = [0, 1];

describe('music theory', () => {
  it('parses roman-numeral chord symbols', () => {
    expect(parseChordSymbol('Imaj7')).toMatchObject({ degree: 0, alter: 0, quality: 'maj7' });
    expect(parseChordSymbol('vi7')).toMatchObject({ degree: 5, quality: 'm7' });
    expect(parseChordSymbol('V7sus4')).toMatchObject({ degree: 4, quality: '7sus4' });
    expect(parseChordSymbol('bVII7')).toMatchObject({ degree: 6, alter: -1, quality: '7' });
    expect(parseChordSymbol('iv6')).toMatchObject({ degree: 3, quality: 'm6' });
    expect(() => parseChordSymbol('IX')).toThrow();
    expect(() => parseChordSymbol('Imaj13')).toThrow();
  });

  it('resolves chords in a key', () => {
    expect(resolveChord(0, 'major', 'V7').pcs).toEqual([7, 11, 2, 5]);
    expect(resolveChord(0, 'major', 'ii7').pcs).toEqual([2, 5, 9, 0]);
    expect(resolveChord(9, 'minor', 'VII').pcs).toEqual([7, 11, 2]);
    expect(resolveChord(0, 'major', 'bVImaj7').root).toBe(8);
  });

  it('voices chords rootless and in range', () => {
    const v = voiceChord(resolveChord(0, 'major', 'Imaj7'), 64, 53, 76, 4);
    expect(v.length).toBe(3);
    for (const m of v) expect(m).toBeGreaterThanOrEqual(53);
    for (const m of v) expect(m).toBeLessThanOrEqual(76);
    expect(v.map(pc).sort((a, b) => a - b)).toEqual([4, 7, 11]);
  });

  it('snaps and steps inside a scale', () => {
    const cMaj = [0, 2, 4, 5, 7, 9, 11];
    expect(nearestWithPc(61, cMaj)).toBe(60);
    expect(stepInScale(60, 2, cMaj)).toBe(64);
    expect(stepInScale(60, -1, cMaj)).toBe(59);
  });
});

function checkEvents(evs: NoteEvent[], bar: number): void {
  for (const e of evs) {
    expect(Number.isFinite(e.t)).toBe(true);
    expect(e.t).toBeGreaterThanOrEqual(bar * BEATS_PER_BAR - 1e-9);
    expect(e.t).toBeLessThan((bar + 1) * BEATS_PER_BAR + 0.1);
    expect(e.d).toBeGreaterThan(0);
    expect(e.vel).toBeGreaterThan(0);
    expect(e.vel).toBeLessThanOrEqual(1);
    expect(Number.isInteger(e.midi)).toBe(true);
    expect(e.midi).toBeGreaterThanOrEqual(0);
    expect(e.midi).toBeLessThanOrEqual(108);
  }
}

describe('generative sequencer', () => {
  for (const station of STATIONS) {
    describe(`station ${station} (${RADIO_STATIONS[station].freq})`, () => {
      it('is deterministic per seed', () => {
        const a = planSong(station, 1234);
        const b = planSong(station, 1234);
        expect(b).toEqual(a);
        expect(renderSong(planSong(station, 1234))).toEqual(renderSong(a));
        // random access: rendering a bar alone equals the same bar within a full render
        const bar = Math.floor(a.totalBars / 2);
        expect(renderBar(planSong(station, 1234), bar)).toEqual(renderBar(a, bar));
      });

      it('different seeds give different songs (non-repeating)', () => {
        const sigs = new Set<string>();
        for (let s = 1; s <= 8; s++) {
          const p = planSong(station, s * 7919);
          const mel = renderSong(p).filter((e) => e.inst === 'lead').slice(0, 24).map((e) => e.midi).join(',');
          sigs.add(`${p.bpm}|${p.key}|${p.mode}|${mel}`);
        }
        expect(sigs.size).toBe(8);
      });

      it('plans contiguous sections with full chord coverage', () => {
        for (let s = 0; s < 10; s++) {
          const p = planSong(station, s);
          const style = STYLES[station];
          expect(p.bpm).toBeGreaterThanOrEqual(style.bpm[0]);
          expect(p.bpm).toBeLessThanOrEqual(style.bpm[1]);
          let bar = 0;
          for (const sec of p.sections) {
            expect(sec.startBar).toBe(bar);
            let beat = sec.startBar * BEATS_PER_BAR;
            for (const slot of sec.slots) {
              expect(slot.beat).toBeCloseTo(beat, 9);
              beat += slot.beats;
            }
            expect(beat).toBeCloseTo((sec.startBar + sec.bars) * BEATS_PER_BAR, 9);
            bar += sec.bars;
          }
          expect(bar).toBe(p.totalBars);
          expect(songSeconds(p)).toBeGreaterThan(60);
          expect(songSeconds(p)).toBeLessThan(200);
        }
      });

      it('renders valid events for every bar', () => {
        for (const seed of [3, 99]) {
          const p = planSong(station, seed);
          for (let b = 0; b < p.totalBars; b++) checkEvents(renderBar(p, b), b);
          expect(renderBar(p, -1)).toEqual([]);
          expect(renderBar(p, p.totalBars)).toEqual([]);
        }
      });

      it('keeps the melody in the station scale with chord tones on strong beats', () => {
        for (let seed = 0; seed < 12; seed++) {
          const p = planSong(station, seed);
          const scale = melodyScale(p);
          for (const sec of p.sections) {
            for (const n of melodyFor(p, sec)) {
              expect(scale).toContain(pc(n.midi));
              const pos16 = Math.round((n.t - Math.floor(n.t / BEATS_PER_BAR) * BEATS_PER_BAR) * 4);
              if (pos16 % 8 === 0) {
                const chord = chordAtBeat(p, n.t);
                const tones = chord.pcs.filter((x) => scale.includes(x));
                if (tones.length) expect(tones, `seed ${seed} beat ${n.t}`).toContain(pc(n.midi));
              }
            }
          }
        }
      });

      it('repeated sections reuse their motif (coherence)', () => {
        let compared = 0;
        for (let seed = 0; seed < 20 && compared < 5; seed++) {
          const p = planSong(station, seed);
          const chorus = p.sections.filter((s) => s.kind === 'chorus');
          if (chorus.length < 2) continue;
          const rhythm = (i: number) => melodyFor(p, chorus[i]).map((n) => +(n.t - chorus[i].startBar * BEATS_PER_BAR).toFixed(3));
          expect(rhythm(1)).toEqual(rhythm(0));
          compared++;
        }
        expect(compared).toBeGreaterThan(0);
      });
    });
  }

  it('city-pop uses seventh-chord colour and a swung-or-straight soft groove', () => {
    const p = planSong(0, 42);
    const qualities = new Set(p.sections.flatMap((s) => s.slots.map((x) => x.chord.quality)));
    expect([...qualities].some((q) => CHORD_INTERVALS[q].length >= 4)).toBe(true);
    const evs = renderSong(p);
    expect(evs.some((e) => e.inst === 'ep')).toBe(true);
    expect(evs.some((e) => e.inst === 'bass')).toBe(true);
    expect(evs.some((e) => e.inst === 'arp')).toBe(false);
  });

  it('night-market station has four-on-the-floor kicks and bright arps', () => {
    for (const seed of [5, 6, 7]) {
      const p = planSong(1, seed);
      for (const sec of p.sections) {
        if (sec.kind !== 'verse' && sec.kind !== 'chorus') continue;
        const bar = sec.startBar + 1;
        const kicks = renderBar(p, bar).filter((e) => e.inst === 'kick').map((e) => e.t - bar * BEATS_PER_BAR);
        for (const beat of [0, 1, 2, 3]) expect(kicks).toContain(beat);
      }
      expect(renderSong(p).some((e) => e.inst === 'arp')).toBe(true);
    }
  });
});

describe('jingles and programme', () => {
  it('jingles are deterministic, short and valid', () => {
    for (const station of STATIONS) {
      for (let seed = 0; seed < 6; seed++) {
        const j = generateJingle(station, seed);
        expect(generateJingle(station, seed)).toEqual(j);
        const secs = (j.beats * 60) / j.bpm;
        expect(secs).toBeGreaterThan(1.5);
        expect(secs).toBeLessThan(4);
        for (const e of j.events) {
          expect(e.t).toBeGreaterThanOrEqual(0);
          expect(e.t).toBeLessThan(j.beats);
          expect(e.vel).toBeGreaterThan(0);
        }
      }
    }
  });

  it('FM 91.3 jingle spells 9-1-3 and AM 1062 spells 1-(0)-6-2', () => {
    const fm = generateJingle(0, 3);
    const bells = fm.events.filter((e) => e.inst === 'bell').slice(0, 3).map((e) => e.midi);
    expect([bells[0] - bells[1], bells[2] - bells[1]]).toEqual([2, 4]);
    const am = generateJingle(1, 3);
    const lead = am.events.filter((e) => e.inst === 'lead').map((e) => e.midi);
    expect([lead[1] - lead[0], lead[2] - lead[0]]).toEqual([9, 14]);
  });

  it('alternates songs and jingles deterministically', () => {
    const a = new RadioProgram(1, 77);
    const b = new RadioProgram(1, 77);
    for (let i = 0; i < 6; i++) {
      const it = a.item(i);
      expect(it.kind).toBe(i % 2 === 0 ? 'song' : 'jingle');
      expect(it.seconds).toBeGreaterThan(1);
      expect(b.item(i).seconds).toBeCloseTo(it.seconds, 9);
    }
    expect(a.item(0).song).toEqual(b.item(0).song);
    expect(a.item(0).song?.seed).not.toBe(a.item(2).song?.seed);
  });
});
