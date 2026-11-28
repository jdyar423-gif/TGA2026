// M0-REN-011: camera bookmarks load and render non-black frames (21:00 Ximending, arcade street, temple).
import type { E2EContext } from '../../tools/e2e/run-e2e';
import { step, frameStats } from './helpers';

export async function run(ctx: E2EContext): Promise<string> {
  const names = ['ximending_rain_2100', 'arcade_xining_2100', 'longfu_1900'];
  const out: string[] = [];
  for (const n of names) {
    const { page, errors } = await ctx.open(`bookmark=${n}`);
    await step(page, 20);
    await page.waitForTimeout(800);
    await step(page, 2);
    const st = await frameStats(page);
    ctx.assert(st.mean > 8 && st.distinct > 80, `${n} renders (mean ${st.mean.toFixed(1)} distinct ${st.distinct})`);
    await ctx.shot(page, n);
    ctx.assert(errors.length === 0, `${n} no console errors`);
    out.push(`${n}:${st.mean.toFixed(0)}`);
    await page.close();
  }
  return out.join(' ');
}
