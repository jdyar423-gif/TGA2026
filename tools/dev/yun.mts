// Dev probe: what happens right after switching to 小芸 in 〈龍福寺前〉 (MIS-004 stall).
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { MissionBot } from '../../src/debug/bot';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 51, world: W, startTime: 21, weather: 'clear', spawn: 'kunming' });
sim.clock.weatherLocked = true; sim.peds.prewarm(); sim.traffic.prewarm();
sim.missions.completed.add('lastOrder'); sim.missions.completed.add('nightRun');
console.log('yun char state', JSON.stringify(sim.player.chars.yun));
sim.missions.start('temple');
// walk the real flow: start, then jump the arrive step by teleporting Kai to the plaza target
const o0 = sim.missions.objective()!; sim.player.teleport(o0.target![0], 1, o0.target![1], 0);
const bot = new MissionBot(sim);
for (let i = 0; i < 600; i++) {
  const f = bot.input(); sim.step(f);
  if (i % 60 === 0 || i < 5) { const p = sim.player, q = p.pos; const v = sim.nearestVehicle(q.x, q.z, 150); console.log(`i=${i} step=${sim.missions.objective()?.key} char=${p.active} mode=${p.mode} pos=${q.x.toFixed(1)},${q.y.toFixed(2)},${q.z.toFixed(1)} speed=${p.speed.toFixed(2)} grounded=${p.grounded} nearestVeh=${v ? Math.hypot(v.position().x - q.x, v.position().z - q.z).toFixed(1) : '-'} frame=${JSON.stringify({ mx: f.moveX, my: f.moveY, yaw: f.lookYaw?.toFixed?.(2), i: f.interact })}`); }
}
