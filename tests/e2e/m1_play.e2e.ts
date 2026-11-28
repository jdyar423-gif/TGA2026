// M1 bot playtests in the production build: mission 1 played by the input-only bot (M1-MIS-008), the claw machine
// through the real UI keys (M1-ACT-007), wanted HUD + minimap search circle (M1-WNT-014), phone open/close (M1-PHN-001).
import type { E2EContext } from '../../tools/e2e/run-e2e';
import { tel, step } from './helpers';

export async function run(ctx: E2EContext): Promise<string> {
  const out: string[] = [];
  // ---------------------------------------------------------------- mission 1 by the bot
  {
    const { page, errors } = await ctx.open('seed=31&time=21&weather=clear');
    await page.evaluate(() => { const g = (window as any).__game; g.pause(true); g.teleportTo('ximending'); g.bot.mission('lastOrder'); });
    let done = false, t = 0;
    for (; t < 720 && !done; t += 20) {
      await step(page, 1200);
      done = await page.evaluate(() => (window as any).__game.missions.list().find((m: any) => m.id === 'lastOrder').done);
    }
    await ctx.shot(page, 'mission1_done');
    ctx.assert(done, `bot completed 〈最後一單〉 in the production build (${t} s game time)`);
    ctx.assert(errors.length === 0, `mission run: no console errors (${errors.slice(0, 2).join(' | ')})`);
    out.push(`mission1=${done ? 'done' : 'not done'}@${t}s`);
    await page.close();
  }
  // ---------------------------------------------------------------- claw machine via keys
  {
    const { page, errors } = await ctx.open('seed=5&time=20&weather=clear');
    await page.evaluate(() => { const g = (window as any).__game; g.pause(true); g.teleportTo('claw'); });
    await step(page, 10);
    await page.evaluate(() => (window as any).__game.input.press('interact'));
    await step(page, 5);
    const started = await page.evaluate(() => (window as any).__ui.view().activity.kind);
    ctx.assert(started === 'claw', `claw game started from the arcade (activity=${started})`);
    for (const k of ['ArrowRight', 'ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowDown']) { await page.keyboard.press(k); await step(page, 2); }
    await ctx.shot(page, 'claw_aim');
    await page.keyboard.press('Space');
    await step(page, 60 * 3);
    const toasts: string[] = await page.evaluate(() => (window as any).__ui.state().toasts);
    ctx.assert(toasts.some((x) => /夾|差一點|沒夾到/.test(x)), `claw result toast shown (${toasts.slice(-2).join(' / ')})`);
    ctx.assert(errors.length === 0, `claw: no console errors (${errors.slice(0, 2).join(' | ')})`);
    out.push(`claw=${toasts.slice(-1)[0] ?? ''}`);
    // ---------------------------------------------------------------- wanted HUD + search circle
    await page.evaluate(() => { const g = (window as any).__game; g.teleportTo('kunming'); g.wanted.set(2); });
    await step(page, 60 * 7);
    const v = await page.evaluate(() => (window as any).__ui.view().wanted);
    const t2 = await tel(page);
    ctx.assert(v.level === 2 || v.level === 1, `HUD view shows wanted level (${v.level})`);
    await page.waitForTimeout(800);   // a couple of UI frames redraw the HUD and the minimap
    const hudW = await page.evaluate(`({ lit: document.querySelectorAll('.hud .wanted .blk:not(.off)').length, mm: __ui.maps().minimap })`) as { lit: number; mm: { search: boolean; police: number } };
    ctx.assert(hudW.lit === v.level && v.searching && hudW.mm.search, `HUD wanted blocks lit (${hudW.lit}) and the minimap draws the search circle while police search (searching=${v.searching}, circle=${hudW.mm.search}, police dots ${hudW.mm.police})`);
    await ctx.shot(page, 'wanted_hud');
    out.push(`wanted level=${v.level} searching=${v.searching} police=${t2.counts.police}`);
    // ---------------------------------------------------------------- phone open / close
    await page.keyboard.press('Tab'); await step(page, 30);
    const open1 = await page.evaluate(() => (window as any).__ui.state().phone.open);
    await ctx.shot(page, 'phone_open');
    await page.keyboard.press('Tab'); await step(page, 30);
    const open2 = await page.evaluate(() => (window as any).__ui.state().phone.open);
    ctx.assert(open1 === true && open2 === false, `Tab opens and closes the phone (${open1} → ${open2})`);
    ctx.assert(errors.length === 0, `ui: no console errors (${errors.slice(0, 2).join(' | ')})`);
    await page.close();
  }
  return out.join(' ');
}
