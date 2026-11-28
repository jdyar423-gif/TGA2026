import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { RACE_TRACKS } from '../../src/sim/activities/Race';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
const sim = await Sim.create({ seed: 9, world: W, startTime: 22, weather: 'clear', spawn: 'wuchang' });
for (const t of RACE_TRACKS) {
  const c = sim.race.course(t);
  let len = 0; for (let i = 1; i < c.line.length; i++) len += Math.hypot(c.line[i][0] - c.line[i - 1][0], c.line[i][1] - c.line[i - 1][1]);
  console.log(t.id, 'pts', c.line.length, 'len', len.toFixed(0), 'alley', c.alleyLen.toFixed(0), 'start', c.line[0]?.map((v) => v.toFixed(0)));
}
