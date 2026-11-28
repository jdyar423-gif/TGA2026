// Dev probe: do draw calls / scene objects grow frame over frame at a fixed view?
import { chromium } from 'playwright';
import { startServer } from '../lib/server';
const server = await startServer(false);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.goto(`${server.url}/?renderer=webgl&skipIntro=1&quality=high&time=21&weather=afterRain`);
await page.waitForFunction(() => (window as any).__game?.ready === true, null, { timeout: 180000 });
for (let i = 0; i < 8; i++) {
  await page.waitForTimeout(1200);
  const r = await page.evaluate(() => {
    const g = (window as any).__game; const sc = g.gfx.scene; let n = 0; const byType: Record<string, number> = {};
    sc.traverse((o: any) => { n++; if (o.isMesh) { const k = (o.parent?.name || o.parent?.type || '') + '/' + (o.name || o.type); byType[k] = (byType[k] ?? 0) + 1; } });
    const top = Object.entries(byType).sort((a, b) => b[1] - a[1]).slice(0, 6);
    return { draws: g.telemetry().drawCalls, objects: n, vehicles: g.sim.vehicles.size, kinds: [...g.sim.vehicles.values()].map((v: any) => v.kind + (v.driver ?? "")).join(","), top: top.slice(0, 2) };
  });
  console.log(JSON.stringify(r));
}
await browser.close(); await server.close();
