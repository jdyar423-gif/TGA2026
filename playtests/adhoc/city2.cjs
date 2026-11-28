const { open } = require('./lib.cjs');
(async () => {
  for (const t of [8, 19, 1]) {
    const g = await open(`&norender=1&time=${t}&seed=5`);
    await g.ev('__game.pause(true)'); await g.ev('__game.step(300)');
    const out = { t };
    for (const pl of ['ximending', 'nightmarket', 'longfu', 'zhonghua']) {
      await g.ev(`__game.teleportTo('${pl}'); __game.step(240)`); const a=(await g.tel()).counts; await g.ev('__game.step(1800)');
      const tel = await g.tel();
      out[pl] = { counts: tel.counts, at4s: a, time: tel.time.toFixed(2), simMs: tel.simMs, draw: tel.drawCalls, tris: tel.triangles };
      
    }
    out.errors = await g.ev('JSON.stringify(__game.errors())');
    console.log(JSON.stringify(out));
    await g.browser.close();
  }
})();
