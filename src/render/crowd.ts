// Crowd rendering: one InstancedMesh of low-poly people; limbs swing in the vertex shader (TSL) from a
// per-instance phase/pose attribute. Falls are a comedic tumble (rotated body), never injury.
import * as THREE from 'three/webgpu';
import T from './tsl';
const { attribute, vertexColor, float, vec3, vec2, diffuseColor, uv, smoothstep, sin, cos, positionLocal, positionGeometry, positionWorld, texture, textureLoad, step, abs, mix, instancedBufferAttribute, instanceIndex, ivec2, int } = T;
import type { Sim } from '../sim/Sim';
import { personGeometry, umbrellaGeometry } from './models';

const CAP = 700;
function instanceShirt(c: CrowdRenderer): any { c.shirt = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3).fill(1), 3); return instancedBufferAttribute(c.shirt, 'vec3'); }
const TEEN = [0xff5c8a, 0xf7d417, 0xffffff, 0x1d1d1f, 0xe2402c, 0x3ab0ff, 0x9a5cff, 0x2fbf71, 0xf2f2ee, 0xff9a3c];
const PANTS = [0x2b2d33, 0x1f2a44, 0x3a3a3a, 0x5a4a3a, 0x24304a, 0x6a6a70, 0x1a1a1c, 0x2f3f5f];
const SHIRTS = [0xf2f2ee, 0x2b2d33, 0x3a5f8f, 0xc23b3b, 0x6a8f5a, 0xe2b84a, 0x8a6aa8, 0xd87a4a, 0x4a4a4a, 0xa8c8e0, 0xf0a0b0, 0x2f6f6a, 0x9a8a72, 0x1f3f6f, 0xe8d8c0, 0x5a2a3a];
const UMB = [0x1f3f8f, 0xc23b3b, 0x2b2b2b, 0xe2b84a, 0x3a8f6a, 0xf2f2ee, 0x8a4aa8, 0xf08a1c];

export class CrowdRenderer {
  readonly root = new THREE.Group();
  private mesh: THREE.InstancedMesh;
  private umb: THREE.InstancedMesh;
  private data: Float32Array;
  private dataTex: THREE.DataTexture;
  private pants: THREE.InstancedBufferAttribute;
  shirt!: THREE.InstancedBufferAttribute;
  private m4 = new THREE.Matrix4(); private q = new THREE.Quaternion(); private p = new THREE.Vector3(); private s = new THREE.Vector3(); private y = new THREE.Vector3(0, 1, 0);
  private c = new THREE.Color();
  count = 0;
  private shadows: THREE.InstancedMesh;
  private walkPhase = 0;


  constructor(uNight: any, lightmap?: THREE.Texture, lmRect?: THREE.Vector4) {
    // soft contact shadows fixed under the feet (not sun-dependent) so people sit on the ground
    const sg = new THREE.PlaneGeometry(0.85, 0.85); sg.rotateX(-Math.PI / 2);
    const smat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    smat.colorNode = vec3(0, 0, 0);
    smat.opacityNode = float(1).sub(smoothstep(0.1, 0.5, uv().sub(0.5).length())).mul(0.55);
    smat.polygonOffset = true; smat.polygonOffsetFactor = -3;
    this.shadows = new THREE.InstancedMesh(sg, smat, CAP + 1);
    this.shadows.count = 0; this.shadows.frustumCulled = false; this.shadows.renderOrder = 1;
    this.root.add(this.shadows);
    const geo = personGeometry();
    // Per-vertex animation data derived once on the CPU (keeps the shader branch-free):
    // swingK: leg/arm swing sign and amount, pivot: hip/shoulder height, filmK: right arm raised when filming,
    // accK: accessory id (1 backpack, 2 bag, 3 phone), shirtK/pantsK: which instance colour tints the vertex.
    const limbA = geo.getAttribute('limb'), colA = geo.getAttribute('color');
    const n = limbA.count;
    const swingK = new Float32Array(n), pivot = new Float32Array(n), filmK = new Float32Array(n), accK = new Float32Array(n), shirtK = new Float32Array(n), pantsK = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const l = Math.round(limbA.getX(i));
      const r = colA.getX(i), g = colA.getY(i), b = colA.getZ(i);
      if (l === 1) { swingK[i] = 1; pivot[i] = 0.84; } else if (l === 2) { swingK[i] = -1; pivot[i] = 0.84; }
      else if (l === 3) { swingK[i] = 0.8; pivot[i] = 1.38; } else if (l === 4 || l === 7) { swingK[i] = -0.8; pivot[i] = 1.38; filmK[i] = 1; }
      if (l >= 5) accK[i] = l - 4;
      if (r > 0.9 && g > 0.9 && b > 0.9) shirtK[i] = 1; else if (r < 0.01 && g < 0.01 && b < 0.01) pantsK[i] = 1;
    }
    // pack into two attributes: WebGL2 allows only 16 vertex attributes and the instance matrix alone takes 4
    const k4 = new Float32Array(n * 4), k2 = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { k4.set([swingK[i], pivot[i], filmK[i], accK[i]], i * 4); k2.set([shirtK[i], pantsK[i]], i * 2); }
    geo.setAttribute('animK', new THREE.BufferAttribute(k4, 4));
    geo.setAttribute('tintK', new THREE.BufferAttribute(k2, 2));
    for (const name of ['limb', 'emis']) geo.deleteAttribute(name);
    // Per-instance animation data lives in a float texture fetched by instance index: custom instanced attributes read
    // in positionNode were misaligned for instances > 0 on the WebGL2 backend (limbs flung into the sky).
    this.data = new Float32Array(CAP * 2 * 4);
    this.dataTex = new THREE.DataTexture(this.data, CAP, 2, THREE.RGBAFormat, THREE.FloatType);
    this.dataTex.magFilter = THREE.NearestFilter; this.dataTex.minFilter = THREE.NearestFilter; this.dataTex.generateMipmaps = false;
    this.dataTex.needsUpdate = true;
    const mat = new THREE.MeshStandardNodeMaterial({ vertexColors: false, roughness: 0.75 });
    this.pants = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3).fill(0.2), 3);
    const a = textureLoad(this.dataTex, ivec2(int(instanceIndex), int(0)));   // (phase, swing, pose, heading)
    const st = textureLoad(this.dataTex, ivec2(int(instanceIndex), int(1)));  // (accessory, phone, width, scale)
    const vc = vertexColor();
    const pantsC = instancedBufferAttribute(this.pants, 'vec3');
    const tint = attribute('tintK', 'vec2'), kA = attribute('animK', 'vec4');
    const sK = tint.x, pK = tint.y;
    mat.colorNode = vc.mul(float(1).sub(sK).sub(pK)).add(instanceShirt(this).mul(sK)).add(pantsC.mul(pK));
    {
      // NB: in three r18x the material positionNode runs AFTER the instance transform (positionLocal is already in
      // instanced space). Animate in geometry space and add the result as a delta rotated by the instance heading.
      const g = positionGeometry;
      const phase = a.x, swing = a.y, pose = a.z, heading = a.w;
      const film = step(1.5, pose).mul(float(1).sub(step(2.5, pose)));            // pose 2: filming
      const dance = step(3.5, pose);                                                 // pose 4: street dancer
      const armMask = step(0.7, abs(kA.x)).mul(float(1).sub(step(0.9, abs(kA.x))));
      const angT = sin(phase).mul(swing).mul(kA.x).add(kA.z.mul(film).mul(-1.4))
        .add(dance.mul(armMask).mul(sin(phase.mul(1.5)).mul(0.7).sub(2.3)))
        .add(dance.mul(float(1).sub(armMask)).mul(sin(phase).mul(0.35)).mul(kA.x));
      const pv = kA.y;
      const ry = g.y.sub(pv);
      const ca = cos(angT), sa = sin(angT);
      const ny = ry.mul(ca).sub(g.z.mul(sa)).add(pv);
      const nz = ry.mul(sa).add(g.z.mul(ca));
      // accessories: shown only when this instance has them (hidden ones collapse into the torso)
      const acc = kA.w;
      const eq = (x: any, y: any) => float(1).sub(step(0.5, abs(x.sub(y))));
      const show = eq(acc, 0).add(eq(acc, 1).mul(eq(st.x, 1))).add(eq(acc, 2).mul(eq(st.x, 2))).add(eq(acc, 3).mul(st.y.max(film)).min(1)).min(1);
      // fall pose (pose 3): lie on the ground along +z (comedic tumble)
      const fall = step(2.5, pose).mul(float(1).sub(step(3.5, pose)));
      const fy = mix(ny, nz.mul(0.2).add(0.18), fall);
      const fz = mix(nz, ny.mul(-1).add(0.9), fall);
      const wx = st.z;
      const bounce = dance.mul(abs(sin(phase.mul(2.0)))).mul(0.09);
      const animated = mix(vec3(0, 1.15, 0), vec3(g.x.mul(wx), fy.add(bounce), fz.mul(wx)), show);
      const d = animated.sub(g).mul(st.w);                                           // geometry-space delta × instance scale
      const ch = cos(heading), sh = sin(heading);
      mat.positionNode = positionLocal.add(vec3(d.x.mul(ch).add(d.z.mul(sh)), d.y, d.z.mul(ch).sub(d.x.mul(sh))));
    }
    if (lightmap && lmRect) {
      const lmUV = vec2(positionWorld.x.sub(lmRect.x).div(lmRect.z), positionWorld.z.sub(lmRect.y).div(lmRect.w));
      // people pick up shop spill / neon from the baked pools (front-lit look at night)
      mat.emissiveNode = diffuseColor.rgb.mul(texture(lightmap, lmUV).rgb.mul(1.5).add(0.06)).mul(uNight);
    } else mat.emissiveNode = vertexColor().mul(0.04).mul(uNight);
    this.mesh = new THREE.InstancedMesh(geo, mat, CAP);
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.castShadow = true;
    this.root.add(this.mesh);
    const umat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.4, side: THREE.DoubleSide });
    this.umb = new THREE.InstancedMesh(umbrellaGeometry(), umat, CAP);
    this.umb.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3).fill(1), 3);
    this.umb.count = 0; this.umb.frustumCulled = false;
    this.root.add(this.umb);
  }

  private setData(i: number, phase: number, swing: number, pose: number, heading: number, acc: number, phone: number, width: number, scale: number): void {
    const d = this.data, o = i * 4, o2 = (CAP + i) * 4;
    d[o] = phase % (Math.PI * 2000); d[o + 1] = swing; d[o + 2] = pose; d[o + 3] = heading;
    d[o2] = acc; d[o2 + 1] = phone; d[o2 + 2] = width; d[o2 + 3] = scale;
  }

  update(sim: Sim, alpha: number, cam: THREE.Camera): void {
    const peds = sim.peds.peds;
    let n = 0, u = 0;
    const cp = cam.position;
    // the player on foot (阿凱: orange delivery jacket, 小芸: market-green jacket)
    const pl = sim.player;
    if (pl.mode === 'foot') {
      const pp = pl.pos, pr = pl.prev;
      const x = pr.x + (pp.x - pr.x) * alpha, z = pr.z + (pp.z - pr.z) * alpha;
      const gy = Math.max(0, pp.y - 0.85);
      this.p.set(x, gy + 0.01, z); this.q.setFromAxisAngle(this.y, pl.heading); this.s.set(1.04, 1.04, 1.04);
      this.m4.compose(this.p, this.q, this.s); this.mesh.setMatrixAt(n, this.m4);
      this.walkPhase += pl.speed * 2.6 * (1 / 60);
      this.setData(n, this.walkPhase, Math.min(0.8, pl.speed * 0.3), pl.speed > 0.2 ? 0 : 1, pl.heading, pl.active === 'kai' ? 1 : 2, 0, 1, 1.04);
      this.c.setHex(pl.active === 'kai' ? 0xe2531d : 0x2f8a5a).convertSRGBToLinear(); this.shirt.setXYZ(n, this.c.r, this.c.g, this.c.b);
      this.c.setHex(0x23262e).convertSRGBToLinear(); this.pants.setXYZ(n, this.c.r, this.c.g, this.c.b);
      this.p.y = gy + 0.025; this.s.set(1.1, 1, 1.1); this.q.identity(); this.m4.compose(this.p, this.q, this.s); this.shadows.setMatrixAt(n, this.m4);
      n++;
    }
    for (const ped of peds) {
      if (n >= CAP) break;
      const x = ped.px + (ped.x - ped.px) * alpha, z = ped.pz + (ped.z - ped.pz) * alpha;
      if ((x - cp.x) ** 2 + (z - cp.z) ** 2 > 220 * 220) continue;
      const elder = ped.type === 'elder';
      const scale = elder ? 0.93 : ped.type === 'student' ? 0.97 + (ped.look % 5) * 0.01 : 0.98 + (ped.look % 9) * 0.012;
      const gy = ped.gy >= 0 ? ped.gy : 0.12;
      this.p.set(x, gy + 0.005, z);
      this.q.setFromAxisAngle(this.y, ped.heading);
      const hs = 0.92 + ((ped.look >> 11) % 17) * 0.01 - (elder ? 0.05 : 0); // ±8% height
      const sc = hs * scale;
      this.s.set(sc, sc, sc);
      this.m4.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(n, this.m4);
      this.p.y = gy + 0.02; this.q.identity(); this.s.set(1, 1, 1); this.m4.compose(this.p, this.q, this.s); this.shadows.setMatrixAt(n, this.m4);
      this.p.y = gy + 0.005;
      // silhouettes: students carry backpacks, adults/office workers shoulder bags; many people look at phones
      const accSel = ped.type === 'student' ? ((ped.look >> 4) % 4 !== 0 ? 1 : 0) : ped.type === 'adult' || ped.type === 'office' || ped.type === 'tourist' ? ((ped.look >> 4) % 3 === 0 ? 2 : (ped.look >> 4) % 5 === 1 ? 1 : 0) : 0;
      const phone = ped.type !== 'elder' && (ped.look >> 9) % 4 === 0 ? 1 : 0;
      const wx = 0.9 + ((ped.look >> 13) % 11) * 0.02 + (elder ? 0.04 : 0); // ±10% body width
      const pose = ped.state === 'fall' ? 3 : ped.state === 'film' ? 2 : ped.state === 'perform' ? 4 : ped.state === 'walk' || ped.state === 'flee' ? 0 : 1;
      const swing = pose === 0 ? Math.min(0.75, ped.speed * 0.42) : pose === 1 ? 0.02 : pose === 4 ? 1 : 0;
      this.setData(n, ped.phase, swing, pose, ped.heading, accSel, phone, wx, sc);
      this.c.setHex(ped.type === 'student' || ped.type === 'tourist' ? TEEN[(ped.look >> 3) % TEEN.length] : SHIRTS[(ped.look >> 3) % SHIRTS.length]).convertSRGBToLinear();
      if (ped.type === 'office') this.c.setHex((ped.look & 1) ? 0xf2f2ee : 0x2b2d33).convertSRGBToLinear();
      this.shirt.setXYZ(n, this.c.r, this.c.g, this.c.b);
      this.c.setHex(PANTS[(ped.look >> 7) % PANTS.length]).convertSRGBToLinear();
      if (ped.type === 'office' && (ped.look & 2)) this.c.setHex(0x1a1a1c).convertSRGBToLinear();
      this.pants.setXYZ(n, this.c.r, this.c.g, this.c.b);
      if (ped.umbrella && pose !== 3) {
        this.q.setFromAxisAngle(this.y, ped.heading); this.s.set(sc, sc, sc);
        this.m4.compose(this.p, this.q, this.s);
        this.umb.setMatrixAt(u, this.m4);
        this.c.setHex(UMB[(ped.look >> 5) % UMB.length]).convertSRGBToLinear();
        this.umb.setColorAt(u, this.c);
        u++;
      }
      n++;
    }
    this.mesh.count = n; this.umb.count = u; this.count = n;
    this.shadows.count = n; this.shadows.instanceMatrix.needsUpdate = true;
    this.mesh.instanceMatrix.needsUpdate = true; this.dataTex.needsUpdate = true; this.shirt.needsUpdate = true; this.pants.needsUpdate = true;
    this.umb.instanceMatrix.needsUpdate = true; if (this.umb.instanceColor) this.umb.instanceColor.needsUpdate = true;
  }
}
