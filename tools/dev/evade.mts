// Dev trace: the WNT-015 evade scenario from one spawn (bot.evade at level 2) — why do we get arrested?
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { MissionBot } from '../../src/debug/bot';
import { neutralInput } from '../../src/sim/input';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const spawn = process.argv[2] ?? 'wuchang', seed = Number(process.argv[3] ?? 43);
const sim = await Sim.create({ seed, world: W, startTime: 21, weather: 'clear', spawn });
sim.clock.weatherLocked = true; sim.peds.prewarm(); sim.traffic.prewarm();
const nl = sim.query.nearestLane(sim.player.pos.x, sim.player.pos.z, 200, (l) => l.len > 60 && !W.roads.segments[l.seg].pedOnly && W.roads.segments[l.seg].cls !== 'service' && W.roads.segments[l.seg].cls !== 'alley')!;
const o = { x: 0, z: 0, h: 0 }; sim.traffic.paths.lane[nl.lane.id].sample(Math.min(nl.lane.len - 30, Math.max(10, nl.s)), o);
const v = sim.spawnVehicle('scooter', o.x, o.z, o.h); sim.player.teleport(o.x, 1, o.z, o.h); sim.player.mount(v);
for (let i = 0; i < 60; i++) sim.step(neutralInput());
sim.wanted.setLevel(2);
const bot = new MissionBot(sim);
for (let t = 0; t < 120 * 60 && sim.wanted.level > 0; t++) {
  sim.step(bot.evade());
  for (const e of sim.events) if (e.type === 'crime' || e.type === 'arrest' || e.type === 'wantedLevel' || e.type === 'hospital' || (e.type === 'crash')) console.log(`t=${(t / 60).toFixed(1)} ${JSON.stringify(e).slice(0, 140)}`);
  if (t >= 16 * 60 && t <= 18 * 60 && t % 10 === 0 && sim.player.vehicle) { const v = sim.player.vehicle, q = v.position(), h = v.heading(), fx = Math.sin(h), fz = Math.cos(h); const near = sim.traffic.agents.filter((a) => !a.dead && Math.hypot(a.x - q.x, a.z - q.z) < 14).map((a) => { const dx = a.x - q.x, dz = a.z - q.z; return `${a.kind}${a.scripted ? '*' : ''} ah=${(dx * fx + dz * fz).toFixed(1)} lat=${(dx * fz - dz * fx).toFixed(1)} v=${a.v.toFixed(1)} dh=${(((a.h - h + 3 * Math.PI) % (2 * Math.PI)) - Math.PI).toFixed(1)}`; }); console.log(`   X ${(t / 60).toFixed(2)} v=${v.speed.toFixed(1)} lim=${bot.ap.limit} sig=${bot.ap.opts.obeySignals} | ${near.join(' ; ')}`); }
  if (t >= 17 * 60 && t <= 36 * 60 && t % 60 === 0) { const q = sim.player.pos; const c = sim.wanted.police.filter((a) => !a.dead).map((a) => `${a.kind[6] ?? 'c'}@${a.x.toFixed(0)},${a.z.toFixed(0)} h=${a.h.toFixed(1)}`).join(' '); const r = bot.ap.route; console.log(`  T pos ${q.x.toFixed(1)},${q.z.toFixed(1)} h=${sim.player.vehicle?.heading().toFixed(2)} v=${sim.player.vehicle?.speed.toFixed(1)} lim=${bot.ap.limit} cops ${c} goal=${(bot as any).evadeGoal?.map((v: number) => v.toFixed(0))} route0=${r ? r.pts.slice(0, 4).map((p) => p.map((v) => v.toFixed(0)).join(',')).join(' ') : '-'}`); }
  if (t >= 6.5 * 60 && t <= 9 * 60 && t % 10 === 0) { const q = sim.player.pos; console.log(`  pos ${q.x.toFixed(1)},${q.z.toFixed(1)} h=${sim.player.vehicle?.heading().toFixed(2)} v=${sim.player.vehicle?.speed.toFixed(1)} lim=${bot.ap.limit}`); }
  if (t === 7 * 60) { const r = bot.ap.route; if (r) { const pts = r.pts.filter((p) => Math.hypot(p[0] - 205, p[1] + 712) < 80); console.log('  route pts near crash:', pts.map((p) => p.map((v) => v.toFixed(0)).join(',')).join(' ')); console.log('  lanes:', r.lanes.map((l) => `${l}:${W.roads.segments[W.roads.lanes[l].seg].name}/${W.roads.segments[W.roads.lanes[l].seg].cls}`).join(' ')); } }
  if (t % 120 === 60 && t > 14 * 60 && t < 26 * 60) {
    const q = sim.player.pos, h = sim.player.vehicle!.heading(), fx = Math.sin(h), fz = Math.cos(h);
    const ahead = sim.traffic.agents.filter((a) => !a.dead && !a.scripted).map((a) => { const dx = a.x - q.x, dz = a.z - q.z; return { a, ah: dx * fx + dz * fz, lat: dx * fz - dz * fx }; }).filter((o) => o.ah > 0 && o.ah < 25 && Math.abs(o.lat) < 4).sort((p, q2) => p.ah - q2.ah);
    console.log(`  ahead: ${ahead.slice(0, 6).map((o) => `${o.a.kind} ah=${o.ah.toFixed(1)} lat=${o.lat.toFixed(1)} v=${o.a.v.toFixed(1)} st=${o.a.state} wait=${o.a.waitT.toFixed(0)} elem=${o.a.elem}${o.a.onConn ? 'c' : ''} s=${o.a.s.toFixed(0)}`).join(' | ')}`);
    const nl = sim.query.nearestLane(q.x, q.z, 5); if (nl) console.log(`  me on lane ${nl.lane.id} s=${nl.s.toFixed(0)}/${nl.lane.len.toFixed(0)} stopLine=${sim.traffic.stopLine(nl.lane.id).toFixed(0)}`);
  }
  if (t % 120 === 0) {
    const pp = sim.player.pos; const cops = sim.wanted.police.filter((a) => !a.dead);
    console.log(`t=${(t / 60).toFixed(0)} lvl=${sim.wanted.level} heat=${sim.wanted.heat.toFixed(0)} seen=${sim.wanted.sinceSeen.toFixed(1)} mode=${sim.player.mode} v=${(sim.player.vehicle?.speed ?? 0).toFixed(1)} lim=${bot.ap.limit} dGoal=${bot.ap.distToGoal().toFixed(0)} cops=${cops.map((c) => `${c.kind[6] ?? 'c'} d${Math.hypot(c.x - pp.x, c.z - pp.z).toFixed(0)} v${c.v.toFixed(0)}`).join(',')}`);
  }
}
console.log(`end lvl=${sim.wanted.level} arrests=${sim.wanted.stats.arrests}`);
