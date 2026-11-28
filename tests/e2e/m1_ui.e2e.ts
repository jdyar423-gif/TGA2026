// M1 UI in the production build, driven through the real DOM (clicks/keys) where the player would:
// title / pause (UI-005/006), HUD elements (UI-001), minimap (UI-002), subtitles + their settings (UI-003, SET-003),
// prompts (UI-004), toasts (UI-009), quality presets (SET-001), comfort (SET-004), volumes (SET-005),
// language switch (SET-006), persistence across reload (SET-007), phone map + waypoint (PHN-002), BURP app (PHN-007),
// side-activity markers (ACT-008), audio after a gesture (AUD-009).
import type { Page } from 'playwright';
import type { E2EContext } from '../../tools/e2e/run-e2e';
import { tel, step } from './helpers';

const ui = <T>(page: Page, expr: string): Promise<T> => page.evaluate((e) => (0, eval)(e), expr) as Promise<T>;
const text = (page: Page, sel: string): Promise<string> => page.evaluate((s) => (document.querySelector(s) as HTMLElement | null)?.innerText ?? '', sel);
const visible = (page: Page, sel: string): Promise<boolean> => page.evaluate((s) => {
  const el = document.querySelector(s) as HTMLElement | null; if (!el) return false;
  const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05 && !el.classList.contains('is-off');
}, sel);
const wait = (page: Page, ms: number) => page.waitForTimeout(ms);
// dispatch the click on the element itself: menu items pulse (infinite CSS animation), so Playwright's "stable" wait never
// settles; the same DOM click handlers run either way
const click = async (page: Page, sel: string) => {
  await page.waitForSelector(sel, { state: 'attached', timeout: 8000 });
  await page.$eval(sel, (el) => (el as HTMLElement).click());
  await wait(page, 150);
};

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
  await page.evaluate(() => { const g = (window as any).__game; g.spawn('scooter'); g.enterVehicle(); g.wanted.set(1); });
  await step(page, 20); await wait(page, 400);
  const hud2 = await page.evaluate(() => ({ speed: (document.querySelector('.hud .badge') as HTMLElement | null)?.innerText ?? '', lit: document.querySelectorAll('.hud .wanted .blk:not(.off)').length }));
  ctx.assert(/\d{3}/.test(hud2.speed), `HUD: speed badge on the scooter ("${hud2.speed.replace(/\s+/g, ' ').slice(0, 24)}")`);
  ctx.assert(hud2.lit === 1, `HUD: one wanted block lit at level 1 (${hud2.lit})`);
  await ctx.shot(page, 'hud_vehicle');
  const mm1 = await ui<{ minimap: { labels: string[]; rot: number } }>(page, '__ui.maps()');
  await page.evaluate(() => { const g = (window as any).__game; g.input.set({ throttle: 0.6, steer: 0.8 }); });
  await page.evaluate(() => (window as any).__game.pause(false)); await wait(page, 2500); await page.evaluate(() => (window as any).__game.pause(true));
  await page.evaluate(() => (window as any).__game.input.clear());
  const mm2 = await ui<{ minimap: { labels: string[]; rot: number } }>(page, '__ui.maps()');
  ctx.assert(mm1.minimap.labels.length >= 2 && mm1.minimap.labels.some((l) => /[路街巷]/.test(l)), `minimap: real street names drawn (${mm1.minimap.labels.slice(0, 4).join('、')})`);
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

  // ------------------------------------------------------------ prompts (UI-004): vehicle + store
  await page.evaluate(() => { const g = (window as any).__game; g.teleportTo('ximending'); const id = g.spawn('scooter'); void id; });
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
  ctx.assert(errors.length === 0, `no console errors in the UI run (${errors.slice(0, 2).join(' | ')})`);
  out.push(`quality ok, lang ok, phone ok, audio=${au?.state}`);
  await page.close();
  return out.join(' | ');
}
