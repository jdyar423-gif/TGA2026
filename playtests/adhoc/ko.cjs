// M-4/M-5 retest: repeated hard crashes during lastOrder until KO; log health, mission, vehicle.
const { open } = require('./lib.cjs');
(async () => {
  const g = await open('&norender=1&time=3&seed=11');
  await g.ev('__game.pause(true)');
  await g.ev(`__game.missions.start('lastOrder'); __game.step(30)`);
  const out = [];
  for (let k = 0; k < 6; k++) {
    const r = await g.ev(`(()=>{ if(__game.telemetry().player.mode==='vehicle'){__game.input.hold({interact:true},40); __game.step(60);} __game.teleport(434,-330,{heading:Math.PI}); __game.step(5); const id=__game.spawn('scooter',434,-330,{heading:Math.PI}); __game.enterVehicle(id); __game.step(20);
      __game.input.set({throttle:1}); let n=0; while(__game.telemetry().player.speedKmh<50 && n<600){__game.step(2); n+=2;}
      __game.input.set({throttle:1, steer:1}); let vmax=0; for(let i=0;i<120;i++){ __game.step(2); const p=__game.telemetry().player; vmax=Math.max(vmax,p.speedKmh); if(p.mode!=='vehicle') break; }
      __game.input.clear(); __game.step(60); __game.step(1); const p=__game.telemetry().player; const v=__ui.view(); const m=__game.missions.state();
      return JSON.stringify({k:${k}, pos:[p.x|0,p.z|0], mode:p.mode, health:+v.player.health.toFixed(2), cond:+v.player.vehicleCondition.toFixed(2), money:v.player.money, m:m&&m.key, toasts:(v.toasts||[]).slice(-3).map(t=>t.key+JSON.stringify(t.vars||{}))}); })()`);
    out.push(r); if (r.includes('"mode":"foot"') && !r.includes('"m":"mis.lastorder.obj.ride"')) break;
  }
  out.push('regen ' + await g.ev(`(()=>{ const a=__ui.view().player.health; __game.step(1800); __game.step(1); return a.toFixed(2)+'->'+__ui.view().player.health.toFixed(2)+' m='+(__game.missions.state()&&__game.missions.state().key)+' pos='+(__game.telemetry().player.x|0)+','+(__game.telemetry().player.z|0)+' mode='+__game.telemetry().player.mode; })()`));
  console.log(out.join('\n'));
  console.log('errors', await g.ev('JSON.stringify(__game.errors())'));
  await g.browser.close();
})();
