import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { WorldQuery } from '../../src/sim/world/WorldQuery';
import { pointInPolygon } from '../../src/core/geom';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const q = new WorldQuery(W);
const all = [...W.chunks.values()].flatMap((c) => c.buildings);
let hits = 0; const bset = new Map<number, number>();
for (const l of W.roads.lanes) {
  const sgc = W.roads.segments[l.seg]; if (process.argv[2] === 'noservice' && (sgc.cls === 'service' || sgc.pedOnly)) continue;
  for (let i = 0; i < l.pts.length - 1; i++) {
    const a = l.pts[i], b = l.pts[i + 1]; const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let t = 0; t < L; t += 2) {
      const x = a[0] + (b[0] - a[0]) * t / L, z = a[1] + (b[1] - a[1]) * t / L;
      for (const bd of q.buildingsNear(x, z, 1)) if (pointInPolygon(x, z, bd.poly)) { hits++; bset.set(bd.id, (bset.get(bd.id) ?? 0) + 1); }
    }
  }
}
console.log('lane samples inside buildings', hits, 'buildings', bset.size, [...bset.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([id, n]) => { const bd = all.find((x) => x.id === id)!; return `${id}(${bd.src},${bd.style},${n})`; }).join(' '));
console.log('buildingAt(421.8,-328.1)=', !!q.buildingAt(421.8, -328.1), 'near=', q.buildingsNear(421.8, -328.1, 1).map((b) => b.id));
