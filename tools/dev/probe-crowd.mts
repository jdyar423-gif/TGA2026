// Crowd shader bisect: render the same 5 peds with forced per-instance data variants.
import { chromium } from 'playwright';
import { startServer } from '../lib/server';
const out = process.argv[2];
const server = await startServer(true);
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.goto(`${server.url}/?renderer=webgl&skipIntro=1&quality=medium&bookmark=day_ximending_1400`);
  await page.waitForFunction(() => (window as any).__game?.ready === true, null, { timeout: 180000 });
  await page.evaluate(() => {
    const G = (window as any).__game; const s = G.sim; s.peds.maxPeds = 0; const ps = s.peds.peds.slice(0, 5); s.peds.peds.length = 0;
    ps.forEach((p: any, i: number) => { s.peds.peds.push(p); p.state = 'walk'; p.timer = 99; p.speed = 1.3; p.type = 'adult'; p.look = 1000 + i * 7919; p.umbrella = false; });
    G.gfx.scene.children[4].visible = false; G.step(1);
    const p0 = ps[0]; ps.forEach((p: any, i: number) => { p.x = p0.x; p.z = p0.z - 3 + i * 1.5; p.px = p.x; p.pz = p.z; p.heading = Math.PI / 2; p.ph = p.heading; p.ox = 0; p.oz = 0; p.phase = i; });
    s.systems.splice(s.systems.findIndex((q: any) => q.name === 'peds'), 1);
    s.player.teleport(p0.x - 2, 1, p0.z + 5);
    G.camera.set([p0.x + 6, 1.1, p0.z], [p0.x, 0.9, p0.z], 60);
    const c = G.gfx.crowd; c._orig = c.setData.bind(c);
  });
  const variants: Record<string, string> = {
    asis: 'c.setData = c._orig',
    playerdata: 'c.setData = (i) => c._orig(i, 0, 0, 1, 1, 0, 1)',
    width1: 'c.setData = (i, ph, sw, po, a, p, w) => c._orig(i, ph, sw, po, a, p, 1)',
    pose1: 'c.setData = (i, ph, sw, po, a, p, w) => c._orig(i, ph, sw, 1, a, p, w)',
    swing0: 'c.setData = (i, ph, sw, po, a, p, w) => c._orig(i, 0, 0, po, a, p, w)',
    acc1: 'c.setData = (i, ph, sw, po, a, p, w) => c._orig(i, ph, sw, po, 1, p, w)',
  };
  for (const [name, code] of Object.entries(variants)) {
    await page.evaluate(`(() => { const c = window.__game.gfx.crowd; ${code}; window.__game.step(1); })()`);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${out}_${name}.png` });
    console.log('shot', name);
  }
} finally { await browser.close(); await server.close(); }
