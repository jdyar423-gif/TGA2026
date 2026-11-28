// Dev probe: queue sites near the PED-013 test places and how many lines form in 40 s.
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
for (const pid of ['nightmarket', 'ximending']) {
  const sim = await Sim.create({ seed: 101, world: W, startTime: 20.5, weather: 'clear', spawn: pid });
  sim.clock.weatherLocked = true; sim.peds.prewarm(); sim.traffic.prewarm();
  const pp = sim.player.pos;
  const near = sim.peds.sites.filter((s) => s.kind === 'queue' && Math.hypot(s.cx - pp.x, s.cz - pp.z) <= 110);
  const byTag = new Map<string, number>(); for (const s of near) byTag.set(s.tag, (byTag.get(s.tag) ?? 0) + 1);
  for (let i = 0; i < 40 * 60; i++) sim.step(neutralInput());
  const lines = near.map((s) => sim.peds.peds.filter((p) => p.state === 'queue' && p.task && p.task.site === s.id).length).filter((n) => n >= 2);
  const walkingTo = sim.peds.peds.filter((p) => p.task && near.some((s) => s.id === p.task!.site)).length;
  console.log(pid, 'queue sites', [...byTag].map(([k, n]) => `${k}:${n}`).join(' '), 'lines≥2', lines.length, 'peds with a task there', walkingTo, 'peds total', sim.peds.peds.length);
}
