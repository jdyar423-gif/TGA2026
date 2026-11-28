// Dev probe: what is around a point (buildings, lanes, segments)? Usage: probe-static.mts x z
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 1, world: W, startTime: 12, weather: 'clear', spawn: 'ximending' });
const x = Number(process.argv[2]), z = Number(process.argv[3]);
const b = sim.query.buildingAt(x, z); console.log('building', b ? `${b.id} h=${b.h} name=${b.name ?? ''}` : 'none');
const nl = sim.query.nearestLane(x, z, 40); console.log('nearest lane', nl ? `${nl.lane.id} seg=${nl.lane.seg} ${W.roads.segments[nl.lane.seg].name} cls=${W.roads.segments[nl.lane.seg].cls} d=${nl.d.toFixed(1)} s=${nl.s.toFixed(0)}/${nl.lane.len.toFixed(0)}` : 'none');
for (let a = 0; a < 8; a++) { const h = (a * Math.PI) / 4; const d = sim.phys.rayStatic(x, 0.8, z, Math.sin(h), 0, Math.cos(h), 20); console.log(`ray h=${h.toFixed(2)} hit=${d.toFixed(1)}`); }
