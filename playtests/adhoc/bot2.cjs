const { open } = require('./lib.cjs');
const id = process.argv[2];
(async () => {
  const g = await open('&norender=1&seed=3');
  await g.ev('__game.pause(true)');
  await g.ev(process.argv[3] || '0');
  await g.ev(`__game.missions.start('${id}'); __game.step(30); __game.bot.mission('${id}')`);
  let last = '', seen = false; const log = [];
  for (let i = 0; i < 450; i++) {
    await g.ev('__game.step(120)');
    const s = JSON.parse(await g.ev('JSON.stringify({t:__game.telemetry(), b:__game.bot.state(), m:__game.missions.state(), tl: __ui.view() && __ui.view().toasts.slice(-1).map(t=>t.key+JSON.stringify(t.vars||{}))})'));
    const p = s.t.player;
    const key = (s.m && s.m.key) + '|' + s.t.wanted.level + '|' + p.mode + '|' + p.character;
    if (s.m) seen = true;
    if (key !== last || i % 30 === 0) { log.push(`${i*2}s ${p.character} pos(${p.x|0},${p.z|0}) ${p.mode}/${p.vehicle} ${p.speedKmh|0}kmh W${s.t.wanted.level} pol${s.t.counts.police} bot=${s.b.limit}/${s.b.objective} m=${s.m && s.m.key} vars=${JSON.stringify(s.m && s.m.vars)} timer=${s.m && s.m.timerS|0} toast=${s.tl}`); last = key; }
    if (seen && !s.m) { log.push('END ' + JSON.stringify(s.tl)); break; }
  }
  log.push('missions ' + await g.ev('JSON.stringify(__game.missions.list())') + ' errors ' + await g.ev('JSON.stringify(__game.errors())'));
  console.log(log.join('\n'));
  await g.browser.close();
})();
