// Dev probe: which building edge the 'facade' bookmark scene picks around a place (redbrick_1600 rendered nothing).
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 1, world: W, startTime: 16, weather: 'clear', spawn: 'redbrick' });
const pl = W.manifest.places.find((p) => p.id === (process.argv[2] ?? 'redbrick'))!;
const style = process.argv[3];
const cands = sim.query.buildingsNear(pl.x, pl.z, 80).filter((bd) => (!style || bd.style === style) && bd.front.length);
console.log('place', pl, 'cands', cands.length, cands.slice(0, 8).map((b) => `${b.id}:${b.style} front=${b.front} arc=${b.arcade} n=${b.poly.length}`));
let best: { x: number; z: number; tx: number; tz: number; len: number } | null = null, score = Infinity;
for (const bd of cands) {
  for (const e of bd.arcade.length ? bd.arcade : bd.front) {
    const p = bd.poly[e], q = bd.poly[(e + 1) % bd.poly.length];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (len < 6) continue;
    const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
    const s = Math.hypot(mx - pl.x, mz - pl.z) - len * 0.5;
    if (s < score) { score = s; best = { x: mx, z: mz, tx: (q[0] - p[0]) / len, tz: (q[1] - p[1]) / len, len }; }
  }
}
console.log('best', best);
if (best) {
  const nx = best.tz, nz = -best.tx;
  const target = [best.x + best.tx * best.len * 0.15 + nx * 0.5, 2.8, best.z + best.tz * best.len * 0.15 + nz * 0.5];
  const px = best.x + nx * 11 - best.tx * Math.min(9, best.len * 0.45), pz = best.z + nz * 11 - best.tz * Math.min(9, best.len * 0.45);
  const dx = px - target[0], dy = 2.0 - 1.7, dz = pz - target[2], d = Math.hypot(dx, dy, dz);
  const hit = sim.phys.rayStatic(target[0], 1.7, target[2], dx / d, dy / d, dz / d, d);
  console.log('target', target, 'want', px, pz, 'd', d, 'hit', hit, 'inside target bld?', !!sim.query.buildingAt(target[0], target[2]));
}
