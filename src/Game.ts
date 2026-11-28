// Game: wires world loading, sim (fixed 60 Hz), renderer (interpolated), input, debug API and UI.
import { loadWorld } from './sim/world/load';
import type { WorldData } from './sim/world/types';
import { Sim } from './sim/Sim';
import type { WeatherKind } from './sim/clock/Clock';
import { GameRenderer, type Quality } from './render/Renderer';
import { InputManager } from './input/Input';
import { BOOKMARKS, resolveBookmark, resolveArcade, type BookmarkDef } from './render/bookmarks';
import { AGENT_SPECS, type AgentKind } from './sim/traffic/Traffic';
import { DT } from './core/math';
import * as THREE from 'three/webgpu';
import { AudioBridge } from './AudioBridge';
import { RACE_TRACKS } from './sim/activities/Race';
import type { InputFrame } from './sim/input';
import type { SaveSummaryView, Settings } from './ui/types';
import { Autosaver, SaveSlot, SAVE_EPOCH, browserStorage, loadSim, migrate, serializeSim, summarizeSave, type SaveData } from './sim/save/Save';
import { distPointPolyline } from './core/geom';

export interface GameOptions {
  seed: number; renderer: 'auto' | 'webgl'; quality: Quality; time: number; weather: WeatherKind; norender: boolean; bookmark: string | null;
  character: 'kai' | 'yun'; lang: string;
}

export class Game {
  sim!: Sim;
  gfx!: GameRenderer;
  input!: InputManager;
  world!: WorldData;
  paused = false;
  ready = false;
  fps = 0;
  private acc = 0;
  private last = 0;
  private frameTimes: number[] = [];
  errors: string[] = [];
  timeScaleOverride: number | null = null;
  audio: AudioBridge | null = null;
  onFrame: ((g: Game, dt: number) => void)[] = [];
  onTick: ((g: Game) => void)[] = [];
  /** Player-set GPS waypoint (phone map), world x,z. */
  waypoint: [number, number] | null = null;
  /** Last settings applied by the UI (render/audio systems may read comfort options such as motionBlur). */
  settings: Settings | null = null;
  /** The save slot (localStorage; nothing is stored where storage is unavailable) and the autosave writing to it. */
  readonly saveSlot = new SaveSlot(browserStorage());
  readonly autosave = new Autosaver(this.saveSlot);
  /** New-game snapshot taken right after the sim is created: New Game loads it, and loads take the state of systems
   *  an older save does not know from it. */
  private fresh: SaveData | null = null;

  /** Progress messages are i18n keys (+ vars); main.ts translates them for the loading screen. */
  constructor(readonly opts: GameOptions, private canvas: HTMLCanvasElement, private onProgress: (key: string, frac: number, vars?: Record<string, string | number>) => void) {}

  /** Activity hooks used by the UI (src/ui/actions.ts GameUIHooks). */
  startActivity(kind: 'race' | 'claw' | 'delivery'): void {
    if (kind === 'delivery') this.sim.delivery.start();
    else if (kind === 'claw') this.sim.claw.start();
    else if (kind === 'race') { const p = this.sim.player.pos; let best: string | null = null, bd = 30; for (const t of RACE_TRACKS) { const [x, z] = this.sim.race.startPos(t); const d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; best = t.id; } } if (best) this.sim.race.start(best); }
  }
  clawInput(cmd: 'left' | 'right' | 'up' | 'down' | 'drop'): void { this.sim.claw.input(cmd); }

  // ------------------------------------------------------------------ save/load hooks (src/ui/actions.ts GameUIHooks, debug API)
  newGame(): void {
    if (!this.fresh) return;
    loadSim(this.sim, this.fresh);
    this.afterLoad();
  }

  saveGame(): boolean {
    if (!this.sim) return false;
    try { return this.saveSlot.write(serializeSim(this.sim)); } catch (e) { this.errors.push(`save failed: ${String(e)}`); return false; }
  }

  /** Load the slot (title screen: 繼續), or the given save, into the running game. False when nothing loadable. */
  loadGame(data?: unknown): boolean {
    if (!this.sim) return false;
    let save: SaveData;
    try { save = migrate(data ?? this.saveSlot.read()); } catch { return false; } // nothing touched yet
    try { loadSim(this.sim, save, { defaults: this.fresh }); }
    catch (e) {
      // a system refused its data half-way: never leave a mixed state behind, start over instead
      this.errors.push(`load failed: ${String(e)}`);
      try { if (this.fresh) loadSim(this.sim, this.fresh); } catch (e2) { this.errors.push(`new game failed: ${String(e2)}`); }
      this.afterLoad();
      return false;
    }
    this.afterLoad();
    return true;
  }

  hasSave(): boolean { return this.saveSlot.has(); }

  /** The title screen's save slip. */
  saveSummary(): SaveSummaryView | null {
    const d = this.saveSlot.read();
    if (!d || !this.world) return null;
    const s = summarizeSave(d);
    const st = this.streetAt(s.x, s.z);
    return { character: s.character, streetZh: st.zh, streetEn: st.en, day: s.day, hours: s.hours, weather: s.weather, money: s.money, debt: s.debt, playedS: s.playedS, progress: s.progress };
  }

  /** Street name at a point: segment of the nearest named lane, unless a named segment (pedestrian streets have no
   *  lanes) is closer — the same rule as the HUD's street label. */
  private streetAt(x: number, z: number): { zh: string; en: string } {
    const segs = this.world.roads.segments;
    const hit = this.sim.query.nearestLane(x, z, 40, (l) => !!segs[l.seg]?.name);
    let seg = hit ? segs[hit.lane.seg] : null, best = hit ? hit.d : 40;
    for (const sg of segs) {
      if (!sg.name) continue;
      const d = distPointPolyline(x, z, sg.pts).d + 2;
      if (d < best) { best = d; seg = sg; }
    }
    return { zh: seg?.name ?? '', en: seg?.nameEn ?? '' };
  }

  /** The sim state was replaced: no catch-up ticks, no stale waypoint, camera behind the (re)mounted player. */
  private afterLoad(): void {
    this.acc = 0;
    this.waypoint = null;
    if (this.gfx) {
      const p = this.sim.player;
      this.gfx.rig.mode = 'follow';
      this.gfx.rig.snapBehind(p.mode === 'vehicle' && p.vehicle ? p.vehicle.heading() : p.heading);
    }
  }

  // Activity hooks (GameUIHooks): BURP app "accept", and side-activity entry points.
  acceptDelivery(id: number): void { this.sim.delivery.accept(id); }

  async start(): Promise<void> {
    this.onProgress('loading.world', 0.05);
    this.world = await loadWorld(async (p) => { const r = await fetch(`./${p}`); if (!r.ok) throw new Error(`fetch ${p} ${r.status}`); return r.text(); },
      (d, t) => this.onProgress('loading.chunks', 0.05 + 0.55 * (d / t), { done: d, total: t }));
    this.onProgress('loading.physics', 0.62);
    this.sim = await Sim.create({ seed: this.opts.seed, world: this.world, startTime: this.opts.time, weather: this.opts.weather, character: this.opts.character });
    this.fresh = serializeSim(this.sim, { savedAt: SAVE_EPOCH });
    this.input = new InputManager(this.canvas);
    if (!this.opts.norender) {
      this.onProgress('loading.signs', 0.75);
      this.gfx = new GameRenderer(this.canvas, this.opts.quality, this.opts.renderer === 'webgl');
      await this.gfx.init(this.sim);
    }
    if (!this.opts.norender) this.audio = new AudioBridge(this);
    if (this.opts.bookmark) this.applyBookmark(this.opts.bookmark);
    else { this.sim.peds.prewarm(); this.sim.traffic.prewarm(); if (this.gfx) this.gfx.rig.snapBehind(this.sim.player.heading); }
    this.onProgress('loading.go', 1);
    this.last = performance.now();
    this.ready = true;
    const loop = () => { this.frame(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  /** Advance sim n ticks synchronously (debug/bots). */
  stepTicks(n: number): void {
    const ray = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, m: number) => this.sim.phys.rayStatic(ox, oy, oz, dx, dy, dz, m);
    for (let i = 0; i < n; i++) {
      this.tickOnce();
      // the camera lives through the stepped ticks too (smoothing, speed FOV, recentring); the final frame adds the last 1/60 s
      if (this.gfx && i < n - 1) this.gfx.advanceCamera(this.sim, DT, ray);
    }
    this.renderNow(1);
  }

  /** Debug/bot input source: when set, replaces device input for every sim tick (src/debug/bot.ts). */
  inputOverride: (() => InputFrame) | null = null;

  private tickOnce(): void {
    const lookYaw = this.gfx ? this.gfx.rig.yaw : this.sim.player.heading;
    const inp = this.inputOverride ? this.inputOverride() : this.input.sample(DT, lookYaw);
    this.sim.step(inp);
    // before the tick's events are consumed: a mission / delivery completion writes the slot (+ 'toast.autosaved')
    if (!this.autosave.afterStep(this.sim) && this.autosave.lastError) { this.errors.push(`autosave failed: ${this.autosave.lastError}`); this.autosave.lastError = null; }
    for (const f of this.onTick) f(this);
    this.audio?.onEvents();
    for (const e of this.sim.events) {
      if (e.type === 'crash' && this.gfx && this.sim.player.vehicle?.id === e.vehicleId) this.gfx.rig.addShake(e.force);
      if (e.type === 'cutscene') {
        const pp = this.sim.player.pos;
        this.cutscene = { endTick: this.sim.tick + Math.round(e.duration * 60), x: pp.x, z: pp.z };
        this.gfx?.rig.setFixed(new THREE.Vector3(...e.pos), new THREE.Vector3(...e.target), e.fov);
      }
    }
    // the story shot ends on time, when the run ends, or as soon as the player walks / rides off
    const cs = this.cutscene;
    if (cs) {
      const pp = this.sim.player.pos;
      if (this.sim.tick >= cs.endTick || !this.sim.missions.active || Math.hypot(pp.x - cs.x, pp.z - cs.z) > 5) {
        this.cutscene = null;
        if (this.gfx && this.gfx.rig.mode === 'fixed') { this.gfx.rig.mode = 'follow'; this.gfx.rig.snapBehind(this.sim.player.heading); }
      }
    }
  }
  /** an active story shot (fixed camera; the HUD hides button prompts meanwhile) */
  cutscene: { endTick: number; x: number; z: number } | null = null;

  renderNow(alpha: number): void {
    if (!this.gfx) return;
    this.gfx.frame(this.sim, alpha, 1 / 60, (ox, oy, oz, dx, dy, dz, m) => this.sim.phys.rayStatic(ox, oy, oz, dx, dy, dz, m));
  }

  private frame(): void {
    const now = performance.now();
    let dt = (now - this.last) / 1000;
    this.last = now;
    this.frameTimes.push(dt);
    if (this.frameTimes.length > 60) this.frameTimes.shift();
    this.fps = this.frameTimes.length / Math.max(1e-6, this.frameTimes.reduce((a, b) => a + b, 0));
    dt = Math.min(dt, 0.25);
    if (this.gfx) { const l = this.input.takeLook(); this.gfx.rig.look(-l.dx, -l.dy); }
    if (!this.paused) {
      this.acc += dt;
      let steps = 0;
      while (this.acc >= DT && steps < 5) { this.tickOnce(); this.acc -= DT; steps++; }
      if (steps === 5) this.acc = 0;
    }
    for (const f of this.onFrame) f(this, dt);
    this.audio?.update(dt);
    if (this.gfx) this.gfx.frame(this.sim, this.paused ? 1 : this.acc / DT, dt, (ox, oy, oz, dx, dy, dz, m) => this.sim.phys.rayStatic(ox, oy, oz, dx, dy, dz, m));
  }

  applyBookmark(name: string): boolean {
    const b = BOOKMARKS.find((x) => x.name === name);
    if (!b) return false;
    this.sim.clock.setTime(b.hours);
    if (this.gfx) this.gfx.world.instantUntil = performance.now() + 20000;   // screenshots: LOD swaps settle at once
    this.sim.clock.setWeather(b.weather);
    // a bookmark shows its weather as named: clear / cloudy means dry roads (no leftover wetness from the start weather,
    // which made the HUD say 「路面濕滑」 over dry asphalt — art M1)
    if (b.weather === 'clear' || b.weather === 'cloudy') this.sim.clock.weather.wetness = 0;
    this.sim.clock.weatherLocked = true;
    if (b.spawnScooter) {
      const pl = this.world.manifest.places.find((p) => p.id === b.place)!;
      if (this.sim.player.mode === 'vehicle') this.sim.player.dismount();
      this.sim.player.teleport(pl.x, 1, pl.z, pl.heading);
      const v = this.sim.spawnVehicle('scooter', pl.x, pl.z, pl.heading);
      this.sim.player.mount(v);
      if (this.gfx) { this.gfx.rig.mode = 'follow'; this.gfx.rig.snapBehind(pl.heading); }
      // populate the street around the new spot for this hour (same as the fixed-camera bookmarks)
      this.sim.peds.peds.length = 0;
      this.sim.peds.prewarm();
      this.sim.traffic.prewarm();
      return true;
    }
    const r = b.scene && b.scene !== 'peds' ? this.sceneCamera(b) : b.arcade ? resolveArcade(b, this.world.manifest.places, (x, z, rr) => this.sim.query.buildingsNear(x, z, rr)) : resolveBookmark(b, this.world.manifest.places);
    if (!r) return false;
    const pl = this.world.manifest.places.find((p) => p.id === b.place)!;
    // put the player a few metres in front of the camera, walking into the shot (visible, never inside the lens)
    if (this.sim.player.mode === 'vehicle') this.sim.player.dismount();
    { void pl;
      const fx = r.target[0] - r.pos[0], fz = r.target[2] - r.pos[2], fl = Math.hypot(fx, fz) || 1;
      const ux = fx / fl, uz = fz / fl;
      // staged road scenes keep the player out of the picture (behind the camera)
      const ahead = b.scene && b.scene !== 'facade' ? -3 : 5.5;
      let px = r.pos[0] + ux * ahead, pz = r.pos[2] + uz * ahead;
      if (this.sim.query.buildingAt(px, pz)) { px = r.pos[0] + ux * 3.5; pz = r.pos[2] + uz * 3.5; }
      this.sim.player.teleport(px, 1, pz, Math.atan2(ux, uz));
    }
    if (this.gfx) this.gfx.rig.setFixed(new THREE.Vector3(...r.pos), new THREE.Vector3(...r.target), b.fov);
    this.sim.peds.peds.length = 0;
    this.sim.peds.prewarm();
    this.sim.traffic.prewarm();
    if (b.scene && this.staged) this.stageScene(this.staged);
    if (b.scene === 'peds') this.stagePeds(r);
    return true;
  }

  /** Lane chosen by sceneCamera() for the staged vehicles (art-review bookmarks). */
  private staged: { lane: number; kinds: AgentKind[]; at: number[] } | null = null;

  /** Art-review scenes framed from the world data (they survive world rebuilds; no hand-tuned offsets):
   *  police / lineup — vehicles parked on a straight stretch of the nearest main road, seen front-three-quarter from over
   *  the opposite lanes; junction — the nearest scooter stop box from behind, as a rider rolls up to it;
   *  facade — the nearest building (of a style) seen across the street at its longest arcade / street front. */
  private sceneCamera(b: BookmarkDef): { pos: [number, number, number]; target: [number, number, number] } | null {
    const pl = this.world.manifest.places.find((p) => p.id === b.place);
    if (!pl) return null;
    this.staged = null;
    const net = this.world.roads;
    // keep a camera out of walls: pull it back toward its target if a building is in the way
    const clear = (tx: number, ty: number, tz: number, px: number, py: number, pz: number): [number, number, number] => {
      const dx = px - tx, dy = py - ty, dz = pz - tz, d = Math.hypot(dx, dy, dz) || 1;
      const hit = this.sim.phys.rayStatic(tx, ty, tz, dx / d, dy / d, dz / d, d);
      const k = hit < d ? Math.max(0.2, (hit - 0.6) / d) : 1;
      return [tx + dx * k, ty + dy * k, tz + dz * k];
    };
    if (b.scene === 'junction') {
      let best: { x: number; z: number; heading: number } | null = null, bd = Infinity;
      for (const w of net.waitBoxes) { if (w.kind !== 'scooterStop') continue; const d = Math.hypot(w.x - pl.x, w.z - pl.z); if (d < bd) { bd = d; best = w; } }
      if (!best) return null;
      const fx = Math.sin(best.heading), fz = Math.cos(best.heading);
      const target: [number, number, number] = [best.x + fx * 5, 0, best.z + fz * 5];
      return { pos: clear(target[0], 1, target[2], best.x - fx * 15, 7.5, best.z - fz * 15), target };
    }
    if (b.scene === 'store') {
      // the nearest convenience-store storefront sign (全日便利 / 好厝邊), seen across the street, three-quarter on
      let best: { x: number; z: number; rot: number } | null = null, bd = Infinity;
      for (const c of this.world.chunks.values()) for (const sg of c.signs) {
        if (sg.kind !== 'storefront') continue;
        const d = Math.hypot(sg.x - pl.x, sg.z - pl.z); if (d < bd) { bd = d; best = sg; }
      }
      if (!best) return null;
      const nx = Math.sin(best.rot), nz = Math.cos(best.rot), tx = nz, tz = -nx;
      const target: [number, number, number] = [best.x, 2.2, best.z];
      return { pos: clear(target[0] + nx, 1.7, target[2] + nz, best.x + nx * 10 + tx * 5, 1.9, best.z + nz * 10 + tz * 5), target };
    }
    if (b.scene === 'facade') {
      const cands = this.sim.query.buildingsNear(pl.x, pl.z, 80).filter((bd) => (!b.facadeStyle || bd.style === b.facadeStyle) && bd.front.length);
      let best: { x: number; z: number; tx: number; tz: number; len: number } | null = null, score = Infinity;
      for (const bd of cands) {
        for (const e of bd.arcade.length ? bd.arcade : bd.front) {
          const p = bd.poly[e], q = bd.poly[(e + 1) % bd.poly.length];
          const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
          if (len < 6) continue;
          const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
          const s = Math.hypot(mx - pl.x, mz - pl.z) - len * 0.5;
          if (s < score) { score = s; best = { x: mx, z: mz, tx: (q[0] - p[0]) / len, tz: (q[1] - p[1]) / len, len }; }
        }
      }
      if (!best) return null;
      const nx = best.tz, nz = -best.tx;                       // outward normal of the edge
      const target: [number, number, number] = [best.x + best.tx * best.len * 0.15 + nx * 0.5, 2.8, best.z + best.tz * best.len * 0.15 + nz * 0.5];
      return { pos: clear(target[0], 1.7, target[2], best.x + nx * 11 - best.tx * Math.min(9, best.len * 0.45), 2.0, best.z + nz * 11 - best.tz * Math.min(9, best.len * 0.45)), target };
    }
    const MAIN = new Set(['trunk', 'primary', 'secondary', 'tertiary']);
    const nl = this.sim.query.nearestLane(pl.x, pl.z, 120, (l) => { const sg = net.segments[l.seg]; return !sg.pedOnly && MAIN.has(sg.cls) && l.len > 70; });
    if (!nl) return null;
    // smallest nearest the camera (it stands ahead of the line looking back), so nothing hides behind the bus or the truck
    const kinds: AgentKind[] = b.scene === 'police' ? ['police', 'policeScooter', 'police'] : ['bus', 'garbageTruck', 'police', 'taxi', 'car', 'policeScooter', 'scooter'];
    const at: number[] = [];
    let s = 0;
    kinds.forEach((k, i) => { if (i) s += AGENT_SPECS[kinds[i - 1]].len / 2 + 2.2 + AGENT_SPECS[k].len / 2; at.push(s); });
    const span = s;
    const path = this.sim.traffic.paths.lane[nl.lane.id];
    const s0 = Math.max(6, Math.min(path.len - 14 - span, nl.s - span / 2));
    this.staged = { lane: nl.lane.id, kinds, at: at.map((x) => s0 + x) };
    const head = { x: 0, z: 0, h: 0 }, mid = { x: 0, z: 0, h: 0 };
    path.sample(Math.min(path.len, s0 + span + 7), head); path.sample(s0 + span * 0.42, mid);
    // above the lane ahead of the front vehicle, looking back down the line: each vehicle shows over the smaller one in front
    const lx = Math.cos(head.h), lz = -Math.sin(head.h);
    const target: [number, number, number] = [mid.x, 0.5, mid.z];
    return { pos: clear(target[0], 1.2, target[2], head.x + lx * 1.2, b.scene === 'police' ? 5.0 : 7.0, head.z + lz * 1.2), target };
  }

  /** Pose review (M1-REN-002): of the people ahead of the camera, three hold their phones up to film and two have just
   *  been bumped over (they lie there for the shot, then get up as usual); the rest walk, stand and shelter. */
  private stagePeds(r: { pos: [number, number, number]; target: [number, number, number] }): void {
    const fx = r.target[0] - r.pos[0], fz = r.target[2] - r.pos[2], fl = Math.hypot(fx, fz) || 1, ux = fx / fl, uz = fz / fl;
    const near = this.sim.peds.peds.map((p) => { const dx = p.x - r.pos[0], dz = p.z - r.pos[2]; return { p, along: dx * ux + dz * uz, lat: Math.abs(-dx * uz + dz * ux) }; })
      .filter((o) => o.along > 5 && o.along < 22 && o.lat < o.along * 0.42 && o.p.state === 'walk').sort((a, b2) => a.along - b2.along);
    near.slice(0, 3).forEach(({ p }) => { p.state = 'film'; p.timer = 90; p.heading = Math.atan2(r.pos[0] - p.x, r.pos[2] - p.z) + 0.7; p.umbrella = false; });
    near.slice(3, 5).forEach(({ p }) => { this.sim.peds.knockDown(p, p.x + ux, p.z + uz); p.timer = 90; });
  }

  private stageScene(st: { lane: number; kinds: AgentKind[]; at: number[] }): void {
    const tr = this.sim.traffic;
    // clear the stretch, then park the line-up (scripted agents hold still and are rendered like any other traffic)
    const lo = st.at[0] - 12, hi = st.at[st.at.length - 1] + 14;
    for (const a of tr.agents) if (!a.onConn && a.elem === st.lane && a.s > lo && a.s < hi) tr.despawn(a);
    st.kinds.forEach((k, i) => { const a = tr.spawnOnLane(st.lane, st.at[i], k, true); a.v = 0; a.braking = true; if (k === 'bus' && tr.busRoutes.length) a.route = 0; });
  }
}
