// Crowd rendering: one InstancedMesh of low-poly people; limbs swing in the vertex shader (TSL) from a
// per-instance phase/pose attribute. Falls are a comedic tumble (rotated body), never injury.
import * as THREE from 'three/webgpu';
import T from './tsl';
const { attribute, vertexColor, float, vec3, vec2, diffuseColor, uv, smoothstep, sin, cos, select, positionLocal, positionWorld, texture, step, abs, mix, instancedBufferAttribute } = T;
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
  private anim: THREE.InstancedBufferAttribute; // (phase, swing, pose, scale)
  private pants: THREE.InstancedBufferAttribute;
  shirt!: THREE.InstancedBufferAttribute;
  private m4 = new THREE.Matrix4(); private q = new THREE.Quaternion(); private p = new THREE.Vector3(); private s = new THREE.Vector3(); private y = new THREE.Vector3(0, 1, 0);
  private c = new THREE.Color();
  count = 0;
  private shadows: THREE.InstancedMesh;

  constructor(uNight: any, lightmap?: THREE.Texture, lmRect?: THREE.Vector4) {
    // soft contact shadows so people sit on the ground
    const sg = new THREE.PlaneGeometry(0.9, 0.9); sg.rotateX(-Math.PI / 2);
    const smat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
    smat.colorNode = vec3(0, 0, 0);
    smat.opacityNode = float(1).sub(smoothstep(0.12, 0.5, uv().sub(0.5).length())).mul(0.5);
    smat.polygonOffset = true; smat.polygonOffsetFactor = -3;
    this.shadows = new THREE.InstancedMesh(sg, smat, CAP + 1);
    this.shadows.count = 0; this.shadows.frustumCulled = false; this.shadows.renderOrder = 1;
    this.root.add(this.shadows);
    const geo = personGeometry();
    this.anim = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4);
    const mat = new THREE.MeshStandardNodeMaterial({ vertexColors: false, roughness: 0.75 });
    this.pants = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3).fill(0.2), 3);
    const a = instancedBufferAttribute(this.anim, 'vec4');
    const limb = attribute('limb', 'float');
    const vc = vertexColor();
    const pantsC = instancedBufferAttribute(this.pants, 'vec3');
    const isWhite = step(0.9, vc.r).mul(step(0.9, vc.g)).mul(step(0.9, vc.b));
    const legs = step(0.5, limb).mul(step(limb, 2.5));
    // torso (white vertex colour) takes the instance shirt colour; legs/hips take pants colour
    mat.colorNode = mix(mix(vc, pantsC, legs.max(step(vc.r, 0.006)).mul(step(vc.r, 0.006))), vc.mul(instanceShirt(this)), isWhite);
    {
      const pos = positionLocal;
      const phase = a.x, swing = a.y, pose = a.z;
      // legs pivot at hip (y 0.82), arms at shoulder (y 1.38)
      const isLeg = step(0.5, limb).mul(step(limb, 2.5));
      const isArm = step(2.5, limb);
      const side = select(abs(limb.sub(1)).lessThan(0.5).or(abs(limb.sub(4)).lessThan(0.5)), float(1), float(-1));
      const ang = sin(phase).mul(swing).mul(side).mul(isLeg.add(isArm.mul(-0.8)));
      // filming pose (pose=2): right arm raised forward holding a phone
      const filmArm = step(1.5, pose).mul(step(pose, 2.5)).mul(step(3.5, limb));
      const moving = isLeg.add(isArm).min(1);
      const pivotY = mix(float(0.82), float(1.38), isArm);
      const angT = ang.add(filmArm.mul(-1.4)).mul(moving);
      const ry = pos.y.sub(pivotY);
      const ny = ry.mul(cos(angT)).sub(pos.z.mul(sin(angT))).add(pivotY);
      const nz = ry.mul(sin(angT)).add(pos.z.mul(cos(angT)));
      // fall pose (pose=3): lie on the ground along +z
      const fall = step(2.5, pose);
      const fy = mix(ny, nz.mul(0.2).add(0.18), fall);
      const fz = mix(nz, ny.mul(-1).add(0.9), fall);
      mat.positionNode = vec3(pos.x, fy.mul(a.w), fz);
    }
    if (lightmap && lmRect) {
      const lmUV = vec2(positionWorld.x.sub(lmRect.x).div(lmRect.z), positionWorld.z.sub(lmRect.y).div(lmRect.w));
      // people pick up shop spill / neon from the baked pools (front-lit look at night)
      mat.emissiveNode = diffuseColor.rgb.mul(texture(lightmap, lmUV).rgb.mul(1.5).add(0.06)).mul(uNight);
    } else mat.emissiveNode = vertexColor().mul(0.04).mul(uNight);
    this.mesh = new THREE.InstancedMesh(geo, mat, CAP);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3).fill(1), 3);
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.castShadow = true;
    this.root.add(this.mesh);
    const umat = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.4, side: THREE.DoubleSide });
    this.umb = new THREE.InstancedMesh(umbrellaGeometry(), umat, CAP);
    this.umb.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3).fill(1), 3);
    this.umb.count = 0; this.umb.frustumCulled = false;
    this.root.add(this.umb);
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
      this.p.set(x, Math.max(0, pp.y - 0.85) + 0.02, z); this.q.setFromAxisAngle(this.y, pl.heading); this.s.set(1.04, 1.04, 1.04);
      this.m4.compose(this.p, this.q, this.s); this.mesh.setMatrixAt(n, this.m4);
      this.anim.setXYZW(n, pl.speed * 2.2 * (performance.now() / 1000), Math.min(0.8, pl.speed * 0.3), pl.speed > 0.2 ? 0 : 1, 1);
      this.c.setHex(pl.active === 'kai' ? 0xe2531d : 0x2f8a5a).convertSRGBToLinear(); this.shirt.setXYZ(n, this.c.r, this.c.g, this.c.b);
      this.c.setHex(0x23262e).convertSRGBToLinear(); this.pants.setXYZ(n, this.c.r, this.c.g, this.c.b);
      this.p.y = 0.03; this.s.set(1.1, 1, 1.1); this.q.identity(); this.m4.compose(this.p, this.q, this.s); this.shadows.setMatrixAt(n, this.m4);
      n++;
    }
    for (const ped of peds) {
      if (n >= CAP) break;
      const x = ped.px + (ped.x - ped.px) * alpha, z = ped.pz + (ped.z - ped.pz) * alpha;
      if ((x - cp.x) ** 2 + (z - cp.z) ** 2 > 220 * 220) continue;
      const elder = ped.type === 'elder';
      const scale = elder ? 0.93 : ped.type === 'student' ? 0.97 + (ped.look % 5) * 0.01 : 0.98 + (ped.look % 9) * 0.012;
      this.p.set(x, 0.12, z);
      this.q.setFromAxisAngle(this.y, ped.heading);
      const hs = 0.92 + ((ped.look >> 11) % 17) * 0.011 - (elder ? 0.05 : 0); // ±10% height
      this.s.set(hs, hs, hs);
      this.m4.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(n, this.m4);
      { const sp = new THREE.Vector3(x, 0.14, z), sq = new THREE.Quaternion(), ss = new THREE.Vector3(1, 1, 1); this.shadows.setMatrixAt(n, new THREE.Matrix4().compose(sp, sq, ss)); }
      const pose = ped.state === 'fall' ? 3 : ped.state === 'film' ? 2 : ped.state === 'walk' || ped.state === 'flee' ? 0 : 1;
      const swing = pose === 0 ? Math.min(0.75, ped.speed * 0.42) : pose === 1 ? 0.02 : 0;
      this.anim.setXYZW(n, ped.phase, swing, pose, scale);
      this.c.setHex(ped.type === 'student' || ped.type === 'tourist' ? TEEN[(ped.look >> 3) % TEEN.length] : SHIRTS[(ped.look >> 3) % SHIRTS.length]).convertSRGBToLinear();
      if (ped.type === 'office') this.c.setHex((ped.look & 1) ? 0xf2f2ee : 0x2b2d33).convertSRGBToLinear();
      this.shirt.setXYZ(n, this.c.r, this.c.g, this.c.b);
      this.c.setHex(PANTS[(ped.look >> 7) % PANTS.length]).convertSRGBToLinear();
      if (ped.type === 'office' && (ped.look & 2)) this.c.setHex(0x1a1a1c).convertSRGBToLinear();
      this.pants.setXYZ(n, this.c.r, this.c.g, this.c.b);
      if (ped.umbrella && pose !== 3) {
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
    this.mesh.instanceMatrix.needsUpdate = true; this.anim.needsUpdate = true; this.shirt.needsUpdate = true; this.pants.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.umb.instanceMatrix.needsUpdate = true; if (this.umb.instanceColor) this.umb.instanceColor.needsUpdate = true;
  }
}
