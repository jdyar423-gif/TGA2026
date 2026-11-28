# TAIPEI RUSH 台北狂飆 — agent guide

Original GTA-genre open-world action sandbox set in a real, recognisable Taipei (Ximending + Wanhua slice),
running in desktop browsers. Judged by *playing it*: does it feel like Taipei, is moving through it fun.
Vision/art bible: `docs/VISION.md` (zh-TW). Interfaces/budgets: `docs/ARCHITECTURE.md`. Debug API: `docs/DEBUG_API.md`.
ADRs: `docs/DECISIONS.md`. Done-contract: `features.json`. Session log: `PROGRESS.md` (newest first).

## Run & verify
- Setup (idempotent): `bash scripts/init.sh` (npm ci with legacy-peer-deps, fonts, world build if missing)
- Dev: `npm run dev` → http://127.0.0.1:5173/?renderer=webgl&skipIntro=1
- Prod: `npm run build && npm run preview` → http://127.0.0.1:4173/
- World data: `npm run world:build` (offline; raw cache in `data/raw/`), refetch: `npm run world:fetch -- --refresh`
- Fonts: `npm run fonts:build` after adding any new CJK text
- Verify: `npm run verify:fast` while iterating; `npm run verify` before flipping features/closing milestones
- Other: `npm run features:summary`, `npm run shots`, `npm run bench:ci`, `npm run e2e`
- Skill: `.claude/skills/verify/SKILL.md` explains the ladder and how to read output.

## Module map
- `src/core/` math (heading convention!), seeded RNG, event bus, i18n tables (`src/core/i18n/*.json`)
- `src/sim/` pure simulation, Node-runnable, fixed 60 Hz: world, physics (Rapier), vehicles, player,
  traffic, peds, wanted, clock (time+weather), missions, social (forum/messages), save. `Sim.ts` is the root.
- `src/render/` three.js WebGPURenderer (+WebGL2 fallback), TSL materials, chunk meshes/LOD, sky, rain, post, cameras
- `src/audio/` WebAudio synthesis (engines, ambience, radio, garbage-truck tunes)
- `src/ui/` DOM HUD, phone, menus, settings, subtitles, claw-machine minigame
- `src/input/` keyboard/mouse/gamepad → InputFrame, rebinding, scripted input
- `src/debug/` `window.__game` API, telemetry, bench mode
- `tools/` world pipeline, fonts, verify, shots, bench, e2e runner, features summary
- `tests/unit`, `tests/sim` (Vitest, Node), `tests/e2e` (Playwright bots)
- `ui-mockup/` HTML/CSS HUD + phone mockups (MRT signage × convenience-store receipt)

## Autonomy rules (condensed from the original brief)
- Unattended run. Never end a turn without a tool call unless: run goal met, need human-only input
  (credentials, paid keys, legal/IP call), or next step is destructive outside this repo.
- Reversible choices: decide, write an ADR in `docs/DECISIONS.md`, move on.
- Session loop: orient (PROGRESS top, `features:summary`, `git log --oneline -15`, `verify:fast`, `date` vs budget)
  → pick highest-leverage failing feature of current milestone → small commits keeping game playable
  → verify at the needed level → flip status only with THIS session's evidence → commit, PROGRESS.md, pitfalls.
- Every ~3 h and at milestone gates: run `art-director` + `playtester` subagents (they never read code) and a
  per-module review (blockers only, adversarially verified). Fix blockers first.
- Milestone closes only when every evaluator item ≥4/5 and no open blockers. After 3 focused rounds <4:
  record a "known gap" in PROGRESS.md (max one per evaluator per milestone) and move on.
- `features.json`: after creation only `status` and `evidence` change. Wrong entry → mark `blocked` with reason
  and add a corrected entry. Status ∈ failing|passing|blocked. Evidence = test name + log line or screenshot path.
- Never weaken tests/acceptance to go green; never special-case test inputs.
- Report only what tool output in this session shows; say "unverified" otherwise.
- Keep context clean: commands print short summaries, details to `logs/`; delegate broad exploration.
- No network calls at game runtime. No secrets in repo. Sync to GitHub regularly (user request 2026-11-28):
  commit, then `git push -u origin claude/taipei-rush-m1` after each verified step, at least hourly. Never force-push;
  never push `main` without asking (origin = github.com/jdyar423-gif/tga2026).
- Code, comments, commit messages: English. `docs/` and evaluator reports: Traditional Chinese.
- Parallel work: only after interfaces are in ARCHITECTURE.md; each subagent gets feature ids, contract,
  verify command, own worktree; avoid heavy commands in parallel. Claim with `locks/<feature-id>` if multi-session.

## Content rules (IP, rating)
- Teen rating: arcade action, crime comedy, no blood, no sexual content. Peds fall and get up, never die on screen.
- Original IP only; parody brands (see VISION table); landmarks renamed; no real people/politics.
- Temples and faith shown respectfully (no crime gameplay inside temples, processions not attackable).
- Audio: synthesized or public domain only. Deps/fonts: MIT/Apache/BSD/OFL, listed in CREDITS.md + in-game credits.
- Attribution: "© OpenStreetMap contributors" (ODbL) and 臺北市建築管理工程處 (政府資料開放授權條款第1版).
- Avoid list (VISION): cyberpunk Asia collage, red-lantern Chinatown, Simplified Chinese, JP/KR street conventions,
  uniform glass towers in old town, empty sidewalks, spotless new asphalt.

## Pitfalls (add one line whenever something costs >10 min)
- Headless Chromium on Linux: WebGPU fails ("Instance dropped in popErrorScope") → screenshots black.
  Always use `?renderer=webgl` in automation (ADR-009). Look at a screenshot yourself before trusting a pipeline.
- Software rendering fps is meaningless: assert draw calls, triangles, heap, CPU frame time; real fps via `?bench=1`.
- `npm install` crashes in arborist (`edgesOut`) without `.npmrc` legacy-peer-deps=true (ADR-008).
- Overpass API is blocked here; OSM API 0.6 `map` works (ADR-010). Never hammer it: cache is in `data/raw/osm/`.
- three r183+: `PostProcessing` renamed `RenderPipeline`; import from `three/webgpu`, TSL from `three/tsl`.
- TWD97 SHP (EPSG:3826) has null geometries and MultiPolygons — skip nulls, handle both ring shapes.
- Local coords: x=east, y=up, z=SOUTH. heading h → forward (sin h, 0, cos h). Don't invent another convention.
- Playwright: use the repo's `playwright@1.63.0` (matches /opt/pw-browsers chromium-1243); never `playwright install`.
- Rapier compat must be initialised once (`await RAPIER.init()`) before any world is created, in Node and browser.
- Rapier vehicle controller forward axis setter is literally `ctrl.setIndexForwardAxis = 2` (a setter property).
- TSL: attributes/instanced attributes jitter ~1e-7 between pixels. Never feed them to sin-hashes or floor/mod
  without rounding first (per-pixel speckle). Use the sine-free hash in facade.ts and `floor(x+0.5)`.
- TSL: no fwidth/dFdx or mip-mapped texture() inside If() blocks (undefined derivatives). Use materials/aa.ts.
- TSL positionNode: build a fresh vec3 expression; assigning to swizzles of positionLocal.toVar() broke rendering.
- MSAA + MRT (bloom emissive) on the WebGL2 backend speckles emissive surfaces: antialias off + FXAA (ADR-014).
- OSM temples: only the main hall has amenity=place_of_worship; halls are building=temple. Treat both as temple.
- three r18x: on an InstancedMesh, material.positionNode runs AFTER the instance transform (positionLocal is already
  instanced). Animate from positionGeometry and add a heading-rotated delta (crowd.ts). Per-instance data: DataTexture+instanceIndex.
- Rapier 0.21: castRay/LOS only see colliders after a world.step(); Physics primes the broad phase once at build.
- Parked vehicles: handbrake only — brake input at a standstill means reverse. Never save settled physics heights.
- CJK font subset is built from world names: tools/lib/server.ts runs ensure.ts so shots/e2e never miss glyphs.
- Concave footprints can push arcade ground rings outside the building (walls across lanes): groundRing() validates.
- three r187 `renderer.info.render.calls` is a lifetime count of render() calls; per-frame draws are `info.render.drawCalls` (autoReset off, reset once per frame).
- InstancedMesh: `normalLocal` is already instance-rotated in TSL; face tests on it pick faces by street direction
  (mirrored/missing sign text). Use `normalGeometry` for "which box face is this". BoxGeometry back faces read correctly.
- Systems that run before physics contacts (missions, UI onTick, audio) must read events through EventCursor, never
  `sim.events` directly: crash / hospital / UI-triggered events land after them and are lost at the next tick.
