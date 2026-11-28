// npm run shots [-- --dev] [-- --only name1,name2] [-- --size 1920x1080]
// Screenshots every camera bookmark through the WebGL2 backend (ADR-009) into reports/shots/.
import { chromium } from 'playwright';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startServer } from '../lib/server';
import { BOOKMARKS } from '../../src/render/bookmarks';

const ROOT = resolve(import.meta.dirname, '../..');
const OUT = join(ROOT, 'reports/shots');

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dev = args.includes('--dev');
  const onlyArg = args.find((a) => a.startsWith('--only='))?.slice(7);
  const size = (args.find((a) => a.startsWith('--size='))?.slice(7) ?? '1920x1080').split('x').map(Number);
  const quality = args.find((a) => a.startsWith('--quality='))?.slice(10) ?? 'medium';
  const extra = args.find((a) => a.startsWith('--extra='))?.slice(8) ?? '';
  const suffix = args.find((a) => a.startsWith('--suffix='))?.slice(9) ?? '';
  const names = onlyArg ? onlyArg.split(',') : BOOKMARKS.map((b) => b.name);
  mkdirSync(OUT, { recursive: true });
  const server = await startServer(dev);
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const results: Record<string, unknown>[] = [];
  try {
    for (const name of names) {
      const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 });
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      const t0 = Date.now();
      await page.goto(`${server.url}/?renderer=webgl&skipIntro=1&quality=${quality}&bookmark=${name}${extra ? '&' + extra : ''}`);
      await page.waitForFunction(() => (window as unknown as { __game?: { ready: boolean } }).__game?.ready === true, null, { timeout: 180000 });
      // let streaming + texture uploads settle: render a few frames
      await page.evaluate(() => { const g = (window as unknown as { __game: { step: (n: number) => void } }).__game; g.step(30); });
      await page.waitForTimeout(1500);
      await page.evaluate(() => { const g = (window as unknown as { __game: { step: (n: number) => void } }).__game; g.step(2); });
      const tel = await page.evaluate(() => (window as unknown as { __game: { telemetry: () => unknown } }).__game.telemetry());
      const file = join(OUT, `${name}${suffix}.png`);
      await page.screenshot({ path: file });
      results.push({ name, file: `reports/shots/${name}.png`, ms: Date.now() - t0, errors, telemetry: tel });
      console.log(`[shots] ${name} ${Date.now() - t0}ms draws=${(tel as { drawCalls: number }).drawCalls} tris=${(tel as { triangles: number }).triangles}${errors.length ? ` ERRORS=${errors.length}` : ''}`);
      for (const e of errors.slice(0, 3)) console.log(`ERROR [shots] ${name}: ${e.slice(0, 200)}`);
      await page.close();
    }
  } finally {
    await browser.close();
    await server.close();
  }
  // --only updates just its own entries; everything else in shots.json is kept
  const index = join(OUT, 'shots.json');
  let merged: Record<string, unknown>[] = results;
  if (onlyArg && existsSync(index)) {
    try {
      const prev = JSON.parse(readFileSync(index, 'utf8')) as Record<string, unknown>[];
      const fresh = new Set(results.map((r) => r.name));
      merged = [...prev.filter((r) => !fresh.has(r.name as string)), ...results];
    } catch { /* corrupt index: rewrite */ }
  }
  writeFileSync(index, JSON.stringify(merged, null, 1));
}

main().catch((e) => { console.error('ERROR shots failed', e); process.exit(1); });
