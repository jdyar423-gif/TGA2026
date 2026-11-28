// npm run verify (--full) / npm run verify:fast — the verification ladder (see .claude/skills/verify/SKILL.md).
// ≤ 30 lines of stdout; full logs in logs/verify-<stage>.log; problem lines start with ERROR or WARN.
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../..');
const full = process.argv.includes('--full');
mkdirSync(join(ROOT, 'logs'), { recursive: true });

interface Stage { name: string; cmd: string; args: string[]; timeoutS: number; fast: boolean; env?: Record<string, string> }
const STAGES: Stage[] = [
  { name: 'ensure', cmd: 'npx', args: ['tsx', 'tools/world/ensure.ts'], timeoutS: 300, fast: true },
  { name: 'typecheck', cmd: 'npx', args: ['tsc', '--noEmit', '-p', 'tsconfig.json'], timeoutS: 300, fast: true },
  { name: 'lint', cmd: 'npx', args: ['eslint', '--max-warnings=0', 'src', 'tools', 'tests'], timeoutS: 300, fast: true },
  { name: 'unit', cmd: 'npx', args: ['vitest', 'run', 'tests/unit'], timeoutS: 300, fast: true },
  { name: 'sim', cmd: 'npx', args: ['vitest', 'run', 'tests/sim'], timeoutS: 900, fast: true, env: { VERIFY_FAST: full ? '0' : '1' } },
  { name: 'build', cmd: 'npx', args: ['vite', 'build', '--logLevel', 'error'], timeoutS: 600, fast: false },
  { name: 'e2e', cmd: 'npx', args: ['tsx', 'tools/e2e/run-e2e.ts'], timeoutS: 2400, fast: false },
  { name: 'bench', cmd: 'npx', args: ['tsx', 'tools/bench/bench-ci.ts'], timeoutS: 1200, fast: false },
];

function run(s: Stage): Promise<{ ok: boolean; secs: number; problems: string[]; summary: string }> {
  return new Promise((res) => {
    const t0 = Date.now();
    const log = createWriteStream(join(ROOT, `logs/verify-${s.name}.log`));
    const p = spawn(s.cmd, s.args, { cwd: ROOT, env: { ...process.env, FORCE_COLOR: '0', ...(s.env ?? {}) } });
    const problems: string[] = [];
    let last = '';
    const onData = (d: Buffer) => {
      const txt = d.toString();
      log.write(txt);
      for (const line of txt.split('\n')) {
        const l = line.trim();
        if (!l) continue;
        last = l;
        if (/^(ERROR|WARN)\b/.test(l) || / error TS\d+/.test(l) || /✗|FAIL\b|×/.test(l) || /^\s*\d+:\d+\s+error/.test(line)) problems.push(l.slice(0, 160));
      }
    };
    p.stdout.on('data', onData); p.stderr.on('data', onData);
    const timer = setTimeout(() => { problems.push(`ERROR [${s.name}] timeout after ${s.timeoutS}s`); p.kill('SIGKILL'); }, s.timeoutS * 1000);
    p.on('close', (code) => {
      clearTimeout(timer); log.end();
      res({ ok: code === 0 && !problems.some((x) => x.startsWith('ERROR [') && x.includes('timeout')), secs: (Date.now() - t0) / 1000, problems, summary: last.slice(0, 90) });
    });
  });
}

async function main(): Promise<void> {
  const lines: string[] = [];
  let errors = 0;
  for (const s of STAGES) {
    if (!full && !s.fast) continue;
    const r = await run(s);
    lines.push(`[${s.name}] ${r.ok ? 'PASS' : 'FAIL'} ${r.summary} (${r.secs.toFixed(0)}s)`);
    if (!r.ok) {
      errors++;
      const shown = r.problems.slice(0, 4);
      for (const pr of shown) lines.push(pr.startsWith('ERROR') || pr.startsWith('WARN') ? pr : `ERROR [${s.name}] ${pr}`);
      if (!shown.length) lines.push(`ERROR [${s.name}] exited non-zero — see logs/verify-${s.name}.log`);
      if (s.name === 'typecheck' || s.name === 'ensure') break; // later stages meaningless
    }
  }
  lines.push(errors ? `VERIFY FAILED (${errors} errors)` : 'VERIFY OK');
  console.log(lines.slice(-30).join('\n'));
  process.exit(errors ? 1 : 0);
}

main();
