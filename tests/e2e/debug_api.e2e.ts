// M0-DBG-001 / M1-DBG-001/002: every documented __game method exists and works; telemetry has all fields.
import type { E2EContext } from '../../tools/e2e/run-e2e';
import { tel, step } from './helpers';

const METHODS = ['setTime', 'getTime', 'setTimeScale', 'setWeather', 'pause', 'step', 'teleport', 'teleportTo', 'places', 'spawn', 'enterVehicle', 'exitVehicle', 'switchCharacter', 'telemetry', 'errors', 'save', 'load', 'hasSave', 'saveHash', 'audio', 'benchRun',
  'input.set', 'input.clear', 'input.hold', 'input.press', 'camera.bookmarks', 'camera.bookmark', 'camera.mode', 'camera.set', 'missions.list', 'missions.start', 'missions.state', 'missions.retry', 'missions.abandon', 'missions.complete',
  'wanted.get', 'wanted.set', 'wanted.clear', 'bot.mission', 'bot.stop'];

export async function run(ctx: E2EContext): Promise<string> {
  const { page, errors } = await ctx.open('seed=3');
  const missing = await page.evaluate((ms) => ms.filter((m) => { const p = m.split('.'); let o: any = (window as any).__game; for (const k of p) { o = o?.[k]; } return typeof o !== 'function'; }), METHODS);
  const m0 = ['setTime', 'setWeather', 'teleport', 'telemetry', 'camera.bookmark', 'step', 'input.set'];
  ctx.assert(m0.every((m) => !missing.includes(m)), `M0 core methods present (missing: ${missing.filter((m) => m0.includes(m)).join(',') || 'none'})`);
  await page.evaluate(() => { const g = (window as any).__game; g.setTime(8.5); g.setWeather('rain'); g.teleportTo('octagon'); });
  await step(page, 5);
  const t = await tel(page);
  ctx.assert(Math.abs(t.time - 8.5) < 0.1, `setTime works (time=${t.time})`);
  ctx.assert(t.weather === 'rain', `setWeather works (${t.weather})`);
  const places = await page.evaluate(() => (window as any).__game.places());
  const oct = places.find((p: { id: string }) => p.id === 'octagon');
  ctx.assert(oct && Math.hypot(t.player.x - oct.x, t.player.z - oct.z) < 3, 'teleportTo moves the player');
  const fields = ['tick', 'fps', 'frameMs', 'simMs', 'drawCalls', 'triangles', 'errors', 'chunksLoaded', 'renderer', 'time', 'weather', 'player', 'wanted', 'counts'];
  const tt = await page.evaluate(() => (window as any).__game.telemetry());
  ctx.assert(fields.every((f) => f in tt), `telemetry fields complete`);
  ctx.assert(typeof tt.player.speedKmh === 'number' && typeof tt.drawCalls === 'number' && tt.drawCalls > 0, 'telemetry types');
  // M1: every method documented in DEBUG_API.md exists, and each call below succeeds
  ctx.assert(missing.length === 0, `all documented __game methods present (missing: ${missing.join(',') || 'none'})`);
  // evaluated as a string: tsx/esbuild would wrap named helpers in __name(), which does not exist in the page
  const calls = await page.evaluate(`(() => {
    const g = window.__game; const ok = []; const bad = [];
    const tryIt = (name, f, check = () => true) => { try { const r = f(); if (check(r)) ok.push(name); else bad.push(\`\${name}=\${JSON.stringify(r)}\`); } catch (e) { bad.push(\`\${name}: \${String(e)}\`); } };
    tryIt('getTime', () => g.getTime(), (r) => typeof r === 'number');
    tryIt('setTimeScale', () => { g.setTimeScale(60); return true; });
    tryIt('pause', () => { g.pause(true); g.pause(false); g.pause(true); return true; });
    tryIt('spawn', () => g.spawn('scooter'), (r) => r !== undefined);
    tryIt('enterVehicle', () => g.enterVehicle(), (r) => r === true);
    tryIt('exitVehicle', () => { g.exitVehicle(); return g.telemetry().player.mode; }, (r) => r === 'foot');
    tryIt('switchCharacter', () => { g.switchCharacter('yun'); const a = g.telemetry().player.character; g.switchCharacter('kai'); return a; }, (r) => r === 'yun');
    tryIt('input.hold', () => { g.input.hold({ moveY: 1 }, 5); g.input.clear(); return true; });
    tryIt('input.press', () => { g.input.press('horn'); return true; });
    tryIt('camera.bookmarks', () => g.camera.bookmarks(), (r) => Array.isArray(r) && r.length >= 10);
    tryIt('camera.mode', () => { g.camera.mode('free'); g.camera.mode('follow'); return true; });
    tryIt('camera.set', () => { g.camera.set([0, 10, 0], [10, 0, 10], 60); g.camera.mode('follow'); return true; });
    tryIt('missions.list', () => g.missions.list(), (r) => Array.isArray(r) && r.length === 3);
    tryIt('missions.start', () => { g.missions.start('lastOrder'); return g.missions.state(); }, (r) => r && r.id === 'lastOrder');
    tryIt('missions.retry', () => { g.missions.retry(); return true; });
    tryIt('missions.abandon', () => { g.missions.abandon(); return g.missions.state(); }, (r) => r === null);
    tryIt('missions.complete', () => { g.missions.complete('lastOrder'); return g.missions.list().find((m) => m.id === 'lastOrder').done; }, (r) => r === true);
    tryIt('wanted.set', () => { g.wanted.set(2); return g.wanted.get().level; }, (r) => r === 2);
    tryIt('wanted.clear', () => { g.wanted.clear(); return g.wanted.get().level; }, (r) => r === 0);
    tryIt('save', () => g.save(), (r) => r && typeof r.version === 'number');
    tryIt('hasSave', () => g.hasSave(), (r) => r === true);
    tryIt('saveHash', () => g.saveHash(), (r) => typeof r === 'string' && r.length > 6);
    tryIt('load', () => g.load(), (r) => r === true);
    tryIt('bot.mission', () => g.bot.mission('lastOrder'), (r) => r === true);
    tryIt('bot.stop', () => { g.bot.stop(); return true; });
    tryIt('audio', () => g.audio(), (r) => r && typeof r.started === 'boolean');
    tryIt('errors', () => g.errors(), (r) => Array.isArray(r));
    return { ok, bad };
  })()`) as { ok: string[]; bad: string[] };
  ctx.assert(calls.bad.length === 0, `documented calls succeed (${calls.ok.length} ok; failed: ${calls.bad.join(' | ') || 'none'})`);
  const tv = await page.evaluate(() => (window as any).__game.telemetry());
  const types: [string, string][] = [['tick', 'number'], ['fps', 'number'], ['frameMs', 'number'], ['simMs', 'number'], ['drawCalls', 'number'], ['triangles', 'number'], ['errors', 'number'], ['chunksLoaded', 'number'], ['renderer', 'string'], ['time', 'number'], ['weather', 'string']];
  const badT = types.filter(([k, ty]) => typeof tv[k] !== ty).map(([k]) => k);
  const subOk = typeof tv.player.x === 'number' && typeof tv.player.mode === 'string' && typeof tv.wanted.level === 'number' && typeof tv.counts.peds === 'number';
  ctx.assert(badT.length === 0 && subOk, `telemetry field types match DEBUG_API.md (wrong: ${badT.join(',') || 'none'})`);
  ctx.assert(errors.length === 0, `no console errors (${errors.slice(0, 2).join(' | ')})`);
  return `methods=${METHODS.length} missing=${missing.join(',') || 'none'} calls ok=${calls.ok.length}`;
}
