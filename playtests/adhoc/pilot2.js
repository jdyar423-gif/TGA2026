window.__pilot2 = function (ticks, maxKmh, opts) {
  opts = opts || {}; const chunk = opts.chunk || 4; const out = []; let stuck = 0;
  for (let t = 0; t < ticks; t += chunk) {
    const v = __ui.view(); const tel = __game.telemetry(); const p = tel.player;
    const m = __game.missions.state(); if (opts.stopKey && (!m || m.key !== opts.stopKey)) { out.push(['stopKey', m && m.key]); break; }
    const r = (v.route || []); let best = null;
    let i0=0, dm=1e9; for (let i=0;i<r.length;i++){ const d=Math.hypot(r[i][0]-p.x, r[i][1]-p.z); if(d<dm){dm=d;i0=i;} }
    for (let i = i0; i < r.length; i++) { const d = Math.hypot(r[i][0]-p.x, r[i][1]-p.z); if (d > (opts.look||8)) { best = r[i]; break; } }
    if (!best && r.length) best = r[r.length-1];
    if (opts.target) best = opts.target;
    let steer = 0, thr = 0, brk = 0;
    if (best) {
      const want = Math.atan2(best[0]-p.x, best[1]-p.z);
      let d = want - p.heading; while (d > Math.PI) d -= 2*Math.PI; while (d < -Math.PI) d += 2*Math.PI;
      steer = Math.max(-1, Math.min(1, -d * 1.2));
      const lim = Math.abs(d) > 0.5 ? Math.min(maxKmh, 14) : maxKmh;
      if (p.speedKmh < lim) thr = 1; else if (p.speedKmh > lim + 6) brk = 0.7;
    }
    if (thr > 0 && p.speedKmh < 2) stuck++; else stuck = 0;
    if (stuck >= 25) { __game.input.set({ throttle: 0, brake: 1, steer: -steer }); __game.step(60); stuck = 0; out.push(['reverse', p.x|0, p.z|0]); continue; }
    __game.input.set({ throttle: thr, brake: brk, steer: steer });
    __game.step(chunk);
    if ((t/chunk) % 30 == 0) out.push([tel.tick, p.x|0, p.z|0, p.speedKmh|0, tel.wanted.level, m && m.vars && m.vars.food, m && (m.timerS|0), tel.simMs]);
  }
  __game.input.clear();
  return out;
};
