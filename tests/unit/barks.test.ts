// M1-PED-017: ≥ 40 Taiwanese-Mandarin pedestrian barks in zh-TW, each with an English line.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../..');
describe('barks', () => {
  it('has ≥ 40 bark lines in zh-TW with English counterparts', () => {
    const zh = JSON.parse(readFileSync(join(ROOT, 'src/core/i18n/zh-TW.json'), 'utf8')) as Record<string, string>;
    const en = JSON.parse(readFileSync(join(ROOT, 'src/core/i18n/en.json'), 'utf8')) as Record<string, string>;
    const keys = Object.keys(zh).filter((k) => k.startsWith('bark.'));
    const missing = keys.filter((k) => !en[k] || !en[k].trim());
    const groups = [...new Set(keys.map((k) => k.split('.')[1]))];
    console.log(`[ped017] barks=${keys.length} groups=${groups.join(',')} missingEn=${missing.length} e.g. ${zh['bark.hit.0']} / ${en['bark.hit.0']}`);
    expect(keys.length).toBeGreaterThanOrEqual(40);
    expect(missing).toEqual([]);
  });
});
