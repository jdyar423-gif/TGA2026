// Dev probe: walking into each mission marker from 3 m away (MIS-007b) after the marker re-arm change.
import { join } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import { Sim } from '../../src/sim/Sim';
import { MissionBot } from '../../src/debug/bot';
import { neutralInput } from '../../src/sim/input';
const W = await loadWorld(nodeLoader(join('/home/user', 'public')));
for (const [id, done] of [['lastOrder', []], ['nightRun', ['lastOrder']], ['temple', ['lastOrder', 'nightRun']]] as [string, string[]][]) {
  const sim = await Sim.create({ seed: 1, world: W, startTime: 21, weather: 'clear', spawn: 'ximending' });
  sim.missions.load({ completed: done });
  const bot = new MissionBot(sim);
  const def = sim.missions.defs.find((d) => d.id === id)!; const [sx, sz] = sim.missions.startPos(def);
  if (def.character !== 'any' && sim.player.active !== def.character) sim.switchCharacter(def.character);
  sim.player.teleport(sx + 3, 1, sz, 0);
  let i = 0; let minD = 99;
  for (; i < 60 * 60 && !sim.missions.active; i++) {
    const pos = sim.player.pos; const d = Math.hypot(pos.x - sx, pos.z - sz); minD = Math.min(minD, d);
    sim.step(d > 2 ? bot.ap.walk(sx, sz, false) : { ...neutralInput(), interact: (i & 7) < 4 });
  }
  const pos = sim.player.pos;
  console.log(id, 'active=', sim.missions.active?.def.id ?? null, 'ticks', i, 'minD', minD.toFixed(2), 'pos', pos.x.toFixed(1), pos.z.toFixed(1), 'marker', sx.toFixed(1), sz.toFixed(1), 'mode', sim.player.mode, 'available', sim.missions.available().map((d) => d.id).join(','));
}
