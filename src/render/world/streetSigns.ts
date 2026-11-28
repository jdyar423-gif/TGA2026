// Taipei-style bilingual street-name plates (藍底白字 + English) on the intersection poles (M1-I18N-004).
// Names come from world data (street_sign props: "中文|English"); drawn once into an RG8 atlas like the shop signs.
import * as THREE from 'three/webgpu';
import T from '../tsl';
const { Fn, uv, vec2, vec3, float, mix, step, texture, normalGeometry, abs, max, instancedBufferAttribute, struct } = T;
import type { Prop } from '../../sim/world/types';
import { FONT_STACK } from './signs';

const CW = 256, CH = 72, COLS = 8;

export class StreetSignAtlas {
  readonly tex: THREE.DataTexture;
  private cells = new Map<string, number>();
  readonly rows: number; readonly h: number;
  constructor(names: string[], anisotropy = 8) {
    const uniq = [...new Set(names)].slice(0, 640);
    this.rows = Math.max(1, Math.ceil(uniq.length / COLS));
    const W = CW * COLS; let H = 1; while (H < this.rows * CH) H *= 2; this.h = H;
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    uniq.forEach((n, i) => {
      this.cells.set(n, i);
      const [zh, en] = n.split('|');
      const x = (i % COLS) * CW, y = Math.floor(i / COLS) * CH;
      ctx.fillStyle = 'rgb(0,255,0)'; // frame (G)
      ctx.fillRect(x + 3, y + 3, CW - 6, 3); ctx.fillRect(x + 3, y + CH - 6, CW - 6, 3); ctx.fillRect(x + 3, y + 3, 3, CH - 6); ctx.fillRect(x + CW - 6, y + 3, 3, CH - 6);
      ctx.fillStyle = 'rgb(255,0,0)'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; // text (R)
      const zs = Math.min(36, Math.floor((CW - 24) / Math.max(1, [...zh].length)));
      ctx.font = `700 ${zs}px ${FONT_STACK}`; ctx.fillText(zh, x + CW / 2, y + 27);
      ctx.font = `700 15px ${FONT_STACK}`; ctx.fillText((en || '').slice(0, 30), x + CW / 2, y + 56, CW - 20);
    });
    const img = ctx.getImageData(0, 0, W, H).data;
    const rg = new Uint8Array(W * H * 2);
    for (let i = 0, j = 0; i < img.length; i += 4, j += 2) { rg[j] = img[i]; rg[j + 1] = img[i + 1]; }
    this.tex = new THREE.DataTexture(rg, W, H, THREE.RGFormat, THREE.UnsignedByteType);
    this.tex.colorSpace = THREE.NoColorSpace; this.tex.flipY = false; this.tex.generateMipmaps = true;
    this.tex.minFilter = THREE.LinearMipmapLinearFilter; this.tex.magFilter = THREE.LinearFilter; this.tex.anisotropy = anisotropy;
    this.tex.needsUpdate = true;
    canvas.width = canvas.height = 1;
  }
  cell(name: string): number { return this.cells.get(name) ?? 0; }
}

const SOut = struct({ col: 'vec3', emis: 'vec3' });

export function buildStreetPlates(props: Prop[], atlas: StreetSignAtlas, uNight: any, box: THREE.BoxGeometry): THREE.InstancedMesh | null {
  const list = props.filter((p) => p.kind === 'street_sign' && p.s);
  if (!list.length) return null;
  const n = list.length;
  const cellA = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.45, metalness: 0.1 });
  const cellN = instancedBufferAttribute(cellA, 'float');
  const g = Fn(() => {
    // raw geometry normal: on an InstancedMesh normalLocal is already rotated by the instance (CLAUDE.md pitfalls), so a
    // test on it picks faces by street direction. BoxGeometry maps both big faces to read correctly from their own side.
    const face = step(0.5, abs(normalGeometry.z));
    const u = uv().x;
    const c = cellN.add(0.5).floor();                     // attribute jitter guard (CLAUDE.md pitfalls)
    const cy = c.add(0.5).div(COLS).floor(), cx = c.sub(cy.mul(COLS));
    const m = texture(atlas.tex, vec2(cx.add(u).mul(CW / (CW * COLS)), cy.add(float(1).sub(uv().y)).mul(CH / atlas.h)));
    const ink = max(m.r, m.g).mul(face);
    const blue = vec3(0.03, 0.17, 0.48), white = vec3(0.92, 0.94, 0.96);
    const col = mix(vec3(0.35, 0.37, 0.4), mix(blue, white, ink), face);
    return SOut(col, col.mul(face).mul(uNight.mul(0.35)));
  });
  const out = g();
  mat.colorNode = out.get('col'); mat.emissiveNode = out.get('emis');
  const mesh = new THREE.InstancedMesh(box.clone(), mat, n);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3(1.25, 0.36, 0.04), y = new THREE.Vector3(0, 1, 0);
  list.forEach((s, i) => {
    cellA.array[i] = atlas.cell(s.s!);
    // plate along the street it names, sticking out from the pole top
    const fx = Math.sin(s.rot), fz = Math.cos(s.rot);
    p.set(s.x + fx * 0.66, 3.0, s.z + fz * 0.66); q.setFromAxisAngle(y, s.rot - Math.PI / 2);
    m4.compose(p, q, sc); mesh.setMatrixAt(i, m4);
  });
  mesh.instanceMatrix.needsUpdate = true; cellA.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}
