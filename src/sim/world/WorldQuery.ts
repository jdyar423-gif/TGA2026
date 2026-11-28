// Spatial queries over static world data (buildings, zones, lanes). Grid-bucketed, allocation-light.
import type { Building, ChunkData, Lane, WorldData, Zone, ZoneKind } from './types';
import { pointInPolygon, distPointPolyline, polygonBounds } from '../../core/geom';

const CELL = 25;

export class WorldQuery {
  readonly buildings: Building[] = [];
  private bGrid = new Map<number, number[]>();
  private zGrid = new Map<number, number[]>();
  private lGrid = new Map<number, number[]>();
  readonly zones: Zone[];
  readonly bounds: { minX: number; minZ: number; maxX: number; maxZ: number };

  constructor(readonly world: WorldData) {
    this.zones = world.zones;
    this.bounds = world.manifest.bounds;
    for (const c of world.chunks.values()) for (const b of c.buildings) this.addBuilding(b);
    for (const z of this.zones) this.index(this.zGrid, polygonBounds(z.poly), z.id);
    for (const l of world.roads.lanes) { const b = polygonBounds(l.pts); this.index(this.lGrid, { minX: b.minX - 4, minZ: b.minZ - 4, maxX: b.maxX + 4, maxZ: b.maxZ + 4 }, l.id); }
  }

  private key(gx: number, gz: number): number { return (gx + 4096) * 8192 + (gz + 4096); }
  private index(grid: Map<number, number[]>, b: { minX: number; minZ: number; maxX: number; maxZ: number }, id: number): void {
    for (let gx = Math.floor(b.minX / CELL); gx <= Math.floor(b.maxX / CELL); gx++) for (let gz = Math.floor(b.minZ / CELL); gz <= Math.floor(b.maxZ / CELL); gz++) {
      const k = this.key(gx, gz); const l = grid.get(k); if (l) l.push(id); else grid.set(k, [id]);
    }
  }
  private addBuilding(b: Building): void {
    const idx = this.buildings.length;
    this.buildings.push(b);
    this.index(this.bGrid, polygonBounds(b.poly), idx);
  }

  /** Building containing (x,z), if any. Arcade strips count as inside (callers decide). */
  buildingAt(x: number, z: number): Building | null {
    const l = this.bGrid.get(this.key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!l) return null;
    for (const i of l) { const b = this.buildings[i]; if (pointInPolygon(x, z, b.poly)) return b; }
    return null;
  }

  buildingsNear(x: number, z: number, r: number, out: Building[] = []): Building[] {
    out.length = 0;
    const seen = new Set<number>();
    for (let gx = Math.floor((x - r) / CELL); gx <= Math.floor((x + r) / CELL); gx++) for (let gz = Math.floor((z - r) / CELL); gz <= Math.floor((z + r) / CELL); gz++) {
      for (const i of this.bGrid.get(this.key(gx, gz)) ?? []) if (!seen.has(i)) { seen.add(i); out.push(this.buildings[i]); }
    }
    return out;
  }

  zonesAt(x: number, z: number): Zone[] {
    const l = this.zGrid.get(this.key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!l) return [];
    return l.map((i) => this.zones[i]).filter((zn) => pointInPolygon(x, z, zn.poly));
  }
  inZone(x: number, z: number, kind: ZoneKind): boolean { return this.zonesAt(x, z).some((zn) => zn.kind === kind); }

  nearestLane(x: number, z: number, maxD = 30, filter?: (l: Lane) => boolean): { lane: Lane; d: number; s: number } | null {
    let best: { lane: Lane; d: number; s: number } | null = null;
    for (let gx = Math.floor((x - maxD) / CELL); gx <= Math.floor((x + maxD) / CELL); gx++) for (let gz = Math.floor((z - maxD) / CELL); gz <= Math.floor((z + maxD) / CELL); gz++) {
      for (const id of this.lGrid.get(this.key(gx, gz)) ?? []) {
        const lane = this.world.roads.lanes[id];
        if (filter && !filter(lane)) continue;
        const r = distPointPolyline(x, z, lane.pts);
        if (r.d < maxD && (!best || r.d < best.d)) best = { lane, d: r.d, s: r.s };
      }
    }
    return best;
  }

  /** All lanes within maxD of (x,z) with distance and arc position (deduplicated). */
  lanesNear(x: number, z: number, maxD = 30): { lane: Lane; d: number; s: number }[] {
    const out: { lane: Lane; d: number; s: number }[] = []; const seen = new Set<number>();
    for (let gx = Math.floor((x - maxD) / CELL); gx <= Math.floor((x + maxD) / CELL); gx++) for (let gz = Math.floor((z - maxD) / CELL); gz <= Math.floor((z + maxD) / CELL); gz++) {
      for (const id of this.lGrid.get(this.key(gx, gz)) ?? []) {
        if (seen.has(id)) continue; seen.add(id);
        const lane = this.world.roads.lanes[id];
        const r = distPointPolyline(x, z, lane.pts);
        if (r.d < maxD) out.push({ lane, d: r.d, s: r.s });
      }
    }
    return out;
  }

  chunkAt(x: number, z: number): ChunkData | undefined {
    const cs = this.world.manifest.chunkSize;
    return this.world.chunks.get(`${Math.floor(x / cs)}_${Math.floor(z / cs)}`);
  }

  inBounds(x: number, z: number, margin = 0): boolean {
    const b = this.bounds;
    return x >= b.minX - margin && x <= b.maxX + margin && z >= b.minZ - margin && z <= b.maxZ + margin;
  }
}
