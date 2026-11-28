#!/usr/bin/env python3
"""Flip features.json entries: only `status` and `evidence` change (CLAUDE.md rule). Usage: flip.py <json of {id: [status, evidence]}>"""
import json, sys
path = 'features.json'
raw = open(path, encoding='utf-8').read()
F = json.loads(raw)
upd = json.loads(sys.argv[1])
seen = set()
for f in F:
    if f['id'] in upd:
        st, ev = upd[f['id']]
        assert st in ('failing', 'passing', 'blocked'), st
        f['status'] = st; f['evidence'] = ev; seen.add(f['id'])
missing = set(upd) - seen
if missing: sys.exit(f'unknown ids: {sorted(missing)}')
open(path, 'w', encoding='utf-8').write(json.dumps(F, ensure_ascii=False, indent=1) + '\n')
print(f'flipped {len(seen)}')
