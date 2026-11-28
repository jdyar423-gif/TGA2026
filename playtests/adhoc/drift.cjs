const { open } = require('./lib.cjs');
(async () => {
  const g = await open('&norender=1&time=3&seed=11');
  await g.ev('__game.pause(true)');
  console.log(await g.ev(`(()=>{ __game.missions.start('lastOrder'); __game.step(30); __game.teleport(434,-330,{heading:Math.PI}); __game.step(5); const id=__game.spawn('scooter',434,-330,{heading:Math.PI}); __game.enterVehicle(id); __game.step(20);
   __game.input.set({throttle:1}); __game.step(120); __game.input.clear(); const o=[]; for(let i=0;i<12;i++){ __game.step(150); const p=__game.telemetry().player; o.push([p.x|0,p.z|0,p.speedKmh|0,p.mode, __game.bot.state().active]); } return JSON.stringify(o); })()`));
  await g.browser.close();
})();
