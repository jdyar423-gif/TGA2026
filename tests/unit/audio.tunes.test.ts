import { describe, expect, it } from 'vitest';
import { flattenTune, parseNote, parseVoice, TUNES, type Tune, type TuneVoice } from '../../src/audio/tunes';

const VOICES: TuneVoice[] = ['lead', 'tine', 'sparkle', 'bass'];
const pc = (m: number) => ((m % 12) + 12) % 12;

describe('garbage-truck tune tables', () => {
  it('parses note names', () => {
    expect(parseNote('C4')).toBe(60);
    expect(parseNote('A4')).toBe(69);
    expect(parseNote('Bb4')).toBe(70);
    expect(parseNote('D#5')).toBe(75);
    expect(parseNote('G#4')).toBe(68);
    expect(parseNote('Eb6')).toBe(87);
    expect(() => parseNote('H4')).toThrow();
    expect(() => parseNote('C')).toThrow();
  });

  it('rejects bars that do not add up to the meter', () => {
    expect(() => parseVoice('C4/2 D4/2 | E4/3', 4, 2)).toThrow(/bar 2/);
    expect(() => parseVoice('C4/x', 4, 2)).toThrow();
    expect(parseVoice('C4/2 r/2 | E4/4', 4, 2).notes).toEqual([
      { t: 0, d: 1, m: 60 },
      { t: 2, d: 2, m: 64 },
    ]);
  });

  for (const tune of Object.values(TUNES) as Tune[]) {
    describe(tune.title, () => {
      it('has valid, sorted, in-range notes inside the loop', () => {
        expect(tune.bars).toBeGreaterThanOrEqual(8);
        expect(tune.lengthBeats).toBe(tune.bars * tune.beatsPerBar);
        for (const v of VOICES) {
          const notes = tune.voices[v];
          for (let i = 0; i < notes.length; i++) {
            const n = notes[i];
            expect(n.d).toBeGreaterThan(0);
            expect(n.t).toBeGreaterThanOrEqual(0);
            expect(n.t + n.d).toBeLessThanOrEqual(tune.lengthBeats + 1e-9);
            expect(Number.isInteger(n.m)).toBe(true);
            expect(n.m).toBeGreaterThanOrEqual(40);
            expect(n.m).toBeLessThanOrEqual(96);
            if (i > 0) expect(n.t).toBeGreaterThanOrEqual(notes[i - 1].t);
          }
        }
      });

      it('lead voice is monophonic', () => {
        const lead = tune.voices.lead;
        for (let i = 1; i < lead.length; i++) expect(lead[i - 1].t + lead[i - 1].d).toBeLessThanOrEqual(lead[i].t + 1e-9);
      });

      it('accompaniment and long melody notes fit the annotated harmony', () => {
        const barOf = (t: number) => Math.min(tune.bars - 1, Math.floor(t / tune.beatsPerBar + 1e-9));
        for (const v of ['tine', 'sparkle', 'bass'] as const) {
          for (const n of tune.voices[v]) {
            const chord = tune.chords[barOf(n.t)];
            if (chord) expect(chord, `${v} ${n.m} in bar ${barOf(n.t) + 1}`).toContain(pc(n.m));
          }
        }
        for (const n of tune.voices.lead) {
          const chord = tune.chords[barOf(n.t)];
          if (chord && n.d >= 1) expect(chord, `lead ${n.m} in bar ${barOf(n.t) + 1}`).toContain(pc(n.m));
        }
      });

      it('flattens all voices in time order', () => {
        const flat = flattenTune(tune);
        expect(flat.length).toBe(VOICES.reduce((s, v) => s + tune.voices[v].length, 0));
        for (let i = 1; i < flat.length; i++) expect(flat[i].t).toBeGreaterThanOrEqual(flat[i - 1].t);
      });
    });
  }

  it('Für Elise opens with the recognisable E-D#-E-D#-E-B-D-C-A motif', () => {
    const lead = TUNES.elise.voices.lead.slice(0, 9).map((n) => n.m - TUNES.elise.transpose);
    expect(lead).toEqual([76, 75, 76, 75, 76, 71, 74, 72, 69]);
    expect(TUNES.elise.beatsPerBar).toBe(3);
  });

  it("A Maiden's Prayer opens with the rising E-flat arpeggio to a long G6", () => {
    const lead = TUNES.prayer.voices.lead;
    expect(lead.slice(0, 6).map((n) => n.m)).toEqual([70, 75, 79, 82, 87, 91]);
    expect(lead[5].d).toBeCloseTo(1.5, 6);
    expect(pc(TUNES.prayer.voices.bass[0].m)).toBe(3); // E-flat
  });
});
