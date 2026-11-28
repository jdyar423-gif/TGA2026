// Signage: canvas-drawn monochrome text atlases (Noto Sans TC subset) + instanced sign boxes coloured in TSL.
import * as THREE from 'three/webgpu';
import T from '../tsl';
const { Fn, uv, vec2, vec3, float, mix, step, texture, normalLocal, abs, max, instancedBufferAttribute, struct, smoothstep, sin } = T;
import type { SignSpec } from '../../sim/world/types';

export const SIGN_PALETTES: [number, number][] = [
  [0xf4f1e8, 0xc8161d], [0xf7d417, 0x111111], [0x1d5fae, 0xffffff], [0xc8161d, 0xffffff], [0x0f7a4a, 0xffffff],
  [0x161616, 0xf5c518], [0xf08a1c, 0xffffff], [0xffffff, 0x1d5fae], [0x6b1d8a, 0xffffff], [0xf4f1e8, 0x111111],
  [0x8a1c1c, 0xf6d36b], [0x103a6b, 0xf6d36b], [0x0c8a5a, 0xffffff], [0x1f5fb0, 0xf6e000], [0x2b2b2b, 0x4be3ff],
  [0x2b2b2b, 0xff4fa3],
];

const ATLAS = 2048;
const V_CELL = [48, 192] as const;   // vertical cells (42 x 10)
const H_CELL = [256, 48] as const;   // horizontal cells (8 x 42)
export const FONT_STACK = '"TR Sans", sans-serif';

export class SignAtlas {
  readonly vTex: THREE.CanvasTexture;
  readonly hTex: THREE.CanvasTexture;
  private vCells = new Map<string, number>();
  private hCells = new Map<string, number>();
  private vCtx: CanvasRenderingContext2D;
  private hCtx: CanvasRenderingContext2D;

  constructor() {
    const mk = () => { const c = document.createElement('canvas'); c.width = ATLAS; c.height = ATLAS; return c; };
    const vc = mk(), hc = mk();
    this.vCtx = vc.getContext('2d')!; this.hCtx = hc.getContext('2d')!;
    for (const ctx of [this.vCtx, this.hCtx]) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, ATLAS, ATLAS); }
    this.vTex = new THREE.CanvasTexture(vc); this.hTex = new THREE.CanvasTexture(hc);
    for (const t of [this.vTex, this.hTex]) { t.colorSpace = THREE.NoColorSpace; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; }
  }

  /** Returns cell index for a vertical sign text, drawing it on first use. */
  vertical(text: string): number {
    let i = this.vCells.get(text);
    if (i !== undefined) return i;
    i = this.vCells.size;
    if (i >= 420) return text.length % 420;
    this.vCells.set(text, i);
    const cx = (i % 42) * V_CELL[0], cy = Math.floor(i / 42) * V_CELL[1];
    const ctx = this.vCtx;
    const chars = [...text].slice(0, 7);
    const size = Math.min(40, Math.floor((V_CELL[1] - 14) / chars.length));
    ctx.save();
    ctx.fillStyle = 'rgb(0,255,0)'; // G = frame
    ctx.fillRect(cx, cy, V_CELL[0], 3); ctx.fillRect(cx, cy + V_CELL[1] - 3, V_CELL[0], 3); ctx.fillRect(cx, cy, 3, V_CELL[1]); ctx.fillRect(cx + V_CELL[0] - 3, cy, 3, V_CELL[1]);
    ctx.fillStyle = 'rgb(255,0,0)'; // R = text
    ctx.font = `900 ${size}px ${FONT_STACK}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const total = size * chars.length;
    const y0 = cy + (V_CELL[1] - total) / 2 + size / 2;
    chars.forEach((ch, k) => ctx.fillText(ch, cx + V_CELL[0] / 2, y0 + k * size));
    ctx.restore();
    this.vTex.needsUpdate = true;
    return i;
  }

  horizontal(text: string, sub?: string): number {
    const key = text;
    let i = this.hCells.get(key);
    if (i !== undefined) return i;
    i = this.hCells.size;
    if (i >= 336) return text.length % 336;
    this.hCells.set(key, i);
    const cx = (i % 8) * H_CELL[0], cy = Math.floor(i / 8) * H_CELL[1];
    const ctx = this.hCtx;
    ctx.save();
    ctx.fillStyle = 'rgb(0,255,0)';
    ctx.fillRect(cx, cy, H_CELL[0], 2); ctx.fillRect(cx, cy + H_CELL[1] - 2, H_CELL[0], 2);
    const main = [...text].slice(0, 10).join('');
    const hasSub = !!sub;
    const size = Math.min(hasSub ? 30 : 38, Math.floor((H_CELL[0] - 16) / Math.max(1, [...main].length)));
    ctx.fillStyle = 'rgb(255,0,0)';
    ctx.font = `900 ${size}px ${FONT_STACK}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(main, cx + H_CELL[0] / 2, cy + (hasSub ? 18 : H_CELL[1] / 2 + 1));
    if (hasSub) { ctx.fillStyle = 'rgb(0,0,255)'; ctx.font = `700 12px ${FONT_STACK}`; ctx.fillText(sub!, cx + H_CELL[0] / 2, cy + 39); }
    ctx.restore();
    this.hTex.needsUpdate = true;
    return i;
  }
}

const SOut = struct({ col: 'vec3', emis: 'vec3', rough: 'float' });

export interface SignMaterialUniforms { night: { value: number } }

export function createSignMaterial(atlas: THREE.Texture, cell: readonly [number, number], cols: number, uNight: any, kindIsVertical: boolean, banner = false): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  // attributes set per InstancedMesh via setAttribute on geometry: sCell, sBg, sFg, sLit
  const make = (sCell: THREE.InstancedBufferAttribute, sBg: THREE.InstancedBufferAttribute, sFg: THREE.InstancedBufferAttribute, sLit: THREE.InstancedBufferAttribute) => {
    const cellN = instancedBufferAttribute(sCell, 'float');
    const bg = instancedBufferAttribute(sBg, 'vec3');
    const fg = instancedBufferAttribute(sFg, 'vec3');
    const lit = instancedBufferAttribute(sLit, 'vec2'); // (brightness, neon)
    const g = Fn(() => {
      const face = step(0.5, abs(normalLocal.z));
      // instanced attributes reach the fragment stage with ~1e-7 jitter: round before floor/mod or rows flip per pixel
      const cellR = cellN.add(0.5).floor();
      const cy = cellR.add(0.5).div(cols).floor();
      const cx = cellR.sub(cy.mul(cols));
      // banners: text in a horizontal band, procedural ad art above/below
      const bandV = banner ? uv().y.sub(0.08).div(0.34).clamp(0, 1) : uv().y;
      const inBand = banner ? step(0.08, uv().y).mul(step(uv().y, 0.42)) : float(1);
      const cu = vec2(cx.add(uv().x).mul(cell[0] / ATLAS), cy.add(float(1).sub(bandV)).mul(cell[1] / ATLAS));
      const m = texture(atlas, vec2(cu.x, float(1).sub(cu.y))).rgb;
      const textM = m.r.mul(face).mul(inBand), frame = m.g.mul(face).mul(inBand), subM = m.b.mul(face).mul(inBand);
      const art = banner ? mix(bg, fg, step(0.5, sin(uv().x.mul(9.0).add(uv().y.mul(5.0)).add(cellN)).mul(0.5).add(0.5)).mul(0.35)).mul(smoothstep(0.42, 0.5, uv().y)).mul(face) : vec3(0);
      const neon = lit.y;
      const faceCol = mix(mix(bg, fg, max(textM, subM)), vec3(0.75, 0.75, 0.72), frame.mul(0.6)).add(art.mul(0.6));
      const col = mix(vec3(0.55, 0.55, 0.53), faceCol, face);
      // lightbox: whole face glows (bg dimmer than text); neon: tubes glow, bg dark
      const box = mix(bg.mul(0.55), fg.mul(1.4), max(textM, subM)).mul(lit.x);
      const tube = fg.mul(max(textM, frame.mul(0.8))).mul(3.2);
      const emis = mix(box, tube, neon).add(art.mul(lit.x).mul(0.9)).mul(uNight.mul(0.85).add(banner ? 0.15 : 0)).mul(face);
      const flick = float(0);
      return SOut(col, emis.mul(float(1).sub(flick)), mix(float(0.35), float(0.2), face));
    });
    const out = g();
    mat.colorNode = out.get('col');
    mat.emissiveNode = out.get('emis');
    mat.roughnessNode = out.get('rough');
  };
  (mat as unknown as { __make: typeof make }).__make = make;
  void kindIsVertical;
  return mat;
}

/** Build instanced meshes for a chunk's signs. One mesh for vertical/neon, one for horizontal/storefront. */
export function buildSignMeshes(signs: SignSpec[], atlas: SignAtlas, uNight: any, box: THREE.BoxGeometry): THREE.InstancedMesh[] {
  const groups: { vertical: boolean; banner: boolean; list: SignSpec[] }[] = [
    { vertical: true, banner: false, list: signs.filter((s) => s.kind === 'vertical' || s.kind === 'neon') },
    { vertical: false, banner: false, list: signs.filter((s) => s.kind === 'horizontal' || s.kind === 'storefront') },
    { vertical: false, banner: true, list: signs.filter((s) => s.kind === 'banner') },
  ];
  const out: THREE.InstancedMesh[] = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3(), yAxis = new THREE.Vector3(0, 1, 0);
  const c = new THREE.Color();
  for (const g of groups) {
    if (!g.list.length) continue;
    const n = g.list.length;
    const cell = new Float32Array(n), bg = new Float32Array(n * 3), fg = new Float32Array(n * 3), lit = new Float32Array(n * 2);
    const geo = box.clone();
    const attrs = { cell: new THREE.InstancedBufferAttribute(cell, 1), bg: new THREE.InstancedBufferAttribute(bg, 3), fg: new THREE.InstancedBufferAttribute(fg, 3), lit: new THREE.InstancedBufferAttribute(lit, 2) };
    const mat = createSignMaterial(g.vertical ? atlas.vTex : atlas.hTex, g.vertical ? V_CELL : H_CELL, g.vertical ? 42 : 8, uNight, g.vertical, g.banner);
    (mat as unknown as { __make: (a: THREE.InstancedBufferAttribute, b: THREE.InstancedBufferAttribute, c: THREE.InstancedBufferAttribute, d: THREE.InstancedBufferAttribute) => void }).__make(attrs.cell, attrs.bg, attrs.fg, attrs.lit);
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    g.list.forEach((s, i) => {
      cell[i] = g.vertical ? atlas.vertical(s.text) : atlas.horizontal(s.text, s.sub);
      const pal = SIGN_PALETTES[s.palette % SIGN_PALETTES.length];
      c.setHex(pal[0]).convertSRGBToLinear(); bg.set([c.r, c.g, c.b], i * 3);
      c.setHex(pal[1]).convertSRGBToLinear(); fg.set([c.r, c.g, c.b], i * 3);
      lit[i * 2] = s.lit; lit[i * 2 + 1] = s.kind === 'neon' ? 1 : 0;
      p.set(s.x, s.y, s.z); q.setFromAxisAngle(yAxis, s.rot); sc.set(s.w, s.h, s.d);
      m4.compose(p, q, sc); mesh.setMatrixAt(i, m4);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.frustumCulled = true;
    out.push(mesh);
  }
  return out;
}
