// Builds one merged BufferGeometry per chunk for all buildings (facade material handles look).
import * as THREE from 'three/webgpu';
import type { Building } from '../../sim/world/types';
import { groundRing, arcadeColumns, arcadeFloorY, ARCADE_DEPTH, GROUND_H, COLUMN_SIZE } from '../../sim/world/buildingGeom';
import { triangulate, insetPolygon, centroid, type P2 } from '../../core/geom';
import { WallKind, StyleId } from '../materials/facade';

class GeoBuilder {
  pos: number[] = []; nrm: number[] = []; uv: number[] = []; fd: number[] = []; fc: number[] = [];
  private fdata: [number, number, number, number] = [0, 0, 0, 0];
  private col: [number, number, number] = [1, 1, 1];
  set(style: number, seed: number, kind: number, floors: number, color: THREE.Color): void { this.fdata = [style, seed, kind, floors]; this.col = [color.r, color.g, color.b]; }
  kind(k: number): void { this.fdata[2] = k; }
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number): void {
    this.pos.push(x, y, z); this.nrm.push(nx, ny, nz); this.uv.push(u, v); this.fd.push(...this.fdata); this.fc.push(...this.col);
  }
  /** Vertical wall quad from p to q (ring order), outward normal (dz,-dx). */
  wall(p: P2, q: P2, y0: number, y1: number, u0: number): number {
    const dx = q[0] - p[0], dz = q[1] - p[1];
    const len = Math.hypot(dx, dz) || 1;
    const nx = dz / len, nz = -dx / len;
    const u1 = u0 + len;
    // CCW seen from outside: A(p,y0) D(p,y1) C(q,y1) | A C B(q,y0)
    this.vert(p[0], y0, p[1], nx, 0, nz, u0, y0); this.vert(p[0], y1, p[1], nx, 0, nz, u0, y1); this.vert(q[0], y1, q[1], nx, 0, nz, u1, y1);
    this.vert(p[0], y0, p[1], nx, 0, nz, u0, y0); this.vert(q[0], y1, q[1], nx, 0, nz, u1, y1); this.vert(q[0], y0, q[1], nx, 0, nz, u1, y0);
    return u1;
  }
  /** Horizontal polygon at height y; up=true faces +y. */
  cap(ring: P2[], y: number, up: boolean): void {
    const tris = triangulate(ring);
    for (let i = 0; i < tris.length; i += 3) {
      const a = ring[tris[i]], b = ring[tris[i + 1]], c = ring[tris[i + 2]];
      const order = up ? [a, c, b] : [a, b, c];
      // triangulate() returns CCW in (x,z) shoelace; for +y facing in three we need (a, c, b) order — verified visually
      for (const p of order) this.vert(p[0], y, p[1], 0, up ? 1 : -1, 0, p[0], p[1]);
    }
  }
  quadUp(a: P2, b: P2, c: P2, d: P2, y: number, down = false): void {
    const pts = down ? [a, b, c, a, c, d] : [a, c, b, a, d, c];
    for (const p of pts) this.vert(p[0], y, p[1], 0, down ? -1 : 1, 0, p[0], p[1]);
  }
  /** Triangle with normal forced to point away from `inside` (front-side rendering needs correct winding). */
  tri3(a: number[], b: number[], c: number[], uvs: number[][], inside?: number[]): void {
    let ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (inside) {
      const mx = (a[0] + b[0] + c[0]) / 3 - inside[0], my = (a[1] + b[1] + c[1]) / 3 - inside[1], mz = (a[2] + b[2] + c[2]) / 3 - inside[2];
      if (nx * mx + ny * my + nz * mz < 0) { const t = b; b = c; c = t; const tu = uvs[1]; uvs = [uvs[0], uvs[2], tu]; nx = -nx; ny = -ny; nz = -nz; ux = 0; uy = 0; uz = 0; vx = 0; vy = 0; vz = 0; }
    }
    void ux; void uy; void uz; void vx; void vy; void vz;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    this.vert(a[0], a[1], a[2], nx, ny, nz, uvs[0][0], uvs[0][1]); this.vert(b[0], b[1], b[2], nx, ny, nz, uvs[1][0], uvs[1][1]); this.vert(c[0], c[1], c[2], nx, ny, nz, uvs[2][0], uvs[2][1]);
  }
  box(cx: number, cz: number, rot: number, sx: number, sz: number, y0: number, y1: number): void {
    const c = Math.cos(rot), s = Math.sin(rot);
    const pt = (a: number, b: number): P2 => [cx + a * c + b * s, cz - a * s + b * c];
    // local x across (sx), local z along (sz)
    const ring: P2[] = [pt(-sx / 2, -sz / 2), pt(sx / 2, -sz / 2), pt(sx / 2, sz / 2), pt(-sx / 2, sz / 2)];
    const area = signedArea4(ring);
    const r = area < 0 ? ring.reverse() : ring;
    let u = 0; for (let i = 0; i < 4; i++) u = this.wall(r[i], r[(i + 1) % 4], y0, y1, u);
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('fdata', new THREE.Float32BufferAttribute(this.fd, 4));
    g.setAttribute('fcolor', new THREE.Float32BufferAttribute(this.fc, 3));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

function signedArea4(r: P2[]): number { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }

const tmpColor = new THREE.Color();

export function buildChunkBuildings(buildings: Building[], detail: boolean): THREE.BufferGeometry | null {
  if (!buildings.length) return null;
  const g = new GeoBuilder();
  for (const b of buildings) {
    const style = StyleId[b.style] ?? 0;
    const seed = (b.seed % 100000) / 100000;
    tmpColor.setHex(b.color).convertSRGBToLinear();
    g.set(style, seed, WallKind.front, b.biz ?? 0, tmpColor);
    const n = b.poly.length;
    const front = new Set(b.front), arc = new Set(b.arcade);
    const baseKind = b.style === 'temple' ? WallKind.temple : b.style === 'redbrick' || b.style === 'octagon' ? WallKind.redbrick : b.style === 'glass' ? WallKind.glass : -1;
    const top = b.h;
    if (b.style === 'temple') { buildTemple(g, b); continue; }
    // upper walls
    const gr = groundRing(b);
    const hasArcade = gr !== b.poly;
    let u = 0;
    for (let i = 0; i < n; i++) {
      const p = b.poly[i], q = b.poly[(i + 1) % n];
      g.kind(baseKind >= 0 ? baseKind : front.has(i) ? WallKind.front : WallKind.side);
      const y0 = hasArcade ? GROUND_H : baseKind >= 0 ? 0 : GROUND_H;
      const ustart = u;
      u = g.wall(p, q, y0, top, ustart);
      if (!hasArcade && baseKind < 0) {
        g.kind(front.has(i) ? WallKind.shopfront : WallKind.side);
        g.wall(p, q, 0, GROUND_H, ustart);
      }
    }
    if (hasArcade) {
      // ground floor along the inset ring
      let u2 = 0;
      for (let i = 0; i < gr.length; i++) {
        const p = gr[i], q = gr[(i + 1) % gr.length];
        g.kind(arc.has(i) ? WallKind.arcadeShop : front.has(i) ? WallKind.shopfront : WallKind.side);
        u2 = g.wall(p, q, 0, GROUND_H, u2);
      }
      // ceilings + floors + columns
      const fy = arcadeFloorY(b);
      for (const e of b.arcade) {
        const p = b.poly[e], q = b.poly[(e + 1) % n];
        const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const tx = (q[0] - p[0]) / len, tz = (q[1] - p[1]) / len, nx = tz, nz = -tx;
        const pi: P2 = [p[0] - nx * ARCADE_DEPTH, p[1] - nz * ARCADE_DEPTH], qi: P2 = [q[0] - nx * ARCADE_DEPTH, q[1] - nz * ARCADE_DEPTH];
        g.kind(WallKind.arcadeCeil);
        g.quadUp(p, q, qi, pi, GROUND_H, true);
        g.kind(WallKind.arcadeFloor);
        g.quadUp(p, q, qi, pi, fy, false);
        g.kind(WallKind.side);
        g.wall(p, q, 0, fy, 0); // step face (street side)
        // end faces of the arcade floor: adjacent buildings sit at different heights (騎樓地面高低不平)
        g.wall(pi, p, 0, fy, 0);
        g.wall(q, qi, 0, fy, 0);
        // beam along the outer edge
        g.kind(WallKind.front);
      }
      if (detail) {
        g.kind(WallKind.column);
        for (const c of arcadeColumns(b)) g.box(c.x, c.z, c.rot, COLUMN_SIZE, COLUMN_SIZE, 0, GROUND_H);
      }
    }
    // roof
    g.kind(baseKind === WallKind.redbrick ? WallKind.templeRoof : WallKind.roof);
    if (b.roof === 'pitched') buildPitched(g, b);
    else {
      g.cap(b.poly, top, true);
      // parapet
      if (detail && b.style !== 'shed' && b.style !== 'market') {
        g.kind(WallKind.parapet);
        let up = 0;
        for (let i = 0; i < n; i++) up = g.wall(b.poly[i], b.poly[(i + 1) % n], top, top + 0.9, up);
      }
      // rooftop addon (頂樓加蓋)
      if (b.roof === 'addon') {
        const inner = insetPolygon(b.poly, (i) => (front.has(i) ? 1.2 : 0.5));
        if (inner) {
          g.kind(WallKind.addonWall);
          let ua = 0;
          for (let i = 0; i < inner.length; i++) ua = g.wall(inner[i], inner[(i + 1) % inner.length], top, top + 2.6, ua);
          g.kind(WallKind.addonRoof);
          g.cap(inner, top + 2.6, true);
        }
      }
    }
  }
  return g.build();
}

function buildPitched(g: GeoBuilder, b: Building): void {
  // hipped roof approximation: lift the centroid
  const c = centroid(b.poly);
  const top = b.h, ridge = top + Math.min(4, 1.5 + Math.sqrt(Math.abs(signedArea4(b.poly))) * 0.12);
  const n = b.poly.length;
  for (let i = 0; i < n; i++) {
    const p = b.poly[i], q = b.poly[(i + 1) % n];
    g.tri3([p[0], top, p[1]], [c[0], ridge, c[1]], [q[0], top, q[1]], [[0, 0], [0.5, 3], [1, 0]], [c[0], top - 6, c[1]]);
  }
}

function buildTemple(g: GeoBuilder, b: Building): void {
  // walls (red), then a sweeping roof with ridge and upturned swallowtail ends along the long axis
  const n = b.poly.length;
  const wallTop = Math.min(b.h * 0.55, 6.5);
  g.kind(WallKind.temple);
  let u = 0;
  for (let i = 0; i < n; i++) u = g.wall(b.poly[i], b.poly[(i + 1) % n], 0, wallTop, u);
  // oriented bounding box via longest edge
  let li = 0, ll = 0;
  for (let i = 0; i < n; i++) { const p = b.poly[i], q = b.poly[(i + 1) % n]; const l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > ll) { ll = l; li = i; } }
  const p0 = b.poly[li], p1 = b.poly[(li + 1) % n];
  const ax = (p1[0] - p0[0]) / ll, az = (p1[1] - p0[1]) / ll, bx = -az, bz = ax;
  let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
  for (const p of b.poly) { const a = p[0] * ax + p[1] * az, bb = p[0] * bx + p[1] * bz; minA = Math.min(minA, a); maxA = Math.max(maxA, a); minB = Math.min(minB, bb); maxB = Math.max(maxB, bb); }
  const ov = 1.2;
  minA -= ov; maxA += ov; minB -= ov; maxB += ov;
  const P = (a: number, bb: number, y: number) => [a * ax + bb * bx, y, a * az + bb * bz];
  const midB = (minB + maxB) / 2;
  const ridgeY = wallTop + Math.min(5.5, (maxB - minB) * 0.32);
  const inA = Math.min(2, (maxA - minA) * 0.15);
  g.kind(WallKind.templeRoof);
  // two long slopes (concave-ish: add a mid crease for the curved look)
  const creaseY = wallTop + (ridgeY - wallTop) * 0.38;
  const cen = P((minA + maxA) / 2, midB, wallTop - 4);
  for (const side of [minB, maxB]) {
    const crease = midB + (side - midB) * 0.55;
    const quads = [[side, wallTop - 0.2, crease, creaseY], [crease, creaseY, midB, ridgeY]];
    for (const [b0, y0, b1, y1] of quads) {
      const A = P(minA, b0, y0), B = P(maxA, b0, y0), C = P(maxA - inA, b1, y1), D = P(minA + inA, b1, y1);
      g.tri3(A, D, C, [[0, 0], [0, 1], [1, 1]], cen); g.tri3(A, C, B, [[0, 0], [1, 1], [1, 0]], cen);
    }
  }
  // hip ends
  for (const [aEnd, aIn] of [[minA, minA + inA], [maxA, maxA - inA]] as const) {
    const A = P(aEnd, minB, wallTop - 0.2), B = P(aEnd, maxB, wallTop - 0.2), C = P(aIn, midB, ridgeY);
    g.tri3(A, C, B, [[0, 0], [0.5, 1], [1, 0]], cen);
  }
  // ridge beam with upturned swallowtails
  g.kind(WallKind.ridge);
  const r0 = minA + inA, r1 = maxA - inA;
  const ridgeBox = (a0: number, a1: number, y0: number, y1: number, lift0: number, lift1: number) => {
    const w = 0.35;
    const c = [P(a0, midB - w, y0 + lift0), P(a1, midB - w, y0 + lift1), P(a1, midB + w, y0 + lift1), P(a0, midB + w, y0 + lift0)];
    const t = [P(a0, midB - w, y1 + lift0), P(a1, midB - w, y1 + lift1), P(a1, midB + w, y1 + lift1), P(a0, midB + w, y1 + lift0)];
    const mid = P((a0 + a1) / 2, midB, (y0 + y1) / 2 + (lift0 + lift1) / 2);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; g.tri3(c[i], t[i], t[j], [[0, 0], [0, 1], [1, 1]], mid); g.tri3(c[i], t[j], c[j], [[0, 0], [1, 1], [1, 0]], mid); }
    g.tri3(t[0], t[3], t[2], [[0, 0], [0, 1], [1, 1]], mid); g.tri3(t[0], t[2], t[1], [[0, 0], [1, 1], [1, 0]], mid);
  };
  ridgeBox(r0, r1, ridgeY, ridgeY + 0.6, 0, 0);
  ridgeBox(r0 - 1.6, r0, ridgeY, ridgeY + 0.5, 1.4, 0);
  ridgeBox(r1, r1 + 1.6, ridgeY, ridgeY + 0.5, 0, 1.4);
}
