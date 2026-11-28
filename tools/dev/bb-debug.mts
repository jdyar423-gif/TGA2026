import { readFileSync } from 'node:fs';
import { centroid, distPointPolyline, pointInPolygon } from '../../src/core/geom';
const m = JSON.parse(readFileSync('public/world/manifest.json', 'utf8'));
const roads = JSON.parse(readFileSync('public/world/roads.json', 'utf8'));
const zj = JSON.parse(readFileSync('public/world/zones.json', 'utf8')); const zones = zj.zones ?? zj;
const ped = zones.filter((z: any) => z.kind === 'pedestrian');
const pedSegs = roads.segments.filter((s: any) => s.pedOnly);
let near = 0, f4 = 0, edges = 0, facing = 0; const fl: Record<number, number> = {};
for (const c of m.chunks) {
  const d = JSON.parse(readFileSync('public/world/' + c.file, 'utf8'));
  for (const b of d.buildings) {
    const cc = centroid(b.poly);
    if (!ped.some((z: any) => pointInPolygon(cc[0], cc[1], z.poly) || distPointPolyline(cc[0], cc[1], [...z.poly, z.poly[0]]).d < 45)) continue;
    near++; fl[b.floors] = (fl[b.floors] ?? 0) + 1;
    if (b.floors < 4 || !b.front.length) continue; f4++;
    for (const e of b.front) {
      const p = b.poly[e], q = b.poly[(e + 1) % b.poly.length];
      const el = Math.hypot(q[0] - p[0], q[1] - p[1]); if (el < 6.5) continue; edges++;
      const tx = (q[0] - p[0]) / el, tz = (q[1] - p[1]) / el, nx = tz, nz = -tx;
      const fx = (p[0] + q[0]) / 2 + nx * 3, fz = (p[1] + q[1]) / 2 + nz * 3;
      if (pedSegs.some((sg: any) => distPointPolyline(fx, fz, sg.pts).d < sg.width / 2 + 2.5)) facing++;
    }
  }
}
console.log({ near, f4, edges, facing, pedSegs: pedSegs.length, floors: fl });
