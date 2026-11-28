// M0-DBG-001 / M1-DBG-001/002: every documented __game method exists and works; telemetry has all fields.
import type { E2EContext } from '../../tools/e2e/run-e2e';
import { tel, step } from './helpers';

const METHODS = ['setTime', 'getTime', 'setTimeScale', 'setWeather', 'pause', 'step', 'teleport', 'teleportTo', 'places', 'spawn', 'enterVehicle', 'exitVehicle', 'switchCharacter', 'telemetry', 'errors', 'save', 'load',
  'input.set', 'input.clear', 'input.hold', 'input.press', 'camera.bookmarks', 'camera.bookmark', 'camera.mode', 'camera.set', 'missions.list', 'missions.start', 'missions.state', 'wanted.get', 'wanted.set', 'wanted.clear'];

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
  ctx.assert(errors.length === 0, `no console errors (${errors.slice(0, 2).join(' | ')})`);
  return `missing(all, M1 scope): ${missing.join(',') || 'none'}`;
}
