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
    // start 25 m from the mission marker so the bot has to walk there first
    await page.evaluate(() => { const g = (window as any).__game; g.pause(true); const p = g.places().find((q: any) => q.id === 'ximending'); g.teleport(p.x + 25, p.z); g.bot.mission('lastOrder'); });
    let done = false, t = 0, minY = Infinity, still = 0, worstStill = 0, stuck = 0, worstStuck = 0, mounted = false, walked = 0;
    const why = new Map<string, number>();
    let prev = (await tel(page)).player;
    const wall0 = Date.now();
    for (; t < 900 && !done; t += 1) {
      await step(page, 60);
      const s = await tel(page);
      const p = s.player;
      minY = Math.min(minY, p.y);
      if (p.mode === 'vehicle') mounted = true; else if (!mounted) walked += Math.hypot(p.x - prev.x, p.z - prev.z);
      const moved = Math.hypot(p.x - prev.x, p.z - prev.z);
      // a stop is explained when the bot waits at a red light, in a queue, for a pedestrian, at the counter for the food,
      // or stands through a scripted dialogue beat (the hand-over at the customer's door; ADR-030)
      const b = (await page.evaluate('__game.bot.state()')) as { limit: string; objective: string };
      const story = /\.obj\.(handover|finale)$/.test(b.objective);
      const legit = b.limit === 'signal' || b.limit.startsWith('traffic:') || b.limit.startsWith('ped:') || /\.obj\.wait$/.test(b.objective) || story;
      if (moved < 0.1) { still++; stuck = legit ? 0 : stuck + 1; const k = legit ? (/wait$/.test(b.objective) ? 'counter' : story ? 'story' : b.limit) : `?${b.limit}`; why.set(k, (why.get(k) ?? 0) + 1); }
      else { still = 0; stuck = 0; }
      worstStill = Math.max(worstStill, still); worstStuck = Math.max(worstStuck, stuck);
      prev = p;
      done = await page.evaluate(() => (window as any).__game.missions.list().find((m: any) => m.id === 'lastOrder').done);
    }
    const wallS = (Date.now() - wall0) / 1000;
    const v = await page.evaluate(() => !!(window as any).__ui?.view());
    ctx.assert(t0.renderer === 'none' && uiOk && v, `?norender=1: no renderer, sim + UI view live (renderer=${t0.renderer})`);
    ctx.assert(done && walked > 2 && mounted, `bot core: walked ${walked.toFixed(0)} m to the marker, got on the scooter, rode the routes, finished 〈最後一單〉 in ${t} s game time (${wallS.toFixed(0)} s wall, ${(t / wallS).toFixed(1)}× real time)`);
    ctx.assert(minY > -0.1 && t < 900, `bot core: never below ground (min y ${minY.toFixed(2)}), finished inside 15 game minutes`);
    ctx.assert(worstStuck <= 5 && worstStill <= 75, `bot core: never stuck > 5 s (longest unexplained stop ${worstStuck} s; longest stop ${worstStill} s; stopped seconds by reason: ${[...why].map(([k, n]) => `${k} ${n}`).join(', ') || 'none'})`);
    ctx.assert(errors.length === 0, `norender: no console errors (${errors.slice(0, 2).join(' | ')})`);
    out.push(`norender bot ${t}s game in ${wallS.toFixed(0)}s`);
    await page.close();
  }
  return out.join(' | ');
}
