import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
import { Autopilot } from '../../src/sim/nav/Autopilot';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 31, world: W, startTime: 21, weather: 'clear', spawn: 'ximending' });
sim.clock.weatherLocked = true; sim.peds.prewarm(); sim.traffic.prewarm();
const ap = new Autopilot(sim);
sim.missions.start('lastOrder');
let last = '';
for (let i = 0; i < 600 * 60 && sim.missions.active; i++) {
  const o = sim.missions.objective()!; const p = sim.player;
  let inp = neutralInput();
  if (o.key.endsWith('obj.ride')) { const d = Math.hypot(o.target![0] - p.pos.x, o.target![1] - p.pos.z); inp = d > 2.6 ? ap.walk(o.target![0], o.target![1]) : { ...neutralInput(), interact: (i & 7) < 4 }; }
  else if (p.mode === 'vehicle' && o.target) { const k = o.key + o.target.map((v) => v.toFixed(0)).join(','); if (k !== last) { ap.goTo(o.target[0], o.target[1], { arriveR: 4 }); last = k; console.log(`goTo ${o.key} ${o.target.map((v) => v.toFixed(0))} dist=${Math.hypot(o.target[0] - p.pos.x, o.target[1] - p.pos.z).toFixed(0)} route=${ap.route?.length}`); } inp = ap.drive(); }
  sim.step(inp);
  for (const e of sim.events) if (e.type.startsWith('mission')) console.log(`t=${(i / 60).toFixed(0)} ${e.type} ${JSON.stringify(e)}`);
  if (i % 600 === 0) { const q = p.pos; console.log(`t=${i / 60}s step=${o.key} mode=${p.mode} pos=${q.x.toFixed(0)},${q.z.toFixed(0)} v=${(p.vehicle?.speed ?? 0).toFixed(1)} lim=${ap.limit} dGoal=${ap.distToGoal().toFixed(0)} timer=${o.timerS?.toFixed(0)}`); }
}
console.log('done', sim.missions.completed.has('lastOrder'));
