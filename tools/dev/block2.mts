// Dev probe: dedicated AI car behind a player-parked car (TRF-013/014).
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 29, world: W, startTime: 18, weather: 'clear', spawn: 'zhonghua' });
sim.traffic.prewarm();
const nl = sim.query.nearestLane(sim.player.pos.x, sim.player.pos.z, 250, (l) => l.len > 150 && !W.roads.segments[l.seg].pedOnly && W.roads.segments[l.seg].cls !== 'service' && W.roads.segments[l.seg].cls !== 'alley')!;
const sBlock = Math.min(nl.lane.len - 30, Math.max(70, nl.s));
const s = { x: 0, z: 0, h: 0 }; sim.traffic.paths.lane[nl.lane.id].sample(sBlock, s);
const block = sim.spawnVehicle('car', s.x, s.z, s.h); sim.player.teleport(s.x, 1, s.z, s.h); sim.player.mount(block);
const ai = sim.traffic.spawnOnLane(nl.lane.id, sBlock - 55, 'car');
console.log(`lane ${nl.lane.id} len=${nl.lane.len.toFixed(0)} sBlock=${sBlock.toFixed(0)} vehicles=${[...sim.vehicles.values()].map((v) => `${v.kind}@${v.position().x.toFixed(0)},${v.position().z.toFixed(0)}`).join(' ')}`);
for (let i = 0; i < 20 * 60; i++) {
  sim.step({ ...neutralInput(), handbrake: true });
  for (const e of sim.events) if ((e.type === 'horn' && (e as { vehicleId?: number }).vehicleId === ai.id) || e.type === 'crash') console.log(`  t=${(i / 60).toFixed(2)} ${JSON.stringify(e)}`);
  if (i % 60 === 0 || (ai.state === 'hit' && i % 10 === 0 && i < 400)) {
    const near = sim.traffic.agents.filter((b) => !b.dead && b !== ai && Math.hypot(b.x - s.x, b.z - s.z) < 14).map((b) => `${b.kind} v=${b.v.toFixed(1)} d=${Math.hypot(b.x - s.x, b.z - s.z).toFixed(1)}`).join(',');
    const bp = block.position(); const fx = Math.sin(ai.h), fz = Math.cos(ai.h); const dx = bp.x - ai.x, dz = bp.z - ai.z;
    console.log(`t=${(i / 60).toFixed(2)} ahead=${(dx * fx + dz * fz).toFixed(2)} side=${Math.abs(dx * fz - dz * fx).toFixed(2)} halfW=${ai.spec.halfW} mode=${sim.player.mode} near=[${near}] honkT=${ai.honkT.toFixed(1)} ai s=${ai.s.toFixed(1)} v=${ai.v.toFixed(1)} state=${ai.state} gap=${Math.hypot(ai.x - s.x, ai.z - s.z).toFixed(1)} braking=${ai.braking}`);
  }
  if (ai.dead) break;
}
