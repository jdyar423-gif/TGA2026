window.__pilot = function (ticks, maxKmh, chunk, opts) {
  opts = opts || {};
  chunk = chunk || 15; const out = [];
  let idx = 1, stuck = 0;
  for (let t = 0; t < ticks; t += chunk) {
    const v = __ui.view(); const tel = __game.telemetry(); const p = tel.player;
    const r = (v.route || []);
    // pick lookahead point ~ 12 m ahead along route
    let best = null;
    for (let i = 0; i < r.length; i++) { const d = Math.hypot(r[i][0]-p.x, r[i][1]-p.z); if (d > (opts.look||10)) { best = r[i]; break; } }
    if (!best && r.length) best = r[r.length-1];
    let steer = 0, thr = 0, brk = 0;
    if (best) {
      const want = Math.atan2(best[0]-p.x, best[1]-p.z);
      let d = want - p.heading; while (d > Math.PI) d -= 2*Math.PI; while (d < -Math.PI) d += 2*Math.PI;
      steer = Math.max(-1, Math.min(1, d * 1.6)) * (opts.steerSign||1);
      const lim = Math.abs(d) > 0.6 ? Math.min(maxKmh, 15) : maxKmh;
      if (p.speedKmh < lim) thr = 1; else if (p.speedKmh > lim + 8) brk = 0.6;
      if (Math.abs(d) > 2.3 && p.speedKmh < 6) { thr = 0; brk = 0.7; }
    }
    if (thr > 0 && p.speedKmh < 2) stuck++; else stuck = 0;
    if (stuck >= 4) { __game.input.set({ throttle: 0, brake: 1, steer: -steer }); __game.step(70); stuck = 0; out.push(['reverse']); continue; }
    __game.input.set({ throttle: thr, brake: brk, steer: steer });
    __game.step(chunk);
    out.push([tel.tick, p.x.toFixed(1), p.z.toFixed(1), p.speedKmh.toFixed(0), steer.toFixed(2), tel.wanted.level, tel.simMs]);
  }
  __game.input.clear();
  return out;
};
