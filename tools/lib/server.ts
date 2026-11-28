// Start a Vite dev server or a preview server of dist/ for tooling (shots, e2e, bench).
import { createServer, preview, build } from 'vite';
import { existsSync, statSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execSync } from 'node:child_process';

const ROOT = resolve(import.meta.dirname, '../..');

function newestMtime(dir: string): number {
  let t = 0;
  if (!existsSync(dir)) return t;
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, f.name);
    t = Math.max(t, f.isDirectory() ? newestMtime(p) : statSync(p).mtimeMs);
  }
  return t;
}

export async function startServer(dev: boolean, port = 0): Promise<{ url: string; close: () => Promise<void> }> {
  // generated assets (world data, CJK font subset) must be current: the font subset is built from the world's names
  execSync('npx tsx tools/world/ensure.ts', { cwd: ROOT, stdio: 'inherit' });
  if (dev) {
    const s = await createServer({ root: ROOT, logLevel: 'error', server: { port: port || 5174, host: '127.0.0.1', strictPort: false } });
    await s.listen();
    const addr = s.resolvedUrls?.local[0] ?? 'http://127.0.0.1:5174/';
    return { url: addr.replace(/\/$/, ''), close: () => s.close() };
  }
  const distIndex = join(ROOT, 'dist/index.html');
  const stale = !existsSync(distIndex) || Math.max(newestMtime(join(ROOT, 'src')), newestMtime(join(ROOT, 'public'))) > statSync(distIndex).mtimeMs;
  if (stale) await build({ root: ROOT, logLevel: 'error' });
  const s = await preview({ root: ROOT, logLevel: 'error', preview: { port: port || 4180, host: '127.0.0.1', strictPort: false } });
  const addr = s.resolvedUrls?.local[0] ?? 'http://127.0.0.1:4180/';
  return { url: addr.replace(/\/$/, ''), close: () => new Promise((r) => s.httpServer.close(() => r())) };
}
