// Retest round-1 bugs M-1 (edge), M-3 (exit hold), M-5 (health), M-4 (KO during mission), m-6 (fine)
const { open } = require('./lib.cjs');
const R = {};
(async () => {
  const g = await open('&norender=1&time=3&seed=11');
  await g.ev('__game.pause(true)');
  const ride = (x, z, h, kind = 'scooter') => g.ev(`(()=>{ if(__game.telemetry().player.mode==='vehicle'){__game.exitVehicle(); __game.step(40);} __game.teleport(${x},${z},{heading:${h}}); __game.step(5); const id=__game.spawn('${kind}',${x},${z},{heading:${h}}); __game.enterVehicle(id); __game.step(20); return __game.telemetry().player.mode; })()`);
  // M-1 edges
  R.edge = [];
  for (const [x, z, h] of [[690, -195, Math.PI / 2], [541, -690, Math.PI], [0, 0, -Math.PI / 2]]) {
    await ride(x, z, h);
    R.edge.push(JSON.parse(await g.ev(`(()=>{ const o=[]; let n=0; __game.input.set({throttle:1}); const m0=__ui.view().player.money;
      while(n<1500){ const p=__game.telemetry().player; if(n%60==0) o.push([n, p.x.toFixed(0), p.z.toFixed(0), p.speedKmh|0, p.mode]); if(p.mode!=='vehicle'){ o.push(['EXIT', n, p.x.toFixed(1), p.z.toFixed(1)]); break;} __game.step(5); n+=5; }
      __game.input.clear(); __game.step(5); const v=__ui.view(); o.push(['end', v.player.money-m0, (v.toasts||[]).slice(-3).map(t=>t.key), v.prompt && v.prompt.key, v.player.health.toFixed(2)]); return JSON.stringify(o.slice(-8)); })()`)));
  }
  // M-3 exit hold
  R.exit = [];
  for (const n of [1, 6, 12, 20, 30]) {
    await ride(434, -330, Math.PI);
    R.exit.push(await g.ev(`(()=>{ __game.input.hold({interact:true}, ${n}); __game.step(${n}+30); return '${n}:'+__game.telemetry().player.mode + ' prompt=' + JSON.stringify(__ui.view().prompt); })()`));
    await g.ev(`__game.input.press('interact'); __game.step(40)`);
    R.exit.push('tap:' + await g.ev(`__game.telemetry().player.mode`));
  }
  // M-5 health: crash into wall at 30/45 km/h
  R.health = [];
  for (const v of [25, 40, 55]) {
    await ride(434, -330, -Math.PI / 2);
    R.health.push(JSON.parse(await g.ev(`(()=>{ const h0=__ui.view().player.health; let vmax=0, n=0; __game.input.set({throttle:1});
      while(n<1200){ const p=__game.telemetry().player; if(p.speedKmh>=${v}) __game.input.set({throttle:0}); if(p.speedKmh>vmax) vmax=p.speedKmh; if(vmax>${v}-2 && p.speedKmh<vmax*0.4) break; if (p.mode!=='vehicle') break; __game.step(2); n+=2; }
      __game.input.clear(); __game.step(30); const p=__game.telemetry().player; const v=__ui.view();
      return JSON.stringify({target:${v}, vmax:+vmax.toFixed(1), x:p.x.toFixed(1), mode:p.mode, h0, health:v.player.health.toFixed(2), cond:v.player.vehicleCondition.toFixed(2), money:v.player.money, toasts:(v.toasts||[]).slice(-2).map(t=>t.key), hudKeys:Object.keys(v.player)}); })()`)));
  }
  // health regen?
  R.regen = await g.ev(`(()=>{ const a=__ui.view().player.health; __game.step(600); __game.step(1); return a.toFixed(2)+'->'+__ui.view().player.health.toFixed(2); })()`);
  console.log(JSON.stringify(R, null, 1));
  console.log('errors', await g.ev('JSON.stringify(__game.errors())'));
  await g.browser.close();
})();
