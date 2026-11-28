const { open } = require('./lib.cjs');
(async () => {
  const g = await open('&norender=1&time=3&seed=11');
  await g.ev('__game.pause(true)');
  const out = [];
  for (const v of [20, 30, 45, 60]) {
    // Zhonghua road north from (434,-330), road ends? use east-west wall: ride west from (434,-330) heading -pi/2 into buildings
    const r = await g.ev(`(()=>{ if(__game.telemetry().player.mode==='vehicle'){__game.exitVehicle(); __game.step(10);} __game.teleport(434,-330,{heading:-Math.PI/2}); __game.step(5); const id=__game.spawn('scooter',434,-330,{heading:-Math.PI/2}); __game.enterVehicle(id); __game.step(20);
      const h0=__ui.view().player.health; let vmax=0, n=0; __game.input.set({throttle:1});
      while(n<1200){ const p=__game.telemetry().player; if(p.speedKmh>=${v}) __game.input.set({throttle:0}); if(p.speedKmh>vmax) vmax=p.speedKmh; if(vmax>${v}-2 && p.speedKmh<vmax*0.4) break; if (p.mode!=='vehicle') break; __game.step(2); n+=2; }
      __game.input.clear(); __game.step(30); const p=__game.telemetry().player; const u=__ui.view().player;
      return JSON.stringify({target:${v}, vmax:+vmax.toFixed(1), x:p.x.toFixed(1), mode:p.mode, health0:h0, health:u.health, cond:u.vehicleCondition, money:u.money, toasts:__ui.view().toasts.slice(-2).map(t=>t.key)}); })()`);
    out.push(r);
  }
  // reset health by clinic? Then: two consecutive ped bumps
  console.log(out.join('\n'));
  await g.browser.close();
})();
