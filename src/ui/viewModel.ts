// Game -> UIView adapter (the UI counterpart of AudioBridge). Fills what exists today; the remaining fields keep
// their empty defaults until their systems land — see the "TODO(<feature>)" lines for where each one plugs in.
import * as THREE from 'three/webgpu';
import type { Game } from '../Game';
import type { UIView } from './types';
import { getLang } from './i18n';
import { keyLabel } from './format';
import { wetGrip } from '../sim/vehicles/tuning';
import { distPointPolyline } from '../core/geom';

interface Cache { sx: number; sz: number; zh: string; en: string; markers: UIView['markers']; plates: Map<number, string>; segGrid: Map<number, number[]> }
const CELL = 50;
const cellKey = (gx: number, gz: number): number => (gx + 1000) * 2000 + (gz + 1000);
const caches = new WeakMap<Game, Cache>();
const tmp = new THREE.Vector3();

/** Static map markers from the world's named places (stations, temple, store, police box, claw arcade). */
const PLACE_MARKERS: Record<string, UIView['markers'][number]['kind']> = {
  mrt_ximen: 'mrt', mrt_longshan: 'mrt', longfu: 'temple', store: 'store', police: 'police', claw: 'claw',
};

const PLATE_L = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // Taiwanese plates skip I and O
const PLATE_D = '012356789';                // ...and the digit 4 (sounds like 死)
/** Deterministic Taiwanese-style plate per vehicle id ("MKA-0520"). */
export function plateFor(id: number): string {
  let x = Math.imul(id + 0x9e37, 0x85ebca6b) >>> 0;
  const next = (n: number) => { x = (Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0; return x % n; };
  const l = () => PLATE_L[next(PLATE_L.length)], d = () => PLATE_D[next(PLATE_D.length)];
  return `${l()}${l()}${l()}-${d()}${d()}${d()}${d()}`;
}

function cache(game: Game): Cache {
  let c = caches.get(game);
  if (!c) {
    const markers: UIView['markers'] = [];
    for (const p of game.world.manifest.places) {
      const kind = PLACE_MARKERS[p.id];
      if (kind) markers.push({ kind, x: p.x, z: p.z, labelKey: `place.${p.id}` });
    }
    // named road segments (pedestrian streets included: they have no lanes) bucketed for the street-name fallback
    const segGrid = new Map<number, number[]>();
    game.world.roads.segments.forEach((sg, i) => {
      if (!sg.name) return;
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const [x, z] of sg.pts) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
      for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++) for (let gz = Math.floor(z0 / CELL); gz <= Math.floor(z1 / CELL); gz++) {
        const k = cellKey(gx, gz); const l = segGrid.get(k); if (l) l.push(i); else segGrid.set(k, [i]);
      }
    });
    c = { sx: Infinity, sz: Infinity, zh: '', en: '', markers, plates: new Map(), segGrid };
    caches.set(game, c);
  }
  return c;
}

export function buildUIView(game: Game): UIView {
  const sim = game.sim, p = sim.player, c = cache(game);
  const v = p.mode === 'vehicle' ? p.vehicle : null;
  const pos = p.pos;
  const ch = p.chars[p.active];
  const w = sim.clock.weather;
  // street name: segment of the nearest lane; pedestrian streets have no lanes, so a closer named segment wins
  // (re-queried after moving 3 m)
  if (Math.hypot(pos.x - c.sx, pos.z - c.sz) > 3) {
    c.sx = pos.x; c.sz = pos.z;
    const segs = game.world.roads.segments;
    const hit = sim.query.nearestLane(pos.x, pos.z, 40, (l) => !!segs[l.seg]?.name);
    let seg = hit ? segs[hit.lane.seg] : null, best = hit ? hit.d : 40;
    const gx = Math.floor(pos.x / CELL), gz = Math.floor(pos.z / CELL);
    for (let ix = gx - 1; ix <= gx + 1; ix++) for (let iz = gz - 1; iz <= gz + 1; iz++) {
      for (const i of c.segGrid.get(cellKey(ix, iz)) ?? []) {
        const d = distPointPolyline(pos.x, pos.z, segs[i].pts).d + 2;
        if (d < best) { best = d; seg = segs[i]; }
      }
    }
    c.zh = seg?.name ?? ''; c.en = seg?.nameEn ?? '';
  }
  let plate: string | null = null;
  if (v) { plate = c.plates.get(v.id) ?? plateFor(v.id); c.plates.set(v.id, plate); }
  // interaction prompt: a rideable vehicle within the sim's mount radius (Sim.step: 3.2 m), anchored above it
  let prompt: UIView['prompt'] = null;
  if (p.mode === 'foot') {
    const near = sim.nearestVehicle(pos.x, pos.z, 3.2);
    if (near) {
      prompt = { key: 'prompt.ride', keyLabel: keyLabel(game.input.bindings.interact[0]) };
      const cam = game.gfx?.rig.camera;
      if (cam) {
        const vp = near.position();
        tmp.set(vp.x, vp.y + 1.1, vp.z).project(cam);
        if (tmp.z < 1 && Math.abs(tmp.x) < 1.2 && Math.abs(tmp.y) < 1.2) prompt.screen = [(tmp.x + 1) / 2, (1 - tmp.y) / 2];
      }
    }
  }
  const station = game.audio?.radioStation ?? null;
  const info = station !== null ? game.audio?.engine.stations().find((s) => s.id === station) : undefined;
  return {
    lang: getLang(),
    paused: game.paused,
    time: { hours: sim.clock.state.hours, day: sim.clock.state.day, weather: w.kind, rain: w.rain },
    player: {
      character: p.active, money: ch.money, debt: ch.debt, mode: p.mode,
      vehicleKind: v ? v.def.kind : null, vehicleNameKey: v ? `vehicle.${v.def.kind}` : null, plate,
      speedKmh: Math.abs(v ? v.speed : p.speed) * 3.6, health: p.health, stamina: p.stamina, vehicleCondition: v ? 1 - v.damage : 1,
      x: pos.x, z: pos.z, heading: v ? v.heading() : p.heading, streetZh: c.zh, streetEn: c.en,
      wetGripPct: -Math.round((1 - wetGrip(w.wetness)) * 100),
    },
    // TODO(M1-WNT-*): wanted system -> level/heat/search area/police positions
    wanted: { level: sim.wantedLevel(), heat: 0, searching: false, searchCenter: null, searchRadius: 0, police: [], pursuit: false },
    // TODO(M1-MIS-*): mission / activity receipts
    objective: null,
    waypoint: game.waypoint,
    // TODO(M1-PHN-003): GPS polyline along the lane graph to objective.target ?? waypoint
    route: null,
    prompt,
    // TODO(M1-MIS-*): 'subtitle' SimEvents -> { speakerKey, key, vars, untilMs: performance.now() + duration * 1000 }
    subtitles: [],
    toasts: [],
    radio: { station, nameKey: info?.nameKey ?? null, freq: info?.freq ?? null },
    // TODO(M1-PHN-004/005/007): social + delivery systems
    phone: { messages: [], forum: [], offers: [], activeDelivery: null, unread: 0 },
    markers: c.markers,
    activity: { kind: null, data: {} },
  };
}
