import { join } from 'node:path';
import RAPIER from '@dimforge/rapier3d-compat';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
import { IG_STATIC } from '../../src/sim/physics/Physics';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 17, world: W, startTime: 3, weather: 'clear', spawn: 'zhonghua' });
sim.peds.maxPeds = 0; sim.peds.peds.length = 0; sim.traffic.densityScale = 0; for (const a of [...sim.traffic.agents]) sim.traffic.despawn(a);
const nl = sim.query.nearestLane(sim.player.pos.x, sim.player.pos.z, 200, (l) => l.len > 120)!; const o = { x: 0, z: 0, h: 0 }; sim.traffic.paths.lane[nl.lane.id].sample(Math.max(10, nl.s), o);
sim.player.teleport(o.x, 1, o.z, o.h); for (let i = 0; i < 30; i++) sim.step(neutralInput());
const fx = Math.sin(o.h), fz = Math.cos(o.h);
const H = Number(process.argv[2] ?? 0.2);
sim.phys.world.createCollider(RAPIER.ColliderDesc.cuboid(1.5, H / 2, 1.5).setTranslation(o.x + fx * 3.5, H / 2, o.z + fz * 3.5).setRotation({ x: 0, y: Math.sin(o.h / 2), z: 0, w: Math.cos(o.h / 2) }).setCollisionGroups(IG_STATIC));
const y0 = sim.player.pos.y;
for (let i = 0; i < 150; i++) { sim.step({ ...neutralInput(), moveY: 0.6, lookYaw: o.h }); if (i % 15 === 0) { const p = sim.player.pos; console.log(`i=${i} along=${((p.x - o.x) * fx + (p.z - o.z) * fz).toFixed(2)} y=${(p.y - y0).toFixed(3)} speed=${sim.player.speed.toFixed(2)} grounded=${sim.player.grounded}`); } }
