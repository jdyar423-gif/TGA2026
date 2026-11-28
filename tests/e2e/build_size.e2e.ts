// M0-PRF-002 / M1-PRF-003: first-playable download (everything in dist/) ≤ 25 MB raw.
import type { E2EContext } from '../../tools/e2e/run-e2e';
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

export async function run(ctx: E2EContext): Promise<string> {
  const dist = resolve(import.meta.dirname, '../../dist');
  let raw = 0, gz = 0;
  const walk = (d: string) => { for (const f of readdirSync(d, { withFileTypes: true })) { const p = join(d, f.name); if (f.isDirectory()) walk(p); else { raw += statSync(p).size; gz += gzipSync(readFileSync(p)).length; } } };
  walk(dist);
  ctx.assert(raw <= 25e6, `dist raw ${(raw / 1e6).toFixed(1)} MB ≤ 25 MB`);
  return `raw ${(raw / 1e6).toFixed(1)} MB, gzip ${(gz / 1e6).toFixed(1)} MB`;
}
