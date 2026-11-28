// M0-REN-010: free camera flies; follow camera never ends up inside a building while riding past walls.
import type { E2EContext } from '../../tools/e2e/run-e2e';
import { step, drive } from './helpers';

export async function run(ctx: E2EContext): Promise<string> {
  const { page, errors } = await ctx.open('seed=5');
  await page.evaluate(() => { const g = (window as any).__game; g.camera.mode('free'); });
  const c0 = await page.evaluate(() => (window as any).__game.camera.get());
  await page.evaluate(() => { const g = (window as any).__game; const r = g.gfx.rig; r.free.pos.x += 30; r.free.pos.y += 20; });
  await step(page, 2);
  const c1 = await page.evaluate(() => (window as any).__game.camera.get());
  ctx.assert(Math.abs(c1.pos[0] - c0.pos[0]) > 20, 'free camera moves');
  await page.evaluate(() => { const g = (window as any).__game; g.camera.mode('follow'); g.teleportTo('arcade_kangding'); g.spawn('scooter'); g.enterVehicle(); });
  let inside = 0;
  for (let i = 0; i < 6; i++) {
    await drive(page, { throttle: 0.7, steer: i % 2 ? 0.6 : -0.6 }, 40, 40);
    inside += await page.evaluate(() => { const g = (window as any).__game; const p = g.gfx.rig.camera.position; return g.sim.query.buildingAt(p.x, p.z) && p.y < 3.5 ? 1 : 0; });
  }
  ctx.assert(inside === 0, `follow camera stays outside buildings (${inside} samples inside)`);
  ctx.assert(errors.length === 0, 'no console errors');
  return 'ok';
}
