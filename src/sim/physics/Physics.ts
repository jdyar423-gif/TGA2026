// Rapier world wrapper: static city colliders, raycasts, collision groups. Fixed 60 Hz.
import RAPIER from '@dimforge/rapier3d-compat';
import type { WorldData } from '../world/types';
import { groundRing, arcadeColumns, arcadeFloorY, ARCADE_DEPTH, GROUND_H, COLUMN_SIZE } from '../world/buildingGeom';
import { DT } from '../../core/math';

export { RAPIER };

let initPromise: Promise<void> | null = null;
export function initRapier(): Promise<void> {
  if (!initPromise) initPromise = RAPIER.init();
  return initPromise;
}

// Collision groups: membership << 16 | filter
export const G_STATIC = 0x0001, G_VEHICLE = 0x0002, G_CHAR = 0x0004, G_TRAFFIC = 0x0008, G_PED = 0x0010, G_BOUNDS = 0x0020;
export const groups = (member: number, filter: number) => ((member & 0xffff) << 16) | (filter & 0xffff);
export const IG_STATIC = groups(G_STATIC, 0xffff);
export const IG_VEHICLE = groups(G_VEHICLE, G_STATIC | G_VEHICLE | G_TRAFFIC | G_BOUNDS | G_CHAR);
export const IG_TRAFFIC = groups(G_TRAFFIC, G_VEHICLE | G_CHAR);
export const IG_CHAR = groups(G_CHAR, G_STATIC | G_VEHICLE | G_TRAFFIC | G_BOUNDS);
export const IG_BOUNDS = groups(G_BOUNDS, G_VEHICLE | G_CHAR);
/** Query filter for line-of-sight: buildings only. */
export const IG_LOS = groups(0xffff, G_STATIC);

export class Physics {
  readonly world: RAPIER.World;
  readonly eventQueue: RAPIER.EventQueue;
  staticColliders = 0;
  /** the invisible walls around the slice: touching them is not a crash (the soft edge in Sim slows you first) */
  readonly boundsHandles = new Set<number>();

  constructor(world: WorldData) {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = DT;
    this.eventQueue = new RAPIER.EventQueue(true);
    this.buildStatic(world);
  }

  private buildStatic(world: WorldData): void {
    const W = this.world;
    const b = world.manifest.bounds;
    const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
    const hx = (b.maxX - b.minX) / 2 + 400, hz = (b.maxZ - b.minZ) / 2 + 400;
    const groundBody = W.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(cx, -1, cz));
    W.createCollider(RAPIER.ColliderDesc.cuboid(hx, 1, hz).setFriction(1.0).setCollisionGroups(IG_STATIC), groundBody);
    // world bounds (20 m outside the slice)
    const m = 20, wallH = 12;
    const walls: [number, number, number, number][] = [
      [cx, b.minZ - m, (b.maxX - b.minX) / 2 + m, 1], [cx, b.maxZ + m, (b.maxX - b.minX) / 2 + m, 1],
      [b.minX - m, cz, 1, (b.maxZ - b.minZ) / 2 + m], [b.maxX + m, cz, 1, (b.maxZ - b.minZ) / 2 + m],
    ];
    for (const [x, z, sx, sz] of walls) {
      const body = W.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, wallH / 2, z));
      this.boundsHandles.add(W.createCollider(RAPIER.ColliderDesc.cuboid(sx, wallH / 2, sz).setCollisionGroups(IG_BOUNDS), body).handle);
    }
    // 車阻 posts at narrow-alley mouths are solid (cars stop, scooters slip through the gaps)
    {
      const posts = W.createRigidBody(RAPIER.RigidBodyDesc.fixed());
      for (const chunk of world.chunks.values()) for (const pr of chunk.props) {
        if (pr.kind !== 'bollard' || pr.s !== 'alley') continue;
        W.createCollider(RAPIER.ColliderDesc.cylinder(0.5, 0.09).setTranslation(pr.x, 0.5, pr.z).setCollisionGroups(IG_STATIC), posts);
      }
    }
    // Rapier's step cost grows with the number of colliders even when nothing static moves (~0.2 ms per 1,000 boxes),
    // so every kerb / arcade floor / column goes into one "solids" triangle mesh per chunk instead of its own cuboid.
    const BOX_FACES = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [2, 3, 7], [2, 7, 6], [1, 2, 6], [1, 6, 5], [0, 4, 7], [0, 7, 3]];
    const CORNERS = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
    for (const chunk of world.chunks.values()) {
      const verts: number[] = [], idx: number[] = [];
      const sv: number[] = [], si: number[] = [];
      const box = (cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, rot: number) => {
        const c = Math.cos(rot), sn = Math.sin(rot), base = sv.length / 3;
        for (const [dx, dy, dz] of CORNERS) { const lx = dx * hx, lz = dz * hz; sv.push(cx + lx * c + lz * sn, cy + dy * hy, cz - lx * sn + lz * c); }
        for (const f of BOX_FACES) si.push(base + f[0], base + f[1], base + f[2]);
      };
      const body = W.createRigidBody(RAPIER.RigidBodyDesc.fixed());
      const wall = (ring: [number, number][], y0: number, y1: number) => {
        for (let i = 0; i < ring.length; i++) {
          const p = ring[i], q = ring[(i + 1) % ring.length];
          const base = verts.length / 3;
          verts.push(p[0], y0, p[1], q[0], y0, q[1], q[0], y1, q[1], p[0], y1, p[1]);
          idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
      };
      for (const bd of chunk.buildings) {
        const top = Math.min(bd.h, 9);
        const gr = groundRing(bd);
        if (gr !== bd.poly) {
          wall(gr, -0.5, GROUND_H);
          wall(bd.poly, GROUND_H, top);
          for (const c of arcadeColumns(bd)) box(c.x, GROUND_H / 2, c.z, COLUMN_SIZE / 2, GROUND_H / 2, COLUMN_SIZE / 2, c.rot);
          const fy = arcadeFloorY(bd);
          for (const e of bd.arcade) {
            const p = bd.poly[e], q = bd.poly[(e + 1) % bd.poly.length];
            const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
            const tx = (q[0] - p[0]) / len, tz = (q[1] - p[1]) / len, nx = tz, nz = -tx;
            const mx = (p[0] + q[0]) / 2 - nx * ARCADE_DEPTH / 2, mz = (p[1] + q[1]) / 2 - nz * ARCADE_DEPTH / 2;
            const rot = Math.atan2(tx, tz);
            box(mx, fy / 2, mz, ARCADE_DEPTH / 2, fy / 2, len / 2, rot);
          }
        } else wall(bd.poly, -0.5, top);
      }
      if (idx.length) {
        W.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(verts), new Uint32Array(idx)).setCollisionGroups(IG_STATIC).setFriction(0.3), body);
        this.staticColliders++;
      }
      for (const c of chunk.curbs) {
        if (c.len < 0.2) continue;
        box(c.x, c.h / 2, c.z, c.w / 2, c.h / 2, c.len / 2 + 0.02, c.rot);
      }
      if (si.length) {
        W.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(sv), new Uint32Array(si)).setCollisionGroups(IG_STATIC).setFriction(0.9), body);
        this.staticColliders++;
      }
    }
    // Prime the broad phase: scene queries (rays, LOS) only see colliders after a world step.
    W.step(this.eventQueue);
  }

  step(): void { this.world.step(this.eventQueue); }

  /** Distance to first static hit along a ray (Infinity if none within maxD). */
  rayStatic(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxD: number): number {
    const ray = new RAPIER.Ray({ x: ox, y: oy, z: oz }, { x: dx, y: dy, z: dz });
    const hit = this.world.castRay(ray, maxD, true, undefined, IG_LOS);
    return hit ? hit.timeOfImpact : Infinity;
  }

  /** Clear line of sight between two points (buildings only). */
  lineOfSight(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const d = Math.hypot(dx, dy, dz);
    if (d < 0.01) return true;
    return this.rayStatic(ax, ay, az, dx / d, dy / d, dz / d, d) >= d - 0.05;
  }

  /** Ground height under a point (top of curbs / arcade floors / ground). */
  groundY(x: number, z: number, fromY = 3): number {
    const ray = new RAPIER.Ray({ x, y: fromY, z }, { x: 0, y: -1, z: 0 });
    const hit = this.world.castRay(ray, fromY + 2, true, undefined, groups(0xffff, G_STATIC));
    return hit ? fromY - hit.timeOfImpact : 0;
  }
}
