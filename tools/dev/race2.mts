import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
import { RACE_TRACKS } from '../../src/sim/activities/Race';
import { Autopilot } from '../../src/sim/nav/Autopilot';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 9, world: W, startTime: 3, weather: 'clear', spawn: 'wuchang' });
sim.clock.weatherLocked = true; sim.peds.prewarm(); sim.traffic.prewarm();
const t = RACE_TRACKS[0];
const [sx, sz] = sim.race.startPos(t);
const nl = sim.query.nearestLane(sx, sz, 40)!; const o = { x: 0, z: 0, h: 0 }; sim.traffic.paths.lane[nl.lane.id].sample(nl.s, o);
const v = sim.spawnVehicle('scooter', o.x, o.z, o.h); sim.player.teleport(o.x, 1, o.z, o.h); sim.player.mount(v);
console.log('start', sim.race.start(t.id));
const ap = new Autopilot(sim); let lastCp = -1;
for (let i = 0; i < 200 * 60 && sim.race.active; i++) {
  const r = sim.race.active;
  if (r.next !== lastCp) { lastCp = r.next; const cs = r.checkpoints[r.next]; let acc = 0, tx = r.line[0][0], tz = r.line[0][1]; for (let k = 1; k < r.line.length; k++) { const L = Math.hypot(r.line[k][0] - r.line[k - 1][0], r.line[k][1] - r.line[k - 1][1]); if (acc + L >= cs) { const f = (cs - acc) / (L || 1); tx = r.line[k - 1][0] + (r.line[k][0] - r.line[k - 1][0]) * f; tz = r.line[k - 1][1] + (r.line[k][1] - r.line[k - 1][1]) * f; break; } acc += L; } ap.goTo(tx, tz, { obeySignals: false, maxSpeed: 17, arriveR: 3 }); console.log(`cp${r.next} -> ${tx.toFixed(0)},${tz.toFixed(0)} route=${ap.route?.length}`); }
  sim.step(r.countdown > 0 ? { ...neutralInput(), brake: 1 } : ap.drive());
  for (const e of sim.events) if (e.type === 'hospital' || e.type === 'arrest' || e.type === 'activity' || e.type === 'vehicleExit') console.log(`t=${(i / 60).toFixed(1)} ${JSON.stringify(e)}`);
  if (i % 120 === 0) { const p = sim.player.pos; console.log(`t=${(i / 60).toFixed(0)} mode=${sim.player.mode} pos=${p.x.toFixed(0)},${p.z.toFixed(0)} v=${(sim.player.vehicle?.speed ?? 0).toFixed(1)} lim=${ap.limit} dGoal=${ap.distToGoal().toFixed(0)} offT=${(r as any).offT?.toFixed(1)} health=${sim.player.health.toFixed(2)}`); }
}
console.log('result', JSON.stringify(sim.race.lastResult));
