// Game: wires world loading, sim (fixed 60 Hz), renderer (interpolated), input, debug API and UI.
import { loadWorld } from './sim/world/load';
import type { WorldData } from './sim/world/types';
import { Sim } from './sim/Sim';
import type { WeatherKind } from './sim/clock/Clock';
import { GameRenderer, type Quality } from './render/Renderer';
import { InputManager } from './input/Input';
import { BOOKMARKS, resolveBookmark, resolveArcade } from './render/bookmarks';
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
    for (let i = 0; i < n; i++) this.tickOnce();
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
    for (const e of this.sim.events) if (e.type === 'crash' && this.gfx && this.sim.player.vehicle?.id === e.vehicleId) this.gfx.rig.addShake(e.force);
  }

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
    this.sim.clock.setWeather(b.weather);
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
    const r = b.arcade ? resolveArcade(b, this.world.manifest.places, (x, z, rr) => this.sim.query.buildingsNear(x, z, rr)) : resolveBookmark(b, this.world.manifest.places);
    if (!r) return false;
    const pl = this.world.manifest.places.find((p) => p.id === b.place)!;
    // put the player a few metres in front of the camera, walking into the shot (visible, never inside the lens)
    if (this.sim.player.mode === 'vehicle') this.sim.player.dismount();
    { void pl;
      const fx = r.target[0] - r.pos[0], fz = r.target[2] - r.pos[2], fl = Math.hypot(fx, fz) || 1;
      const ux = fx / fl, uz = fz / fl;
      let px = r.pos[0] + ux * 5.5, pz = r.pos[2] + uz * 5.5;
      if (this.sim.query.buildingAt(px, pz)) { px = r.pos[0] + ux * 3.5; pz = r.pos[2] + uz * 3.5; }
      this.sim.player.teleport(px, 1, pz, Math.atan2(ux, uz));
    }
    if (this.gfx) this.gfx.rig.setFixed(new THREE.Vector3(...r.pos), new THREE.Vector3(...r.target), b.fov);
    this.sim.peds.peds.length = 0;
    this.sim.peds.prewarm();
    this.sim.traffic.prewarm();
    return true;
  }
}
