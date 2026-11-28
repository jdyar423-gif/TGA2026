import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
import { MissionBot } from '../../src/debug/bot';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 31, world: W, startTime: 21, weather: 'clear', spawn: 'ximending' });
sim.clock.weatherLocked = true; sim.peds.prewarm(); sim.traffic.prewarm();
const bot = new MissionBot(sim);
for (let i = 0; i < 120 * 60 && !sim.missions.active; i++) sim.step(bot.toStart('lastOrder'));
console.log('started', !!sim.missions.active, 'tick', sim.tick);
for (let i = 0; i < 900 * 60 && sim.missions.active; i++) {
  const o = sim.missions.objective()!; const p = sim.player;
  sim.step(bot.input());
  for (const e of sim.events) if (e.type.startsWith('mission') || e.type === 'crime' || e.type === 'hospital' || e.type === 'arrest') console.log(`t=${(i / 60).toFixed(0)} ${JSON.stringify(e)}`);
  if (i % 1200 === 0) { const q = p.pos; console.log(`t=${i / 60}s step=${o.key} mode=${p.mode} pos=${q.x.toFixed(0)},${q.z.toFixed(0)} v=${(p.vehicle?.speed ?? 0).toFixed(1)} lim=${bot.ap.limit} dGoal=${bot.ap.distToGoal().toFixed(0)} route=${bot.ap.route?.length.toFixed(0)} target=${o.target?.map((v) => v.toFixed(0))}`); }
}
console.log('done', sim.missions.completed.has('lastOrder'), 'tick', sim.tick);
