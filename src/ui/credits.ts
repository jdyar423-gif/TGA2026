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
  { section: 'software', name: 'TypeScript', licKey: 'credits.typescript', compact: false },
  { section: 'software', name: 'Vitest', licKey: 'credits.vitest', compact: false },
  { section: 'software', name: 'ESLint · @eslint/js', licKey: 'credits.eslint', compact: false },
  { section: 'software', name: 'typescript-eslint', licKey: 'credits.eslint', compact: false },
  { section: 'software', name: 'tsx', licKey: 'credits.tsx', compact: false },
  { section: 'software', name: 'subset-font', licKey: 'credits.subsetfont', compact: false },
  { section: 'software', name: 'proj4', licKey: 'credits.proj4', compact: false },
  { section: 'software', name: 'shapefile', licKey: 'credits.shapefile', compact: false },
  { section: 'software', name: 'pngjs', licKey: 'credits.pngjs', compact: false },
  { section: 'software', name: '@types/three · @types/node · @types/pngjs', licKey: 'credits.types', compact: false },
  { section: 'music', nameKey: 'credits.elise.name', licKey: 'credits.pd', compact: false },
  { section: 'music', nameKey: 'credits.prayer.name', licKey: 'credits.pd', compact: false },
];

export const CREDIT_SECTIONS = ['data', 'type', 'software', 'music'] as const;
