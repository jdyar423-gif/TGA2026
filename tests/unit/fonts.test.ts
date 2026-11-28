// M1-I18N-003: the shipped woff2 subsets contain a glyph for every character the game can show
// (string tables, world names: shops, streets, places, signs). Reads the real cmap of each subset font.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
// fontverter ships a namespace-only d.ts (no module export): load it through require
const fontverter = createRequire(import.meta.url)('fontverter') as { convert(buf: Buffer, to: 'sfnt' | 'woff2'): Promise<Buffer> };
import { SIMPLIFIED_ONLY } from '../../src/core/i18n/simplified';

const ROOT = resolve(import.meta.dirname, '../..');

/** Code points mapped by a TrueType/OpenType font's cmap (formats 4 and 12). */
function cmapCodePoints(sfnt: Buffer): Set<number> {
  const dv = new DataView(sfnt.buffer, sfnt.byteOffset, sfnt.byteLength);
  const numTables = dv.getUint16(4);
  let cmap = -1;
  for (let i = 0; i < numTables; i++) {
    const r = 12 + i * 16;
    if (String.fromCharCode(dv.getUint8(r), dv.getUint8(r + 1), dv.getUint8(r + 2), dv.getUint8(r + 3)) === 'cmap') cmap = dv.getUint32(r + 8);
  }
  if (cmap < 0) throw new Error('no cmap table');
  const out = new Set<number>();
  const n = dv.getUint16(cmap + 2);
  for (let i = 0; i < n; i++) {
    const off = cmap + dv.getUint32(cmap + 4 + i * 8 + 4);
    const fmt = dv.getUint16(off);
    if (fmt === 4) {
      const segX2 = dv.getUint16(off + 6), ends = off + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ranges = deltas + segX2;
      for (let s = 0; s < segX2 / 2; s++) {
        const end = dv.getUint16(ends + s * 2), start = dv.getUint16(starts + s * 2), delta = dv.getInt16(deltas + s * 2), ro = dv.getUint16(ranges + s * 2);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let g: number;
          if (ro === 0) g = (c + delta) & 0xffff;
          else { const gi = ranges + s * 2 + ro + (c - start) * 2; g = dv.getUint16(gi); if (g) g = (g + delta) & 0xffff; }
          if (g) out.add(c);
        }
      }
    } else if (fmt === 12) {
      const groups = dv.getUint32(off + 12);
      for (let gI = 0; gI < groups; gI++) {
        const b = off + 16 + gI * 12, start = dv.getUint32(b), end = dv.getUint32(b + 4), g0 = dv.getUint32(b + 8);
        for (let c = start; c <= end; c++) if (g0 + (c - start)) out.add(c);
      }
    }
  }
  return out;
}

describe('font subsets', () => {
  it('M1-I18N-003: every character in strings and world names has a glyph in each shipped woff2', async () => {
    // what the player can see: string tables, world data (shop/street/place names, signs), page markup and string
    // literals in game code (comments stripped — they never reach the screen)
    const want = new Set<string>();
    const add = (s: string) => { for (const ch of s) want.add(ch); };
    const walk = (dir: string, ext: RegExp): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p, ext) : ext.test(f) ? [p] : []; });
    for (const f of walk(join(ROOT, 'src/core/i18n'), /\.json$/)) add(readFileSync(f, 'utf8'));
    for (const f of walk(join(ROOT, 'public/world'), /\.json$/)) add(readFileSync(f, 'utf8'));
    add(readFileSync(join(ROOT, 'index.html'), 'utf8'));
    for (const f of walk(join(ROOT, 'src'), /\.ts$/)) {
      const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1');
      for (const m of code.matchAll(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g)) add(m[0]);
    }
    // everything the game can show; the Simplified-only blacklist (src/core/i18n/simplified.ts) is never displayed —
    // M1-I18N-002 checks that no table or world name contains one
    const needed = [...want].filter((ch) => ch.codePointAt(0)! > 0x20 && !SIMPLIFIED_ONLY.has(ch));
    const report: string[] = [];
    for (const w of ['Medium', 'Bold', 'Black']) {
      const sfnt = await fontverter.convert(readFileSync(join(ROOT, `public/fonts/NotoSansTC-${w}.woff2`)), 'sfnt');
      const cps = cmapCodePoints(Buffer.from(sfnt));
      const missing = needed.filter((ch) => !cps.has(ch.codePointAt(0)!));
      report.push(`${w}: ${cps.size} glyphs, missing ${missing.length}${missing.length ? ` (${missing.slice(0, 60).join('')})` : ''}`); console.log(report[report.length - 1]);
      expect(missing, w).toEqual([]);
    }
    console.log(`[i18n003] chars used=${needed.length} | ${report.join(' | ')}`);
  }, 60000);
});
