import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
const ROOT = '/home/user';
const W = await loadWorld(nodeLoader(join(ROOT, 'public')));
const sim = await Sim.create({ seed: 7, world: W, startTime: 14, weather: 'clear', spawn: 'kunming' });
sim.clock.weatherLocked = true;
sim.traffic.prewarm();
sim.peds.maxPeds = 0; sim.peds.peds.length = 0;
sim.traffic.densityScale = 0; for (const a of [...sim.traffic.agents]) sim.traffic.despawn(a);
sim.traffic.densityScale = 1; sim.traffic.prewarm();
sim.wanted.arrestsEnabled = false;
sim.wanted.setLevel(1);
const inp = neutralInput();
for (let i = 0; i < 60 * 60; i++) {
  if (i % 60 === 0 && sim.wanted.level < 1) sim.wanted.setLevel(1);
  sim.step(inp);
  if (i % 120 === 0) {
    const pp = sim.player.pos;
    const s = sim.wanted.police.map((a) => `${a.kind[6] ?? 'c'}@${a.x.toFixed(0)},${a.z.toFixed(0)} v${a.v.toFixed(1)} d${Math.hypot(a.x - pp.x, a.z - pp.z).toFixed(0)}`).join(' | ');
    const r = (sim.wanted as any).routes.get(sim.wanted.police[0]?.id);
    console.log(`t=${(i / 60).toFixed(0)} lvl=${sim.wanted.level} seen=${sim.wanted.sinceSeen.toFixed(1)} ${s} route=${r ? r.i + '/' + r.pts.length + ' aim ' + r.pts[r.i].map((x: number) => x.toFixed(0)).join(',') : '-'}`);
  }
}
