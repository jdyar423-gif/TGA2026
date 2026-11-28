// Dev trace: mission 3 (temple) with the input-only bot — where does it stall?
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { MissionBot } from '../../src/debug/bot';
import { neutralInput } from '../../src/sim/input';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: Number(process.argv[2] ?? 51), world: W, startTime: 21, weather: 'clear', spawn: 'kunming' });
sim.clock.weatherLocked = true; sim.peds.prewarm(); sim.traffic.prewarm();
sim.missions.completed.add('lastOrder'); sim.missions.completed.add('nightRun');
const bot = new MissionBot(sim);
const def = sim.missions.defs.find((d) => d.id === 'temple')!; const [sx, sz] = sim.missions.startPos(def);
for (let i = 0; i < 120 * 60 && !sim.missions.active; i++) { const p = sim.player.pos; sim.step(Math.hypot(p.x - sx, p.z - sz) > 2 ? bot.ap.walk(sx, sz, false) : { ...neutralInput(), interact: (i & 7) < 4 }); }
console.log('started', !!sim.missions.active);
let last = '';
for (let i = 0; i < 900 * 60 && sim.missions.active; i++) {
  const o = sim.missions.objective()!; const p = sim.player;
  sim.step(bot.input());
  for (const e of sim.events) if (e.type.startsWith('mission') || e.type === 'crime' || e.type === 'hospital' || e.type === 'arrest' || e.type === 'characterSwitch') console.log(`t=${(i / 60).toFixed(0)} ${JSON.stringify(e).slice(0, 160)}`);
  for (const e of sim.events) if (e.type === 'crash' && (e as { other?: string }).other === 'vehicle' && p.vehicle) {
    const v = p.vehicle, q = v.position(), h = v.heading(), fx = Math.sin(h), fz = Math.cos(h);
    const near = sim.traffic.agents.filter((a) => Math.hypot(a.x - q.x, a.z - q.z) < 6).map((a) => { const dx = a.x - q.x, dz = a.z - q.z; return `${a.kind}${a.onConn ? '(conn)' : ''} v=${a.v.toFixed(1)} dh=${(((a.h - h + 3 * Math.PI) % (2 * Math.PI)) - Math.PI).toFixed(2)} ahead=${(dx * fx + dz * fz).toFixed(1)} side=${(dx * fz - dz * fx).toFixed(1)} st=${a.state}`; });
    console.log(`  CRASH t=${(i / 60).toFixed(1)} me v=${v.speed.toFixed(1)} pre=${Math.hypot(v.preVx, v.preVz).toFixed(1)} lim=${bot.ap.limit} wanted=${sim.wanted.level} | ${near.join(' ; ')}`);
  }
  if (o.key !== last || i % 1200 === 0) { last = o.key; const q = p.pos; console.log(`t=${(i / 60).toFixed(0)}s step=${o.key} char=${p.active} mode=${p.mode} pos=${q.x.toFixed(0)},${q.z.toFixed(0)} v=${(p.vehicle?.speed ?? 0).toFixed(1)} lim=${bot.ap.limit} dGoal=${bot.ap.distToGoal().toFixed(0)} target=${o.target?.map((v) => v.toFixed(0))} wanted=${sim.wanted.level}`); }
}
console.log('done', sim.missions.completed.has('temple'));
