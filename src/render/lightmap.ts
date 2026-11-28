// Baked night light pools on the ground (street lamps, shop spill, signs, stalls) into one canvas texture.
import * as THREE from 'three/webgpu';
import type { WorldData } from '../sim/world/types';
import { SIGN_PALETTES } from './world/signs';
import { groundRing } from '../sim/world/buildingGeom';

export const LM_SIZE = 2048;

export function bakeLightmap(world: WorldData): { texture: THREE.CanvasTexture; rect: THREE.Vector4 } {
  const b = world.manifest.bounds;
  const m = 120;
  const minX = b.minX - m, minZ = b.minZ - m, sx = b.maxX - b.minX + 2 * m, sz = b.maxZ - b.minZ + 2 * m;
  const canvas = document.createElement('canvas');
  canvas.width = LM_SIZE; canvas.height = LM_SIZE;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, LM_SIZE, LM_SIZE);
  ctx.globalCompositeOperation = 'lighter';
  const kx = LM_SIZE / sx, kz = LM_SIZE / sz;
  const X = (x: number) => (x - minX) * kx, Z = (z: number) => (z - minZ) * kz;
  const pool = (x: number, z: number, r: number, rgb: [number, number, number], a: number) => {
    const px = X(x), pz = Z(z), pr = Math.max(1.5, r * kx);
    const g = ctx.createRadialGradient(px, pz, 0, px, pz, pr);
    g.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`);
    g.addColorStop(0.45, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a * 0.45})`);
    g.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(px - pr, pz - pr, pr * 2, pr * 2);
  };
  const hexRgb = (h: number): [number, number, number] => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
  for (const c of world.chunks.values()) {
    for (const p of c.props) {
      if (p.kind === 'lamp') { const lx = p.x + Math.sin(p.rot) * 1.5, lz = p.z + Math.cos(p.rot) * 1.5; pool(lx, lz, 11, [255, 205, 140], 0.55); pool(lx, lz, 4.5, [255, 220, 170], 0.5); }   // soft spill + a bright core: a readable pool (art M1 REN-005)
      else if (p.kind === 'stall') pool(p.x, p.z, 3.4, [255, 214, 160], 0.16);   // warm but dim: the market floor stays night-dark (art M1)
      else if (p.kind === 'mrt_entrance') pool(p.x, p.z, 6, [235, 245, 255], 0.45);
      else if (p.kind === 'incense_burner') pool(p.x, p.z, 12, [255, 150, 80], 0.45);
      else if (p.kind === 'lantern_string') pool(p.x, p.z, 7, [255, 70, 40], 0.4);
      else if (p.kind === 'bus_stop') pool(p.x, p.z, 4, [230, 240, 255], 0.35);
    }
    for (const s of c.signs) {
      const pal = SIGN_PALETTES[s.palette % SIGN_PALETTES.length];
      const neon = s.kind === 'neon';
      const col = hexRgb(neon ? pal[1] : pal[0]);
      const tint: [number, number, number] = neon ? col : [Math.round(col[0] * 0.6 + 100), Math.round(col[1] * 0.6 + 100), Math.round(col[2] * 0.6 + 100)];
      const r = s.kind === 'vertical' || neon ? 3.5 + s.h * 0.35 : 3.5;
      pool(s.x, s.z, r, tint, (neon ? 0.26 : 0.12) * s.lit);
    }
    for (const p of c.pois) {
      if (p.kind === 'convenience') pool(p.x, p.z, 9, [235, 250, 255], 0.7);
      else if (p.kind === 'temple') pool(p.x, p.z, 16, [255, 140, 70], 0.25);
    }
    // shop spill: along shopfront / arcade edges
    ctx.lineCap = 'round';
    for (const bd of c.buildings) {
      if (!bd.front.length) continue;
      const gr = groundRing(bd);
      const arc = new Set(bd.arcade);
      for (const e of bd.front) {
        const p = bd.poly[e], q = bd.poly[(e + 1) % bd.poly.length];
        const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (len < 2) continue;
        const nx = (q[1] - p[1]) / len, nz = -(q[0] - p[0]) / len;
        const warm = ((bd.seed >>> 5) % 3) === 0;
        const rgb = warm ? '255,205,150' : '225,240,255';
        const off = arc.has(e) ? -1.0 : 1.4;
        ctx.strokeStyle = `rgba(${rgb},${arc.has(e) ? 0.22 : 0.13})`;
        ctx.lineWidth = Math.max(2, (arc.has(e) ? 6.5 : 4) * kx);
        ctx.beginPath();
        ctx.moveTo(X(p[0] + nx * off), Z(p[1] + nz * off));
        ctx.lineTo(X(q[0] + nx * off), Z(q[1] + nz * off));
        ctx.stroke();
      }
      void gr;
    }
  }
  // soft blur pass for smoother pools
  ctx.globalCompositeOperation = 'source-over';
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return { texture: tex, rect: new THREE.Vector4(minX, minZ, sx, sz) };
}
