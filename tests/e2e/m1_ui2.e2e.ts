// M1 UI part 2 in the production build, through the real DOM: volumes (SET-005), language switch (SET-006),
// persistence across reload (SET-007), phone map + waypoint (PHN-002), side-activity markers (ACT-008),
// BURP delivery app (PHN-007), audio after a user gesture (AUD-009). Part 1 is m1_ui.e2e.ts.
import type { E2EContext } from '../../tools/e2e/run-e2e';
import { step, ui, text, wait, click } from './helpers';

export async function run(ctx: E2EContext): Promise<string> {
  const out: string[] = [];
  const { page, errors } = await ctx.open('seed=12&time=21&weather=clear', { width: 1920, height: 1080 });
  await page.evaluate(() => { localStorage.removeItem('taipeirush.save.v1'); });
  await ui(page, "__ui.show('settings')");

  // ------------------------------------------------------------ volumes (SET-005)
  await ui(page, "__ui.select('tab-audio')"); await wait(page, 150);
  const vols: Record<string, number> = {};
  for (const [k, f] of [['master', 0.5], ['music', 0.1], ['sfx', 0.75], ['ambience', 0.25], ['voice', 0.95]] as [string, number][]) {
    const box = await page.locator(`[data-act="set-set.audio.${k}"] .slider`).boundingBox();
    if (box) await page.mouse.click(box.x + box.width * f, box.y + box.height / 2);
    await wait(page, 100);
    vols[k] = (await ui<{ volumes: Record<string, number> }>(page, '__ui.settings()')).volumes[k];
  }
  const distinct = new Set(Object.values(vols).map((v) => Math.round(v * 20))).size;
  ctx.assert(distinct === 5 && vols.music < 0.2 && vols.voice > 0.85, `five separate volume sliders (${JSON.stringify(vols)})`);

  // ------------------------------------------------------------ language switch, live (SET-006)
  await ui(page, "__ui.select('tab-language')"); await wait(page, 150);
  await click(page, '[data-act="set-set.lang.ui"] button[data-v="en"]');
  await ui(page, "__ui.show('hud')"); await step(page, 2); await wait(page, 300);
  const enCash = await text(page, '.hud .money');
  await ui(page, "__ui.app('messages')"); await wait(page, 400);
  const enPhone = await text(page, '.phone .apphead');
  ctx.assert((await ui<{ lang: string }>(page, '__ui.state()')).lang === 'en' && /^Cash/m.test(enCash.trim()) && /[A-Za-z]{3,}/.test(enPhone),
    `language → English updates HUD ("${enCash.split('\n')[0]}") and phone ("${enPhone.replace(/\s+/g, ' ').slice(0, 30)}") immediately`);
  await ctx.shot(page, 'english');
  await ui(page, "__ui.press('phone')"); await wait(page, 300);

  // ------------------------------------------------------------ persistence across reload (SET-007)
  const before = await ui<Record<string, unknown>>(page, '__ui.settings()');
  await page.reload();
  await page.waitForFunction(() => (window as any).__game?.ready === true, null, { timeout: 180000 });
  await wait(page, 800);
  const after = await ui<Record<string, unknown>>(page, '__ui.settings()');
  const keys = ['lang', 'quality', 'subtitles', 'subtitleSize', 'fov', 'cameraShake', 'speedFov'];
  ctx.assert(keys.every((k) => JSON.stringify(after[k]) === JSON.stringify(before[k])) && JSON.stringify(after.volumes) === JSON.stringify(before.volumes),
    `settings survive a reload (${keys.map((k) => `${k}=${JSON.stringify(after[k])}`).join(' ')})`);
  // back to Chinese for the rest
  await ui(page, "__ui.show('settings')"); await ui(page, "__ui.select('tab-language')"); await wait(page, 150);
  await click(page, '[data-act="set-set.lang.ui"] button[data-v="zh-TW"]'); await ui(page, "__ui.show('hud')");

  // ------------------------------------------------------------ phone map + waypoint (PHN-002), activity markers (ACT-008)
  await page.evaluate(() => { const g = (window as any).__game; g.pause(true); g.teleportTo('ximending'); });
  await step(page, 20);
  await ui(page, "__ui.app('map')"); await wait(page, 900);
  const pm = await ui<{ phone: { labels: string[]; markers: number } }>(page, '__ui.maps()');
  const kinds: string[] = await page.evaluate(() => [...new Set(((window as any).__ui.view()?.markers ?? []).map((m: { kind: string }) => m.kind))] as string[]);
  ctx.assert(pm.phone.labels.length >= 4 && pm.phone.labels.some((l) => /[路街]/.test(l)), `phone map: real street names (${pm.phone.labels.slice(0, 5).join('、')})`);
  ctx.assert(pm.phone.markers > 0 && ['delivery', 'race', 'claw'].every((k) => kinds.includes(k)), `markers for side activities on the maps (${kinds.join(',')}; phone drew ${pm.phone.markers})`);
  const cv = await page.locator('.phone .pm-cv').boundingBox();
  if (cv) await page.mouse.click(cv.x + cv.width * 0.7, cv.y + cv.height * 0.35);
  await wait(page, 300);
  const wp = await page.evaluate(() => (window as any).__ui.view()?.waypoint ?? null);
  ctx.assert(Array.isArray(wp), `tapping the phone map sets a waypoint (${JSON.stringify(wp)})`);
  await ctx.shot(page, 'phone_map');

  // ------------------------------------------------------------ BURP delivery app (PHN-007)
  await ui(page, "__ui.app('burp')"); await wait(page, 600);
  const offers = await page.evaluate(() => document.querySelectorAll('.phone .offer').length);
  ctx.assert(offers > 0, `BURP app lists offers (${offers})`);
  await click(page, '.phone .offer .acc');
  await step(page, 5); await wait(page, 500);
  const burp = await page.evaluate(() => ({ text: (document.querySelector('.phone') as HTMLElement).innerText, active: !!(window as any).__ui.view()?.phone?.activeDelivery }));
  ctx.assert(burp.active && /今日|Today|收入|單/.test(burp.text), `accepting an order shows the current order and earnings (${burp.text.replace(/\s+/g, ' ').slice(0, 60)})`);
  await ctx.shot(page, 'phone_burp');
  await ui(page, "__ui.press('phone')"); await wait(page, 300);

  // ------------------------------------------------------------ audio after a user gesture (AUD-009)
  await page.mouse.click(960, 540); await page.keyboard.press('KeyW');
  await page.evaluate(() => { const g = (window as any).__game; g.pause(false); g.spawn('scooter'); g.enterVehicle(); g.input.set({ throttle: 0.7 }); });
  await wait(page, 3000);
  const au = await page.evaluate(() => (window as any).__game.audio());
  await page.evaluate(() => { const g = (window as any).__game; g.input.clear(); g.pause(true); });
  const layerSum = au ? Object.values(au.layers ?? {}).reduce((s: number, x) => s + Number(x), 0) : 0;
  ctx.assert(au && au.started && au.state === 'running' && au.playerEngine && layerSum > 0.1, `audio running after a gesture: engine ${au?.playerEngine?.kind ?? '-'}, ambience layers Σ=${layerSum.toFixed(2)}`);
  ctx.assert(errors.length === 0, `no console errors in the UI run, part 2 (${errors.slice(0, 2).join(' | ')})`);
  out.push(`lang ok, phone ok, audio=${au?.state}`);
  await page.close();
  return out.join(' | ');
}
