// M0-REN-001 / M1-UI-008: production build boots on the WebGL2 backend, renders a non-black frame, no console errors.
import type { E2EContext } from '../../tools/e2e/run-e2e';
import { tel, step, frameStats } from './helpers';

export async function run(ctx: E2EContext): Promise<string> {
  const { page, errors } = await ctx.open('seed=7&time=21&weather=afterRain');
  await step(page, 30);
  const t = await tel(page);
  ctx.assert(t.renderer === 'webgl', `renderer is webgl (got ${t.renderer})`);
  const st = await frameStats(page);
  ctx.assert(st.mean > 8 && st.distinct > 60, `frame not blank (mean ${st.mean.toFixed(1)}, distinct ${st.distinct})`);
  await ctx.shot(page, 'first-frame');
  ctx.assert(t.player.y > 0.3, `player above ground (y=${t.player.y})`);
  ctx.assert(errors.length === 0, `no console errors (${errors.slice(0, 2).join(' | ')})`);
  return `draws=${t.drawCalls} tris=${t.triangles} peds=${t.counts.peds}`;
}
