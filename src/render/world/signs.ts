// Signage: canvas-drawn monochrome text atlases (Noto Sans TC subset) + instanced sign boxes coloured in TSL.
import * as THREE from 'three/webgpu';
import T from '../tsl';
const { Fn, uv, vec2, vec3, float, mix, step, texture, normalGeometry, abs, max, instancedBufferAttribute, struct, smoothstep, sin, uniform, fract } = T;
import type { SignSpec } from '../../sim/world/types';

export const SIGN_PALETTES: [number, number][] = [
  [0xf4f1e8, 0xc8161d], [0xf7d417, 0x111111], [0x1d5fae, 0xffffff], [0xc8161d, 0xffffff], [0x0f7a4a, 0xffffff],
  [0x161616, 0xf5c518], [0xf08a1c, 0xffffff], [0xffffff, 0x1d5fae], [0x6b1d8a, 0xffffff], [0xf4f1e8, 0x111111],
  [0x8a1c1c, 0xf6d36b], [0x103a6b, 0xf6d36b], [0x0c8a5a, 0xffffff], [0x1f5fb0, 0xf6e000], [0x2b2b2b, 0x4be3ff],
  [0x2b2b2b, 0xff4fa3],
];

let ATLAS = 4096;
let V_CELL: readonly [number, number] = [80, 320];   // vertical cells (51 x 12 = 612)
let H_CELL: readonly [number, number] = [512, 80];   // horizontal cells (8 x 51 = 408)
export const FONT_STACK = '"TR Sans", sans-serif';

/**
 * Pre-drawn sign atlases (all texts known from world data at load). Drawn on canvas, then packed to RG8
 * DataTextures (R = text, G = frame) to halve memory; glyphs ≥ 64 texels at 4096² (art review M0 fix #5).
 */
export class SignAtlas {
  vTex!: THREE.DataTexture;
  hTex!: THREE.DataTexture;
  private vCells = new Map<string, number>();
  private hCells = new Map<string, number>();
  /** fraction of the cell's long axis the drawn text takes (for aspect-correct sampling on any sign shape) */
  private vFrac: number[] = [];
  private hFrac: number[] = [];
  readonly vCols: number; readonly hCols: number;
  readonly vCell: readonly [number, number]; readonly hCell: readonly [number, number];
  readonly size: number;

  constructor(vTexts: string[], hTexts: { text: string; sub?: string }[], half = false, anisotropy = 8) {
    if (half) { ATLAS = 2048; V_CELL = [40, 160]; H_CELL = [256, 40]; }
    this.size = ATLAS; this.vCell = V_CELL; this.hCell = H_CELL;
    this.vCols = Math.floor(ATLAS / V_CELL[0]); this.hCols = Math.floor(ATLAS / H_CELL[0]);
    const vCap = this.vCols * Math.floor(ATLAS / V_CELL[1]), hCap = this.hCols * Math.floor(ATLAS / H_CELL[1]);
    const canvas = document.createElement('canvas'); canvas.width = ATLAS; canvas.height = ATLAS;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    // vertical
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, ATLAS, ATLAS);
    for (const t of vTexts) { if (this.vCells.has(t) || this.vCells.size >= vCap) continue; const i = this.vCells.size; this.vCells.set(t, i); this.drawV(ctx, t, i); }
    this.vTex = this.pack(ctx, anisotropy);
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, ATLAS, ATLAS);
    for (const h of hTexts) { if (this.hCells.has(h.text) || this.hCells.size >= hCap) continue; const i = this.hCells.size; this.hCells.set(h.text, i); this.drawH(ctx, h.text, h.sub, i); }
    this.hTex = this.pack(ctx, anisotropy);
    canvas.width = canvas.height = 1;
  }

  private pack(ctx: CanvasRenderingContext2D, anisotropy: number): THREE.DataTexture {
    const img = ctx.getImageData(0, 0, ATLAS, ATLAS).data;
    const rg = new Uint8Array(ATLAS * ATLAS * 2);
    for (let i = 0, j = 0; i < img.length; i += 4, j += 2) { rg[j] = Math.max(img[i], img[i + 2]); rg[j + 1] = img[i + 1]; }
    const t = new THREE.DataTexture(rg, ATLAS, ATLAS, THREE.RGFormat, THREE.UnsignedByteType);
    t.colorSpace = THREE.NoColorSpace; t.flipY = false; t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.anisotropy = anisotropy;
    t.needsUpdate = true;
    return t;
  }

  private drawV(ctx: CanvasRenderingContext2D, text: string, i: number): void {
    const [cw, ch] = V_CELL;
    const cx = (i % this.vCols) * cw, cy = Math.floor(i / this.vCols) * ch;
    const k = cw / 48;
    ctx.save();
    ctx.fillStyle = 'rgb(0,255,0)';
    ctx.fillRect(cx, cy, cw, 3 * k); ctx.fillRect(cx, cy + ch - 3 * k, cw, 3 * k); ctx.fillRect(cx, cy, 3 * k, ch); ctx.fillRect(cx + cw - 3 * k, cy, 3 * k, ch);
    ctx.fillStyle = 'rgb(255,0,0)';
    const chars = [...text].slice(0, 7);
    const size = Math.min(cw * 0.84, Math.floor((ch - 14 * k) / chars.length));
    ctx.font = `900 ${size}px ${FONT_STACK}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const total = size * chars.length;
    this.vFrac[i] = Math.min(1, total / ch);
    const y0 = cy + (ch - total) / 2 + size / 2;
    chars.forEach((c, kk) => ctx.fillText(c, cx + cw / 2, y0 + kk * size));
    ctx.restore();
  }

  private drawH(ctx: CanvasRenderingContext2D, text: string, sub: string | undefined, i: number): void {
    const [cw, ch] = H_CELL;
    const cx = (i % this.hCols) * cw, cy = Math.floor(i / this.hCols) * ch;
    const k = ch / 48;
    ctx.save();
    ctx.fillStyle = 'rgb(0,255,0)';
    ctx.fillRect(cx, cy, cw, 2 * k); ctx.fillRect(cx, cy + ch - 2 * k, cw, 2 * k);
    const main = [...text].slice(0, 10).join('');
    const hasSub = !!sub;
    const size = Math.min(ch * (hasSub ? 0.62 : 0.8), Math.floor((cw - 16 * k) / Math.max(1, [...main].length)));
    ctx.fillStyle = 'rgb(255,0,0)';
    ctx.font = `900 ${size}px ${FONT_STACK}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(main, cx + cw / 2, cy + (hasSub ? ch * 0.38 : ch / 2 + k));
    let tw = ctx.measureText(main).width;
    if (hasSub) { ctx.font = `700 ${Math.round(12 * k)}px ${FONT_STACK}`; ctx.fillText(sub!, cx + cw / 2, cy + ch * 0.8); tw = Math.max(tw, ctx.measureText(sub!).width); }
    this.hFrac[i] = Math.min(1, tw / cw);
    ctx.restore();
  }

  vertical(text: string): number { return this.vCells.get(text) ?? (text.length % Math.max(1, this.vCells.size)); }
  /** text extent along the cell's long axis (0..1) */
  textFrac(vertical: boolean, cell: number): number { return (vertical ? this.vFrac[cell] : this.hFrac[cell]) ?? 1; }
  horizontal(text: string): number { return this.hCells.get(text) ?? (text.length % Math.max(1, this.hCells.size)); }
}

const SOut = struct({ col: 'vec3', emis: 'vec3', rough: 'float' });
/** hour of day for the signs: between 03:30 and 08:00 about half the shops have switched theirs off (art M1 CLK-003) */
export const uSignHour = uniform(21);

export interface SignMaterialUniforms { night: { value: number } }

export function createSignMaterial(atlas: THREE.Texture, cell: readonly [number, number], cols: number, uNight: any, kindIsVertical: boolean, banner = false, atlasSize = 4096): THREE.MeshStandardNodeMaterial {
  const ATLAS_N = atlasSize;
  const mat = new THREE.MeshStandardNodeMaterial();
  // attributes set per InstancedMesh via setAttribute on geometry: sCell, sBg, sFg, sLit
  const make = (sCell: THREE.InstancedBufferAttribute, sBg: THREE.InstancedBufferAttribute, sFg: THREE.InstancedBufferAttribute, sLit: THREE.InstancedBufferAttribute, sTf: THREE.InstancedBufferAttribute) => {
    const cellN = instancedBufferAttribute(sCell, 'float');
    const tf = instancedBufferAttribute(sTf, 'vec2'); // (text extent along the long axis, face aspect w/h)
    const bg = instancedBufferAttribute(sBg, 'vec3');
    const fg = instancedBufferAttribute(sFg, 'vec3');
    const lit = instancedBufferAttribute(sLit, 'vec2'); // (brightness, neon)
    const g = Fn(() => {
      const face = step(0.5, abs(normalGeometry.z));   // raw normal: normalLocal is instance-rotated
      // instanced attributes reach the fragment stage with ~1e-7 jitter: round before floor/mod or rows flip per pixel
      const cellR = cellN.add(0.5).floor();
      const cy = cellR.add(0.5).div(cols).floor();
      const cx = cellR.sub(cy.mul(cols));
      // banners: text in a horizontal band, procedural ad art above/below
      const bandV = banner ? uv().y.sub(0.08).div(0.34).clamp(0, 1) : uv().y;
      const inBand = banner ? step(0.08, uv().y).mul(step(uv().y, 0.42)) : float(1);
      const cu = vec2(cx.add(uv().x).mul(cell[0] / ATLAS_N), cy.add(float(1).sub(bandV)).mul(cell[1] / ATLAS_N));
      const m = texture(atlas, cu);
      // glyphs keep their proportions on any sign shape (art M1: 「鹹酥雞」 stretched 1.4x): the cell is sampled at the
      // face's aspect around the centre and shrunk evenly when the text would not fit; outside the cell = plain board
      const ca = cell[0] / cell[1];
      let tu = uv().x, tv = bandV;
      if (!banner) {
        if (kindIsVertical) {
          const g = float(ca).div(tf.y.max(0.05)), s = max(float(1), tf.x.mul(1.08).div(g));
          tv = bandV.sub(0.5).mul(g).mul(s).add(0.5); tu = uv().x.sub(0.5).mul(s).add(0.5);
        } else {
          const f = tf.y.div(ca), s = max(float(1), tf.x.mul(1.08).div(f));
          tu = uv().x.sub(0.5).mul(f).mul(s).add(0.5); tv = bandV.sub(0.5).mul(s).add(0.5);
        }
      }
      const inCell = step(0.0, tu).mul(step(tu, 1.0)).mul(step(0.0, tv)).mul(step(tv, 1.0));
      const mt = texture(atlas, vec2(cx.add(tu.clamp(0, 1)).mul(cell[0] / ATLAS_N), cy.add(float(1).sub(tv.clamp(0, 1))).mul(cell[1] / ATLAS_N)));
      const textM = mt.r.mul(inCell).mul(face).mul(inBand), frame = m.g.mul(face).mul(inBand), subM = float(0);
      const art = banner ? mix(bg, fg, step(0.5, sin(uv().x.mul(9.0).add(uv().y.mul(5.0)).add(cellN)).mul(0.5).add(0.5)).mul(0.35)).mul(smoothstep(0.42, 0.5, uv().y)).mul(face) : vec3(0);
      const neon = lit.y;
      const faceCol = mix(mix(bg, fg, max(textM, subM)), vec3(0.75, 0.75, 0.72), frame.mul(0.6)).add(art.mul(0.6));
      const col = mix(vec3(0.55, 0.55, 0.53), faceCol, face);
      // lightbox: whole face glows (bg dimmer than text); neon: tubes glow, bg dark
      const box = mix(bg.mul(0.55), fg.mul(1.4), max(textM, subM)).mul(lit.x);
      const tube = fg.mul(max(textM, frame.mul(0.8))).mul(3.2);
      const dawnOff = step(3.5, uSignHour).mul(step(uSignHour, 8.0)).mul(step(0.5, fract(cellR.mul(0.6180339))));
      const emis = mix(box, tube, neon).add(art.mul(lit.x).mul(0.9)).mul(uNight.mul(0.85).add(banner ? 0.15 : 0)).mul(face).mul(float(1).sub(dawnOff));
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
    const cell = new Float32Array(n), bg = new Float32Array(n * 3), fg = new Float32Array(n * 3), lit = new Float32Array(n * 2), tf = new Float32Array(n * 2);
    const geo = box.clone();
    const attrs = { cell: new THREE.InstancedBufferAttribute(cell, 1), bg: new THREE.InstancedBufferAttribute(bg, 3), fg: new THREE.InstancedBufferAttribute(fg, 3), lit: new THREE.InstancedBufferAttribute(lit, 2), tf: new THREE.InstancedBufferAttribute(tf, 2) };
    const mat = createSignMaterial(g.vertical ? atlas.vTex : atlas.hTex, g.vertical ? atlas.vCell : atlas.hCell, g.vertical ? atlas.vCols : atlas.hCols, uNight, g.vertical, g.banner, atlas.size);
    (mat as unknown as { __make: (a: THREE.InstancedBufferAttribute, b: THREE.InstancedBufferAttribute, c: THREE.InstancedBufferAttribute, d: THREE.InstancedBufferAttribute, e: THREE.InstancedBufferAttribute) => void }).__make(attrs.cell, attrs.bg, attrs.fg, attrs.lit, attrs.tf);
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    g.list.forEach((s, i) => {
      cell[i] = g.vertical ? atlas.vertical(s.text) : atlas.horizontal(s.text);
      tf[i * 2] = atlas.textFrac(g.vertical, cell[i]); tf[i * 2 + 1] = s.w / Math.max(0.05, s.h);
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
