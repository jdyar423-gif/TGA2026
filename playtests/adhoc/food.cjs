const { open } = require('./lib.cjs');
(async () => {
  const g = await open('&norender=1&seed=1337');
  await g.ev('__game.pause(true)');
  await g.ev(`__game.input.press('interact'); __game.step(20); __game.bot.mission('lastOrder')`);
  let n = 0; while (n < 200) { const k = await g.ev('__game.step(60); __game.missions.state()?.key'); n++; if (k === 'mis.lastorder.obj.deliver') break; }
  const before = await g.ev(`__game.bot.stop(); __game.input.clear(); __game.step(2); JSON.stringify([__game.missions.state().vars, __ui.view().player.vehicleCondition, __game.telemetry().player])`);
  console.log('before', before);
  const r = await g.ev(`(()=>{ const p=__game.telemetry().player; const h=p.heading; const cx=p.x+Math.sin(h)*12, cz=p.z+Math.cos(h)*12; __game.spawn('car', cx, cz, {heading:h+Math.PI/2}); __game.step(5); const o=[]; __game.input.set({throttle:1}); for(let i=0;i<60;i++){ __game.step(3); const q=__game.telemetry().player; if(i%6==0) o.push([q.speedKmh|0, __game.missions.state()?.vars?.food, (__ui.view().player.vehicleCondition).toFixed(2)]); } __game.input.clear(); __game.step(30); return JSON.stringify([o, __game.missions.state()?.vars, __game.missions.state()?.key, __ui.view().objective && __ui.view().objective.lines[3]]); })()`);
  console.log('after', r);
  // wall
  const r2 = await g.ev(`(()=>{ __game.input.set({brake:1}); __game.step(60); const p=__game.telemetry().player; __game.input.set({throttle:1, steer:1}); for(let i=0;i<40;i++) __game.step(5); __game.input.clear(); __game.step(30); return JSON.stringify([__game.missions.state()?.vars, __ui.view().player.vehicleCondition.toFixed(2), __ui.view().player.health.toFixed(2)]); })()`);
  console.log('after2', r2);
  await g.browser.close();
})();
