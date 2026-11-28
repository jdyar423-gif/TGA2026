// Builds one merged BufferGeometry per chunk for all buildings (facade material handles look).
import * as THREE from 'three/webgpu';
import type { Building } from '../../sim/world/types';
import { groundRing, arcadeColumns, arcadeFloorY, ARCADE_DEPTH, GROUND_H, COLUMN_SIZE, COLUMN_SPACING } from '../../sim/world/buildingGeom';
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
        if (b.style === 'redbrick') { g.kind(WallKind.redbrick); archSpandrels(g, b); }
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

/** 剝皮寮 / 紅磚 arcades: a round brick arch over every bay between the columns (the spandrels fill the corners up to
 *  the beam), drawn on both faces so it reads from the street and from under the arcade. */
function archSpandrels(g: GeoBuilder, b: Building): void {
  const SEG = 8, top = GROUND_H;
  for (const e of b.arcade) {
    const p = b.poly[e], q = b.poly[(e + 1) % b.poly.length];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const n = Math.max(1, Math.round(len / COLUMN_SPACING));
    const tx = (q[0] - p[0]) / len, tz = (q[1] - p[1]) / len, nx = tz, nz = -tx;
    const bay = len / n, span = bay - COLUMN_SIZE, r = Math.min(span / 2, top - 1.9), crown = top - 0.22, spring = crown - r;
    if (span < 1.2) continue;
    for (let i = 0; i < n; i++) {
      const c0 = i * bay + bay / 2;                                  // bay centre along the edge
      for (const [off, sgn] of [[0.02, 1], [-0.28, -1]] as const) {    // street face, then the face under the arcade
        const P = (a: number, y: number) => [p[0] + tx * a + nx * off, y, p[1] + tz * a + nz * off];
        const inside = [p[0] + tx * c0 - nx * sgn * 3, top / 2, p[1] + tz * c0 - nz * sgn * 3];
        // jambs from the column faces up to the springing line are open; the arch rises from there to the crown
        for (let k = 0; k < SEG; k++) {
          const a0 = Math.PI - (k / SEG) * Math.PI, a1 = Math.PI - ((k + 1) / SEG) * Math.PI;
          const x0 = c0 + Math.cos(a0) * r, y0 = spring + Math.sin(a0) * r, x1 = c0 + Math.cos(a1) * r, y1 = spring + Math.sin(a1) * r;
          const A = P(x0, y0), B = P(x1, y1), C = P(x1, top), D = P(x0, top);
          g.tri3(A, B, C, [[x0, y0], [x1, y1], [x1, top]], inside); g.tri3(A, C, D, [[x0, y0], [x1, top], [x0, top]], inside);
        }
        // the corners between the column faces and the springing line, up to the beam
        for (const [xa, xb] of [[c0 - span / 2, c0 - r], [c0 + r, c0 + span / 2]]) {
          if (xb - xa < 0.02) continue;
          const A = P(xa, spring), B = P(xb, spring), C = P(xb, top), D = P(xa, top);
          g.tri3(A, B, C, [[xa, spring], [xb, spring], [xb, top]], inside); g.tri3(A, C, D, [[xa, spring], [xb, top], [xa, top]], inside);
        }
      }
    }
  }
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
  // the street front is a 三川門: three doorways (the middle one widest) between stone-based panels under painted beams
  let fe = b.front[0] ?? -1;
  if (fe < 0) { let best = 0; for (let i = 0; i < n; i++) { const p = b.poly[i], q = b.poly[(i + 1) % n]; const l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > best) { best = l; fe = i; } } }
  let u = 0;
  for (let i = 0; i < n; i++) {
    const p = b.poly[i], q = b.poly[(i + 1) % n];
    const el = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (i !== fe || el < 7) {
      // the rest of the street front (collinear with the door wall) gets the same dado and painted beams
      const fp = b.poly[fe], fq = b.poly[(fe + 1) % n], fl = Math.hypot(fq[0] - fp[0], fq[1] - fp[1]) || 1;
      const aligned = fe >= 0 && ((q[1] - p[1]) * (fq[1] - fp[1]) + (q[0] - p[0]) * (fq[0] - fp[0])) / ((el || 1) * fl) > 0.95;
      g.kind(aligned ? WallKind.templeFront : WallKind.temple); u = g.wall(p, q, 0, wallTop, u); continue;
    }
    const at = (t: number): P2 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    const parts: [number, boolean][] = [[0.12, false], [0.15, true], [0.08, false], [0.3, true], [0.08, false], [0.15, true], [0.12, false]];
    const doorH = Math.min(4.2, wallTop * 0.72);
    const nx = (q[1] - p[1]) / el, nz = -(q[0] - p[0]) / el, inset = 0.35;   // doors sit in a shallow recess
    let t0 = 0;
    for (const [w, door] of parts) {
      const a = at(t0), c = at(t0 + w); t0 += w;
      g.kind(WallKind.templeFront);
      if (!door) { u = g.wall(a, c, 0, wallTop, u); continue; }
      u = g.wall(a, c, doorH, wallTop, u);
      // recess jambs + the door leaves (UV 0..1 across the doorway)
      const ai: P2 = [a[0] - nx * inset, a[1] - nz * inset], ci: P2 = [c[0] - nx * inset, c[1] - nz * inset];
      g.wall(a, ai, 0, doorH, 0); g.wall(ci, c, 0, doorH, 0);
      g.kind(WallKind.templeDoor);
      const ctr = [ (a[0] + c[0]) / 2 - nx * 3, doorH / 2, (a[1] + c[1]) / 2 - nz * 3 ];
      g.tri3([ai[0], 0, ai[1]], [ci[0], doorH, ci[1]], [ai[0], doorH, ai[1]], [[0, 0], [1, 1], [0, 1]], ctr);
      g.tri3([ai[0], 0, ai[1]], [ci[0], 0, ci[1]], [ci[0], doorH, ci[1]], [[0, 0], [1, 0], [1, 1]], ctr);
    }
  }
  // oriented bounding box via longest edge
  let li = 0, ll = 0;
  for (let i = 0; i < n; i++) { const p = b.poly[i], q = b.poly[(i + 1) % n]; const l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > ll) { ll = l; li = i; } }
  const p0 = b.poly[li], p1 = b.poly[(li + 1) % n];
  const ax = (p1[0] - p0[0]) / ll, az = (p1[1] - p0[1]) / ll, bx = -az, bz = ax;
  let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
  for (const p of b.poly) { const a = p[0] * ax + p[1] * az, bb = p[0] * bx + p[1] * bz; minA = Math.min(minA, a); maxA = Math.max(maxA, a); minB = Math.min(minB, bb); maxB = Math.max(maxB, bb); }
  const P = (a: number, bb: number, y: number) => [a * ax + bb * bx, y, a * az + bb * bz];
  const cen = P((minA + maxA) / 2, (minB + maxB) / 2, wallTop - 4);
  const box = (a0: number, a1: number, b0: number, b1: number, y0: number, y1: number, lift0: number, lift1: number, inside: number[]) => {
    const c = [P(a0, b0, y0 + lift0), P(a1, b0, y0 + lift1), P(a1, b1, y0 + lift1), P(a0, b1, y0 + lift0)];
    const t = [P(a0, b0, y1 + lift0), P(a1, b0, y1 + lift1), P(a1, b1, y1 + lift1), P(a0, b1, y1 + lift0)];
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; g.tri3(c[i], t[i], t[j], [[0, 0], [0, 1], [1, 1]], inside); g.tri3(c[i], t[j], c[j], [[0, 0], [1, 1], [1, 0]], inside); }
    g.tri3(t[0], t[3], t[2], [[0, 0], [0, 1], [1, 1]], inside); g.tri3(t[0], t[2], t[1], [[0, 0], [1, 1], [1, 0]], inside);
  };
  /** Sweeping hipped roof (crease for the curve) with a ridge beam, upturned 燕尾 swallowtails and 剪黏 on the ridge. */
  const roof = (a0: number, a1: number, b0: number, b1: number, eave: number, ridgeY: number, tail: number) => {
    const midB = (b0 + b1) / 2;
    const inA = Math.min(2, (a1 - a0) * 0.15);
    g.kind(WallKind.templeRoof);
    const creaseY = eave + (ridgeY - eave) * 0.38;
    for (const side of [b0, b1]) {
      const crease = midB + (side - midB) * 0.55;
      const quads = [[side, eave - 0.2, crease, creaseY], [crease, creaseY, midB, ridgeY]];
      for (const [bb0, y0, bb1, y1] of quads) {
        const A = P(a0, bb0, y0), B = P(a1, bb0, y0), C = P(a1 - inA, bb1, y1), D = P(a0 + inA, bb1, y1);
        g.tri3(A, D, C, [[0, 0], [0, 1], [1, 1]], cen); g.tri3(A, C, B, [[0, 0], [1, 1], [1, 0]], cen);
      }
    }
    for (const [aEnd, aIn] of [[a0, a0 + inA], [a1, a1 - inA]] as const) {
      const A = P(aEnd, b0, eave - 0.2), B = P(aEnd, b1, eave - 0.2), C = P(aIn, midB, ridgeY);
      g.tri3(A, C, B, [[0, 0], [0.5, 1], [1, 0]], cen);
    }
    g.kind(WallKind.ridge);
    const r0 = a0 + inA, r1 = a1 - inA, w = 0.35;
    const mid = P((r0 + r1) / 2, midB, ridgeY);
    box(r0, r1, midB - w, midB + w, ridgeY, ridgeY + 0.6, 0, 0, mid);
    box(r0 - tail, r0, midB - w * 0.8, midB + w * 0.8, ridgeY, ridgeY + 0.45, tail * 0.95, 0, mid);
    box(r1, r1 + tail, midB - w * 0.8, midB + w * 0.8, ridgeY, ridgeY + 0.45, 0, tail * 0.95, mid);
    // 雙龍搶珠: a pearl on a stand at the centre of the ridge, a dragon either side (colour comes from the ridge mosaic)
    const cA = (r0 + r1) / 2, span = r1 - r0;
    if (span > 5) {
      box(cA - 0.35, cA + 0.35, midB - 0.35, midB + 0.35, ridgeY + 0.6, ridgeY + 1.5, 0, 0, mid);
      for (const sgn of [-1, 1]) box(cA + sgn * span * 0.18, cA + sgn * span * 0.32, midB - 0.22, midB + 0.22, ridgeY + 0.6, ridgeY + 1.05, sgn < 0 ? 0 : 0.5, sgn < 0 ? 0.5 : 0, mid);
    }
  };
  const ov = 1.2;
  const A0 = minA - ov, A1 = maxA + ov, B0 = minB - ov, B1 = maxB + ov;
  const ridgeY = wallTop + Math.min(5.5, (B1 - B0) * 0.32);
  const big = maxA - minA > 14 && maxB - minB > 9;
  if (!big) { roof(A0, A1, B0, B1, wallTop, ridgeY, 1.9); return; }
  // 重簷: a lower skirt roof, then a clerestory and a second, smaller roof on top
  const yL = wallTop + (ridgeY - wallTop) * 0.42, yU = yL + 1.9;
  const ia = (A1 - A0) * 0.2, ib = (B1 - B0) * 0.24;
  roof(A0, A1, B0, B1, wallTop, ridgeY, 1.9);
  g.kind(WallKind.temple);
  const ring: P2[] = [[A0 + ia, B0 + ib], [A1 - ia, B0 + ib], [A1 - ia, B1 - ib], [A0 + ia, B1 - ib]].map(([a, bb]) => { const v = P(a, bb, 0); return [v[0], v[2]] as P2; });
  // keep the ring's winding the same as the footprint (outward normals)
  const sa = ring.reduce((acc, v, i) => { const w2 = ring[(i + 1) % 4]; return acc + v[0] * w2[1] - w2[0] * v[1]; }, 0);
  const so = b.poly.reduce((acc, v, i) => { const w2 = b.poly[(i + 1) % n]; return acc + v[0] * w2[1] - w2[0] * v[1]; }, 0);
  if (Math.sign(sa) !== Math.sign(so)) ring.reverse();
  let uu = 0;
  for (let i = 0; i < 4; i++) uu = g.wall(ring[i], ring[(i + 1) % 4], yL, yU, uu);
  const ub0 = B0 + ib - 0.9, ub1 = B1 - ib + 0.9;
  roof(A0 + ia - 0.9, A1 - ia + 0.9, ub0, ub1, yU, yU + Math.min(4.2, (ub1 - ub0) * 0.34), 2.2);
}
