// Dev trace: WNT-015 exactly as the test sets it up; per-second log until the arrest.
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { MissionBot } from '../../src/debug/bot';
import { neutralInput } from '../../src/sim/input';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const spawn = process.argv[2] ?? 'wuchang', seed = Number(process.argv[3] ?? 43);
const sim = await Sim.create({ seed, world: W, startTime: 21, weather: 'clear', spawn });
sim.clock.weatherLocked = true; sim.clock.state.timeScale = 0;
sim.peds.prewarm(); sim.traffic.prewarm();
const pp = sim.player.pos;
const nl = sim.query.nearestLane(pp.x, pp.z, 60, (l) => !sim.world.roads.segments[l.seg].pedOnly && sim.world.roads.segments[l.seg].cls !== 'service')!;
const o = { x: 0, z: 0, h: 0 }; sim.traffic.paths.lane[nl.lane.id].sample(nl.s, o);
const v = sim.spawnVehicle('scooter', o.x, o.z, o.h); sim.player.teleport(o.x, 1, o.z, o.h); sim.player.mount(v);
for (let i = 0; i < 60; i++) sim.step(neutralInput());
sim.wanted.setLevel(2);
const bot = new MissionBot(sim);
for (let t = 0; t < 120 * 60 && sim.wanted.level > 0; t++) {
  sim.step(bot.evade());
  for (const e of sim.events) if (e.type === 'crime' || e.type === 'arrest' || e.type === 'crash') console.log(`  t=${(t / 60).toFixed(2)} ${e.type} ${JSON.stringify(e).slice(0, 110)}`);
  if (t % 60 === 0 || (sim.wanted as any).bustT > 0.5 && t % 15 === 0) {
    const q = sim.player.pos; const pv = sim.player.vehicle;
    const cops = sim.wanted.police.filter((a) => !a.dead).map((a) => `${a.kind === 'police' ? 'C' : 'S'}${Math.hypot(a.x - q.x, a.z - q.z).toFixed(0)}m/v${a.v.toFixed(0)}`).join(' ');
    console.log(`t=${(t / 60).toFixed(1)} pos ${q.x.toFixed(0)},${q.z.toFixed(0)} v=${pv ? pv.speed.toFixed(1) : '-'} mode=${sim.player.mode} lim=${bot.ap.limit} heat=${sim.wanted.heat.toFixed(0)} lvl=${sim.wanted.level} seen=${(sim.wanted as any).sinceSeen.toFixed(1)} bust=${((sim.wanted as any).bustT ?? 0).toFixed(1)} cops ${cops} goal=${(bot as any).evadeGoal?.map((x: number) => x.toFixed(0)) ?? '-'}`);
  }
}
console.log('arrests', sim.wanted.stats.arrests);
