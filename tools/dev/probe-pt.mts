import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { WorldQuery } from '../../src/sim/world/WorldQuery';
import { centroid } from '../../src/core/geom';
const [x, z] = process.argv.slice(2).map(Number);
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const q = new WorldQuery(W);
for (const b of q.buildingsNear(x, z, 8)) { const c = centroid(b.poly); console.log('building', b.id, b.src, b.style, 'floors', b.floors, 'h', b.h, 'centroid', c.map((v) => v.toFixed(1)).join(','), 'arcade', b.arcade.length, 'n', b.poly.length); }
for (const ch of W.chunks.values()) for (const c of ch.curbs) if (Math.hypot(c.x - x, c.z - z) < 10) console.log('curb', c.x, c.z, 'len', c.len, 'w', c.w, 'h', c.h, 'rot', c.rot);
import { arcadeColumns, groundRing } from '../../src/sim/world/buildingGeom';
import { pointInPolygon } from '../../src/core/geom';
for (const b of q.buildingsNear(x, z, 30)) {
  try { const cols = arcadeColumns(b) as { x: number; z: number }[]; for (const c of cols) if (Math.hypot(c.x - x, c.z - z) < 4) console.log('column of', b.id, c.x.toFixed(2), c.z.toFixed(2)); } catch (e) { console.log('cols err', String(e).slice(0, 80)); }
  const gr = groundRing(b); if (pointInPolygon(x, z, gr)) console.log('inside ground ring of', b.id);
  if (pointInPolygon(x, z, b.poly)) console.log('inside poly of', b.id);
}
