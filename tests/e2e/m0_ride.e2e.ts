// M0-VEH-001: spawn a scooter in Ximending, ride it: throttle/steer/brake respond, > 30 km/h, never below ground, no errors.
import type { E2EContext } from '../../tools/e2e/run-e2e';
import { tel, drive } from './helpers';

export async function run(ctx: E2EContext): Promise<string> {
  const { page, errors } = await ctx.open('seed=11&time=21&weather=afterRain');
  await page.evaluate(() => { const g = (window as any).__game; g.pause(true); g.teleportTo('zhonghua'); g.spawn('scooter'); g.enterVehicle(); });
  let t = await tel(page);
  ctx.assert(t.player.mode === 'vehicle' && t.player.vehicle === 'scooter', 'mounted scooter');
  const x0 = t.player.x, z0 = t.player.z;
  const acc = await drive(page, { throttle: 1, steer: 0, brake: 0 }, 300);
  const vmax = Math.max(...acc.map((s) => s.player.speedKmh));
  ctx.assert(vmax > 30, `throttle accelerates (max ${vmax} km/h)`);
  ctx.assert(acc.every((s) => s.player.y > 0.3), 'never below ground while accelerating');
  t = await tel(page);
  ctx.assert(Math.hypot(t.player.x - x0, t.player.z - z0) > 40, 'travelled > 40 m');
  const h0 = t.player.heading;
  const turn = await drive(page, { throttle: 0.5, steer: 1 }, 60);
  ctx.assert(Math.abs(turn[turn.length - 1].player.heading - h0) > 0.2, `steering turns (dh=${(turn[turn.length - 1].player.heading - h0).toFixed(2)})`);
  ctx.assert(turn.some((s) => Math.abs(s.player.lean) > 0.15), 'scooter leans into the turn');
  // brake until stopped; holding brake at a standstill then means reverse (foot paddle), so the run ends in reverse
  const br = await drive(page, { throttle: 0, steer: 0, brake: 1 }, 240, 10);
  const minKmh = Math.min(...br.map((x) => x.player.speedKmh));
  ctx.assert(minKmh < 3, `brakes to a stop (min ${minKmh} km/h while braking from ${acc[acc.length - 1].player.speedKmh} km/h)`);
  await ctx.shot(page, 'ride');
  ctx.assert(errors.length === 0, `no console errors (${errors.slice(0, 2).join(' | ')})`);
  return `vmax=${vmax}`;
}
