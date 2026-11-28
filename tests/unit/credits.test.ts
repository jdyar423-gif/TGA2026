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
  it('the in-game list shows every entry of CREDITS.md (both directions stay in sync)', () => {
    const shown = (['zh-TW', 'en'] as const).map((l) => { setLang(l); return CREDITS.map((c) => `${c.name ?? t(c.nameKey!)} ${t(c.licKey)}`).join('\n'); }).join('\n');
    setLang('zh-TW');
    let mode = '', rows = 0;
    for (const line of md.split('\n')) {
      if (!line.startsWith('|') || /^\|\s*-/.test(line)) continue;
      const cells = line.split('|').slice(1, -1).map((c) => c.trim());
      if (['Source', 'Font', 'Package', 'Work'].includes(cells[0])) { mode = cells[0]; continue; }
      rows++;
      const aliases = [...cells[0].matchAll(/\(([^)]*)\)/g)].map((m) => m[1].trim());
      const base = cells[0].replace(/\([^)]*\)/g, '').trim();
      // a package row may list several packages; other rows name one thing (the rest is description)
      const parts = mode === 'Package' ? base.split(',').map((x) => x.trim()).filter(Boolean) : [base.split(',')[0].trim()];
      const last = cells[cells.length - 1].replace(/\([^)]*\)/g, '').trim();
      for (const part of parts) {
        const covered = shown.includes(part) || part.split(/\s+/).some((w) => /[\u3400-\u9fff]/.test(w) && shown.includes(w))
          || aliases.some((a) => shown.includes(a)) || (mode === 'Source' && shown.includes(last));
        expect(covered, `CREDITS.md "${part}" is shown in game`).toBe(true);
      }
    }
    expect(rows).toBeGreaterThanOrEqual(18);
  });
});
