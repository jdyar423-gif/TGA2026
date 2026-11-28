// Ad-hoc render probe: load a bookmark, run a JS snippet against window.__game, screenshot.
// usage: tsx tools/dev/probe.mts <bookmark> <out.png> [js-snippet]
import { chromium } from 'playwright';
import { startServer } from '../lib/server';
const [bm, out, snippet, extra] = process.argv.slice(2);
const server = await startServer(true);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('console.' + m.type(), m.text().slice(0, 400)); });
  await page.goto(`${server.url}/?renderer=webgl&skipIntro=1&quality=medium&bookmark=${bm}${extra ? '&' + extra : ''}`);
  await page.waitForFunction(() => (window as any).__game?.ready === true, null, { timeout: 180000 });
  await page.evaluate(() => (window as any).__game.step(30));
  if (snippet) console.log('result:', await page.evaluate(snippet));
  await page.waitForTimeout(800);
  await page.evaluate(() => (window as any).__game.step(2));
  await page.screenshot({ path: out });
} finally { await browser.close(); await server.close(); }
