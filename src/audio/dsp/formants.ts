// Vowel formants and Mandarin-like tone contours for the unintelligible synthetic voices
// (crowd chatter, hawker calls, pedestrian shouts, temple chanting). No real words are ever produced.

export type Vowel = 'a' | 'e' | 'i' | 'o' | 'u' | 'ae' | 'er';

/** Adult male F1, F2, F3 in Hz (female/child voices scale these up ~15-25%). */
export const VOWEL_FORMANTS: Readonly<Record<Vowel, readonly [number, number, number]>> = {
  a: [750, 1150, 2500],
  e: [500, 1850, 2550],
  i: [290, 2250, 3000],
  o: [520, 860, 2450],
  u: [320, 800, 2300],
  ae: [660, 1700, 2450],
  er: [480, 1350, 1700],
};

export const VOWELS: readonly Vowel[] = ['a', 'e', 'i', 'o', 'u', 'ae', 'er'];

/**
 * Relative pitch at start / middle / end of a syllable, shaped like the four Mandarin tones plus the
 * neutral tone; random sequences give speech-like Taiwanese Mandarin prosody without any words.
 */
export const TONE_CONTOURS: readonly (readonly [number, number, number])[] = [
  [1.12, 1.12, 1.11],
  [0.9, 0.98, 1.14],
  [0.93, 0.8, 0.96],
  [1.18, 1.02, 0.82],
  [0.97, 0.95, 0.93],
];
