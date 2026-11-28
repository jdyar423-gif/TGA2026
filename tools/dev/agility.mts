// Dev probe: yaw rate at ~40 km/h with full steer, scooter vs car (playtest M1 m-10).
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
for (const kind of ['scooter', 'car'] as const) {
  const sim = await Sim.create({ seed: 3, world: W, startTime: 3, weather: 'clear', spawn: 'zhonghua' });
  sim.traffic.densityScale = 0;
  const pl = W.manifest.places.find((p) => p.id === 'zhonghua')!;
  const v = sim.spawnVehicle(kind, pl.x, pl.z, pl.heading); sim.player.mount(v);
  let i = 0;
  for (; i < 600 && Math.abs(v.speed) < 11.1; i++) sim.step({ ...neutralInput(), throttle: 1 });
  const h0 = v.heading(), sp0 = v.speed;
  for (let k = 0; k < 30; k++) sim.step({ ...neutralInput(), throttle: 0.35, steer: 1 });
  const h1 = v.heading();
  let dh = h1 - h0; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
  console.log(kind, 'speed', (sp0 * 3.6).toFixed(0), 'km/h, yaw rate over 0.5 s', Math.abs(dh / 0.5).toFixed(2), 'rad/s, lean', v.lean?.toFixed?.(2), 'upright y', v.body.rotation().y.toFixed(2));
}
