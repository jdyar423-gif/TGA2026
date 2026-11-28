// M1 UI in the production build, driven through the real DOM (clicks/keys) where the player would:
// title / pause (UI-005/006), HUD elements (UI-001), minimap (UI-002), subtitles + their settings (UI-003, SET-003),
// prompts (UI-004), toasts (UI-009), quality presets (SET-001), comfort (SET-004), volumes (SET-005),
// language switch (SET-006), persistence across reload (SET-007), phone map + waypoint (PHN-002), BURP app (PHN-007),
// side-activity markers (ACT-008), audio after a gesture (AUD-009). Part 2 (volumes … audio) is m1_ui2.e2e.ts.
import type { E2EContext } from '../../tools/e2e/run-e2e';
import { tel, step, ui, visible, wait, click } from './helpers';

export async function run(ctx: E2EContext): Promise<string> {
  const out: string[] = [];
  const { page, errors } = await ctx.open('seed=12&time=21&weather=clear', { width: 1920, height: 1080 });
  await page.evaluate(() => { localStorage.removeItem('taipeirush.save.v1'); });

  // ------------------------------------------------------------ title screen (UI-005)
  await ui(page, "__ui.show('title')"); await wait(page, 300);
  const t0 = await page.evaluate(() => ['newGame', 'continue', 'settings', 'credits'].map((a) => !!document.querySelector(`[data-act="${a}"]`)));
  ctx.assert(t0[0] && t0[2] && t0[3] && !t0[1], `title: 新遊戲/設定/製作名單 shown, no 繼續 without a save (${t0.join(',')})`);
  await ctx.shot(page, 'title');
  await click(page, '[data-act="newGame"]');
  ctx.assert((await ui<{ screen: string }>(page, '__ui.state()')).screen === 'hud', 'title → 新遊戲 starts the game (screen=hud)');

  // ------------------------------------------------------------ HUD (UI-001) + minimap (UI-002)
  await page.evaluate(() => { const g = (window as any).__game; g.pause(true); g.teleportTo('ximending'); g.missions.start('lastOrder'); });
  await step(page, 30); await wait(page, 500);
  const hud = await page.evaluate(() => ({
    minimap: !!document.querySelector('.hud canvas'), clock: (document.querySelector('.hud .clock') as HTMLElement | null)?.innerText ?? '',
    money: (document.querySelector('.hud .money') as HTMLElement | null)?.innerText ?? '', receipt: !document.querySelector('.hud .obj')?.classList.contains('is-off'),
  }));
  ctx.assert(hud.minimap && /\d\d:\d\d/.test(hud.clock) && /NT\$|現金|CASH/.test(hud.money) && /債務|DEBT/.test(hud.money) && hud.receipt,
    `HUD: minimap, clock+weather, cash+debt, mission receipt (clock="${hud.clock.replace(/\s+/g, ' ').slice(0, 30)}")`);
  // on foot the minimap is zoomed in and names the side streets too; on a vehicle it zooms out to the main roads
  const mmFoot = await ui<{ minimap: { labels: string[] } }>(page, '__ui.maps()');
  await page.evaluate(() => { const g = (window as any).__game; g.spawn('scooter'); g.enterVehicle(); g.wanted.set(1); });
  await step(page, 20); await wait(page, 400);
  const hud2 = await page.evaluate(() => ({ speed: (document.querySelector('.hud .badge') as HTMLElement | null)?.innerText ?? '', lit: document.querySelectorAll('.hud .wanted .blk:not(.off)').length }));
  ctx.assert(/\d{3}/.test(hud2.speed), `HUD: speed badge on the scooter ("${hud2.speed.replace(/\s+/g, ' ').slice(0, 24)}")`);
  ctx.assert(hud2.lit === 1, `HUD: one wanted block lit at level 1 (${hud2.lit})`);
  await ctx.shot(page, 'hud_vehicle');
  const mm1 = await ui<{ minimap: { labels: string[]; rot: number } }>(page, '__ui.maps()');
  await page.evaluate(() => { const g = (window as any).__game; g.input.set({ throttle: 0.6, steer: 0.8 }); });
  await step(page, 150); await wait(page, 800);   // the sim turns the scooter; a few UI frames redraw the minimap
  await page.evaluate(() => (window as any).__game.input.clear());
  const mm2 = await ui<{ minimap: { labels: string[]; rot: number } }>(page, '__ui.maps()');
  ctx.assert(mmFoot.minimap.labels.filter((l) => /[路街巷]/.test(l)).length >= 2 && mm1.minimap.labels.some((l) => /[路街巷]/.test(l)),
    `minimap: real street names drawn (on foot: ${mmFoot.minimap.labels.slice(0, 5).join('、')}; on the scooter: ${mm1.minimap.labels.slice(0, 3).join('、')})`);
  ctx.assert(Math.abs(mm2.minimap.rot - mm1.minimap.rot) > 0.2, `minimap rotates with the player (rot ${mm1.minimap.rot.toFixed(2)} → ${mm2.minimap.rot.toFixed(2)})`);
  out.push(`minimap labels=${mm1.minimap.labels.length}`);

  // ------------------------------------------------------------ toasts (UI-009): wanted change, new message, income
  await page.evaluate(() => { const g = (window as any).__game; g.wanted.clear(); g.wanted.set(2); });
  await step(page, 5); await wait(page, 300);
  const toastsA: string[] = (await ui<{ toasts: string[] }>(page, '__ui.state()')).toasts;
  ctx.assert(toastsA.length > 0, `toast on wanted change / mission start (${toastsA.slice(-2).join(' / ')})`);
  await page.evaluate(() => { const g = (window as any).__game; g.wanted.clear(); g.missions.abandon(); g.exitVehicle(); });

  // ------------------------------------------------------------ subtitles + settings (UI-003, SET-003)
  await page.evaluate(() => { const g = (window as any).__game; g.missions.start('lastOrder'); });
  await step(page, 10); await wait(page, 400);
  const sub1 = await page.evaluate(() => (document.querySelector('.hud .subs') as HTMLElement | null)?.innerText ?? '');
  ctx.assert(/彪哥|阿凱/.test(sub1), `mission line shown as a subtitle with the speaker label ("${sub1.replace(/\s+/g, ' ').slice(0, 40)}")`);
  await ui(page, "__ui.show('settings')"); await ui(page, "__ui.select('tab-subtitles')"); await wait(page, 200);
  await click(page, '[data-act="set-set.subtitles.size"] button[data-v="large"]');
  await click(page, '[data-act="set-set.subtitles.show"] button[data-v="false"]');
  const sset = await ui<{ subtitles: boolean; subtitleSize: string }>(page, '__ui.settings()');
  ctx.assert(sset.subtitles === false && sset.subtitleSize === 'large', `subtitle settings: off + size large (${JSON.stringify(sset).slice(0, 80)})`);
  await ui(page, "__ui.show('hud')");
  await page.evaluate(() => { const g = (window as any).__game; g.missions.abandon(); g.missions.start('lastOrder'); });
  await step(page, 10); await wait(page, 400);
  const sub2 = await page.evaluate(() => (document.querySelector('.hud .subs') as HTMLElement | null)?.innerText.trim() ?? '');
  ctx.assert(sub2 === '', `subtitles hidden when turned off ("${sub2.slice(0, 20)}")`);
  await ui(page, "__ui.show('settings')"); await ui(page, "__ui.select('tab-subtitles')"); await wait(page, 150);
  await click(page, '[data-act="set-set.subtitles.show"] button[data-v="true"]');
  await ui(page, "__ui.show('hud')");
  await page.evaluate(() => { const g = (window as any).__game; g.missions.abandon(); g.missions.start('lastOrder'); });
  await step(page, 10); await wait(page, 300);
  const large = await page.evaluate(() => document.querySelector('.hud .subs')?.classList.contains('s-large') ?? false);
  ctx.assert(large, 'subtitles back on, drawn at the large size');
  await page.evaluate(() => (window as any).__game.missions.abandon());

  // ------------------------------------------------------------ prompts (UI-004): mission marker, vehicle, store
  // inside a story marker the 「開始〈…〉」 prompt owns F even with a scooter at arm's length (ADR-029) …
  await page.evaluate(() => { const g = (window as any).__game; g.teleportTo('ximending'); const id = g.spawn('scooter'); void id; });
  await step(page, 10); await wait(page, 400);
  const pm = await page.evaluate(() => (window as any).__ui.view()?.prompt?.key ?? null);
  ctx.assert(pm === 'prompt.mission' && await visible(page, '.hud .prompt'), `prompt in the 〈最後一單〉 marker next to a scooter (${pm})`);
  // … and away from markers a parked scooter gets the ride prompt
  await page.evaluate(() => { const g = (window as any).__game; g.teleportTo('zhonghua'); const id = g.spawn('scooter'); void id; });
  await step(page, 10); await wait(page, 400);
  const pv = await page.evaluate(() => (window as any).__ui.view()?.prompt?.key ?? null);
  const pvDom = await visible(page, '.hud .prompt');
  ctx.assert(pv === 'prompt.ride' && pvDom, `prompt next to a parked scooter (${pv}, visible=${pvDom})`);
  await page.evaluate(() => { const g = (window as any).__game; g.teleportTo('store'); });
  await step(page, 10); await wait(page, 400);
  const ps = await page.evaluate(() => (window as any).__ui.view()?.prompt?.key ?? null);
  ctx.assert(ps === 'prompt.store' && await visible(page, '.hud .prompt'), `prompt at the convenience store door (${ps})`);
  await ctx.shot(page, 'prompt_store');

  // ------------------------------------------------------------ pause (UI-006) + save → 繼續 on the title (UI-005)
  await page.keyboard.press('Escape'); await wait(page, 300);
  ctx.assert((await ui<{ screen: string }>(page, '__ui.state()')).screen === 'pause', 'Esc pauses and shows the pause menu');
  await ctx.shot(page, 'pause');
  await click(page, '[data-act="save"]');
  const toastsS: string[] = (await ui<{ toasts: string[] }>(page, '__ui.state()')).toasts;
  ctx.assert(toastsS.some((x) => /存檔|Saved|saved/.test(x)), `pause → 存檔 saves (${toastsS.slice(-1)[0]})`);
  await click(page, '[data-act="quitTitle"]');
  ctx.assert(await page.evaluate(() => !!document.querySelector('[data-act="continue"]')), 'title shows 繼續 once a save exists');
  await click(page, '[data-act="continue"]');
  ctx.assert((await ui<{ screen: string }>(page, '__ui.state()')).screen === 'hud', '繼續 resumes the saved game');

  // ------------------------------------------------------------ quality presets (SET-001)
  const measure = async () => { await wait(page, 1500); const t = await tel(page); const pr = await page.evaluate(() => (window as any).__game.gfx.renderer.getPixelRatio()); const sh = await page.evaluate(() => (window as any).__game.gfx.renderer.shadowMap.enabled); return { dc: t.drawCalls, pr, sh }; };
  await page.evaluate(() => { const g = (window as any).__game; g.camera.bookmark('ximending_rain_2100'); });
  await ui(page, "__ui.show('settings')"); await ui(page, "__ui.select('tab-graphics')"); await wait(page, 150);
  await click(page, '[data-act="set-set.quality"] button[data-v="high"]'); await ui(page, "__ui.show('hud')");
  const qHigh = await measure();
  await ui(page, "__ui.show('settings')"); await ui(page, "__ui.select('tab-graphics')"); await wait(page, 150);
  await click(page, '[data-act="set-set.quality"] button[data-v="low"]'); await ui(page, "__ui.show('hud')");
  const qLow = await measure();
  ctx.assert(qLow.sh === false && qHigh.sh === true && qLow.pr <= qHigh.pr && qLow.dc < qHigh.dc,
    `quality presets: low/high shadows ${qLow.sh}/${qHigh.sh}, pixel ratio ${qLow.pr}/${qHigh.pr}, draw calls ${qLow.dc}/${qHigh.dc}`);
  out.push(`drawCalls low=${qLow.dc} high=${qHigh.dc}`);
  await ui(page, "__ui.show('settings')"); await ui(page, "__ui.select('tab-graphics')"); await wait(page, 150);
  await click(page, '[data-act="set-set.quality"] button[data-v="medium"]');

  // ------------------------------------------------------------ comfort (SET-004)
  await ui(page, "__ui.select('tab-comfort')"); await wait(page, 150);
  await click(page, '[data-act="set-set.comfort.shake"] button[data-v="false"]');
  await click(page, '[data-act="set-set.comfort.speedFov"] button[data-v="false"]');
  await click(page, '[data-act="set-set.comfort.motionBlur"] button[data-v="false"]');
  const fovBox = await page.locator('[data-act="set-set.comfort.fov"] .slider').boundingBox();
  if (fovBox) await page.mouse.click(fovBox.x + fovBox.width * 0.95, fovBox.y + fovBox.height / 2);
  await wait(page, 200);
  const cs = await ui<{ fov: number; cameraShake: boolean; speedFov: boolean; motionBlur: boolean }>(page, '__ui.settings()');
  const rig = await page.evaluate(() => (window as any).__game.gfx.rig.comfort);
  ctx.assert(cs.fov > 80 && !cs.cameraShake && !cs.speedFov && !cs.motionBlur && rig.fovBase === cs.fov && rig.shake === false && rig.speedFov === false,
    `comfort: FOV slider ${cs.fov}°, shake off, speed-FOV off, motion blur off, applied to the camera rig (${JSON.stringify(rig)})`);

  ctx.assert(errors.length === 0, `no console errors in the UI run, part 1 (${errors.slice(0, 2).join(' | ')})`);
  out.push(`quality ok`);
  await page.close();
  return out.join(' | ');
}
