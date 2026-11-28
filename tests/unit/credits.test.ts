// M1-UI-007: the in-game credits (src/ui/credits.ts) and CREDITS.md list the same entries, and CREDITS.md covers every
// runtime dependency with the licence its package declares.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CREDITS } from '../../src/ui/credits';
import { t, setLang } from '../../src/ui/i18n';
import pkg from '../../package.json';

const ROOT = resolve(import.meta.dirname, '../..');
const md = readFileSync(join(ROOT, 'CREDITS.md'), 'utf8');

describe('credits', () => {
  it('CREDITS.md names every in-game credit and its licence', () => {
    setLang('zh-TW');
    for (const c of CREDITS) {
      const name = (c.name ?? t(c.nameKey!)).replace(/^©\s*/, '');
      for (const token of name.split(/\s+/)) expect(md, `${name}: ${token}`).toContain(token);
      const licence = t(c.licKey).split('·').pop()!.trim();
      expect(md, `${name} licence`).toContain(licence);
    }
  });

  it('includes the attributions the data licences require', () => {
    setLang('zh-TW');
    const shown = CREDITS.map((c) => `${c.name ?? t(c.nameKey!)} ${t(c.licKey)}`).join('\n');
    expect(shown).toContain('© OpenStreetMap contributors');
    expect(shown).toContain('ODbL');
    expect(shown).toContain('臺北市建築管理工程處');
    expect(shown).toContain('政府資料開放授權條款');
    for (const lib of ['Noto Sans TC', 'three.js', 'Rapier', 'Vite', 'Playwright']) expect(shown).toContain(lib);
    expect(shown).toContain('給愛麗絲');
    expect(shown).toContain('少女的祈禱');
  });

  it('CREDITS.md lists every runtime dependency with its declared licence and version', () => {
    for (const dep of Object.keys(pkg.dependencies)) {
      const meta = JSON.parse(readFileSync(join(ROOT, 'node_modules', dep, 'package.json'), 'utf8')) as { license: string; version: string };
      expect(md, dep).toContain(dep);
      expect(md, `${dep} licence`).toContain(meta.license);
      expect(md, `${dep} version`).toContain(meta.version);
    }
  });
});
