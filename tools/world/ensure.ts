// Ensure generated assets (public/world, public/fonts) exist and are newer than their inputs. Used by predev/prebuild.
import { existsSync, statSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execSync } from 'node:child_process';

const ROOT = resolve(import.meta.dirname, '../..');
function newest(dir: string): number {
  if (!existsSync(dir)) return 0;
  let t = 0;
  for (const f of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, f.name); t = Math.max(t, f.isDirectory() ? newest(p) : statSync(p).mtimeMs); }
  return t;
}
const manifest = join(ROOT, 'public/world/manifest.json');
const worldIn = Math.max(newest(join(ROOT, 'tools/world')), newest(join(ROOT, 'data/raw/osm')), newest(join(ROOT, 'data/raw/taipei_buildings')));
if (!existsSync(manifest) || statSync(manifest).mtimeMs < worldIn) {
  console.log('[ensure] world out of date -> world:build');
  execSync('npx tsx tools/world/build.ts', { cwd: ROOT, stdio: 'inherit' });
}
const fonts = join(ROOT, 'public/fonts/manifest.json');
const fontIn = Math.max(newest(join(ROOT, 'src')), statSync(manifest).mtimeMs, newest(join(ROOT, 'tools/fonts')));
if (!existsSync(fonts) || statSync(fonts).mtimeMs < fontIn) {
  console.log('[ensure] fonts out of date -> fonts:build');
  execSync('npx tsx tools/fonts/build-fonts.ts', { cwd: ROOT, stdio: 'inherit' });
}
