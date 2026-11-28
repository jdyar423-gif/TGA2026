// UIActions wired to the Game. Save/load and systems that do not exist yet (delivery, activities) are optional hooks
// on the Game object (GameUIHooks) so their owners can plug in without touching the UI (save/load: Game.ts).
import type { Game } from '../Game';
import type { MapData, SaveSummaryView, UIActions } from './types';
import { DEFAULT_BINDINGS, type Action } from '../input/Input';
import type { Quality } from '../render/Renderer';

export interface GameUIHooks {
  newGame?(): void;
  saveGame?(): boolean | void;
  loadGame?(): boolean | void;
  hasSave?(): boolean;
  saveSummary?(): SaveSummaryView | null;
  acceptDelivery?(id: number): void;
  startActivity?(kind: 'race' | 'claw' | 'delivery'): void;
  clawInput?(cmd: 'left' | 'right' | 'up' | 'down' | 'drop'): void;
}

/** Named places drawn as labels on the maps (in-game names via i18n keys). */
const LANDMARKS = ['octagon', 'longfu', 'redbrick', 'nightmarket', 'ximending'];
const STATIONS = ['mrt_ximen', 'mrt_longshan'];

export function buildMapData(game: Game): MapData {
  const w = game.world;
  const streets = w.roads.segments.map((s) => ({ pts: s.pts, width: s.width, name: s.name, nameEn: s.nameEn, cls: s.cls }));
  const buildings: [number, number][][] = [];
  for (const c of w.chunks.values()) for (const b of c.buildings) buildings.push(b.poly);
  const areas = w.zones.filter((z) => z.kind === 'park' || z.kind === 'pedestrian').map((z) => ({ kind: z.kind, poly: z.poly }));
  const labels: NonNullable<MapData['labels']> = [];
  for (const p of w.manifest.places) {
    if (LANDMARKS.includes(p.id)) labels.push({ key: `place.${p.id}`, x: p.x, z: p.z, kind: 'landmark' });
    else if (STATIONS.includes(p.id)) labels.push({ key: `place.${p.id}`, x: p.x, z: p.z, kind: 'station' });
  }
  return { streets, bounds: w.manifest.bounds, buildings, areas, labels };
}

export function createUIActions(game: Game): UIActions {
  const hooks = game as Game & GameUIHooks;
  let quality: Quality = game.opts.quality;
  let map: MapData | null = null;
  return {
    newGame: () => { hooks.newGame?.(); },
    continueGame: () => { hooks.loadGame?.(); },
    hasSave: () => hooks.hasSave?.() ?? false,
    save: () => hooks.saveGame?.() === true,
    pause: (p) => { game.paused = p; game.audio?.engine.setPaused?.(p); },
    applySettings: (s) => {
      if (game.gfx) {
        if (s.quality !== quality) { quality = s.quality; game.gfx.setQuality(s.quality); }
        game.gfx.rig.comfort = { fovBase: s.fov, shake: s.cameraShake, speedFov: s.speedFov };
      }
      game.input.invertY = s.invertY;
      game.input.sensitivity = s.sensitivity;
      for (const [a, codes] of Object.entries(s.bindings)) {
        if (a in game.input.bindings && Array.isArray(codes) && codes.length) game.input.bindings[a as Action] = [...codes];
      }
      game.audio?.engine.setVolumes(s.volumes);
      // motionBlur / autoCenter: kept on the game for the render systems that will honour them
      game.settings = s;
    },
    rebind: (action, code) => {
      if (!(action in game.input.bindings)) return { swappedWith: null };
      return { swappedWith: game.input.rebind(action as Action, code).swappedWith };
    },
    setRadio: (station) => { game.audio?.setRadio(station); },
    setWaypoint: (x, z) => {
      const b = game.world.manifest.bounds;
      game.waypoint = [Math.min(b.maxX, Math.max(b.minX, x)), Math.min(b.maxZ, Math.max(b.minZ, z))];
    },
    clearWaypoint: () => { game.waypoint = null; },
    acceptDelivery: (id) => { hooks.acceptDelivery?.(id); },
    startActivity: (kind) => { hooks.startActivity?.(kind); },
    clawInput: (cmd) => { hooks.clawInput?.(cmd); },
    quitToTitle: () => { game.paused = true; },
    mapData: () => (map ??= buildMapData(game)),
    bindings: () => Object.fromEntries(Object.entries(game.input.bindings).map(([a, c]) => [a, [...c]])),
    resetBindings: () => { game.input.bindings = structuredClone(DEFAULT_BINDINGS); },
    saveSummary: () => hooks.saveSummary?.() ?? null,
  };
}
