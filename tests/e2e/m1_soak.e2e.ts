// M1-PRF-006: 10 game minutes of bot play in the rendered build; JS heap stays ≤ 600 MB without sustained growth.
import type { E2EContext } from '../../tools/e2e/run-e2e';
import { tel, step } from './helpers';

export async function run(ctx: E2EContext): Promise<string> {
  const out: string[] = [];
  // ------------------------------------------------------------ 10 game minutes of play: heap (PRF-006)
  {
    const { page, errors } = await ctx.open('seed=9&time=20&weather=clear');
    await page.evaluate(() => { const g = (window as any).__game; g.pause(true); g.teleportTo('ximending'); g.bot.mission('lastOrder'); });
    const heap: number[] = [];
    for (let m = 0; m < 10; m++) {
      await step(page, 3600);          // one game minute of sim
      await page.waitForTimeout(400);  // let a few frames render at the new spot
      heap.push((await tel(page)).heapMB ?? -1);
    }
    const max = Math.max(...heap), early = Math.max(...heap.slice(2, 4)), late = Math.max(...heap.slice(7));
    ctx.assert(heap.every((h) => h > 0) && max <= 600, `heap over 10 game minutes ≤ 600 MB (${heap.join(', ')} MB)`);
    ctx.assert(late <= early * 1.25 + 40, `no sustained heap growth (min 3–4 max ${early} MB vs min 8–10 max ${late} MB)`);
    ctx.assert(errors.length === 0, `soak: no console errors (${errors.slice(0, 2).join(' | ')})`);
    out.push(`heap max ${max} MB`);
    await page.close();
  }
  return out.join(' | ');
}
