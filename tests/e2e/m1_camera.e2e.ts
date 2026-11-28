// M1 follow camera (VEH-015), walk camera orbit (PLY-008), whole-bbox streaming and LOD (WLD-001) in the production build.
import type { E2EContext } from '../../tools/e2e/run-e2e';
import { tel, step } from './helpers';

const wrap = (a: number) => { let x = a; while (x > Math.PI) x -= 2 * Math.PI; while (x < -Math.PI) x += 2 * Math.PI; return x; };

export async function run(ctx: E2EContext): Promise<string> {
  const out: string[] = [];
  // ------------------------------------------------------------ cameras
  {
    const { page, errors } = await ctx.open('seed=21&time=14&weather=clear');
    // the sim is advanced with __game.step (software GL renders ~1 fps, so real-time waits barely move it); real time is
    // only used to let the camera rig smooth toward its target on rendered frames
    await page.evaluate(() => { const g = (window as any).__game; g.pause(true); g.teleportTo('zhonghua'); g.spawn('scooter'); g.enterVehicle(); });
    await step(page, 30); await page.waitForTimeout(1500);
    const fov0 = (await page.evaluate(() => (window as any).__game.camera.get().fov)) as number;
    await page.evaluate(() => (window as any).__game.input.set({ throttle: 1 }));
    await step(page, 300);
    await page.waitForTimeout(2500);
    const t1 = await tel(page);
    const fov1 = (await page.evaluate(() => (window as any).__game.camera.get().fov)) as number;
    await page.evaluate(() => (window as any).__game.input.set({ throttle: 0, brake: 1 }));
    await step(page, 240);
    await page.evaluate(() => (window as any).__game.input.set({ throttle: 0, brake: 0, handbrake: true }));
    await step(page, 30);
    ctx.assert(t1.player.speedKmh > 25 && fov1 > fov0 + 3, `follow camera widens FOV with speed (${fov0.toFixed(1)}° → ${fov1.toFixed(1)}° at ${t1.player.speedKmh} km/h)`);
    // look away, let go, and the camera swings back behind the scooter
    await page.evaluate(() => (window as any).__game.gfx.rig.look(1.4, 0));
    const off0 = await page.evaluate(() => { const g = (window as any).__game; return g.gfx.rig.yaw - g.telemetry().player.heading; });
    await step(page, 240);   // 4 s of game time with no look input (the rig advances with the stepped ticks)
    const off1 = await page.evaluate(() => { const g = (window as any).__game; return g.gfx.rig.yaw - g.telemetry().player.heading; });
    ctx.assert(Math.abs(wrap(off0)) > 1.0 && Math.abs(wrap(off1)) < 0.25, `follow camera recentres behind the vehicle after idle (offset ${wrap(off0).toFixed(2)} → ${wrap(off1).toFixed(2)} rad)`);
    // on foot: the mouse orbits the camera, and walking turns the character toward the movement direction
    await page.evaluate(() => { const g = (window as any).__game; g.input.clear(); g.exitVehicle(); });
    await step(page, 30); await page.waitForTimeout(500);
    const y0 = (await page.evaluate(() => (window as any).__game.gfx.rig.yaw)) as number;
    await page.evaluate(() => (window as any).__game.gfx.rig.look(-1.2, 0.1));
    const y1 = (await page.evaluate(() => (window as any).__game.gfx.rig.yaw)) as number;
    await page.evaluate(() => (window as any).__game.input.set({ moveY: 1, lookYaw: (window as any).__game.gfx.rig.yaw }));
    await step(page, 150); await page.waitForTimeout(600);
    const walk = await page.evaluate(() => { const g = (window as any).__game; return { heading: g.telemetry().player.heading, yaw: g.gfx.rig.yaw, speed: g.telemetry().player.speedKmh }; });
    await page.evaluate(() => (window as any).__game.input.clear());
    ctx.assert(Math.abs(wrap(y1 - y0)) > 1.0, `mouse/stick look orbits the walk camera (yaw ${y0.toFixed(2)} → ${y1.toFixed(2)})`);
    ctx.assert(walk.speed > 2 && Math.abs(wrap(walk.heading - walk.yaw)) < 0.35, `walking turns the character toward the camera-relative direction (heading ${walk.heading.toFixed(2)}, camera ${walk.yaw.toFixed(2)})`);
    // ---------------------------------------------------------- streaming: every corner of the bbox loads, far chunks stay low-LOD
    const spots: [number, number][] = [[-600, -600], [600, -600], [600, 600], [-600, 600], [0, 0]];
    const stats: string[] = []; let detailMax = 0, allLoaded = true;
    for (const [x, z] of spots) {
      await page.evaluate(([px, pz]) => (window as any).__game.teleport(px, pz), [x, z]);
      await page.waitForTimeout(2500);
      const s = await page.evaluate(() => ({ ...(window as any).__game.gfx.world.stats, chunks: (window as any).__game.sim.world.chunks.size }));
      stats.push(`${x},${z}: detail ${s.chunksDetail}/${s.chunks} visible ${s.chunksVisible}`);
      detailMax = Math.max(detailMax, s.chunksDetail);
      if (!(s.chunksDetail > 0 && s.chunksDetail < s.chunks)) allLoaded = false;
    }
    ctx.assert(allLoaded, `streaming: detail chunks load around every corner of the slice, the rest stay low-LOD (${stats.join(' | ')})`);
    ctx.assert(errors.length === 0, `cameras/streaming: no console errors (${errors.slice(0, 2).join(' | ')})`);
    out.push(`fov ${fov0.toFixed(0)}→${fov1.toFixed(0)}, detail≤${detailMax}`);
    await page.close();
  }
  return out.join(' | ');
}
