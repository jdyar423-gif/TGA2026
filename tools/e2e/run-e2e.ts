// npm run e2e [-- --only=name1,name2] [-- --dev]
// Playwright bots against the production build (vite preview), WebGL2 backend (ADR-009).
// Each tests/e2e/<name>.e2e.ts exports `run(ctx)`. Prints one PASS/FAIL line per test; details in logs/e2e.log.
import { chromium, type Page, type Browser } from 'playwright';
import { readdirSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startServer } from '../lib/server';

const ROOT = resolve(import.meta.dirname, '../..');
const LOG = join(ROOT, 'logs/e2e.log');

export interface E2EContext {
  url: string;
  browser: Browser;
  /** Open the game with query params; waits for __game.ready. Collects console errors. */
  open: (params?: string, viewport?: { width: number; height: number }) => Promise<{ page: Page; errors: string[] }>;
  log: (msg: string) => void;
  shot: (page: Page, name: string) => Promise<string>;
  assert: (cond: unknown, msg: string) => void;
}

export interface E2EResult { name: string; ok: boolean; ms: number; detail: string; evidence: string[] }

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const only = args.find((a) => a.startsWith('--only='))?.slice(7).split(',');
  const dev = args.includes('--dev');
  mkdirSync(join(ROOT, 'logs'), { recursive: true });
  mkdirSync(join(ROOT, 'reports/e2e'), { recursive: true });
  writeFileSync(LOG, `e2e ${new Date().toISOString()}\n`);
  const server = await startServer(dev);
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const files = readdirSync(join(ROOT, 'tests/e2e')).filter((f) => f.endsWith('.e2e.ts')).sort();
  const results: E2EResult[] = [];
  for (const f of files) {
    const name = f.replace('.e2e.ts', '');
    if (only && !only.includes(name)) continue;
    const evidence: string[] = [];
    const log = (m: string) => { appendFileSync(LOG, `[${name}] ${m}\n`); };
    const ctx: E2EContext = {
      url: server.url, browser, log,
      open: async (params = '', viewport = { width: 1280, height: 720 }) => {
        const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
        page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
        await page.goto(`${server.url}/?renderer=webgl&skipIntro=1&${params}`);
        await page.waitForFunction(() => (window as unknown as { __game?: { ready: boolean } }).__game?.ready === true, null, { timeout: 180000 });
        return { page, errors };
      },
      shot: async (page, shotName) => { const p = `reports/e2e/${name}-${shotName}.png`; await page.screenshot({ path: join(ROOT, p) }); evidence.push(p); return p; },
      assert: (cond, msg) => { if (!cond) throw new Error(msg); log(`ok: ${msg}`); evidence.push(msg); },
    };
    const t0 = Date.now();
    try {
      const mod = (await import(join(ROOT, 'tests/e2e', f))) as { run: (c: E2EContext) => Promise<string | void> };
      // hang guard (not a performance budget): generous, specs share the CPU with evaluators and screenshot runs
      const detail = (await Promise.race([mod.run(ctx), new Promise<string>((_, rej) => setTimeout(() => rej(new Error('timeout 600s')), 600000))])) ?? '';
      results.push({ name, ok: true, ms: Date.now() - t0, detail: String(detail), evidence });
      console.log(`[e2e] PASS ${name} (${((Date.now() - t0) / 1000).toFixed(1)}s) ${String(detail).slice(0, 120)}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      results.push({ name, ok: false, ms: Date.now() - t0, detail: msg, evidence });
      log(`FAIL ${msg}`);
      console.log(`ERROR [e2e] FAIL ${name}: ${msg.slice(0, 200)}`);
    }
    for (const ctxPage of browser.contexts()) for (const p of ctxPage.pages()) await p.close().catch(() => {});
  }
  await browser.close();
  await server.close();
  writeFileSync(join(ROOT, 'reports/e2e/results.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 1));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`[e2e] ${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error('ERROR e2e runner', e); process.exit(1); });
