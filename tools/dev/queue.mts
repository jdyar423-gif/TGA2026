// Dev probe: which queuers are off their spot (PED-013 after the merge)?
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
for (const pid of ['nightmarket', 'ximending']) {
  const sim = await Sim.create({ seed: 101, world: W, startTime: 20.5, weather: 'clear', spawn: pid });
  sim.clock.weatherLocked = true; sim.clock.state.timeScale = 0; sim.peds.prewarm(); sim.traffic.prewarm();
  for (let i = 0; i < 40 * 60; i++) sim.step(neutralInput());
  const pp = sim.player.pos;
  for (const s of sim.peds.sites) {
    if (s.kind !== 'queue' || Math.hypot(s.cx - pp.x, s.cz - pp.z) > 110) continue;
    const q = sim.peds.peds.filter((p) => p.state === 'queue' && p.task && p.task.site === s.id).sort((a, b) => a.task!.slot - b.task!.slot);
    if (q.length < 2) continue;
    for (const [i, p] of q.entries()) {
      const sp = s.spots[i];
      const off = Math.hypot(p.x - sp.x, p.z - sp.z);
      const ahead = i === 0 ? { x: s.x, z: s.z } : s.spots[i - 1];
      const dx = ahead.x - p.x, dz = ahead.z - p.z, d = Math.hypot(dx, dz) || 1;
      const face = (Math.sin(p.heading) * dx + Math.cos(p.heading) * dz) / d;
      if (p.task!.slot !== i || off >= 0.45 || face <= 0.7) {
        const near = sim.peds.peds.filter((o) => o !== p && Math.hypot(o.x - p.x, o.z - p.z) < 1.2).map((o) => `${o.state}${o.task ? '@' + o.task.site : ''}`).join(',');
        console.log(`${pid} site=${s.id} ${s.tag} i=${i} slot=${p.task!.slot} off=${off.toFixed(2)} face=${face.toFixed(2)} near=[${near}] perf=${(s as { tag: string }).tag}`);
      }
    }
  }
}
