// Prints a compact summary of features.json: counts by milestone x status, and failing ids for the current milestone.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface Feature {
  id: string; milestone: string; area: string; title: string;
  acceptance: string[]; verify: string; status: 'failing' | 'passing' | 'blocked'; evidence: string;
}

const STATUSES = ['failing', 'passing', 'blocked'] as const;

export function loadFeatures(path = resolve(process.cwd(), 'features.json')): Feature[] {
  const data = JSON.parse(readFileSync(path, 'utf8')) as Feature[];
  for (const f of data) {
    if (!STATUSES.includes(f.status)) throw new Error(`bad status ${f.status} on ${f.id}`);
    if (f.status === 'passing' && !f.evidence) throw new Error(`${f.id} passing without evidence`);
  }
  return data;
}

function main(): void {
  const feats = loadFeatures();
  const ms = [...new Set(feats.map((f) => f.milestone))].sort();
  const lines: string[] = [];
  lines.push(`features: ${feats.length}`);
  for (const m of ms) {
    const sub = feats.filter((f) => f.milestone === m);
    const c = (s: string) => sub.filter((f) => f.status === s).length;
    lines.push(`${m}: ${c('passing')}/${sub.length} passing, ${c('failing')} failing, ${c('blocked')} blocked`);
  }
  const current = ms.find((m) => feats.some((f) => f.milestone === m && f.status === 'failing'));
  if (current) {
    const failing = feats.filter((f) => f.milestone === current && f.status === 'failing');
    const byArea = new Map<string, string[]>();
    for (const f of failing) byArea.set(f.area, [...(byArea.get(f.area) ?? []), f.id.replace(`${current}-`, '')]);
    lines.push(`current milestone: ${current} — failing by area:`);
    for (const [area, ids] of byArea) lines.push(`  ${area.padEnd(10)} ${ids.join(' ')}`);
  }
  const blocked = feats.filter((f) => f.status === 'blocked');
  for (const b of blocked) lines.push(`BLOCKED ${b.id}: ${b.evidence}`);
  console.log(lines.slice(0, 40).join('\n'));
}

if (process.argv[1] && process.argv[1].endsWith('summary.ts')) main();
