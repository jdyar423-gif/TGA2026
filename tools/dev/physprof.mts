// Dev probe: what does a Rapier step cost with / without traffic bodies?
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 19, world: W, startTime: 19, weather: 'clear', spawn: 'ximending' });
sim.clock.weatherLocked = true; sim.peds.prewarm(); sim.traffic.prewarm();
for (let i = 0; i < 120; i++) sim.step(neutralInput());
const time = (label: string) => { const t0 = performance.now(); for (let i = 0; i < 600; i++) sim.phys.step(); console.log(label, ((performance.now() - t0) / 600).toFixed(3), 'ms/step', 'bodies', sim.phys.world.bodies.len(), 'colliders', sim.phys.world.colliders.len()); };
time('full');
for (const a of [...sim.traffic.agents]) sim.traffic.despawn(a);
sim.traffic.densityScale = 0;
time('no traffic');
const ids = [...sim.vehicles.keys()]; for (const id of ids) if (sim.player.vehicle?.id !== id) sim.removeVehicle(id);
time('no parked vehicles');
