// Dev probe: TRF-011 replica with per-route output (which stops a bus serves, where it ends up).
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 11, world: W, startTime: 10, weather: 'clear', spawn: 'zhonghua' });
sim.peds.maxPeds = 0; sim.peds.peds.length = 0; sim.traffic.densityScale = 0; for (const a of [...sim.traffic.agents]) sim.traffic.despawn(a);
const routes = sim.traffic.busRoutes;
for (const r of routes.slice(0, 2)) {
  const st0 = r.stops[0]; const ri = r.lanes.indexOf(st0.lane);
  const bus = sim.traffic.spawnOnLane(st0.lane, Math.max(1, st0.s - 40), 'bus');
  bus.route = r.id; bus.ri = ri; bus.served = -1;
  const served: number[] = []; let last = -1; let i = 0; let off = 0; let stillT = 0, maxStill = 0, px = bus.x, pz = bus.z;
  for (; i < 720 * 60 && served.length < r.stops.length; i++) {
    sim.player.teleport(bus.x - Math.sin(bus.h) * 16, 1, bus.z - Math.cos(bus.h) * 16, bus.h);
    sim.step(neutralInput());
    if (bus.dead) break;
    if (!bus.onConn && !r.lanes.includes(bus.elem)) off++;
    if (bus.served !== last) { last = bus.served; served.push(bus.served); }
    if (i % 60 === 0) { const m = Math.hypot(bus.x - px, bus.z - pz); stillT = m < 0.5 ? stillT + 1 : 0; maxStill = Math.max(maxStill, stillT); px = bus.x; pz = bus.z; }
  }
  console.log(`route ${r.number}: stops ${r.stops.length} lanes ${r.lanes.length} served ${served.join('>')} off=${off} dead=${bus.dead} t=${(i / 60).toFixed(0)}s maxStill=${maxStill}s at ${bus.x.toFixed(0)},${bus.z.toFixed(0)} state=${bus.state} v=${bus.v.toFixed(1)} elem=${bus.elem} onConn=${bus.onConn}`);
  sim.traffic.despawn(bus);
}
