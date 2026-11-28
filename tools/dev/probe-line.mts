import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { WorldQuery } from '../../src/sim/world/WorldQuery';
import { pointInPolygon } from '../../src/core/geom';
const [x0, z0, x1, z1] = process.argv.slice(2).map(Number);
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const q = new WorldQuery(W);
for (let t = 0; t <= 1.0001; t += 0.05) {
  const x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
  const hits = q.buildingsNear(x, z, 2).filter((b) => pointInPolygon(x, z, b.poly)).map((b) => `${b.id}(${b.src},${b.style},arc${b.arcade.length})`);
  const nl = q.nearestLane(x, z, 3);
  const seg = nl ? W.roads.segments[nl.lane.seg] : null;
  console.log(`${x.toFixed(1)},${z.toFixed(1)} inside=${hits.join(',') || '-'} lane=${seg ? seg.name + '/' + seg.cls + ' w' + seg.width : '-'}`);
}
