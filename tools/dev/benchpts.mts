// Dev probe: run the bench flyover and print draw calls per point.
import { chromium } from 'playwright';
import { startServer } from '../lib/server';
const server = await startServer(false);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(`${server.url}/?renderer=webgl&skipIntro=1&quality=high&time=21&weather=afterRain`);
await page.waitForFunction(() => (window as any).__game?.ready === true, null, { timeout: 180000 });
const r = await page.evaluate(async () => (window as any).__game.benchRun(6));
console.log('max', r.maxDrawCalls, JSON.stringify(Object.entries(r.byPoint).sort((a: any, b: any) => b[1].draws - a[1].draws).slice(0, 10)));
await browser.close(); await server.close();
