const { open } = require('./lib.cjs');
(async () => {
  const g = await open('&norender=1&time=3&seed=11');
  await g.ev('__game.pause(true)');
  for (const [x,z,h] of [[541,-690,Math.PI],[690,-195,Math.PI/2]]) {
    const r = await g.ev(`(()=>{ if(__game.telemetry().player.mode==='vehicle'){__game.exitVehicle(); __game.step(10);} __game.teleport(${x},${z},{heading:${h}}); __game.step(5); const id=__game.spawn('scooter',${x},${z},{heading:${h}}); __game.enterVehicle(id); __game.step(20);
      const o=[]; let n=0; __game.input.set({throttle:1});
      while(n<900){ const p=__game.telemetry().player; const u=__ui.view? null:null; if(n%30==0) o.push([n, p.x.toFixed(1), p.z.toFixed(1), p.y.toFixed(2), p.speedKmh|0, p.mode]); if(p.mode!=='vehicle'){ o.push(['EXIT', n, p.x.toFixed(1), p.z.toFixed(1)]); break;} __game.step(5); n+=5; }
      __game.input.clear(); return JSON.stringify(o); })()`);
    console.log(r);
  }
  await g.browser.close();
})();
