const { open } = require('./lib.cjs');
const id = process.argv[2] || 'lastOrder';
const extra = process.argv[3] || '';
(async () => {
  const g = await open('&norender=1' + extra);
  await g.ev('__game.pause(true)');
  if (process.argv[4]) await g.ev(process.argv[4]);
  await g.ev(`__game.bot.mission('${id}')`);
  let seen = false; let lastObj = '', stuckTicks = 0, lastPos = null, maxSim = 0;
  const log = [];
  for (let i = 0; i < 600; i++) {   // up to 600 * 2s = 20 min game
    await g.ev('__game.step(120)');
    const s = JSON.parse(await g.ev('JSON.stringify({t:__game.telemetry(), b:__game.bot.state(), m:__game.missions.state()})'));
    maxSim = Math.max(maxSim, s.t.simMs);
    const p = s.t.player;
    const key = (s.m && (s.m.objective || s.m.step || JSON.stringify(s.m).slice(0,80))) + '|' + s.b.objective;
    if (key !== lastObj || i % 15 === 0) {
      log.push(`${(i*2).toString().padStart(4)}s pos(${p.x.toFixed(0)},${p.z.toFixed(0)}) ${p.mode}/${p.vehicle} ${p.speedKmh.toFixed(0)}kmh wanted${s.t.wanted.level}/${s.t.wanted.heat.toFixed(0)} bot=${JSON.stringify(s.b)} m=${JSON.stringify(s.m).slice(0,260)}`);
      lastObj = key;
    }
    if (s.m) seen = true;
    if (seen && (!s.m || s.m.state === 'done' || s.m.state === 'failed')) {
      if (!s.b.active || !s.m) { log.push('END ' + JSON.stringify(s.m) + ' bot ' + JSON.stringify(s.b)); break; }
    }
  }
  log.push('missions ' + await g.ev('JSON.stringify(__game.missions.list())'));
  log.push('maxSimMs ' + maxSim + ' errors ' + await g.ev('JSON.stringify(__game.errors())'));
  console.log(log.join('\n'));
  await g.browser.close();
})();
