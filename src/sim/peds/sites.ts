// Activity sites for pedestrians (pillar 1: the city runs on the clock). Derived once from world data:
// queues in front of 雞排 / 珍奶 / 早餐 counters and night-market stalls, people at convenience-store doors,
// worshippers in temple forecourts (廟埕), elders' morning exercise in parks (晨運) and MRT exits (commuter flows).
// Pure functions of WorldData; cached per world object.
import type { Building, PedNode, PropKind, RoadNetwork, SignSpec, WorldData } from '../world/types';
import type { WorldQuery } from '../world/WorldQuery';
import { ARCADE_DEPTH, groundRing } from '../world/buildingGeom';
import { centroid, distPointPolyline, pointInPolygon, signedArea, type P2 } from '../../core/geom';
import { hash2 } from '../../core/math';

export type SiteKind = 'queue' | 'worship' | 'loiter' | 'exercise' | 'mrt';
export type SiteTag = 'friedchicken' | 'bubbletea' | 'breakfast' | 'stall' | 'convenience' | 'temple' | 'park' | 'mrt';

export interface Spot { x: number; z: number; h: number }
export interface Site {
  id: number;
  kind: SiteKind;
  tag: SiteTag;
  x: number; z: number;        // focus: counter / door / temple hall / exit mouth
  spots: Spot[];               // queue slots in order (0 = at the counter), or standing positions
  anchor: number;              // ped-graph node from which every spot is reachable in a straight, clear line
  weight: number;              // popularity multiplier
  name: string;
  covered: boolean;            // under a 騎樓 roof (queues survive the rain)
  cx: number; cz: number;      // centre of the spots (what the player sees)
}

export const QUEUE_GAP = 0.72;

// ------------------------------------------------------------------ classification

export const RE_FRIED = /雞排|鹹酥雞|炸雞/;
export const RE_BUBBLE = /珍珠奶茶|手搖飲|茶飲|奶茶/;
export const RE_BREAKFAST = /豆漿|蛋餅|飯糰|早餐|燒餅|饅頭|米漿|蘿蔔糕/;

export function shopTag(text: string): 'friedchicken' | 'bubbletea' | 'breakfast' | null {
  if (RE_FRIED.test(text)) return 'friedchicken';
  if (RE_BUBBLE.test(text)) return 'bubbletea';
  if (RE_BREAKFAST.test(text)) return 'breakfast';
  return null;
}

// ------------------------------------------------------------------ opening hours / demand

const bell = (h: number, c: number, w: number): number => { let d = Math.abs(h - c); d = Math.min(d, 24 - d); return Math.exp(-(d * d) / (2 * w * w)); };
/** Inside [a, b) on the 24 h clock (b may exceed 24 for after-midnight closing). */
const open = (h: number, a: number, b: number): boolean => (b > 24 ? h >= a || h < b - 24 : h >= a && h < b);

/** Wanted number of people at a site (0..spots) for the hour and rain (0..1). */
export function siteDemand(s: Site, h: number, rain: number): number {
  const cap = s.spots.length;
  const wet = Math.min(1, rain * 1.4);
  // nobody lines up in a downpour without a roof over their head
  const shelter = s.covered ? 1 - 0.25 * wet : 1 - 0.75 * wet;
  let d = 0;
  switch (s.tag) {
    case 'friedchicken': d = open(h, 15, 25) ? (0.12 + 0.88 * bell(h, 20.5, 2.0)) * shelter : 0; break;
    case 'bubbletea': d = open(h, 10.5, 23.5) ? (0.1 + 0.45 * bell(h, 15.5, 1.6) + 0.55 * bell(h, 20, 1.8)) * shelter : 0; break;
    case 'breakfast': d = open(h, 5.5, 11) ? (0.12 + 0.88 * bell(h, 7.4, 1.1)) * shelter : 0; break;
    case 'stall': d = open(h, 17, 24.5) ? (0.15 + 0.85 * bell(h, 20.5, 2.0)) * (1 - 0.6 * wet) : 0; break;
    case 'convenience': d = (open(h, 22.5, 29) ? 0.8 : 0.4) * (s.covered ? 1 : 1 - 0.4 * wet); break;   // the late-night lights stay on
    case 'temple': d = open(h, 5.5, 22) ? (0.08 + 0.4 * bell(h, 7, 1.1) + 0.92 * bell(h, 19, 1.3)) * (1 - 0.5 * wet) : 0; break;   // gates close at night
    case 'park': d = open(h, 5.25, 8.75) ? (0.3 + 0.7 * bell(h, 6.6, 0.9)) * (1 - wet) : 0; break;
    case 'mrt': d = 0; break;
  }
  return Math.min(cap, Math.round(cap * Math.min(1, d * s.weight)));
}

/** Commuters per second emerging from (and entering) one MRT exit: rush hours peak, closed 00:30–06:00. */
export function mrtFlow(h: number): number {
  if (h >= 0.5 && h < 6) return 0;
  return 0.03 + 0.45 * bell(h, 8.1, 0.7) + 0.35 * bell(h, 18.1, 0.9) + 0.05 * bell(h, 12.5, 2);
}

// ------------------------------------------------------------------ geometry helpers

const ringCache = new WeakMap<Building, P2[]>();
const closedCache = new WeakMap<Building, P2[]>();
export function ringOf(b: Building): P2[] { let r = ringCache.get(b); if (!r) { r = groundRing(b); ringCache.set(b, r); } return r; }
function closedRing(b: Building): P2[] { let c = closedCache.get(b); if (!c) { const r = ringOf(b); c = [...r, r[0]]; closedCache.set(b, c); } return c; }
const NEAR: Building[] = [];

/** Signed distance to the nearest solid ground-floor footprint (negative inside a wall). 騎樓 arcades are open. */
export function clearance(q: WorldQuery, x: number, z: number, r = 2.5): number {
  let best = r;
  for (const b of q.buildingsNear(x, z, r, NEAR)) {
    const d = distPointPolyline(x, z, closedRing(b)).d;
    if (pointInPolygon(x, z, ringOf(b))) return -d;
    if (d < best) best = d;
  }
  return best;
}

/** On a motor-traffic lane (residential street or bigger)? Alleys and service lanes are shared space. */
export function onCarriageway(q: WorldQuery, net: RoadNetwork, x: number, z: number, margin = 0.25): boolean {
  const nl = q.nearestLane(x, z, 5, (l) => { const c = net.segments[l.seg].cls; return c !== 'alley' && c !== 'service'; });
  return !!nl && nl.d < nl.lane.width / 2 + margin;
}

/** Straight walk between two points stays out of buildings (and off car lanes unless allowed). */
export function clearLine(q: WorldQuery, net: RoadNetwork, ax: number, az: number, bx: number, bz: number, allowRoad = false): boolean {
  const L = Math.hypot(bx - ax, bz - az);
  const n = Math.max(1, Math.ceil(L / 0.6));
  for (let i = 1; i < n; i++) {
    const t = i / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
    if (clearance(q, x, z, 1) < 0.15) return false;
    if (!allowRoad && onCarriageway(q, net, x, z, 0)) return false;
  }
  return true;
}

/** Street furniture people must not stand inside (radius in metres). */
const PROP_R: Partial<Record<PropKind, number>> = {
  scooter_parked: 0.55, tree: 0.5, lamp: 0.25, signal_pole: 0.25, bin: 0.35, hydrant: 0.25, utility_box: 0.6, bus_stop: 1.6,
  youbike_dock: 1.2, stall: 1.35, incense_burner: 1.1, bollard: 0.2, mrt_entrance: 2.3, claw_machine: 0.6, plant_pots: 0.45,
  stool: 0.35, aframe: 0.4, shoe_rack: 0.55, street_sign: 0.15,
};
export class PropIndex {
  private grid = new Map<number, { x: number; z: number; r: number }[]>();
  constructor(world: WorldData) {
    for (const c of world.chunks.values()) for (const p of c.props) {
      const r = PROP_R[p.kind]; if (r === undefined || (p.y ?? 0) > 2) continue;
      const k = PropIndex.key(Math.floor(p.x / 4), Math.floor(p.z / 4));
      const l = this.grid.get(k); const e = { x: p.x, z: p.z, r }; if (l) l.push(e); else this.grid.set(k, [e]);
    }
  }
  private static key(gx: number, gz: number): number { return (gx + 4096) * 8192 + (gz + 4096); }
  /** True if a person (radius `pad`) at (x,z) would stand inside a prop. */
  blocked(x: number, z: number, pad = 0.25): boolean {
    const gx = Math.floor(x / 4), gz = Math.floor(z / 4);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const p of this.grid.get(PropIndex.key(gx + i, gz + j)) ?? []) if (Math.hypot(p.x - x, p.z - z) < p.r + pad) return true;
    }
    return false;
  }
}

export interface NodeIndex { near(x: number, z: number, r: number): number[]; nodes: PedNode[] }
export interface SiteEnv { q: WorldQuery; net: RoadNetwork; idx: NodeIndex; props: PropIndex }

/** A spot where a person can stand: in bounds, outside walls, off car lanes, not inside street furniture. */
export function validStand(env: SiteEnv, x: number, z: number, minClear = 0.4): boolean {
  return env.q.inBounds(x, z, -2) && clearance(env.q, x, z) >= minClear && !onCarriageway(env.q, env.net, x, z) && !env.props.blocked(x, z);
}

/** Nearest graph node with a clear straight line to every given point. */
export function anchorFor(env: SiteEnv, pts: { x: number; z: number }[], r = 26, allowRoad = false): number {
  const { idx } = env;
  const c = pts[0];
  const cand = idx.near(c.x, c.z, r).map((id) => ({ id, d: Math.hypot(idx.nodes[id].x - c.x, idx.nodes[id].z - c.z) })).filter((o) => o.d < r).sort((a, b) => a.d - b.d);
  for (const { id } of cand.slice(0, 10)) {
    const n = idx.nodes[id];
    if (clearance(env.q, n.x, n.z) < 0.3) continue;
    if (pts.every((p) => clearLine(env.q, env.net, n.x, n.z, p.x, p.z, allowRoad))) return id;
  }
  return -1;
}

// ------------------------------------------------------------------ builders

function frontEdgeNear(b: Building, x: number, z: number): number {
  let best = -1, bd = Infinity;
  const edges = b.front.length ? b.front : b.poly.map((_, i) => i);
  for (const e of edges) {
    const p = b.poly[e], q = b.poly[(e + 1) % b.poly.length];
    const d = Math.hypot((p[0] + q[0]) / 2 - x, (p[1] + q[1]) / 2 - z);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

interface Frontage { px: number; pz: number; tx: number; tz: number; nx: number; nz: number; len: number; s: number; arcade: boolean }
function frontage(b: Building, sg: SignSpec, margin: number): Frontage | null {
  const e = frontEdgeNear(b, sg.x, sg.z);
  if (e < 0) return null;
  const p = b.poly[e], r = b.poly[(e + 1) % b.poly.length];
  const len = Math.hypot(r[0] - p[0], r[1] - p[1]);
  if (len < 2 * margin + 0.4) return null;
  const tx = (r[0] - p[0]) / len, tz = (r[1] - p[1]) / len;
  const s = Math.max(margin, Math.min(len - margin, (sg.x - p[0]) * tx + (sg.z - p[1]) * tz));
  return { px: p[0], pz: p[1], tx, tz, nx: tz, nz: -tx, len, s, arcade: b.arcade.includes(e) };
}

/** A queue in front of a shop counter: along the shopfront (under the 騎樓 if there is one). */
function shopQueue(env: SiteEnv, b: Building, sg: SignSpec, n: number): { counter: Spot; slots: Spot[] } | null {
  const f = frontage(b, sg, 0.8);
  if (!f) return null;
  // counter on the shopfront line; the first customer stands 0.75 m in front of it
  const shop = f.arcade ? ARCADE_DEPTH : 0;                                  // shopfront depth behind the street-side edge
  const kx = f.px + f.tx * f.s - f.nx * shop, kz = f.pz + f.tz * f.s - f.nz * shop;
  const cx = kx + f.nx * 0.75, cz = kz + f.nz * 0.75;
  const face = Math.atan2(-f.nx, -f.nz);
  let best: Spot[] = [];
  for (const dir of [1, -1]) {
    const slots: Spot[] = [];
    for (let i = 0; i < n; i++) {
      const x = cx + f.tx * dir * QUEUE_GAP * i, z = cz + f.tz * dir * QUEUE_GAP * i;
      if (!validStand(env, x, z, 0.35)) break;
      slots.push({ x, z, h: i === 0 ? face : Math.atan2(-f.tx * dir, -f.tz * dir) });
    }
    if (slots.length > best.length) best = slots;
  }
  if (best.length < 3) return null;
  return { counter: { x: kx, z: kz, h: face }, slots: best };
}

function stallQueue(env: SiteEnv, x: number, z: number, rot: number, n: number): Spot[] | null {
  const fx = Math.sin(rot), fz = Math.cos(rot), rx = -Math.cos(rot), rz = Math.sin(rot);
  const x0 = x + fx * 1.05, z0 = z + fz * 1.05;
  let best: Spot[] = [];
  for (const dir of [1, -1]) {
    const slots: Spot[] = [];
    for (let i = 0; i < n; i++) {
      const sx = x0 + rx * dir * QUEUE_GAP * i, sz = z0 + rz * dir * QUEUE_GAP * i;
      // other stalls' counters are fine to stand in front of; their bodies are not
      if (!env.q.inBounds(sx, sz, -2) || clearance(env.q, sx, sz) < 0.35 || onCarriageway(env.q, env.net, sx, sz, 0)) break;
      slots.push({ x: sx, z: sz, h: i === 0 ? rot + Math.PI : Math.atan2(-rx * dir, -rz * dir) });
    }
    if (slots.length > best.length) best = slots;
  }
  return best.length >= 3 ? best : null;
}

function loiterSpots(env: SiteEnv, b: Building, sg: SignSpec): { door: Spot; spots: Spot[] } | null {
  const f = frontage(b, sg, 0.6);
  if (!f) return null;
  const doorIn = f.arcade ? ARCADE_DEPTH : 0;
  const dx = f.px + f.tx * f.s - f.nx * doorIn, dz = f.pz + f.tz * f.s - f.nz * doorIn; // the sliding door
  const spots: Spot[] = [];
  // standing around the door: eating 關東煮, on the phone, waiting for a friend
  for (const [o, side] of [[1.3, 1.0], [1.5, -1.1], [2.3, 0.2], [1.1, 2.0], [2.4, -1.9], [1.0, -2.2]] as [number, number][]) {
    const x = dx + f.nx * o + f.tx * side, z = dz + f.nz * o + f.tz * side;
    if (!validStand(env, x, z, 0.35)) continue;
    spots.push({ x, z, h: Math.atan2(f.nx, f.nz) + (side > 0 ? -0.9 : 0.9) });
    if (spots.length >= 3) break;
  }
  if (spots.length < 2) return null;
  return { door: { x: dx, z: dz, h: Math.atan2(f.nx, f.nz) }, spots };
}

/** Rows of worshippers in the 廟埕 in front of a temple, facing the main hall. `front`: known facing (landmarks). */
function worshipSpots(env: SiteEnv, cluster: Building[], hall: P2, max: number, front?: P2): Spot[] {
  const { q } = env;
  // centre of the cluster (area-weighted)
  let ax = 0, az = 0, aw = 0;
  for (const b of cluster) { const c = centroid(b.poly), w = Math.abs(signedArea(b.poly)); ax += c[0] * w; az += c[1] * w; aw += w; }
  const cx = ax / aw, cz = az / aw;
  const other = (x: number, z: number) => { const b = q.buildingAt(x, z); return !!b && !cluster.includes(b); };
  /** Distance along (ux,uz) to the first car lane, or 0 if another building is in the way. */
  const roadAlong = (ux: number, uz: number): number => {
    for (let d = 1; d < 90; d += 0.5) {
      const x = cx + ux * d, z = cz + uz * d;
      if (onCarriageway(q, env.net, x, z, 0)) return d;
      if (other(x, z)) return 0;
    }
    return 0;
  };
  let ux = 0, uz = 1, road = 0;
  if (front) {
    const l = Math.hypot(front[0] - cx, front[1] - cz) || 1;
    ux = (front[0] - cx) / l; uz = (front[1] - cz) / l; road = roadAlong(ux, uz);
  } else {
    // temples open onto the nearest street (shortest clear run to a lane)
    for (let k = 0; k < 32; k++) {
      const a = (k / 32) * Math.PI * 2, dx = Math.sin(a), dz = Math.cos(a);
      const d = roadAlong(dx, dz);
      if (d && (!road || d < road)) { road = d; ux = dx; uz = dz; }
    }
  }
  if (!road) return [];
  const rx = -uz, rz = ux;
  let wMin = Infinity, wMax = -Infinity;
  for (const b of cluster) for (const p of b.poly) { const s = (p[0] - cx) * rx + (p[1] - cz) * rz; wMin = Math.min(wMin, s); wMax = Math.max(wMax, s); }
  wMin = Math.max(wMin, -15); wMax = Math.min(wMax, 15);
  const out: (Spot & { k: number })[] = [];
  for (let d = road - 2.6; d > 1; d -= 1.05) {
    for (let w = wMin + 0.8; w <= wMax - 0.8; w += 0.85) {
      const x = cx + ux * d + rx * w, z = cz + uz * d + rz * w;
      if (!validStand(env, x, z, 0.6)) continue;
      if (q.zonesAt(x, z).some((zz) => zz.kind === 'nightmarket')) continue;
      out.push({ x, z, h: Math.atan2(hall[0] - x, hall[1] - z), k: (road - d) + Math.abs(w) * 0.22 });
    }
  }
  // front rows nearest the street first (the open 廟埕), centred on the axis
  out.sort((a, b) => a.k - b.k);
  return out.slice(0, max).map(({ x, z, h }) => ({ x, z, h }));
}

function parkGroups(env: SiteEnv, poly: P2[], max: number): Spot[][] {
  const xs = poly.map((p) => p[0]), zs = poly.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
  const groups: Spot[][] = [];
  const centres: P2[] = [];
  for (let x = minX + 4; x < maxX - 4 && groups.length < max; x += 3) for (let z = minZ + 4; z < maxZ - 4 && groups.length < max; z += 3) {
    if (!pointInPolygon(x, z, poly)) continue;
    if (centres.some((c) => Math.hypot(c[0] - x, c[1] - z) < 26)) continue;
    // a 3×3 formation (外丹功 / 太極拳) facing the leader
    const spots: Spot[] = [];
    let ok = true;
    for (let j = -1; j <= 1 && ok; j++) for (let i = -1; i <= 1 && ok; i++) {
      const sx = x + i * 1.7, sz = z + j * 1.7;
      if (!pointInPolygon(sx, sz, poly) || !validStand(env, sx, sz, 1.5)) ok = false;
      else spots.push({ x: sx, z: sz, h: Math.PI });
    }
    if (!ok) continue;
    const lx = x, lz = z - 3.0; // the leader faces the group
    if (!pointInPolygon(lx, lz, poly) || !validStand(env, lx, lz, 1.5)) continue;
    spots.unshift({ x: lx, z: lz, h: 0 });
    centres.push([x, z]);
    groups.push(spots);
  }
  return groups;
}

const cache = new WeakMap<WorldData, Site[]>();

export function buildSites(world: WorldData, env: SiteEnv): Site[] {
  const hit = cache.get(world);
  if (hit) return hit;
  const { q, idx } = env;
  const sites: Site[] = [];
  const add = (s: Omit<Site, 'id' | 'covered' | 'cx' | 'cz'>) => {
    let cx = 0, cz = 0; for (const p of s.spots) { cx += p.x; cz += p.z; }
    cx /= s.spots.length; cz /= s.spots.length;
    const covered = !!q.buildingAt(s.spots[0].x, s.spots[0].z);
    sites.push({ ...s, id: sites.length, covered, cx, cz });
  };
  const byId = new Map<number, Building>();
  for (const c of world.chunks.values()) for (const b of c.buildings) byId.set(b.id, b);
  const signs = [...world.chunks.values()].flatMap((c) => c.signs);
  // ---- shop queues and convenience-store doors (from the storefront signs the player can read)
  const usedFront = new Set<string>();
  const queueAt: P2[] = [];
  for (const sg of signs) {
    if (sg.kind !== 'horizontal' && sg.kind !== 'storefront') continue;
    const b = byId.get(sg.building); if (!b) continue;
    if (sg.kind === 'storefront') continue;   // convenience stores: from their POIs below
    const tag = shopTag(sg.text);
    if (!tag) continue;
    const key = `${b.id}:${frontEdgeNear(b, sg.x, sg.z)}`;
    if (usedFront.has(key)) continue;
    usedFront.add(key);
    if (!q.inBounds(sg.x, sg.z, -10)) continue;
    // not every 雞排 / 珍奶 sign has a famous queue: thin them out so a line reads as special (≥ 22 m apart);
    // breakfast shops all do a morning rush
    const breakfast = tag === 'breakfast';
    if (queueAt.some((p) => Math.hypot(p[0] - sg.x, p[1] - sg.z) < (breakfast ? 8 : 22))) continue;
    if (!breakfast && (hash2(b.id, 77) % 2) === 1) continue;
    const qd = shopQueue(env, b, sg, tag === 'breakfast' ? 5 : 7);
    if (!qd) continue;
    const anchor = anchorFor(env, [qd.slots[0], qd.slots[qd.slots.length - 1]]);
    if (anchor < 0) continue;
    queueAt.push([sg.x, sg.z]);
    add({ kind: 'queue', tag, x: qd.counter.x, z: qd.counter.z, spots: qd.slots, anchor, weight: 0.7 + (hash2(b.id, 5) % 4) * 0.1, name: sg.text });
  }
  // ---- convenience stores (全日便利 / 好厝邊): people at the sliding door, day and night
  const storefronts = signs.filter((sg) => sg.kind === 'storefront');
  for (const c of world.chunks.values()) for (const poi of c.pois) {
    if (poi.kind !== 'convenience' || !q.inBounds(poi.x, poi.z, -10)) continue;
    const b = poi.building >= 0 ? byId.get(poi.building) : undefined;
    if (!b) continue;
    // only stores a player can find: a storefront sign on the building, or the POI right on its outline
    const sign = storefronts.some((sg) => sg.building === b.id && sg.text === poi.nameZh);
    if (!sign && !pointInPolygon(poi.x, poi.z, b.poly) && distPointPolyline(poi.x, poi.z, [...b.poly, b.poly[0]]).d > 3) continue;
    const pseudo = { x: poi.x, z: poi.z } as SignSpec;
    const l = loiterSpots(env, b, pseudo); if (!l) continue;
    const anchor = anchorFor(env, [l.door, ...l.spots]);
    if (anchor < 0) continue;
    add({ kind: 'loiter', tag: 'convenience', x: l.door.x, z: l.door.z, spots: l.spots, anchor, weight: 1, name: poi.nameZh });
  }
  // ---- night-market stalls: the popular ones draw a line
  const stallAt: P2[] = [];
  for (const c of world.chunks.values()) for (const st of c.props) {
    if (st.kind !== 'stall' || !q.inBounds(st.x, st.z, -10)) continue;
    if ((hash2(Math.round(st.x * 10), Math.round(st.z * 10)) % 6) !== 0) continue;   // the famous few draw the lines
    if (stallAt.some((p) => Math.hypot(p[0] - st.x, p[1] - st.z) < 8)) continue;
    const slots = stallQueue(env, st.x, st.z, st.rot, 6);
    if (!slots) continue;
    const anchor = anchorFor(env, [slots[0], slots[slots.length - 1]], 26, true);
    if (anchor < 0) continue;
    stallAt.push([st.x, st.z]);
    add({ kind: 'queue', tag: 'stall', x: st.x, z: st.z, spots: slots, anchor, weight: 0.6 + (hash2(Math.round(st.x), Math.round(st.z)) % 5) * 0.1, name: 'stall' });
  }
  // ---- temples: worshippers in the forecourt, facing the hall
  const temples = [...byId.values()].filter((b) => b.style === 'temple');
  temples.sort((a, c) => (c.landmark ? 1 : 0) - (a.landmark ? 1 : 0) || a.id - c.id);
  const doneT = new Set<number>();
  for (const b of temples) {
    if (doneT.has(b.id)) continue;
    const c0 = centroid(b.poly);
    if (!q.inBounds(c0[0], c0[1], -10)) continue;
    const big = !!b.landmark;
    const cluster = temples.filter((o) => { if (doneT.has(o.id)) return false; const c = centroid(o.poly); return Math.hypot(c[0] - c0[0], c[1] - c0[1]) < (big ? 70 : 22); });
    for (const o of cluster) doneT.add(o.id);
    const place = b.landmark ? world.manifest.places.find((p) => p.id === b.landmark) : undefined;
    const spots = worshipSpots(env, cluster, c0, big ? 24 : 6, place ? [place.x, place.z] : undefined);
    if (spots.length < 3) continue;
    const anchor = anchorFor(env, [spots[0], spots[spots.length - 1]], 32);
    if (anchor < 0) continue;
    add({ kind: 'worship', tag: 'temple', x: c0[0], z: c0[1], spots, anchor, weight: 1, name: b.landmark ?? b.name ?? 'temple' });
  }
  // ---- parks: 晨運 formations
  for (const z of world.zones) {
    if (z.kind !== 'park' || z.poly.length < 3) continue;
    const c = centroid(z.poly);
    if (!q.inBounds(c[0], c[1], -20)) continue;
    const area = Math.abs(signedArea(z.poly));
    if (area < 450) continue;
    for (const g of parkGroups(env, z.poly as P2[], area > 20000 ? 3 : 1)) {
      const anchor = anchorFor(env, [g[0], g[g.length - 1]], 40);
      if (anchor < 0) continue;
      add({ kind: 'exercise', tag: 'park', x: g[0].x, z: g[0].z, spots: g, anchor, weight: 1, name: z.name });
    }
  }
  // ---- MRT exits (station entrance structures and exit nodes, deduplicated)
  const exits: P2[] = [];
  for (const c of world.chunks.values()) for (const p of c.props) if (p.kind === 'mrt_entrance') exits.push([p.x, p.z]);
  for (const c of world.chunks.values()) for (const p of c.pois) if (p.kind === 'mrt') exits.push([p.x, p.z]);
  const usedExit: P2[] = [];
  for (const [x, z] of exits) {
    if (!q.inBounds(x, z, -5) || usedExit.some((u) => Math.hypot(u[0] - x, u[1] - z) < 10)) continue;
    usedExit.push([x, z]);
    // the mouth: the exit itself if people can stand there, otherwise the nearest open graph node
    let mx = x, mz = z;
    if (!(clearance(q, mx, mz) >= 0.4 && !onCarriageway(q, env.net, mx, mz))) {
      const n = idx.near(x, z, 20).map((id) => idx.nodes[id]).filter((nd) => clearance(q, nd.x, nd.z) >= 0.4 && !onCarriageway(q, env.net, nd.x, nd.z))
        .sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z))[0];
      if (!n) continue;
      mx = n.x; mz = n.z;
    }
    const anchor = anchorFor(env, [{ x: mx, z: mz }], 25, true);
    if (anchor < 0) continue;
    add({ kind: 'mrt', tag: 'mrt', x: mx, z: mz, spots: [{ x: mx, z: mz, h: 0 }], anchor, weight: 1, name: 'mrt' });
  }
  cache.set(world, sites);
  return sites;
}
