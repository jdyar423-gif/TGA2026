// Dev probe: bus routes and a bus following one (TRF-011).
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 11, world: W, startTime: 10, weather: 'clear', spawn: 'zhonghua' });
sim.peds.maxPeds = 0; sim.peds.peds.length = 0; sim.traffic.densityScale = 0; for (const a of [...sim.traffic.agents]) sim.traffic.despawn(a);
const routes = sim.traffic.busRoutes;
console.log('routes', routes.map((r) => `${r.number}: stops=${r.stops.length} lanes=${r.lanes.length} ${r.stops.map((s) => `${s.name}@${s.lane}:${s.s.toFixed(0)}`).join(' ')}`).join(' | '));
const r = routes[Number(process.argv[2] ?? 0)]; const st0 = r.stops[0];
const bus = sim.traffic.spawnOnLane(st0.lane, Math.max(1, st0.s - 40), 'bus');
bus.route = r.id; bus.ri = r.lanes.indexOf(st0.lane); bus.served = -1;
console.log('spawn s', bus.s.toFixed(1), 'ri', bus.ri, 'nextConn', bus.nextConn, 'route', bus.route);
for (let i = 0; i < 360 * 60; i++) {
  sim.player.teleport(bus.x - Math.sin(bus.h) * 16, 1, bus.z - Math.cos(bus.h) * 16, bus.h);
  sim.step(neutralInput());
  if (i % 900 === 0) console.log(`t=${(i / 60).toFixed(0)} elem=${bus.elem}${bus.onConn ? 'c' : ''} s=${bus.s.toFixed(1)} v=${bus.v.toFixed(1)} route=${bus.route} ri=${bus.ri} served=${bus.served} dwell=${bus.dwell.toFixed(1)} dead=${bus.dead} nextConn=${bus.nextConn}`);
  if (bus.dead) break;
}
