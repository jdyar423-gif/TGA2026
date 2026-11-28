// M1-DBG-003: ?bench=1 runs the flyover and publishes __game.benchReport (fps, frame-time percentiles, draw calls, triangles).
import type { E2EContext } from '../../tools/e2e/run-e2e';

export async function run(ctx: E2EContext): Promise<string> {
  const out: string[] = [];
  // ------------------------------------------------------------ ?bench=1 report (DBG-003)
  {
    const { page, errors } = await ctx.open('bench=1&benchFrames=4&quality=medium');
    await page.waitForFunction(() => !!(window as any).__game.benchReport, null, { timeout: 280000 });
    const r = await page.evaluate(() => (window as any).__game.benchReport);
    const keys = ['fpsAvg', 'frameMsP50', 'frameMsP95', 'frameMsP99', 'maxDrawCalls', 'maxTriangles'];
    ctx.assert(keys.every((k) => typeof r[k] === 'number'), `?bench=1 produced __game.benchReport (${keys.map((k) => `${k}=${Math.round(Number(r[k]))}`).join(' ')})`);
    ctx.assert(errors.length === 0, `bench: no console errors (${errors.slice(0, 2).join(' | ')})`);
    out.push(`bench draws=${r.maxDrawCalls}`);
    await page.close();
  }
  return out.join(' | ');
}
