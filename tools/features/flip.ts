// Flip feature statuses with evidence (only `status` and `evidence` may change after creation).
// Usage: tsx tools/features/flip.ts <id> <passing|failing|blocked> "<evidence>" [<id> <status> "<evidence>" ...]
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const file = resolve(import.meta.dirname, '../../features.json');
const doc = JSON.parse(readFileSync(file, 'utf8'));
const list: { id: string; status: string; evidence: string }[] = doc.features ?? doc;
const args = process.argv.slice(2);
if (args.length % 3 !== 0 || !args.length) { console.error('usage: flip.ts <id> <status> <evidence> ...'); process.exit(2); }
for (let i = 0; i < args.length; i += 3) {
  const [id, status, evidence] = args.slice(i, i + 3);
  if (!['passing', 'failing', 'blocked'].includes(status)) { console.error(`bad status ${status}`); process.exit(2); }
  const f = list.find((x) => x.id === id);
  if (!f) { console.error(`no feature ${id}`); process.exit(2); }
  if (!evidence.trim()) { console.error(`evidence required for ${id}`); process.exit(2); }
  f.status = status; f.evidence = evidence;
  console.log(`${id} -> ${status}`);
}
writeFileSync(file, JSON.stringify(doc, null, 1) + '\n');
