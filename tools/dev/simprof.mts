// Dev probe: per-system sim cost at 19:00 Ximending (PRF-005).
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 19, world: W, startTime: 19, weather: 'clear', spawn: 'ximending' });
sim.clock.weatherLocked = true; sim.peds.prewarm(); sim.traffic.prewarm();
const acc = new Map<string, number>();
for (const s of sim.systems) { const f = s.step.bind(s); s.step = (a: Sim, b: never) => { const t = performance.now(); f(a, b); acc.set(s.name, (acc.get(s.name) ?? 0) + performance.now() - t); }; }
const physStep = sim.phys.step.bind(sim.phys); (sim.phys as any).step = (...a: unknown[]) => { const t = performance.now(); (physStep as any)(...a); acc.set('physics', (acc.get('physics') ?? 0) + performance.now() - t); };
for (let i = 0; i < 300; i++) sim.step(neutralInput());
acc.clear();
const N = 1200; const t0 = performance.now();
for (let i = 0; i < N; i++) sim.step(neutralInput());
const tot = (performance.now() - t0) / N;
console.log(`total ${tot.toFixed(2)} ms/tick peds=${sim.peds.peds.length} agents=${sim.traffic.agents.length} | ${[...acc].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(v / N).toFixed(2)}`).join(' | ')}`);
