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

  // M1-UI-008: reload and watch the loading screen while the world loads (progress bar, step message, gameplay tip)
  const seen: { pct: number; msg: string; tip: string; done: boolean }[] = [];
  await page.reload({ waitUntil: 'commit' });
  for (let i = 0; i < 600; i++) {
    const s = await page.evaluate(`(() => { const l = document.getElementById('loading'); if (!l) return null;
      const bar = l.querySelector('.ld-bar i'); return { pct: parseFloat(bar ? bar.style.width : '') || 0,
      msg: (l.querySelector('.ld-msg') || {}).textContent || '', tip: (l.querySelector('.ld-tip') || {}).textContent || '', done: l.classList.contains('done') }; })()`)
      .catch(() => null) as { pct: number; msg: string; tip: string; done: boolean } | null;
    if (s) { seen.push(s); if (s.done) break; }
    await page.waitForTimeout(40);
  }
  const msgs = [...new Set(seen.map((s) => s.msg).filter(Boolean))];
  const mid = seen.filter((s) => !s.done && s.pct > 0 && s.pct < 100).length;
  ctx.assert(mid > 0 && msgs.length >= 2 && seen.some((s) => /提示|Tip/.test(s.tip)),
    `loading screen: progress bar moves (${mid} samples between 0 and 100%), step messages (${msgs.slice(0, 3).join(' / ')}), tip ("${seen.find((s) => s.tip)?.tip ?? ''}")`);
  return `draws=${t.drawCalls} tris=${t.triangles} peds=${t.counts.peds}`;
}
