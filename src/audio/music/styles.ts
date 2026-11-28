// The two original procedural radio stations. Everything here is data: the sequencer reads it.
//  0 「城市夜曲 FM 91.3」 generative city-pop / lo-fi: maj7/m7 progressions, FM electric piano, soft drums, bass.
//  1 「夜市電台 AM 1062」 Taiwanese night-market "electric float" (電子花車) style: four-on-the-floor kick,
//    pentatonic square lead with slides, bright square arps, octave disco bass.

import type { RadioStationInfo } from '../types';
import type { Mode } from './theory';

export type StationId = 0 | 1;
export type SectionKind = 'intro' | 'verse' | 'pre' | 'chorus' | 'bridge' | 'break' | 'outro';
export const SECTION_KINDS: readonly SectionKind[] = ['intro', 'verse', 'pre', 'chorus', 'bridge', 'break', 'outro'];

export interface ProgSpec {
  chords: readonly string[];  // roman numerals relative to the song key
  perBar: 1 | 2;
}

export interface FormSpec {
  kind: SectionKind;
  bars: number;
}

export interface StationStyle {
  id: StationId;
  bpm: readonly [number, number];
  keys: readonly number[];
  minorChance: number;
  swing: readonly [number, number];
  forms: readonly (readonly FormSpec[])[];
  progressions: Readonly<Record<Mode, Partial<Record<SectionKind, readonly ProgSpec[]>>>>;
  energy: Readonly<Record<SectionKind, number>>;
  melodyKinds: readonly SectionKind[];
  melodyRange: readonly [number, number];
  melodyDensity: Partial<Record<SectionKind, number>>;
  syncopation: number;
  pentatonic: boolean;
  legato: boolean;
}

const p = (chords: string, perBar: 1 | 2 = 1): ProgSpec => ({ chords: chords.split(' '), perBar });
const form = (spec: string): FormSpec[] =>
  spec.split(' ').map((tok) => {
    const m = /^([a-z]+)(\d+)$/.exec(tok);
    if (!m) throw new Error(`bad form token ${tok}`);
    return { kind: m[1] as SectionKind, bars: Number(m[2]) };
  });

export const CITY_POP: StationStyle = {
  id: 0,
  bpm: [78, 104],
  keys: [0, 2, 3, 5, 7, 8, 10],
  minorChance: 0.18,
  swing: [0, 0.14],
  forms: [
    form('intro4 verse8 pre4 chorus8 verse8 pre4 chorus8 outro4'),
    form('intro4 verse8 chorus8 break4 verse8 chorus8 chorus8 outro4'),
    form('intro2 verse8 verse8 chorus8 bridge8 chorus8 outro4'),
  ],
  progressions: {
    major: {
      intro: [p('Imaj7 IVmaj7 Imaj7 IVmaj7'), p('IVmaj7 iii7 ii7 V7sus4')],
      verse: [p('Imaj7 vi7 ii7 V7'), p('IVmaj7 iii7 ii7 Imaj7'), p('Imaj7 iii7 IVmaj7 V7sus4'), p('vi7 ii7 V7 Imaj7'), p('Imaj9 IVmaj7 iii7 vi7')],
      pre: [p('ii7 iii7 IVmaj7 V7sus4'), p('IVmaj7 V7 iii7 vi7'), p('ii7 V7 iii7 VI7')],
      chorus: [p('IVmaj7 V7 iii7 vi7'), p('Imaj7 vi7 ii7 V7'), p('IVmaj7 III7 vi7 I7'), p('ii7 V7 Imaj7 VI7', 2)],
      bridge: [p('bVImaj7 bVII7 Imaj7 Imaj7'), p('iv6 iv6 Imaj7 vi7'), p('IVmaj7 iv6 iii7 VI7')],
      break: [p('ii7 V7 ii7 V7')],
      outro: [p('IVmaj7 iii7 ii7 Imaj7'), p('Imaj7 IVmaj7 Imaj7 IVmaj7')],
    },
    minor: {
      intro: [p('i7 iv7 i7 iv7')],
      verse: [p('i7 iv7 VII7 IIImaj7'), p('VImaj7 v7 iv7 i7'), p('i9 iv9 i9 VImaj7')],
      pre: [p('iv7 v7 VImaj7 VII7')],
      chorus: [p('VImaj7 VII7 IIImaj7 VImaj7'), p('iv7 VII7 IIImaj7 VImaj7'), p('i7 iv7 VII7 IIImaj7')],
      bridge: [p('VImaj7 VImaj7 v7 v7')],
      break: [p('iv7 v7 iv7 v7')],
      outro: [p('VImaj7 VII7 i9 i9')],
    },
  },
  energy: { intro: 0.3, verse: 0.55, pre: 0.65, chorus: 0.85, bridge: 0.5, break: 0.45, outro: 0.3 },
  melodyKinds: ['verse', 'pre', 'chorus', 'bridge'],
  melodyRange: [67, 86],
  melodyDensity: { verse: 1.3, pre: 1.5, chorus: 1.8, bridge: 1.2 },
  syncopation: 0.55,
  pentatonic: false,
  legato: true,
};

export const NIGHT_MARKET: StationStyle = {
  id: 1,
  bpm: [122, 138],
  keys: [0, 2, 3, 5, 7, 9, 10],
  minorChance: 0.45,
  swing: [0, 0],
  forms: [
    form('intro4 verse8 chorus8 verse8 chorus8 bridge4 chorus8 outro2'),
    form('intro4 chorus8 verse8 chorus8 break4 chorus8 outro4'),
  ],
  progressions: {
    major: {
      intro: [p('I IV V I')],
      verse: [p('I vi IV V'), p('I V vi iii IV I IV V'), p('I IV V I')],
      pre: [p('IV V IV V')],
      chorus: [p('IV V iii vi'), p('vi IV I V'), p('I vi IV V7')],
      bridge: [p('ii V I vi'), p('IV IV V V')],
      break: [p('vi IV V I')],
      outro: [p('IV V I I')],
    },
    minor: {
      intro: [p('i VI VII i')],
      verse: [p('i VI III VII'), p('i iv VII III'), p('i VI iv V')],
      pre: [p('iv V iv V')],
      chorus: [p('VI VII i i'), p('iv V i VI'), p('i VII VI V')],
      bridge: [p('iv iv V V')],
      break: [p('i VII VI VII')],
      outro: [p('VI VII i i')],
    },
  },
  energy: { intro: 0.5, verse: 0.7, pre: 0.75, chorus: 0.95, bridge: 0.6, break: 0.55, outro: 0.5 },
  melodyKinds: ['verse', 'pre', 'chorus', 'bridge'],
  melodyRange: [69, 89],
  melodyDensity: { verse: 2, pre: 2.2, chorus: 2.6, bridge: 1.6 },
  syncopation: 0.35,
  pentatonic: true,
  legato: false,
};

export const STYLES: Readonly<Record<StationId, StationStyle>> = { 0: CITY_POP, 1: NIGHT_MARKET };

export const RADIO_STATIONS: readonly RadioStationInfo[] = [
  { id: 0, nameKey: 'radio.station.cityNocturne', freq: 'FM 91.3', names: { 'zh-TW': '城市夜曲', en: 'City Nocturne' } },
  { id: 1, nameKey: 'radio.station.nightMarket', freq: 'AM 1062', names: { 'zh-TW': '夜市電台', en: 'Night Market Radio' } },
];

export function isStationId(n: number | null): n is StationId {
  return n === 0 || n === 1;
}
