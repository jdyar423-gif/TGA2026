window.__walkTo = function (tx, tz, maxTicks, sprint) {
  let t = 0; const out = [];
  while (t < maxTicks) {
    const p = __game.telemetry().player;
    const d = Math.hypot(tx - p.x, tz - p.z); if (d < 1.2) break;
    const want = Math.atan2(tx - p.x, tz - p.z);
    let a = want - p.heading; while (a > Math.PI) a -= 2*Math.PI; while (a < -Math.PI) a += 2*Math.PI;
    __game.input.set({ moveX: -Math.sin(a), moveY: Math.cos(a), sprint: !!sprint });
    __game.step(10); t += 10;
    if (t % 60 == 0) out.push([p.x.toFixed(1), p.z.toFixed(1), p.speedKmh.toFixed(1)]);
  }
  __game.input.clear(); __game.step(2);
  const p = __game.telemetry().player; out.push(['end', p.x.toFixed(1), p.z.toFixed(1), t]);
  return out;
};
