// World rendering: per-chunk building/ground/sign meshes with distance LOD, instanced props near the camera,
// ground text decals and wet-road reflection streaks.
import * as THREE from 'three/webgpu';
import T from '../tsl';
const { uniform, attribute, vertexColor, float, Fn, vec3, uv, texture, step, mix, smoothstep, positionLocal, abs, vec2, mx_noise_float, positionWorld, diffuseColor, cameraPosition, fract, screenCoordinate, select } = T;
import type { ChunkData, WorldData, Prop, PropKind } from '../../sim/world/types';
import { buildChunkBuildings } from './buildingMesh';
import { SignAtlas, buildSignMeshes, SIGN_PALETTES, FONT_STACK, uSignHour } from './signs';
import { BillboardAtlas, buildBillboardMeshes, uBoardTime } from './billboards';
import { StreetSignAtlas, buildStreetPlates } from './streetSigns';
import { createFacadeMaterial } from '../materials/facade';
import { createGroundMaterial } from '../materials/ground';
import * as M from '../models';

interface ChunkView { data: ChunkData; group: THREE.Group; detail: THREE.Group | null; center: THREE.Vector3; lod: number; fadeT: number; fadeDir: number }

const PROP_RADIUS = 170;

export class WorldRenderer {
  readonly root = new THREE.Group();
  readonly uNight = uniform(1);
  readonly uWet = uniform(0.8);
  readonly uLamp = uniform(1);
  private chunks: ChunkView[] = [];
  private facade: ReturnType<typeof createFacadeMaterial>;
  private ground: ReturnType<typeof createGroundMaterial>;
  private atlas: SignAtlas;
  private boards: BillboardAtlas;
  private streetAtlas: StreetSignAtlas;
  private signBox = new THREE.BoxGeometry(1, 1, 1);
  private props = new Map<PropKind | string, { mesh: THREE.InstancedMesh; list: Prop[]; cap: number }>();
  private allProps: Prop[] = [];
  private lastPropCenter = new THREE.Vector3(1e9, 0, 0);
  private decalMat: THREE.MeshBasicNodeMaterial;
  private decalTex: THREE.CanvasTexture;
  private decalCells = new Map<string, number>();
  private streaks: THREE.InstancedMesh;
  private streakSrc: { x: number; y: number; z: number; w: number; col: THREE.Color; a: number }[] = [];
  readonly modelMat: THREE.MeshStandardNodeMaterial;
  readonly propMatDark: THREE.MeshStandardNodeMaterial;
  readonly treeMat: THREE.MeshStandardNodeMaterial;
  stats = { chunksDetail: 0, chunksVisible: 0, props: 0, lastBuildMs: 0, fading: 0 };
  /** LOD cross-fade (M1-REN-003): the facade material with a screen-door dither, used only while a chunk swaps between
   *  its far shell and its detail mesh (alpha test costs early-z, so settled meshes keep the opaque material) */
  private facadeFade!: THREE.MeshStandardNodeMaterial;
  private lastT = performance.now();
  private fadeWarm: THREE.Mesh | null = null;
  private instant = false;
  /** fades complete at once until this time (ms): set by bookmarks so screenshots never catch a half-dithered chunk */
  instantUntil = 0;
  /** shell <-> detail cross-fade length in seconds (debug/evidence probes slow it down to film the dither) */
  fadeSec = 0.6;

  constructor(private world: WorldData, lightmap: THREE.Texture, lmRect: THREE.Vector4, private quality: 'low' | 'medium' | 'high') {
    const vT: string[] = [], hT: { text: string; sub?: string }[] = [];
    for (const c of world.chunks.values()) for (const sg of c.signs) { if (sg.kind === 'vertical' || sg.kind === 'neon') vT.push(sg.text); else hT.push({ text: sg.text, sub: sg.sub }); }
    this.atlas = new SignAtlas(vT, hT, quality === 'low', 16);
    this.boards = new BillboardAtlas(quality === 'low' ? 4 : 16);
    { const names: string[] = []; for (const c of world.chunks.values()) for (const p of c.props) if (p.kind === 'street_sign' && p.s) names.push(p.s); this.streetAtlas = new StreetSignAtlas(names, quality === 'low' ? 4 : 8); }
    this.facade = createFacadeMaterial(lightmap);
    this.ground = createGroundMaterial(lightmap);
    this.facade.uniforms.lightmapRect.value.copy(lmRect);
    this.ground.uniforms.lightmapRect.value.copy(lmRect);
    this.facade.material.side = THREE.FrontSide;
    {
      // userData.fade = t in [0,1]: the detail mesh keeps the pixels whose dither value < t; 2 + t: the shell keeps the
      // rest — complementary, so mid-fade every pixel shows exactly one of the two
      const f = uniform(1).onObjectUpdate(({ object }: { object: THREE.Object3D }) => (object.userData.fade as number | undefined) ?? 1);
      const ign = fract(float(52.9829189).mul(fract(screenCoordinate.x.mul(0.06711056).add(screenCoordinate.y.mul(0.00583715)))));
      const keep = select(f.lessThan(1.5), step(ign, f.sub(0.0001)), step(f.sub(2.0), ign));
      this.facadeFade = this.facade.material.clone() as THREE.MeshStandardNodeMaterial;
      this.facadeFade.opacityNode = keep; this.facadeFade.alphaTest = 0.5;
    }
    // shared material for instanced props/vehicles: vertex colours * instance colour, lamp emissive
    this.modelMat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.1 });
    const lmUV = vec2(positionWorld.x.sub(lmRect.x).div(lmRect.z), positionWorld.z.sub(lmRect.y).div(lmRect.w));
    const lmPick = diffuseColor.rgb.mul(texture(lightmap, lmUV).rgb.mul(1.3)).mul(this.uNight).mul(smoothstep(4.0, 0.5, positionWorld.y));
    this.modelMat.emissiveNode = vertexColor().mul(attribute('emis', 'float')).mul(this.uLamp).mul(2.2).add(lmPick);
    // trees: crowns lit from below by street lamps and shop spill (dark green, never black blobs)
    this.treeMat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.85 });
    this.treeMat.emissiveNode = diffuseColor.rgb.mul(texture(lightmap, lmUV).rgb.mul(3.2).add(0.16)).mul(this.uNight);
    // near-camera fade: props/vehicles closer than ~1.5 m dissolve instead of filling the frame (camera comfort)
    const nearFade = smoothstep(1.1, 1.9, positionWorld.distance(cameraPosition));
    for (const m of [this.modelMat, this.treeMat]) { m.opacityNode = nearFade; m.alphaTest = 0.5; }
    // parked / static props: lamps off, still pick up street light
    this.propMatDark = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 });
    this.propMatDark.emissiveNode = lmPick;
    this.propMatDark.opacityNode = nearFade; this.propMatDark.alphaTest = 0.5;
    // ground decals (painted text)
    const dc = document.createElement('canvas'); dc.width = 2048; dc.height = 512;
    this.decalTex = new THREE.CanvasTexture(dc);
    this.decalTex.anisotropy = 16;   // painted text is seen at grazing angles (art M1: 「待轉」 was a blur)
    this.decalMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    const dtex = texture(this.decalTex, uv());
    const wear = mx_noise_float(vec2(positionWorld.x, positionWorld.z).mul(1.3)).mul(0.25).add(0.75);
    this.decalMat.colorNode = vec3(0.8, 0.8, 0.76).mul(mix(float(1), float(0.6), this.uWet));
    this.decalMat.opacityNode = dtex.r.mul(wear).mul(0.85);
    this.decalMat.polygonOffset = true; this.decalMat.polygonOffsetFactor = -2;
    this.root.add(this.buildBasePlane());
    for (const c of world.chunks.values()) this.addChunk(c);
    for (const c of world.chunks.values()) for (const p of c.props) this.allProps.push(p);
    this.initProps();
    this.streaks = this.initStreaks();
    this.root.add(this.streaks);
  }

  get facadeUniforms() { return this.facade.uniforms; }
  get groundUniforms() { return this.ground.uniforms; }

  private buildBasePlane(): THREE.Mesh {
    const b = this.world.manifest.bounds;
    const w = b.maxX - b.minX + 900, d = b.maxZ - b.minZ + 900;
    const g = new THREE.PlaneGeometry(w, d); g.rotateX(-Math.PI / 2); g.translate((b.minX + b.maxX) / 2, -0.03, (b.minZ + b.maxZ) / 2);
    const n = g.attributes.position.count;
    g.setAttribute('gmat', new THREE.Float32BufferAttribute(new Float32Array(n).fill(5), 1));
    const m = new THREE.Mesh(g, this.ground.material);
    m.receiveShadow = true;
    return m;
  }

  private decalCell(text: string): number {
    let i = this.decalCells.get(text);
    if (i !== undefined) return i;
    i = this.decalCells.size;
    this.decalCells.set(text, i);
    const ctx = (this.decalTex.image as HTMLCanvasElement).getContext('2d')!;
    const cx = (i % 4) * 512, cy = Math.floor(i / 4) * 256;
    ctx.fillStyle = '#000'; ctx.fillRect(cx, cy, 512, 256);
    ctx.fillStyle = '#f00'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const n = [...text].length;
    ctx.font = `900 ${Math.min(220, Math.floor(480 / n))}px ${FONT_STACK}`;
    ctx.save(); ctx.translate(cx + 256, cy + 128); ctx.scale(1, n > 2 ? 1.0 : 1.6); ctx.fillText(text, 0, 0); ctx.restore();
    this.decalTex.needsUpdate = true;
    return i;
  }

  private addChunk(c: ChunkData): void {
    const group = new THREE.Group();
    group.name = `chunk_${c.id}`;
    const geo = buildChunkBuildings(c.buildings, false);
    if (geo) { const m = new THREE.Mesh(geo, this.facade.material); m.castShadow = true; m.receiveShadow = true; m.name = 'shell'; group.add(m); }
    if (c.ground.pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(c.ground.pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(c.ground.uv, 2));
      g.setAttribute('gmat', new THREE.Float32BufferAttribute(c.ground.mat, 1));
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, this.ground.material); m.receiveShadow = true; m.name = 'ground';
      group.add(m);
    }
    if (c.decals.length) {
      const pos: number[] = [], uvs: number[] = [];
      for (const d of c.decals) {
        const i = this.decalCell(d.text);
        const u0 = (i % 4) / 4, v1 = 1 - Math.floor(i / 4) / 2, u1 = u0 + 0.25, v0 = v1 - 0.5;
        const fx = Math.sin(d.rot), fz = Math.cos(d.rot), rx = -fz, rz = fx;
        // text reads toward the approaching driver: "up" of the text points along travel direction
        const hw = d.w / 2, hh = d.h / 2, y = 0.03;
        const P = (a: number, b: number) => [d.x + rx * a + fx * b, y, d.z + rz * a + fz * b];
        const A = P(hw, -hh), B = P(-hw, -hh), C = P(-hw, hh), D = P(hw, hh);
        pos.push(...A, ...C, ...B, ...A, ...D, ...C);
        // A/D are on the rider's right, B/C on the left: U runs left -> right as they roll up to it (was mirrored)
        uvs.push(u1, v0, u0, v1, u0, v0, u1, v0, u1, v1, u0, v1);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      const m = new THREE.Mesh(g, this.decalMat); m.renderOrder = 2; m.name = 'decals';
      group.add(m);
    }
    const cs = this.world.manifest.chunkSize;
    const view: ChunkView = { data: c, group, detail: null, center: new THREE.Vector3((c.cx + 0.5) * cs, 0, (c.cz + 0.5) * cs), lod: 0, fadeT: -1, fadeDir: 0 };
    // keep the dithered fade program compiled from the start (a copy of one shell, far underground, always drawn)
    if (!this.fadeWarm && geo && c.buildings.length) {
      const wg = buildChunkBuildings(c.buildings.slice(0, 1), false);
      if (wg) { this.fadeWarm = new THREE.Mesh(wg, this.facadeFade); this.fadeWarm.position.y = -3000; this.fadeWarm.frustumCulled = false; this.root.add(this.fadeWarm); }
    }
    this.chunks.push(view);
    this.root.add(group);
    // streak sources (signs + lamps)
    for (const s of c.signs) {
      if (s.lit < 0.3) continue;
      const pal = SIGN_PALETTES[s.palette % SIGN_PALETTES.length];
      const col = new THREE.Color(s.kind === 'neon' ? pal[1] : pal[0]).convertSRGBToLinear();
      if (s.kind !== 'neon') col.lerp(new THREE.Color(1, 0.95, 0.85), 0.35);
      this.streakSrc.push({ x: s.x, y: s.y, z: s.z, w: Math.max(0.8, Math.min(2.5, s.w)), col, a: (s.kind === 'neon' ? 1.2 : 0.7) * s.lit });
    }
    for (const p of c.props) if (p.kind === 'lamp') this.streakSrc.push({ x: p.x + Math.sin(p.rot) * 1.5, y: 7.3, z: p.z + Math.cos(p.rot) * 1.5, w: 0.7, col: new THREE.Color(1, 0.78, 0.5), a: 0.9 });
  }

  private makeDetail(v: ChunkView): THREE.Group {
    const g = new THREE.Group();
    const geo = buildChunkBuildings(v.data.buildings, true);
    if (geo) { const m = new THREE.Mesh(geo, this.facade.material); m.castShadow = true; m.receiveShadow = true; m.name = 'detailFacade'; g.add(m); }
    for (const m of buildSignMeshes(v.data.signs, this.atlas, this.uNight, this.signBox)) g.add(m);
    { const bm = buildBillboardMeshes(v.data.signs, this.boards, this.uNight, this.signBox); if (bm) g.add(bm); }
    { const sp = buildStreetPlates(v.data.props, this.streetAtlas, this.uNight, this.signBox); if (sp) g.add(sp); }
    return g;
  }

  // ---------------------------------------------------------------- props (instanced, near camera)
  private initProps(): void {
    const kinds: [string, THREE.BufferGeometry, number][] = [
      ['scooter_parked', M.scooterGeometry({ lowpoly: true }), 6000], ['tree', M.treeGeometry(), 900], ['lamp', M.lampGeometry(), 700], ['signal_pole', M.signalPoleGeometry(), 500],
      ['stall0', M.stallGeometry(0), 200], ['stall1', M.stallGeometry(1), 200], ['stall2', M.stallGeometry(2), 200], ['stall3', M.stallGeometry(3), 200], ['water_tank', M.waterTankGeometry(), 2500], ['utility_box', M.utilityBoxGeometry(), 300], ['hydrant', M.hydrantGeometry(), 300],
      ['bin', M.binGeometry(), 300], ['bollard', M.bollardGeometry(), 300], ['bus_stop', M.busStopGeometry(), 80], ['youbike_dock', M.youbikeGeometry(), 80],
      ['incense_burner', M.incenseBurnerGeometry(), 20], ['mrt_entrance', M.mrtEntranceGeometry(0x0070bd), 30], ['mrt_entrance_blg', M.mrtEntranceGeometry(0x0070bd, 0x008659), 30], ['cctv', M.cctvGeometry(), 200],
      ['street_sign', M.streetSignGeometry(), 1200], ['lantern_string', M.lanternGeometry(), 40],
      ['stool', M.stoolGeometry(), 900], ['aframe', M.aframeGeometry(), 500], ['shoe_rack', M.shoeRackGeometry(), 300], ['plant_pots', M.plantPotsGeometry(), 500],
    ];
    for (const [k, geo, cap] of kinds) {
      const mesh = new THREE.InstancedMesh(geo, k === 'scooter_parked' ? this.propMatDark : k === 'tree' ? this.treeMat : this.modelMat, cap);
      mesh.count = 0; mesh.frustumCulled = false; mesh.castShadow = k === 'tree' || k === 'lamp'; mesh.receiveShadow = true;
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
      this.root.add(mesh);
      this.props.set(k, { mesh, list: [], cap });
    }
  }

  private static SCOOTER_COLORS = [0xe8e6e0, 0x2d2f33, 0xb8bcc0, 0xc42a24, 0x2a5aa8, 0xe2c440, 0x6aa86a, 0xf2a0b8, 0x7a4a2a, 0x9ab8d8, 0x1d1d1f, 0xd86a24, 0xffffff, 0x48506a, 0xa8a49a, 0x5a7a3a];

  private updateProps(center: THREE.Vector3): void {
    if (center.distanceTo(this.lastPropCenter) < 25) return;
    this.lastPropCenter.copy(center);
    for (const p of this.props.values()) p.list.length = 0;
    const r2 = PROP_RADIUS * PROP_RADIUS;
    for (const p of this.allProps) {
      const dx = p.x - center.x, dz = p.z - center.z;
      const lim = p.kind === 'water_tank' || p.kind === 'tree' || p.kind === 'lamp' ? r2 * 2.2 : p.kind === 'stool' || p.kind === 'aframe' || p.kind === 'shoe_rack' || p.kind === 'plant_pots' ? r2 * 0.35 : r2;
      if (dx * dx + dz * dz > lim) continue;
      const e = this.props.get(p.kind === 'mrt_entrance' && p.s === 'BLG' ? 'mrt_entrance_blg' : p.kind === 'stall' ? `stall${(p.v ?? 0) % 4}` : p.kind); if (!e || e.list.length >= e.cap) continue;
      e.list.push(p);
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1), y = new THREE.Vector3(0, 1, 0);
    const col = new THREE.Color();
    let total = 0;
    for (const [kind, e] of this.props) {
      e.list.forEach((p, i) => {
        pos.set(p.x, p.y ?? 0, p.z); q.setFromAxisAngle(y, p.rot);
        const s = kind === 'tree' ? 0.8 + ((p.v ?? 0) * 0.17) : 1;
        sc.set(s, s, s);
        if (kind === 'lantern_string') sc.set(Math.max(0.6, Math.min(2.5, (p.v ?? 8) / 9)), 1, 1);
        m4.compose(pos, q, sc); e.mesh.setMatrixAt(i, m4);
        if (kind === 'scooter_parked') col.setHex(WorldRenderer.SCOOTER_COLORS[(p.v ?? 0) % 16]).convertSRGBToLinear();
        else if (kind === 'stool') col.setHex([0xd8382c, 0x2f6fb8, 0xd8382c, 0x2f8a5a, 0xf2c230][(p.v ?? 0) % 5]).convertSRGBToLinear();
        else if (kind === 'aframe') col.setHex([0xffffff, 0xf7d417, 0xf2f2ee, 0x1d5fae][(p.v ?? 0) % 4]).convertSRGBToLinear();
        else col.setRGB(1, 1, 1);
        e.mesh.setColorAt(i, col);
      });
      e.mesh.count = e.list.length;
      e.mesh.instanceMatrix.needsUpdate = true;
      if (e.mesh.instanceColor) e.mesh.instanceColor.needsUpdate = true;
      total += e.list.length;
    }
    this.stats.props = total;
  }

  // ---------------------------------------------------------------- wet reflection streaks
  private initStreaks(): THREE.InstancedMesh {
    const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2); g.translate(0, 0, 0.5); // extends along +z from origin
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true });
    const sa = new THREE.InstancedBufferAttribute(new Float32Array(600 * 4), 4);
    const iCol = attribute('sCol', 'vec4');
    void sa;
    const shade = Fn(() => {
      const t = uv().y;            // 0 at light base -> 1 toward camera
      const across = abs(uv().x.sub(0.5)).mul(2);
      const ripple = mx_noise_float(vec2(positionWorld.x.mul(1.5), positionWorld.z.mul(0.25))).mul(0.5).add(0.5);
      const fade = smoothstep(1.0, 0.25, t).mul(smoothstep(0.0, 0.06, t)).mul(smoothstep(1.0, 0.2, across));
      const camD = positionWorld.sub(cameraPosition).length();
      const nearFade = smoothstep(4.0, 14.0, camD);
      return iCol.xyz.mul(fade).mul(ripple.mul(0.8).add(0.35)).mul(iCol.w).mul(this.uWet).mul(this.uNight).mul(nearFade).mul(0.6);
    });
    mat.colorNode = shade();
    const mesh = new THREE.InstancedMesh(g, mat, 600);
    g.setAttribute('sCol', new THREE.InstancedBufferAttribute(new Float32Array(600 * 4), 4));
    mesh.count = 0; mesh.frustumCulled = false; mesh.renderOrder = 3;
    void step; void positionLocal;
    return mesh;
  }

  private updateStreaks(cam: THREE.Camera): void {
    const cp = cam.position;
    const near = this.streakSrc
      .map((s) => ({ s, d: (s.x - cp.x) ** 2 + (s.z - cp.z) ** 2 }))
      .filter((o) => o.d < 140 * 140)
      .sort((a, b) => a.d - b.d)
      .slice(0, 600);
    const attr = this.streaks.geometry.getAttribute('sCol') as THREE.InstancedBufferAttribute;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), sc = new THREE.Vector3(), y = new THREE.Vector3(0, 1, 0);
    near.forEach(({ s }, i) => {
      const dx = cp.x - s.x, dz = cp.z - s.z;
      const dist = Math.hypot(dx, dz) || 1;
      const h = Math.atan2(dx, dz);
      // mirror image distance: streak reaches further for high lights and grazing views
      const len = Math.min(dist * 0.85, s.y * (1.2 + 6 / (1 + cp.y)));
      pos.set(s.x, 0.035, s.z); q.setFromAxisAngle(y, h); sc.set(s.w, 1, len);
      m4.compose(pos, q, sc); this.streaks.setMatrixAt(i, m4);
      attr.setXYZW(i, s.col.r, s.col.g, s.col.b, s.a);
    });
    this.streaks.count = near.length;
    this.streaks.instanceMatrix.needsUpdate = true;
    attr.needsUpdate = true;
  }

  /** Opening hours per business type (biz 0..11), Taipei-typical. */
  static HOURS: [number, number][] = [[10, 21.5], [11, 22.5], [11, 22.5], [9.5, 23], [15, 24.5], [0, 24], [9, 19], [6, 21], [8.5, 19], [9, 21.5], [18, 29], [10, 26]];
  private updateHours(h: number): void {
    const o = (i: number) => { const [a, b] = WorldRenderer.HOURS[i]; return (h >= a && h < b) || (b > 24 && h < b - 24) ? 1 : 0; };
    const u = this.facade.uniforms;
    u.openA.value.set(o(0), o(1), o(2), o(3)); u.openB.value.set(o(4), o(5), o(6), o(7)); u.openC.value.set(o(8), o(9), o(10), o(11));
    u.openX.value = h >= 11 && h < 23 ? 1 : 0; // 西門町 shops 11:00–23:00
  }

  // ---------------------------------------------------------------- per frame
  update(cam: THREE.PerspectiveCamera, focus: THREE.Vector3, night: number, wet: number, hours = 21): void {
    this.updateHours(hours);
    uBoardTime.value = performance.now() / 1000;
    uSignHour.value = hours;
    this.uNight.value = night; this.uWet.value = wet; this.uLamp.value = 0.15 + night * 0.85;
    this.facade.uniforms.night.value = night; this.facade.uniforms.wet.value = wet;
    this.facade.uniforms.litFrac.value = 0.08 + night * 0.42;
    this.ground.uniforms.night.value = night; this.ground.uniforms.wet.value = wet;
    const detailR = this.quality === 'low' ? 220 : this.quality === 'medium' ? 320 : 420;
    let nd = 0, nv = 0;
    // stream in at most one detail chunk per frame (nearest first) to avoid hitches
    let pending: ChunkView | null = null, pendD = Infinity;
    for (const v of this.chunks) {
      const d = Math.hypot(v.center.x - focus.x, v.center.z - focus.z);
      if (d < detailR && !v.detail && d < pendD) { pendD = d; pending = v; }
    }
    const now = performance.now(); if (now < this.instantUntil) this.instant = true;
    const dtF = this.instant ? this.fadeSec : Math.min(0.3, (now - this.lastT) / 1000); this.lastT = now;
    if (pending) {
      const t0 = performance.now(); pending.detail = this.makeDetail(pending); pending.group.add(pending.detail);
      this.beginFade(pending, 1);
      this.stats.lastBuildMs = performance.now() - t0;
    }
    let fading = 0;
    for (const v of this.chunks) {
      const d = Math.hypot(v.center.x - focus.x, v.center.z - focus.z);
      const wantDetail = d < detailR;
      if (v.fadeDir !== 0) { fading++; if (this.stepFade(v, dtF)) continue; }
      if (!wantDetail && v.detail && d > detailR + 60 && v.fadeDir === 0) this.beginFade(v, -1);
      void wantDetail;
      if (v.detail) nd++;
      v.group.visible = d < 1400;
      if (v.group.visible) nv++;
    }
    this.stats.chunksDetail = nd; this.stats.chunksVisible = nv; this.stats.fading = fading;
    if (now < this.instantUntil) this.instant = false;
    this.updateProps(focus);
    if (wet > 0.15 && night > 0.2) this.updateStreaks(cam); else this.streaks.count = 0;
  }

  /** Start a dithered cross-fade between a chunk's shell and its detail facade: dir 1 = detail fades in, -1 = out. */
  private beginFade(v: ChunkView, dir: number): void {
    const shell = v.group.getObjectByName('shell') as THREE.Mesh | undefined;
    const det = v.detail?.getObjectByName('detailFacade') as THREE.Mesh | undefined;
    if (shell) { shell.visible = true; shell.material = this.facadeFade; }
    if (det) det.material = this.facadeFade;
    v.fadeDir = dir; v.fadeT = dir > 0 ? 0 : 1;
    this.applyFade(v);
    if (this.instant) this.stepFade(v, this.fadeSec);   // screenshots / bookmarks: settle at once
  }

  private applyFade(v: ChunkView): void {
    const t = Math.max(0, Math.min(1, v.fadeT));
    const shell = v.group.getObjectByName('shell'); const det = v.detail?.getObjectByName('detailFacade');
    if (shell) shell.userData.fade = 2 + t;
    if (det) det.userData.fade = t;
  }

  /** Advance a fade by dt (~0.6 s end to end); returns true when the chunk was handled this frame. */
  private stepFade(v: ChunkView, dt: number): boolean {
    v.fadeT += v.fadeDir * dt / this.fadeSec;
    this.applyFade(v);
    if (v.fadeT > 0 && v.fadeT < 1) return false;
    const shell = v.group.getObjectByName('shell') as THREE.Mesh | undefined;
    if (v.fadeDir > 0) {
      // detail fully in: back to the opaque material, shell hidden
      const det = v.detail?.getObjectByName('detailFacade') as THREE.Mesh | undefined;
      if (det) { det.material = this.facade.material; delete det.userData.fade; }
      if (shell) { shell.visible = false; shell.material = this.facade.material; delete shell.userData.fade; }
    } else {
      // detail fully out: drop it, the shell is opaque again
      if (v.detail) { v.group.remove(v.detail); v.detail.traverse((o) => { if ((o as THREE.Mesh).geometry && o !== v.detail) (o as THREE.Mesh).geometry.dispose(); }); v.detail = null; }
      if (shell) { shell.visible = true; shell.material = this.facade.material; delete shell.userData.fade; }
    }
    v.fadeDir = 0; v.fadeT = -1;
    return false;
  }

  /** Force-build detail for all chunks near a point (used before screenshots). */
  warm(focus: THREE.Vector3, cam: THREE.PerspectiveCamera, night: number, wet: number): void { this.lastPropCenter.set(1e9, 0, 0); this.instant = true; this.update(cam, focus, night, wet); this.instant = false; }
}
