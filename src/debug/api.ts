import { MissionBot } from './bot';
import { neutralInput } from '../sim/input';
// window.__game — stable debug API (docs/DEBUG_API.md). Tests, bots and evaluators depend on it.
import type { Game } from '../Game';
import type { InputFrame } from '../sim/input';
import type { VehicleKind } from '../sim/vehicles/tuning';
import type { WeatherKind } from '../sim/clock/Clock';
import { BOOKMARKS } from '../render/bookmarks';
import * as THREE from 'three/webgpu';
import { runBench } from './bench';
import { serializeSim, stateHash, type SaveData } from '../sim/save/Save';

export function installDebugApi(game: Game, version: string): Record<string, unknown> {
  let activeBot: MissionBot | null = null;
  const api = {
    version,
    get ready() { return game.ready; },
    get seed() { return game.opts.seed; },
    setTime: (h: number) => game.sim.clock.setTime(h),
    getTime: () => game.sim.clock.state.hours,
    setTimeScale: (s: number) => { game.sim.clock.state.timeScale = s; },
    setWeather: (k: WeatherKind, i?: number) => { game.sim.clock.setWeather(k, i ?? 1); game.sim.clock.weatherLocked = true; },
    pause: (p: boolean) => { game.paused = p; },
    step: (n: number) => game.stepTicks(Math.max(0, Math.floor(n))),
    teleport: (x0: number, z0: number, opts?: { heading?: number }) => {
      // never into a building (a point picked from a place + offset can land inside walls after a world rebuild)
      const [x, z] = game.sim.clearSpot(x0, z0);
      const from = game.sim.player.pos, far = Math.hypot(x - from.x, z - from.z) > 150;
      game.sim.player.teleport(x, 1, z, opts?.heading);
      if (game.gfx) { game.gfx.rig.mode = 'follow'; game.gfx.rig.snapBehind(opts?.heading ?? game.sim.player.heading); }
      // a long jump brings the street life along (traffic and pedestrians around the new spot), like a bookmark does
      if (far) { game.sim.traffic.prewarm(); game.sim.peds.prewarm(); }
    },
    teleportTo: (id: string) => {
      const p = game.world.manifest.places.find((q) => q.id === id); if (!p) return false;
      api.teleport(p.x, p.z, { heading: p.heading }); return true;
    },
    places: () => game.world.manifest.places.map((p) => ({ id: p.id, x: p.x, z: p.z, label: p.labelZh })),
    spawn: (kind: VehicleKind | 'ped', x?: number, z?: number, opts?: { heading?: number }) => {
      const pp = game.sim.player.pos;
      const h = opts?.heading ?? game.sim.player.heading;
      const px = x ?? pp.x + Math.sin(h) * 3, pz = z ?? pp.z + Math.cos(h) * 3;
      if (kind === 'ped') return -1;
      return game.sim.spawnVehicle(kind, px, pz, h).id;
    },
    enterVehicle: (id?: number) => {
      const p = game.sim.player;
      const pos = p.pos;
      const v = id !== undefined ? game.sim.vehicles.get(id) : game.sim.nearestVehicle(pos.x, pos.z, 12);
      if (!v) return false;
      if (p.mode === 'vehicle') p.dismount();
      p.mount(v); game.sim.emit({ type: 'vehicleEnter', vehicleId: v.id });
      if (game.gfx) { game.gfx.rig.mode = 'follow'; game.gfx.rig.snapBehind(v.heading()); }
      return true;
    },
    exitVehicle: () => { if (game.sim.player.mode === 'vehicle') game.sim.player.dismount(); },
    switchCharacter: (who?: 'kai' | 'yun') => game.sim.switchCharacter(who),
    input: {
      set: (f: Partial<InputFrame>) => game.input.setScripted({ ...(game.input.scripted ?? {}), ...f }),
      clear: () => game.input.setScripted(null),
      hold: (f: Partial<InputFrame>, ticks: number) => game.input.setScripted(f, ticks),
      press: (key: string) => {
        const map: Record<string, keyof InputFrame> = { interact: 'interact', horn: 'horn', switchChar: 'switchChar', action: 'action', jump: 'jump' };
        const k = map[key];
        if (k) { game.input.setScripted({ ...(game.input.scripted ?? {}), [k]: true }); game.stepTicks(1); const s = { ...(game.input.scripted ?? {}) } as Record<string, unknown>; delete s[k]; game.input.setScripted(Object.keys(s).length ? s as Partial<InputFrame> : null); }
        else (window as unknown as { __ui?: { press?: (k: string) => void } }).__ui?.press?.(key);
      },
    },
    camera: {
      bookmarks: () => BOOKMARKS.map((b) => b.name),
      bookmark: (name: string) => game.applyBookmark(name),
      mode: (m: 'follow' | 'free' | 'fixed') => {
        if (!game.gfx) return;
        const rig = game.gfx.rig;
        if (m === 'free') { rig.free.pos.copy(rig.camera.position); rig.free.yaw = Math.atan2(-rig.camera.matrixWorld.elements[8], -rig.camera.matrixWorld.elements[10]); }
        rig.mode = m;
      },
      set: (pos: [number, number, number], target: [number, number, number], fov?: number) => game.gfx?.rig.setFixed(new THREE.Vector3(...pos), new THREE.Vector3(...target), fov ?? 60),
      get: () => { const c = game.gfx?.rig.camera; return c ? { pos: c.position.toArray(), fov: c.fov } : null; },
    },
    telemetry: () => {
      const s = game.sim, p = s.player, pos = p.pos;
      const v = p.mode === 'vehicle' ? p.vehicle : null;
      const perf = performance as unknown as { memory?: { usedJSHeapSize: number } };
      return {
        tick: s.tick, fps: Math.round(game.fps * 10) / 10, frameMs: game.gfx ? Math.round(game.gfx.info.frameMs * 100) / 100 : 0, simMs: Math.round(s.simMs * 100) / 100,
        drawCalls: game.gfx?.info.drawCalls ?? 0, triangles: game.gfx?.info.triangles ?? 0, heapMB: perf.memory ? Math.round(perf.memory.usedJSHeapSize / 1e6) : null,
        errors: game.errors.length, chunksLoaded: game.gfx?.world.stats.chunksDetail ?? 0, renderer: game.gfx ? game.gfx.backend : 'none',
        time: Math.round(s.clock.state.hours * 100) / 100, weather: s.clock.weather.kind,
        player: { x: round(pos.x), y: round(pos.y), z: round(pos.z), heading: round(v ? v.heading() : p.heading), speedKmh: round(Math.abs(v ? v.speed : p.speed) * 3.6), mode: p.mode, vehicle: v ? v.def.kind : null, grounded: v ? v.grounded : p.grounded, lean: v ? round(v.lean) : 0, character: p.active },
        wanted: { heat: Math.round(s.wanted.heat * 10) / 10, level: s.wanted.level },
        counts: { vehicles: s.vehicles.size + s.traffic.agents.length, peds: s.peds.peds.length, police: s.wanted.police.length },
      };
    },
    errors: () => game.errors.slice(),
    /** Audio state after the first user gesture: context state, live voices and ambience layer levels. */
    audio: () => { const a = game.audio; if (!a) return null; return { started: a.gestureStarted, ...(a.engine.debugInfo?.() ?? {}) }; },
    bot: {
      /** Let the playtest bot play a main mission (walks to the marker, rides with the GPS autopilot). */
      mission: (id: string) => {
        const bot = new MissionBot(game.sim);
        activeBot = bot;
        game.inputOverride = () => (game.sim.missions.active ? bot.input() : game.sim.missions.completed.has(id) ? neutralInput() : bot.toStart(id));
        return true;
      },
      stop: () => { game.inputOverride = null; activeBot = null; },
      /** What the bot is doing: the autopilot's current speed limiter ('signal', 'traffic:car', 'ped:walk', 'corner', …)
       *  and the mission objective key — lets automation tell waiting at a light or the counter from being stuck. */
      state: () => ({ active: !!activeBot && !!game.inputOverride, limit: activeBot?.ap.limit ?? '', objective: game.sim.missions.objective()?.key ?? '' }),
    },
    missions: {
      list: () => game.sim.missions.defs.map((d) => ({ id: d.id, done: game.sim.missions.completed.has(d.id), available: game.sim.missions.available().some((a) => a.id === d.id) })),
      start: (id: string) => game.sim.missions.start(id),
      state: () => game.sim.missions.objective(),
      retry: () => game.sim.missions.retry(),
      abandon: () => game.sim.missions.abandon(),
      complete: (id: string) => { game.sim.missions.completed.add(id); },
    },
    wanted: {
      get: () => ({ heat: game.sim.wanted.heat, level: game.sim.wanted.level, lastSeen: game.sim.wanted.lastSeen, searching: game.sim.wanted.searching }),
      set: (lv: 0 | 1 | 2 | 3) => game.sim.wanted.setLevel(lv),
      clear: () => game.sim.wanted.clear(),
    },
    /** Current persistent state; also written to the save slot (localStorage 'taipeirush.save.v1'). */
    save: (): SaveData => { const d = serializeSim(game.sim); game.saveSlot.write(d); return d; },
    /** Load the given save (any supported version) or the slot into the running game. */
    load: (data?: SaveData | string): boolean => game.loadGame(data),
    hasSave: (): boolean => game.hasSave(),
    /** stateHash of the current persistent state (determinism checks). */
    saveHash: (): string => stateHash(serializeSim(game.sim)),
    benchReport: null as Record<string, unknown> | null,
    benchRun: async (framesPerPoint = 45) => { const r = await runBench(game, framesPerPoint); api.benchReport = r; return r; },
    get sim() { return game.sim; },
    get gfx() { return game.gfx; },
  };
  (window as unknown as { __game: unknown }).__game = api;
  return api as unknown as Record<string, unknown>;
}

function round(v: number): number { return Math.round(v * 100) / 100; }
