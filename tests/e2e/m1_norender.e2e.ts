// M1-DBG-004 / M1-TOOL-002: ?norender=1 runs sim + UI without a renderer; the input-only bot spawns, walks, gets on the
// scooter and rides mission 1's routes faster than real time.
import type { E2EContext } from '../../tools/e2e/run-e2e';
import { tel, step } from './helpers';

export async function run(ctx: E2EContext): Promise<string> {
  const out: string[] = [];
  // ------------------------------------------------------------ ?norender=1 bot core (DBG-004, TOOL-002)
  {
    const { page, errors } = await ctx.open('norender=1&seed=31&time=21&weather=clear');
    const t0 = await tel(page);
    const uiOk = await page.evaluate(() => { const u = (window as any).__ui; return !!u && typeof u.state === 'function'; });
    await page.evaluate(() => { const g = (window as any).__game; g.pause(true); g.teleportTo('ximending'); g.bot.mission('lastOrder'); });
    let done = false, t = 0, minY = Infinity, still = 0, worstStill = 0, mounted = false, walked = 0;
    let prev = (await tel(page)).player;
    const wall0 = Date.now();
    for (; t < 900 && !done; t += 5) {
      await step(page, 300);
      const s = await tel(page);
      const p = s.player;
      minY = Math.min(minY, p.y);
      if (p.mode === 'vehicle') mounted = true; else if (!mounted) walked += Math.hypot(p.x - prev.x, p.z - prev.z);
      const moved = Math.hypot(p.x - prev.x, p.z - prev.z);
      still = moved < 0.5 ? still + 5 : 0; worstStill = Math.max(worstStill, still);
      prev = p;
      done = await page.evaluate(() => (window as any).__game.missions.list().find((m: any) => m.id === 'lastOrder').done);
    }
    const wallS = (Date.now() - wall0) / 1000;
    const v = await page.evaluate(() => !!(window as any).__ui?.view());
    ctx.assert(t0.renderer === 'none' && uiOk && v, `?norender=1: no renderer, sim + UI view live (renderer=${t0.renderer})`);
    ctx.assert(done && walked > 2 && mounted, `bot core: walked ${walked.toFixed(0)} m to the marker, got on the scooter, rode the routes, finished 〈最後一單〉 in ${t} s game time (${wallS.toFixed(0)} s wall, ${(t / wallS).toFixed(1)}× real time)`);
    ctx.assert(minY > -0.1 && t < 900, `bot core: never below ground (min y ${minY.toFixed(2)}), finished inside 15 game minutes`);
    ctx.assert(worstStill <= 60, `bot core: longest stop ${worstStill} s (waiting at lights / the shop counter, never stuck for good)`);
    ctx.assert(errors.length === 0, `norender: no console errors (${errors.slice(0, 2).join(' | ')})`);
    out.push(`norender bot ${t}s game in ${wallS.toFixed(0)}s`);
    await page.close();
  }
  return out.join(' | ');
}
