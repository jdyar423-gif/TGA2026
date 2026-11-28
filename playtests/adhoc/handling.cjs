const { open } = require('./lib.cjs');
(async () => {
  const g = await open('&norender=1&time=3&seed=11');   // 03:00, empty roads
  await g.ev('__game.pause(true)');
  const R = {};
  // open straight road: Zhonghua Rd near (433,-379) heading north (pi)
  const setup = async (kind, x, z, h) => g.ev(`(()=>{ if(__game.telemetry().player.mode==='vehicle'){__game.exitVehicle();} __game.teleport(${x},${z},{heading:${h}}); __game.step(5); const id=__game.spawn('${kind}', ${x}, ${z}, {heading:${h}}); __game.enterVehicle(id); __game.step(30); return JSON.stringify(__game.telemetry().player); })()`);
  for (const kind of ['scooter', 'car']) {
    const r = {};
    console.log(kind, await setup(kind, 434, -330, Math.PI));
    // accel run
    r.accel = JSON.parse(await g.ev(`(()=>{ const o=[]; __game.input.set({throttle:1}); for(let i=0;i<=60;i++){ const p=__game.telemetry().player; if(i%6==0)o.push([+(i*5/60).toFixed(2), +p.speedKmh.toFixed(1), +p.x.toFixed(1), +p.z.toFixed(1), +p.heading.toFixed(3), p.y.toFixed(2)]); __game.step(5);} return JSON.stringify(o); })()`));
    // brake from current speed
    r.brake = JSON.parse(await g.ev(`(()=>{ const p0=__game.telemetry().player; const o=[[0,p0.speedKmh.toFixed(1)]]; __game.input.set({throttle:0, brake:1}); let t=0; while(t<600){ __game.step(2); t+=2; const p=__game.telemetry().player; if(p.speedKmh<0.5) { o.push([t/60, 'stop', Math.hypot(p.x-p0.x,p.z-p0.z).toFixed(1)]); break;} } __game.input.clear(); __game.step(30); return JSON.stringify(o); })()`));
    // steering response at ~40 km/h
    console.log(kind, 'resetup', await setup(kind, 434, -330, Math.PI));
    r.steer = JSON.parse(await g.ev(`(()=>{ __game.input.set({throttle:1}); let n=0; while(__game.telemetry().player.speedKmh<40 && n<600){__game.step(2); n+=2;} const h0=__game.telemetry().player.heading; const o=[]; __game.input.set({throttle:0.5, steer:1}); for(let i=0;i<=40;i++){ const p=__game.telemetry().player; if(i%4==0) o.push([+(i*2/60).toFixed(2), +(p.heading-h0).toFixed(3), +p.speedKmh.toFixed(1), +p.lean.toFixed(2)]); __game.step(2);} __game.input.set({throttle:0.5, steer:0}); for(let i=0;i<20;i++){ __game.step(2);} const p=__game.telemetry().player; o.push(['release', +(p.heading-h0).toFixed(3), +p.speedKmh.toFixed(1), +p.lean.toFixed(2)]); __game.input.clear(); return JSON.stringify(o); })()`));
    R[kind] = r;
  }
  // wet brake: storm
  await g.ev(`__game.setWeather('storm', 1)`); await g.ev('__game.step(60)');
  console.log('wet', await setup('scooter', 434, -330, Math.PI));
  R.wetScooterBrake = JSON.parse(await g.ev(`(()=>{ __game.input.set({throttle:1}); let n=0; while(__game.telemetry().player.speedKmh<50 && n<900){__game.step(2); n+=2;} const p0=__game.telemetry().player; const o=[[ 'from', p0.speedKmh.toFixed(1), 'accelTicks', n]]; __game.input.set({throttle:0, brake:1}); let t=0; while(t<600){ __game.step(2); t+=2; const p=__game.telemetry().player; if(p.speedKmh<0.5) { o.push([t/60, 'stop', Math.hypot(p.x-p0.x,p.z-p0.z).toFixed(1)]); break;} } __game.input.clear(); return JSON.stringify(o); })()`));
  await g.ev(`__game.setWeather('clear', 0)`); await g.ev('__game.step(60)');
  console.log('dry', await setup('scooter', 434, -330, Math.PI));
  R.dryScooterBrake50 = JSON.parse(await g.ev(`(()=>{ __game.input.set({throttle:1}); let n=0; while(__game.telemetry().player.speedKmh<50 && n<900){__game.step(2); n+=2;} const p0=__game.telemetry().player; const o=[[ 'from', p0.speedKmh.toFixed(1), 'accelTicks', n]]; __game.input.set({throttle:0, brake:1}); let t=0; while(t<600){ __game.step(2); t+=2; const p=__game.telemetry().player; if(p.speedKmh<0.5) { o.push([t/60, 'stop', Math.hypot(p.x-p0.x,p.z-p0.z).toFixed(1)]); break;} } __game.input.clear(); return JSON.stringify(o); })()`));
  // foot
  await g.ev(`(()=>{__game.exitVehicle(); __game.step(30); __game.teleport(420,-330,{heading:Math.PI}); __game.step(30);})()`);
  R.foot = JSON.parse(await g.ev(`(()=>{ const o=[]; __game.input.set({moveY:1}); for(let i=0;i<=30;i++){ const p=__game.telemetry().player; if(i%3==0)o.push([+(i*2/60).toFixed(2), +p.speedKmh.toFixed(1)]); __game.step(2);} __game.input.set({moveY:1, sprint:true}); for(let i=0;i<=30;i++){ const p=__game.telemetry().player; if(i%6==0)o.push(['spr', +(i*2/60).toFixed(2), +p.speedKmh.toFixed(1)]); __game.step(2);} __game.input.set({}); __game.input.clear(); for(let i=0;i<=15;i++){ const p=__game.telemetry().player; if(i%3==0)o.push(['stop', +(i*2/60).toFixed(2), +p.speedKmh.toFixed(1)]); __game.step(2);} return JSON.stringify(o); })()`));
  console.log(JSON.stringify(R, null, 0));
  console.log('errors', await g.ev('JSON.stringify(__game.errors())'));
  await g.browser.close();
})();
