// Dev probe: traffic around arcade_kangding after a bookmark-style jump at 08:00 (art: empty rush-hour street).
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 12, world: W, startTime: 21, weather: 'clear', spawn: 'ximending' });
sim.peds.prewarm(); sim.traffic.prewarm();
const count = (tag: string) => { const p = sim.player.pos; const n = sim.traffic.agents.filter((a) => !a.dead && Math.hypot(a.x - p.x, a.z - p.z) < 100).length; console.log(tag, 'agents', sim.traffic.agents.length, 'within 100 m', n, 'target', sim.traffic.target()); };
count('start 21:00 ximending');
sim.clock.setTime(8); sim.clock.setWeather('cloudy');
const pl = W.manifest.places.find((p) => p.id === 'arcade_kangding')!;
sim.player.teleport(pl.x, 1, pl.z, pl.heading);
sim.traffic.prewarm();
count('after jump to arcade_kangding 08:00 + prewarm');
for (let i = 0; i < 120; i++) sim.step(neutralInput());
count('after 2 s');
const t0 = performance.now(); for (let i = 0; i < 600; i++) sim.step(neutralInput());
const per = (performance.now() - t0) / 600;
let worst = 0; for (let i = 0; i < 300; i++) { const a = performance.now(); sim.step(neutralInput()); worst = Math.max(worst, performance.now() - a); }
count('after 12 s');
console.log('sim ms/tick avg', per.toFixed(2), 'worst of 300', worst.toFixed(1), 'physics bodies near', sim.traffic.agents.filter((a) => a.body).length);
