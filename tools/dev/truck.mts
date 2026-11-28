// Dev probe: who overlaps the garbage truck (PED-009 after the merge)?
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 141, world: W, startTime: 18.85, weather: 'clear', spawn: 'longfu' });
sim.clock.weatherLocked = true;
const g = sim.garbage; const route = g.route!;
const follow = (k: number) => { const st = route.stops[Math.min(k, route.stops.length - 1)]; sim.player.teleport(st.x + Math.sin(st.h + 1.6) * 9, 1, st.z + Math.cos(st.h + 1.6) * 9, 0); };
follow(0); sim.peds.prewarm(); sim.traffic.prewarm();
let k = 0;
for (let i = 0; i < 60 * 420; i++) {
  sim.step(neutralInput());
  for (const e of sim.events) if (e.type === 'garbageTruck' && (e as { state: string }).state === 'leave') { k++; follow(k); }
  const a = g.truck; if (!a) continue;
  if (i >= 60 * 32.5 && i <= 60 * 34.3 && i % 6 === 0) {
    for (const o of sim.traffic.agents) { if (o === a || o.dead) continue; const d = Math.hypot(o.x - a.x, o.z - a.z); if (d > 14) continue;
      const fx = Math.sin(o.h), fz = Math.cos(o.h), dx = a.x - o.x, dz = a.z - o.z;
      console.log(`  pre t=${(i / 60).toFixed(2)} ${o.kind}#${o.id} elem=${o.elem}${o.onConn ? 'c' : ''} s=${o.s.toFixed(1)} v=${o.v.toFixed(1)} braking=${o.braking} | truck in its frame: ahead=${(dx * fx + dz * fz).toFixed(2)} side=${(dx * fz - dz * fx).toFixed(2)} | truck elem=${a.elem}${a.onConn ? 'c' : ''} s=${a.s.toFixed(1)} h=${a.h.toFixed(2)} scooter h=${o.h.toFixed(2)}`); }
  }
  for (const o of sim.traffic.agents) if (o !== a && !o.dead && o.state !== 'hit' && Math.hypot(o.x - a.x, o.z - a.z) < Math.min(a.spec.halfW + o.spec.halfW, (a.spec.len + o.spec.len) / 2) * 0.6) {
    const fx = Math.sin(a.h), fz = Math.cos(a.h), dx = o.x - a.x, dz = o.z - a.z;
    console.log(`t=${(i / 60).toFixed(1)} ${o.kind} elem=${o.elem}${o.onConn ? 'c' : ''} truckElem=${a.elem}${a.onConn ? 'c' : ''} ahead=${(dx * fx + dz * fz).toFixed(2)} lat=${(dx * fz - dz * fx).toFixed(2)} v=${o.v.toFixed(1)} truckV=${a.v.toFixed(1)} passT=${o.passT.toFixed(2)} ghost=${o.ghostT.toFixed(1)} two=${!!o.two}`);
  }
}
