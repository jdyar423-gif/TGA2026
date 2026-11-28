// Autopilot smoke run: scooter from one place to another; prints progress, crashes, crimes.
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { Autopilot } from '../../src/sim/nav/Autopilot';
const [from = 'ximending', to = 'mrt_longshan', kind = 'scooter', hours = '21'] = process.argv.slice(2);
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 4, world: W, startTime: Number(hours), weather: 'clear', spawn: from });
sim.clock.weatherLocked = true;
sim.peds.prewarm(); sim.traffic.prewarm();
const p = W.manifest.places.find((q) => q.id === from)!, t = W.manifest.places.find((q) => q.id === to)!;
const ap = new Autopilot(sim);
const nl = sim.query.nearestLane(p.x, p.z, 60)!; const o = { x: 0, z: 0, h: 0 }; sim.traffic.paths.lane[nl.lane.id].sample(nl.s, o);
const v = sim.spawnVehicle(kind as 'scooter', o.x, o.z, o.h); sim.player.mount(v);
ap.goTo(t.x, t.z);
let crashes = 0; const crimes: string[] = [];
for (let i = 0; i < 60 * 240; i++) {
  const inpx = ap.drive(); sim.step(inpx);
  if (process.env.AP_TRACE && i % 600 === 0) { const q = v.position(); console.log(`    dbg i=${i} thr=${inpx.throttle.toFixed(2)} br=${inpx.brake.toFixed(2)} st=${inpx.steer.toFixed(2)} v=${v.speed.toFixed(2)} stuckT=${(ap as any).stuckT.toFixed(2)} rev=${(ap as any).reverseT.toFixed(2)} lim=${ap.limit} h=${v.heading().toFixed(2)} pos=${q.x.toFixed(1)},${q.z.toFixed(1)}`); }
  for (const e of sim.events) { if (e.type === 'crash' && e.vehicleId === v.id && e.force > 0.1) crashes++; if (e.type === 'crime') crimes.push(e.crime); }
  if (process.env.AP_TRACE && i < 300 && i % 30 === 0) { const q = v.position(); const inp = ap.drive(); console.log(`  i=${i} v=${v.speed.toFixed(2)} thr=${inp.throttle.toFixed(2)} br=${inp.brake.toFixed(2)} st=${inp.steer.toFixed(2)} pos=${q.x.toFixed(1)},${q.z.toFixed(1)} h=${v.heading().toFixed(2)} idx=${(ap as any).idx}`); }
  if (i % 600 === 0) { const q = v.position(); { const q2 = v.position(); const nl2 = sim.query.nearestLane(q2.x, q2.z, 10); const sg = nl2 ? W.roads.segments[nl2.lane.seg] : null; if (Math.abs(v.speed) < 0.5) { const h = v.heading(); const ray = (y: number) => sim.phys.rayStatic(q2.x, y, q2.z, Math.sin(h), 0, Math.cos(h), 10).toFixed(2); const ags = sim.traffic.agents.filter((a) => Math.hypot(a.x - q2.x, a.z - q2.z) < 6).map((a) => a.kind + '@' + Math.hypot(a.x - q2.x, a.z - q2.z).toFixed(1) + (a.state === 'hit' ? 'H' : '')).join(' '); console.log(`   at seg ${sg?.name}/${sg?.cls} lane d=${nl2?.d.toFixed(1)} ray0.2=${ray(0.2)} ray0.5=${ray(0.5)} y=${q2.y.toFixed(2)} agents=${ags} grounded=${v.grounded}`); } }
    console.log(`t=${i / 60}s d=${ap.distToGoal().toFixed(0)} v=${v.speed.toFixed(1)} route=${ap.route?.length.toFixed(0)} lim=${ap.limit} pos=${q.x.toFixed(0)},${q.z.toFixed(0)}`); }
  if (ap.distToGoal() < 8) { console.log(`ARRIVED t=${(i / 60).toFixed(1)}s crashes=${crashes} crimes=${crimes.join(',')} heat=${sim.wanted.heat}`); process.exit(0); }
}
console.log(`TIMEOUT d=${ap.distToGoal().toFixed(0)} crashes=${crashes} crimes=${crimes.join(',')}`);
