// Ximending billboards and LED screens: 8 original ad designs drawn on a canvas atlas at load (no external art).
// Static boards show one design; LED screens cycle designs with a pixel grid and a soft scan flicker.
import * as THREE from 'three/webgpu';
import T from '../tsl';
const { Fn, uv, vec2, vec3, float, mix, step, texture, normalGeometry, abs, instancedBufferAttribute, struct, fract, floor, sin, uniform, max } = T;
import type { SignSpec } from '../../sim/world/types';
import { FONT_STACK } from './signs';

const W = 1024, H = 512, COLS = 2, ROWS = 4, N = COLS * ROWS;

type Ctx = CanvasRenderingContext2D;
function grad(ctx: Ctx, x: number, y: number, w: number, h: number, a: string, b: string, vertical = true): void {
  const g = vertical ? ctx.createLinearGradient(x, y, x, y + h) : ctx.createLinearGradient(x, y, x + w, y);
  g.addColorStop(0, a); g.addColorStop(1, b); ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
}
function text(ctx: Ctx, s: string, x: number, y: number, size: number, color: string, weight = 900, align: CanvasTextAlign = 'center', stroke?: string): void {
  ctx.font = `${weight} ${size}px ${FONT_STACK}`; ctx.textAlign = align; ctx.textBaseline = 'middle';
  if (stroke) { ctx.lineWidth = size * 0.12; ctx.strokeStyle = stroke; ctx.lineJoin = 'round'; ctx.strokeText(s, x, y); }
  ctx.fillStyle = color; ctx.fillText(s, x, y);
}
function figure(ctx: Ctx, x: number, y: number, s: number, color: string): void {
  // stylised performer silhouette: head, hair, shoulders, raised arm
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(x, y, 26 * s, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(x - 46 * s, y + 150 * s); ctx.lineTo(x - 34 * s, y + 40 * s); ctx.lineTo(x + 34 * s, y + 40 * s); ctx.lineTo(x + 46 * s, y + 150 * s); ctx.closePath(); ctx.fill();
  ctx.save(); ctx.translate(x + 30 * s, y + 46 * s); ctx.rotate(-0.9); ctx.fillRect(0, -8 * s, 80 * s, 16 * s); ctx.restore();
  ctx.beginPath(); ctx.ellipse(x, y - 14 * s, 32 * s, 20 * s, 0, Math.PI, 0); ctx.fill();
}

const DESIGNS: ((ctx: Ctx, x: number, y: number) => void)[] = [
  // 0 idol concert
  (ctx, x, y) => {
    grad(ctx, x, y, W, H, '#2a0b4a', '#c2186f');
    for (let i = 0; i < 3; i++) { const g = ctx.createRadialGradient(x + 260 + i * 250, y + 120, 10, x + 260 + i * 250, y + 200, 260); g.addColorStop(0, 'rgba(255,240,200,0.55)'); g.addColorStop(1, 'rgba(255,240,200,0)'); ctx.fillStyle = g; ctx.fillRect(x, y, W, H); }
    figure(ctx, x + 260, y + 190, 1.1, '#140422'); figure(ctx, x + 510, y + 170, 1.25, '#140422'); figure(ctx, x + 760, y + 190, 1.1, '#140422');
    text(ctx, 'STAR☆RUSH', x + W / 2, y + 70, 74, '#ffe14d', 900, 'center', '#3a0a5a');
    text(ctx, '星光少女 巡迴演唱會', x + W / 2, y + 400, 64, '#ffffff', 900, 'center', '#5a0a3a');
    text(ctx, '12.24 紅磚劇場  售票中', x + W / 2, y + 468, 38, '#ffd1ec', 700);
  },
  // 1 bubble tea
  (ctx, x, y) => {
    grad(ctx, x, y, W, H, '#f6e7cf', '#e8c79a');
    ctx.fillStyle = '#5a3418'; ctx.beginPath(); ctx.moveTo(x + 120, y + 110); ctx.lineTo(x + 340, y + 110); ctx.lineTo(x + 310, y + 470); ctx.lineTo(x + 150, y + 470); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#d9a46a'; ctx.fillRect(x + 128, y + 150, 204, 120);
    ctx.fillStyle = '#1e1008'; for (let i = 0; i < 26; i++) { ctx.beginPath(); ctx.arc(x + 170 + (i % 7) * 22, y + 400 + Math.floor(i / 7) * 18 - (i % 2) * 6, 10, 0, Math.PI * 2); ctx.fill(); }
    ctx.fillStyle = '#c0392b'; ctx.fillRect(x + 250, y + 30, 18, 120);
    text(ctx, '黑糖波波鮮奶', x + 680, y + 150, 76, '#5a2a0c');
    text(ctx, '第二杯半價', x + 680, y + 270, 92, '#d2261c', 900, 'center', '#ffffff');
    text(ctx, '珍好喝 手搖飲 西門店', x + 680, y + 400, 42, '#5a2a0c', 700);
  },
  // 2 cheap phone 芭樂機
  (ctx, x, y) => {
    grad(ctx, x, y, W, H, '#0a2a6b', '#1e7bd8', false);
    ctx.fillStyle = '#111'; ctx.fillRect(x + 90, y + 60, 200, 390); ctx.fillStyle = '#3fd0ff'; ctx.fillRect(x + 106, y + 90, 168, 210);
    ctx.fillStyle = '#ddd'; for (let i = 0; i < 12; i++) ctx.fillRect(x + 112 + (i % 3) * 56, y + 318 + Math.floor(i / 3) * 30, 44, 22);
    text(ctx, '芭樂機 G7', x + 650, y + 120, 96, '#ffffff', 900, 'center', '#06204f');
    text(ctx, '超長待機 72 小時', x + 650, y + 250, 56, '#9ff3ff');
    text(ctx, 'NT$ 4,990', x + 650, y + 380, 84, '#ffe14d', 900, 'center', '#06204f');
  },
  // 3 movie poster
  (ctx, x, y) => {
    grad(ctx, x, y, W, H, '#05171c', '#5b0f14');
    ctx.fillStyle = '#020a0c'; for (let i = 0; i < 18; i++) { const bw = 40 + (i * 37) % 50, bh = 80 + (i * 53) % 220; ctx.fillRect(x + i * 58, y + H - bh, bw, bh); }
    ctx.fillStyle = '#f0c04a'; for (let i = 0; i < 40; i++) ctx.fillRect(x + (i * 131) % W, y + H - 40 - (i * 71) % 200, 6, 8);
    text(ctx, '艋舺夜行', x + W / 2, y + 170, 150, '#f4efe6', 900, 'center', '#3a0508');
    text(ctx, '熱映中  輔12', x + W / 2, y + 320, 52, '#f0c04a', 700);
  },
  // 4 mobile game
  (ctx, x, y) => {
    grad(ctx, x, y, W, H, '#ffd400', '#ff3d8b');
    ctx.fillStyle = 'rgba(255,255,255,0.35)'; for (let i = 0; i < 12; i++) { ctx.save(); ctx.translate(x + W / 2, y + H / 2); ctx.rotate(i * Math.PI / 6); ctx.fillRect(0, -20, 700, 40); ctx.restore(); }
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 60 : 140, a = i * Math.PI / 5 - Math.PI / 2; ctx.lineTo(x + 200 + Math.cos(a) * r, y + 250 + Math.sin(a) * r); } ctx.closePath(); ctx.fill();
    text(ctx, '神獸大亂鬥', x + 640, y + 180, 104, '#ffffff', 900, 'center', '#7a0a3a');
    text(ctx, '下載就送 SSR', x + 640, y + 340, 72, '#ffe600', 900, 'center', '#7a0a3a');
  },
  // 5 giant fried chicken
  (ctx, x, y) => {
    grad(ctx, x, y, W, H, '#c8161d', '#f08a1c');
    ctx.fillStyle = '#e0a040'; ctx.beginPath(); ctx.ellipse(x + 250, y + 260, 190, 150, -0.3, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#b8742a'; for (let i = 0; i < 40; i++) ctx.fillRect(x + 110 + (i * 47) % 280, y + 150 + (i * 29) % 220, 14, 10);
    text(ctx, '巨無霸雞排', x + 700, y + 150, 96, '#fff6d0', 900, 'center', '#6a0a0a');
    text(ctx, '比臉還大！', x + 700, y + 280, 80, '#ffe14d', 900, 'center', '#6a0a0a');
    text(ctx, 'NT$ 90', x + 700, y + 410, 70, '#ffffff', 900);
  },
  // 6 cram school
  (ctx, x, y) => {
    grad(ctx, x, y, W, H, '#ffffff', '#dfe9f6');
    ctx.fillStyle = '#1d5fae'; ctx.fillRect(x, y, W, 120); ctx.fillStyle = '#c8161d'; ctx.fillRect(x, y + H - 70, W, 70);
    text(ctx, '金榜補習班', x + W / 2, y + 62, 84, '#ffffff');
    text(ctx, '學測衝刺班 熱烈招生', x + W / 2, y + 240, 76, '#1d5fae');
    text(ctx, '榜單見真章  (02)2381-5566', x + W / 2, y + 360, 46, '#c8161d', 700);
    text(ctx, '西門總部 5F', x + W / 2, y + H - 35, 40, '#ffffff', 700);
  },
  // 7 cosmetics / fashion sale
  (ctx, x, y) => {
    grad(ctx, x, y, W, H, '#ffe3ef', '#ff8fc0', false);
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(x + 230, y + 256, 170, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#e0306f'; ctx.fillRect(x + 190, y + 150, 80, 210); ctx.fillStyle = '#ffd1e3'; ctx.fillRect(x + 200, y + 120, 60, 40);
    text(ctx, '韓系彩妝', x + 690, y + 150, 100, '#b0124f', 900);
    text(ctx, '全館 8 折', x + 690, y + 290, 110, '#ffffff', 900, 'center', '#b0124f');
    text(ctx, '西門店 OPEN', x + 690, y + 420, 50, '#b0124f', 700);
  },
];

export class BillboardAtlas {
  readonly tex: THREE.CanvasTexture;
  constructor(anisotropy = 8) {
    const canvas = document.createElement('canvas'); canvas.width = W * COLS; canvas.height = H * ROWS;
    const ctx = canvas.getContext('2d')!;
    for (let i = 0; i < N; i++) {
      const x = (i % COLS) * W, y = Math.floor(i / COLS) * H;
      ctx.save(); ctx.beginPath(); ctx.rect(x, y, W, H); ctx.clip();
      DESIGNS[i](ctx, x, y);
      ctx.restore();
    }
    this.tex = new THREE.CanvasTexture(canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = anisotropy; this.tex.flipY = false;
    this.tex.generateMipmaps = true; this.tex.minFilter = THREE.LinearMipmapLinearFilter;
  }
}

const BOut = struct({ col: 'vec3', emis: 'vec3' });
export const uBoardTime = uniform(0);

export function buildBillboardMeshes(signs: SignSpec[], atlas: BillboardAtlas, uNight: any, box: THREE.BoxGeometry): THREE.InstancedMesh | null {
  const list = signs.filter((s) => s.kind === 'billboard');
  if (!list.length) return null;
  const n = list.length;
  const data = new Float32Array(n * 2);
  const attr = new THREE.InstancedBufferAttribute(data, 2);
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.4 });
  const d = instancedBufferAttribute(attr, 'vec2'); // (design, led)
  const g = Fn(() => {
    const face = step(0.5, normalGeometry.z);   // raw normal: normalLocal is instance-rotated
    const led = step(0.5, d.y);
    // LED screens cycle designs every 7 s; rounding guards against attribute jitter (see CLAUDE.md pitfalls)
    const base = d.x.add(0.5).floor();
    const idx = mix(base, base.add(floor(uBoardTime.div(7.0))).mod(N), led).add(0.5).floor();
    const cy = idx.add(0.5).div(COLS).floor();
    const cx = idx.sub(cy.mul(COLS));
    const inner = uv().sub(0.5).mul(1.04).add(0.5).clamp(0, 1); // thin frame
    const cu = vec2(cx.add(inner.x).div(COLS), cy.add(float(1).sub(inner.y)).div(ROWS));
    const img = texture(atlas.tex, cu).rgb;
    const edge = step(abs(uv().x.sub(0.5)), 0.485).mul(step(abs(uv().y.sub(0.5)), 0.48));
    // LED pixel grid + gentle scanline flicker
    const grid = mix(float(1), step(0.18, fract(uv().x.mul(220.0))).mul(step(0.18, fract(uv().y.mul(140.0)))).mul(0.35).add(0.65), led);
    const flick = mix(float(1), sin(uv().y.mul(6.0).sub(uBoardTime.mul(1.7))).mul(0.06).add(0.94), led);
    const panel = img.mul(grid).mul(flick).mul(edge).mul(face);
    const frame = vec3(0.09, 0.09, 0.1);
    const col = mix(frame, panel, edge.mul(face));
    const emis = panel.mul(mix(float(0.2), float(0.85), uNight)).mul(mix(float(1), float(1.35), led));
    return BOut(col, max(emis, vec3(0)));
  });
  const out = g();
  mat.colorNode = out.get('col');
  mat.emissiveNode = out.get('emis');
  const mesh = new THREE.InstancedMesh(box.clone(), mat, n);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3(), yAxis = new THREE.Vector3(0, 1, 0);
  list.forEach((s, i) => {
    data[i * 2] = s.palette % N; data[i * 2 + 1] = s.sub === 'led' ? 1 : 0;
    p.set(s.x, s.y, s.z); q.setFromAxisAngle(yAxis, s.rot); sc.set(s.w, s.h, s.d);
    m4.compose(p, q, sc); mesh.setMatrixAt(i, m4);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  return mesh;
}
