---
name: verify
description: Run and interpret the TAIPEI RUSH verification ladder (static, sim, bot playtest, visual bookmarks, perf). Use before flipping any feature to passing and before every milestone gate.
---

# Verification ladder

The verifier is the steering wheel: only flip a feature in `features.json` to `passing` with evidence from THIS session.

## Commands

| Command | What | Typical time |
|---|---|---|
| `npm run verify:fast` | typecheck + lint + unit + sampled sim tests | ~1–2 min |
| `npm run verify` | full ladder: static → sim → build → e2e bots → shots → bench:ci | ~10–20 min |
| `npm run test:sim` | all Node sim tests (fixed seed, no GPU) | ~1–3 min |
| `npm run e2e` | Playwright bots on the production build (`?renderer=webgl`) | ~3–8 min |
| `npm run shots` | camera-bookmark screenshots → `reports/shots/` | ~2–5 min |
| `npm run bench:ci` | scripted flyover of worst views; asserts draw calls / triangles / heap / CPU frame time | ~2–4 min |

## Output contract

- At most 30 lines on stdout. Full logs go to `logs/verify-<stage>.log`.
- Problem lines start with `ERROR` or `WARN`. Final line: `VERIFY OK` or `VERIFY FAILED (<n> errors)`.
- Each stage prints one summary line: `[stage] PASS|FAIL <short detail> (<seconds>s)`.

## Ladder

1. **Static**: `tsc --noEmit`, ESLint (`--max-warnings=0`), unit tests (`tests/unit`).
2. **Sim (Node, fixed seed, no GPU)** `tests/sim`: vehicle envelopes (0–50 km/h, braking distance, turning radius, scooter lean response), 150 km/h wall impact without tunneling, signal cycles, scooter swarm release on green, pedestrian path success ≥98%, wanted heat only from witnessed crimes and decays while hidden, save/load round-trip exact.
3. **Bot playtests** (`tests/e2e/*.e2e.ts` via `tools/e2e/run-e2e.ts`, production build + `vite preview`): spawn, walk, mount scooter, ride a route, complete a mission; zero console errors, never below ground, never stuck > 5 s, completion time in range.
4. **Visual bookmarks** (`npm run shots`): fixed cameras, e.g. `ximending_rain_2100`, `longfu_1900`, `arcade_rush_0800`. Look at them yourself; they feed the art director and regression diffs.
5. **Perf** (`npm run bench:ci`): flyover of worst views, asserts budgets from docs/ARCHITECTURE.md §7. Software rendering: never trust fps here.
6. **Fresh-eyes review**: `art-director` and `playtester` subagents at milestone gates and after major visual/feel changes. They never read code.

## Reading failures

- `ERROR [sim] scooter.0-50 6.1s > 4.5s` → tuning regression; check `src/sim/vehicles/tuning.ts` history.
- `ERROR [e2e] console error: ...` → open `logs/verify-e2e.log`, the bot script name precedes the error.
- `WARN [shots] diff 12.3% ximending_rain_2100` → visual change; inspect `reports/shots/` before accepting.
- Black screenshots → you forgot `?renderer=webgl` (ADR-009) or the page threw before first frame.

Never weaken a test or acceptance criterion to get green; never special-case test inputs. Fix the game or mark the feature `blocked` with a reason.
