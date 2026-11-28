// Dev probe: does a font file map the given characters? (I18N-003 debugging)
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
// fontverter ships a namespace-only d.ts (no module export): load it through require
const fontverter = createRequire(import.meta.url)('fontverter') as { convert(buf: Buffer, to: 'sfnt' | 'woff2'): Promise<Buffer> };
const f = process.argv[2]; const chars = process.argv[3];
let buf: Buffer = readFileSync(f); if (f.endsWith('.woff2')) buf = Buffer.from(await fontverter.convert(buf, 'sfnt'));
const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
const numTables = dv.getUint16(4); let cmap = -1;
for (let i = 0; i < numTables; i++) { const r = 12 + i * 16; if (String.fromCharCode(dv.getUint8(r), dv.getUint8(r + 1), dv.getUint8(r + 2), dv.getUint8(r + 3)) === 'cmap') cmap = dv.getUint32(r + 8); }
const n = dv.getUint16(cmap + 2); const fmts: string[] = [];
for (let i = 0; i < n; i++) { const pid = dv.getUint16(cmap + 4 + i * 8), eid = dv.getUint16(cmap + 4 + i * 8 + 2), off = cmap + dv.getUint32(cmap + 4 + i * 8 + 4); fmts.push(`${pid}/${eid}:fmt${dv.getUint16(off)}`); }
console.log('subtables', fmts.join(' '));
for (const ch of chars) {
  const c = ch.codePointAt(0)!; let found = false;
  for (let i = 0; i < n && !found; i++) {
    const off = cmap + dv.getUint32(cmap + 4 + i * 8 + 4); if (dv.getUint16(off) !== 12) continue;
    const groups = dv.getUint32(off + 12);
    for (let g = 0; g < groups; g++) { const b = off + 16 + g * 12; if (c >= dv.getUint32(b) && c <= dv.getUint32(b + 4)) { found = true; break; } }
  }
  console.log(ch, c.toString(16), found);
}
