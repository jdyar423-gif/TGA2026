// Dev probe: AI queueing behind a player-parked car (TRF-013/014 debugging).
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 29, world: W, startTime: 18, weather: 'clear', spawn: 'zhonghua' });
sim.traffic.prewarm();
const nl = sim.query.nearestLane(sim.player.pos.x, sim.player.pos.z, 200, (l) => l.len > 150 && !W.roads.segments[l.seg].pedOnly && W.roads.segments[l.seg].cls !== 'service' && W.roads.segments[l.seg].cls !== 'alley')!;
const s = { x: 0, z: 0, h: 0 }; sim.traffic.paths.lane[nl.lane.id].sample(Math.min(nl.lane.len - 30, Math.max(10, nl.s)), s);
console.log(`lane ${nl.lane.id} len=${nl.lane.len.toFixed(0)} seg=${nl.lane.seg} cls=${W.roads.segments[nl.lane.seg].cls} s=${nl.s.toFixed(0)}`);
const block = sim.spawnVehicle('car', s.x, s.z, s.h); sim.player.mount(block);
let honk = 0;
for (let i = 0; i < 25 * 60; i++) {
  sim.step({ ...neutralInput(), brake: 1 });
  for (const e of sim.events) if (e.type === 'horn' && (e as { source?: string }).source === 'ai') honk++;
  if (i % 300 === 299) {
    const near = sim.traffic.agents.filter((a) => !a.dead && Math.hypot(a.x - s.x, a.z - s.z) < 60);
    console.log(`t=${((i + 1) / 60).toFixed(0)} honk=${honk} near=${near.map((a) => `${a.kind}:${a.elem}${a.onConn ? 'c' : ''} v=${a.v.toFixed(1)} d=${Math.hypot(a.x - s.x, a.z - s.z).toFixed(0)}`).join(' | ')}`);
  }
}
