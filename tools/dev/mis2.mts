// Dev trace: mission 2 (nightRun) with the input-only bot — where does it stall?
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { MissionBot } from '../../src/debug/bot';
import { neutralInput } from '../../src/sim/input';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: Number(process.argv[2] ?? 41), world: W, startTime: 21, weather: 'clear', spawn: 'nightmarket' });
sim.clock.weatherLocked = true; sim.peds.prewarm(); sim.traffic.prewarm();
sim.missions.completed.add('lastOrder'); sim.switchCharacter('yun');
const bot = new MissionBot(sim);
const def = sim.missions.defs.find((d) => d.id === 'nightRun')!; const [sx, sz] = sim.missions.startPos(def);
for (let i = 0; i < 120 * 60 && !sim.missions.active; i++) { const p = sim.player.pos; sim.step(Math.hypot(p.x - sx, p.z - sz) > 2 ? bot.ap.walk(sx, sz, false) : { ...neutralInput(), interact: (i & 7) < 4 }); }
console.log('started', !!sim.missions.active);
let last = '';
for (let i = 0; i < 900 * 60 && sim.missions.active; i++) {
  const o = sim.missions.objective()!; const p = sim.player;
  sim.step(bot.input());
  for (const e of sim.events) if (e.type.startsWith('mission') || e.type === 'crime' || e.type === 'hospital' || e.type === 'arrest') console.log(`t=${(i / 60).toFixed(0)} ${JSON.stringify(e).slice(0, 160)}`);
  if (i > 14 * 60 && i < 32 * 60 && i % 15 === 0 && p.vehicle) {
    const v = p.vehicle, q = v.position(), h = v.heading(), fx = Math.sin(h), fz = Math.cos(h);
    const near = sim.traffic.agents.filter((a) => !a.dead && Math.hypot(a.x - q.x, a.z - q.z) < 10).map((a) => { const dx = a.x - q.x, dz = a.z - q.z; return `${a.kind} ah=${(dx * fx + dz * fz).toFixed(1)} lat=${(dx * fz - dz * fx).toFixed(1)} v=${a.v.toFixed(1)} dh=${(((a.h - h + 3 * Math.PI) % (2 * Math.PI)) - Math.PI).toFixed(1)}`; });
    const peds = sim.peds.peds.filter((pd) => Math.hypot(pd.x - q.x, pd.z - q.z) < 5).length;
    console.log(`   ${(i / 60).toFixed(2)} v=${v.speed.toFixed(1)} lim=${bot.ap.limit} peds<5m=${peds} | ${near.join(' ; ')}`);
  }
  if (o.key !== last || i % 600 === 0) { last = o.key; const q = p.pos; console.log(`t=${(i / 60).toFixed(0)}s step=${o.key} mode=${p.mode} pos=${q.x.toFixed(0)},${q.z.toFixed(0)} v=${(p.vehicle?.speed ?? p.speed).toFixed(1)} lim=${bot.ap.limit} dGoal=${bot.ap.distToGoal().toFixed(0)} target=${o.target?.map((v) => v.toFixed(0))} wanted=${sim.wanted.level} parkT=${(bot as unknown as { parkT: number }).parkT.toFixed(1)}`); }
}
console.log('done', sim.missions.completed.has('nightRun'));
