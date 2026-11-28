// npm run fonts:build — subset Noto Sans TC (OFL) to the characters the game actually uses (ADR-007).
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync, existsSync } from 'node:fs';
import { join, resolve, extname } from 'node:path';
import subsetFont from 'subset-font';

const ROOT = resolve(import.meta.dirname, '../..');
const SRC_FONT = join(ROOT, 'data/raw/fonts/NotoSansTC-VF.ttf');
const OUT = join(ROOT, 'public/fonts');

function walk(dir: string, exts: string[], out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, exts, out);
    else if (exts.includes(extname(f))) out.push(p);
  }
  return out;
}

export function collectChars(): Set<string> {
  const chars = new Set<string>();
  const add = (s: string) => { for (const ch of s) if (ch.codePointAt(0)! >= 0x20) chars.add(ch); };
  for (let c = 0x20; c < 0x7f; c++) chars.add(String.fromCharCode(c));
  add('「」『』，。！？：；、（）…—–·～＄％＋－＝／＠＃＆＊《》〈〉【】○●◎△▲▼◆◇□■☆★→←↑↓ ０１２３４５６７８９ＡＢＣＤＥＦＧＨＩＪＫＬＭＮＯＰＱＲＳＴＵＶＷＸＹＺ');
  add('臺台北市萬華區中正區大同信義大安士林北投捷運站出口公車機車停等區待轉慢停讓');
  const files = [
    ...walk(join(ROOT, 'src'), ['.ts', '.json', '.css']),
    ...walk(join(ROOT, 'public/world'), ['.json']),
    ...walk(join(ROOT, 'ui-mockup'), ['.html', '.css']),
    join(ROOT, 'index.html'),
  ];
  for (const f of files) if (existsSync(f)) add(readFileSync(f, 'utf8'));
  return chars;
}

async function main(): Promise<void> {
  if (!existsSync(SRC_FONT)) throw new Error(`missing ${SRC_FONT}`);
  mkdirSync(OUT, { recursive: true });
  const chars = collectChars();
  const text = [...chars].join('');
  const src = readFileSync(SRC_FONT);
  const out: Record<string, number> = {};
  for (const [name, wght] of [['Medium', 500], ['Bold', 700], ['Black', 900]] as const) {
    const buf = await subsetFont(src, text, { targetFormat: 'woff2', variationAxes: { wght } });
    writeFileSync(join(OUT, `NotoSansTC-${name}.woff2`), buf);
    out[name] = buf.length;
  }
  writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({ family: 'Noto Sans TC', license: 'SIL OFL 1.1', chars: chars.size, files: out, builtAt: new Date().toISOString() }, null, 1));
  writeFileSync(join(OUT, 'chars.txt'), text);
  console.log(`[fonts] ${chars.size} chars -> ${Object.entries(out).map(([k, v]) => `${k} ${(v / 1024).toFixed(0)}KB`).join(', ')}`);
}

if (process.argv[1]?.endsWith('build-fonts.ts')) main().catch((e) => { console.error('ERROR fonts:build', e); process.exit(1); });
