// ?bench=1 — scripted flyover over the slice's worst views. Runs on real hardware with requestAnimationFrame,
// records fps / frame-time percentiles / draw calls / triangles, exposes __game.benchReport and shows a summary.
// Also used headless by tools/bench/bench-ci.ts (which asserts budgets on draw calls, triangles, heap, CPU stalls).
import type { Game } from '../Game';
import * as THREE from 'three/webgpu';

export interface BenchPoint { pos: [number, number, number]; target: [number, number, number]; label: string }

export function benchPath(game: Game): BenchPoint[] {
  const b = game.world.manifest.bounds;
  const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  const pts: BenchPoint[] = [];
  // high orbit (whole slice visible) + mid-altitude sweeps + street level along named places
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    pts.push({ pos: [cx + Math.cos(a) * 700, 90, cz + Math.sin(a) * 700], target: [cx, 0, cz], label: `orbit${i}` });
  }
  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    pts.push({ pos: [b.minX + 100 + t * (b.maxX - b.minX - 200), 35, b.minZ + 150 + t * (b.maxZ - b.minZ - 300)], target: [cx, 5, cz], label: `diag${i}` });
  }
  for (const p of game.world.manifest.places) pts.push({ pos: [p.x - Math.sin(p.heading) * 10, 2, p.z - Math.cos(p.heading) * 10], target: [p.x + Math.sin(p.heading) * 40, 3, p.z + Math.cos(p.heading) * 40], label: `street:${p.id}` });
  return pts;
}

export interface BenchSample { label: string; frameMs: number; cpuMs: number; drawCalls: number; triangles: number; buildMs: number }

export async function runBench(game: Game, framesPerPoint = 45): Promise<Record<string, unknown>> {
  const gfx = game.gfx;
  if (!gfx) return { error: 'no renderer' };
  const rig = gfx.rig;
  const samples: BenchSample[] = [];
  const path = benchPath(game);
  for (const p of path) {
    rig.setFixed(new THREE.Vector3(...p.pos), new THREE.Vector3(...p.target), 60);
    game.sim.player.teleport(p.target[0], 1, p.target[2]);
    for (let f = 0; f < framesPerPoint; f++) {
      const t0 = performance.now();
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const dt = performance.now() - t0;
      samples.push({ label: p.label, frameMs: dt, cpuMs: gfx.info.frameMs, drawCalls: gfx.info.drawCalls, triangles: gfx.info.triangles, buildMs: gfx.world.stats.lastBuildMs });
      gfx.world.stats.lastBuildMs = 0;
    }
  }
  const ft = samples.map((s) => s.frameMs).sort((a, b) => a - b);
  const pct = (q: number) => ft[Math.min(ft.length - 1, Math.floor(q * ft.length))];
  const report = {
    renderer: gfx.backend, ua: navigator.userAgent, at: new Date().toISOString(), frames: samples.length,
    fpsAvg: 1000 / (ft.reduce((a, b) => a + b, 0) / ft.length), frameMsP50: pct(0.5), frameMsP95: pct(0.95), frameMsP99: pct(0.99),
    maxDrawCalls: Math.max(...samples.map((s) => s.drawCalls)), maxTriangles: Math.max(...samples.map((s) => s.triangles)),
    maxCpuMs: Math.max(...samples.map((s) => s.cpuMs)), maxChunkBuildMs: Math.max(...samples.map((s) => s.buildMs)),
    // where the longest CPU frames happened (label#frame-index-at-that-point): first frames at a point = shader/pipeline compiles
    cpuWorst: samples.map((s, i) => ({ s, i })).sort((a, b) => b.s.cpuMs - a.s.cpuMs).slice(0, 5)
      .map(({ s, i }) => `${s.label}#${i - samples.findIndex((q) => q.label === s.label)}:${s.cpuMs.toFixed(1)}ms`),
    cpuMsP99: samples.map((s) => s.cpuMs).sort((a, b) => a - b)[Math.floor(samples.length * 0.99)],
    heapMB: (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory ? Math.round((performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize / 1e6) : null,
    worst: samples.slice().sort((a, b) => b.triangles - a.triangles).slice(0, 3),
    // per flyover point: the most draw calls / triangles seen there (where to look when a budget breaks)
    byPoint: Object.fromEntries([...new Set(samples.map((s) => s.label))].map((l) => { const ss = samples.filter((s) => s.label === l); return [l, { draws: Math.max(...ss.map((s) => s.drawCalls)), tris: Math.max(...ss.map((s) => s.triangles)) }]; })),
  };
  return report;
}

export function showBenchReport(report: Record<string, unknown>): void {
  const el = document.createElement('pre');
  el.style.cssText = 'position:fixed;left:16px;top:16px;z-index:99;background:#16181d;color:#f4f1e8;padding:16px;font:14px/1.4 monospace;max-width:600px;white-space:pre-wrap';
  el.textContent = `BENCH REPORT\n${JSON.stringify(report, null, 1)}`;
  document.body.appendChild(el);
}
