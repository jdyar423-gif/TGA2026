// Dev probe: which mission marker is "startable" at the race start (playtest m-4: race marker showed 〈最後一單〉).
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { RACE_TRACKS } from '../../src/sim/activities/Race';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 1, world: W, startTime: 21, weather: 'clear', spawn: 'ximending' });
for (const t of RACE_TRACKS) {
  const [x, z] = sim.race.startPos(t);
  sim.player.teleport(x, 1, z, 0);
  const d = sim.missions.defs.map((m) => { const [sx, sz] = sim.missions.startPos(m); return `${m.id}@${Math.hypot(sx - x, sz - z).toFixed(0)}m`; });
  console.log(t.id, 'start', x.toFixed(0), z.toFixed(0), 'startable', sim.missions.startable()?.id ?? null, d.join(' '));
}
