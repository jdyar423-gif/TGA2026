// Credits shown in game (menus.ts). CREDITS.md must list the same entries (tests/unit/credits.test.ts).
// name: shown verbatim (proper nouns) or nameKey: i18n key; licKey: i18n key with the role and licence;
// compact: also listed on the pause screen's short receipt.
export interface CreditEntry { section: 'data' | 'type' | 'software' | 'music'; name?: string; nameKey?: string; licKey: string; compact: boolean }

export const CREDITS: readonly CreditEntry[] = [
  { section: 'data', name: '© OpenStreetMap contributors', licKey: 'credits.osm', compact: true },
  { section: 'data', nameKey: 'credits.tpe.name', licKey: 'credits.tpe', compact: true },
  { section: 'type', name: 'Noto Sans TC', licKey: 'credits.font', compact: true },
  { section: 'software', name: 'three.js', licKey: 'credits.three', compact: true },
  { section: 'software', name: 'Rapier', licKey: 'credits.rapier', compact: true },
  { section: 'software', name: 'Vite', licKey: 'credits.vite', compact: false },
  { section: 'software', name: 'Playwright', licKey: 'credits.playwright', compact: false },
  { section: 'music', nameKey: 'credits.elise.name', licKey: 'credits.pd', compact: false },
  { section: 'music', nameKey: 'credits.prayer.name', licKey: 'credits.pd', compact: false },
];

export const CREDIT_SECTIONS = ['data', 'type', 'software', 'music'] as const;
