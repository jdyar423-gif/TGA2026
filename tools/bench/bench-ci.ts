// npm run bench:ci — scripted flyover of the slice's worst views on the production build (WebGL2/SwiftShader).
// Software rendering fps is meaningless here: we assert draw calls, triangles, heap and CPU-side streaming stalls.
import { chromium } from 'playwright';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startServer } from '../lib/server';

const ROOT = resolve(import.meta.dirname, '../..');
const BUDGET = { drawCalls: 2000, triangles: 4_000_000, chunkBuildMs: 50, heapMB: 600 };

async function main(): Promise<void> {
  mkdirSync(join(ROOT, 'reports/bench'), { recursive: true });
  const server = await startServer(process.argv.includes('--dev'));
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${server.url}/?renderer=webgl&skipIntro=1&quality=high&time=21&weather=afterRain`);
  await page.waitForFunction(() => (window as any).__game?.ready === true, null, { timeout: 180000 });
  const report = await page.evaluate(async () => (window as any).__game.benchRun(10));
  await browser.close();
  await server.close();
  const r = report as Record<string, number>;
  const checks: [string, boolean, string][] = [
    ['drawCalls', r.maxDrawCalls <= BUDGET.drawCalls, `${r.maxDrawCalls} ≤ ${BUDGET.drawCalls}`],
    ['triangles', r.maxTriangles <= BUDGET.triangles, `${r.maxTriangles} ≤ ${BUDGET.triangles}`],
    ['chunkBuildMs', r.maxChunkBuildMs <= BUDGET.chunkBuildMs, `${r.maxChunkBuildMs.toFixed(1)} ≤ ${BUDGET.chunkBuildMs}`],
    ['heapMB', r.heapMB === null || r.heapMB <= BUDGET.heapMB, `${r.heapMB} ≤ ${BUDGET.heapMB}`],
    ['errors', errors.length === 0, `${errors.length} page errors`],
  ];
  writeFileSync(join(ROOT, 'reports/bench/bench-ci.json'), JSON.stringify({ budget: BUDGET, report, checks, errors }, null, 1));
  for (const [k, ok, msg] of checks) console.log(`${ok ? '[bench]' : 'ERROR [bench]'} ${ok ? 'PASS' : 'FAIL'} ${k}: ${msg}`);
  console.log(`[bench] frames=${r.frames} worst-view tris=${r.maxTriangles} draws=${r.maxDrawCalls} (report: reports/bench/bench-ci.json)`);
  process.exit(checks.every((c) => c[1]) ? 0 : 1);
}

main().catch((e) => { console.error('ERROR bench:ci', e); process.exit(1); });
