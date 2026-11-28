// Dev probe: PLY-002 replica — where does the player/vehicle dip below the ground?
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 21, world: W, startTime: 21, weather: 'clear', spawn: 'ximending' });
sim.clock.weatherLocked = true; sim.peds.prewarm(); sim.traffic.prewarm();
const inp = neutralInput();
let worst = 0, info = '';
const check = (phase: string) => {
  const p = sim.player;
  if (p.mode === 'foot') { const pp = p.pos; const g = sim.phys.groundY(pp.x, pp.z, pp.y + 0.5); const d = pp.y - 0.85 - g; if (d < worst) { worst = d; info = `${phase} foot t=${(sim.tick / 60).toFixed(1)} pos=${pp.x.toFixed(2)},${pp.y.toFixed(2)},${pp.z.toFixed(2)} ground=${g.toFixed(3)} grounded=${p.grounded}`; } }
  else if (p.vehicle) { const q = p.vehicle.position(); const g = sim.phys.groundY(q.x, q.z, q.y + 0.5); const d = q.y - g; if (d < worst) { worst = d; const r = p.vehicle.body.rotation(); info = `${phase} veh t=${(sim.tick / 60).toFixed(1)} pos=${q.x.toFixed(2)},${q.y.toFixed(2)},${q.z.toFixed(2)} ground=${g.toFixed(3)} rot=${[r.x, r.y, r.z, r.w].map((v) => v.toFixed(2))} speed=${p.vehicle.speed.toFixed(1)}`; } }
};
let yaw = 0;
for (let i = 0; i < 300; i++) { yaw += sim.rng.range(-0.8, 0.8); const fr = { ...inp, moveY: 1, sprint: (i & 3) === 0, lookYaw: yaw, jump: (i % 7) === 0 }; for (let k = 0; k < 30; k++) { sim.step(fr); check('foot'); } }
console.log('after foot', worst.toFixed(3), info);
const v = sim.spawnVehicle('scooter', sim.player.pos.x, sim.player.pos.z, sim.player.heading); sim.player.mount(v);
for (let i = 0; i < 300; i++) { const fr = { ...inp, throttle: 0.8, steer: sim.rng.range(-0.6, 0.6) }; for (let k = 0; k < 30; k++) { sim.step(fr); check('ride'); } }
console.log('after ride', worst.toFixed(3), info);
