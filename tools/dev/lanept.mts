// Dev probe: lanes near a point (chord vs local heading) — wrong-way debugging.
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 1, world: W, startTime: 12, weather: 'clear', spawn: 'ximending' });
const x = Number(process.argv[2]), z = Number(process.argv[3]);
for (const l of W.roads.lanes) {
  const nl = sim.query.nearestLane(x, z, 6, (q) => q.id === l.id); if (!nl) continue;
  const a = l.pts[0], b = l.pts[l.pts.length - 1]; const chord = Math.atan2(b[0] - a[0], b[1] - a[1]);
  const o = { x: 0, z: 0, h: 0 }; sim.traffic.paths.lane[l.id].sample(nl.s, o);
  const sg = W.roads.segments[l.seg];
  console.log(`lane ${l.id} seg=${l.seg} ${sg.name} cls=${sg.cls} oneway=${sg.oneway} dir=${l.dir} d=${nl.d.toFixed(2)} s=${nl.s.toFixed(0)}/${l.len.toFixed(0)} chordH=${chord.toFixed(2)} localH=${o.h.toFixed(2)}`);
}
