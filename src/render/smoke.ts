// Engine smoke from badly damaged vehicles (M1-VEH-011): a small CPU particle pool drawn as soft camera-facing puffs.
// Damage ≥ 0.55 starts thin grey wisps; near-wrecked vehicles pour darker, thicker smoke.
import * as THREE from 'three/webgpu';
import T from './tsl';
import type { Sim } from '../sim/Sim';
const { Fn, uv, vec2, vec4, float, smoothstep, attribute } = T;

const MAX = 160;

interface Puff { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; life: number; size: number; dark: number }

export class SmokeFX {
  readonly mesh: THREE.InstancedMesh;
  private puffs: Puff[] = [];
  private acc = new Map<number, number>();
  private readonly fade: THREE.InstancedBufferAttribute;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private s = new THREE.Vector3(); private p = new THREE.Vector3();

  constructor() {
    const g = new THREE.PlaneGeometry(1, 1);
    this.fade = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 2), 2); // x: opacity, y: darkness
    g.setAttribute('puff', this.fade);
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: true });
    const pa = attribute('puff', 'vec2');
    mat.colorNode = Fn(() => {
      const d = vec2(uv().x.sub(0.5), uv().y.sub(0.5)).length().mul(2);
      const soft = smoothstep(1.0, 0.15, d);
      const grey = float(0.55).sub(pa.y.mul(0.38));
      return vec4(grey, grey, grey.add(0.02), soft.mul(pa.x));
    })();
    this.mesh = new THREE.InstancedMesh(g, mat, MAX);
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.renderOrder = 4;
  }

  update(sim: Sim, cam: THREE.Camera, dt: number): void {
    // emit from damaged vehicles near the camera
    for (const v of sim.vehicles.values()) {
      if (v.damage < 0.55) { this.acc.delete(v.id); continue; }
      const q = v.position();
      if ((q.x - cam.position.x) ** 2 + (q.z - cam.position.z) ** 2 > 90 * 90) continue;
      const rate = 3 + (v.damage - 0.55) * 30;                // puffs per second
      let a = (this.acc.get(v.id) ?? 0) + rate * dt;
      const h = v.heading(), fx = Math.sin(h), fz = Math.cos(h);
      const front = v.def.half[2] * (v.def.twoWheel ? -0.6 : 0.75); // car engine bay at the front, scooter engine at the back
      while (a >= 1 && this.puffs.length < MAX) {
        a -= 1;
        this.puffs.push({ x: q.x + fx * front + (Math.random() - 0.5) * 0.3, y: q.y + 0.4, z: q.z + fz * front + (Math.random() - 0.5) * 0.3,
          vx: (Math.random() - 0.5) * 0.4, vy: 0.8 + Math.random() * 0.6, vz: (Math.random() - 0.5) * 0.4,
          age: 0, life: 1.6 + Math.random() * 1.2, size: 0.35 + v.damage * 0.4, dark: Math.min(1, (v.damage - 0.55) * 2.2) });
      }
      this.acc.set(v.id, Math.min(a, 2));
    }
    // integrate, age out, write instances (camera-facing quads)
    this.q.copy(cam.quaternion);
    let n = 0;
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const f = this.puffs[i];
      f.age += dt;
      if (f.age >= f.life) { this.puffs.splice(i, 1); continue; }
      f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt; f.vy *= 1 - 0.4 * dt;
      const k = f.age / f.life;
      const sz = f.size * (1 + k * 2.4);
      this.p.set(f.x, f.y, f.z); this.s.set(sz, sz, sz);
      this.m.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(n, this.m);
      this.fade.setXY(n, (1 - k) * Math.min(1, f.age * 4) * 0.55, f.dark);
      n++;
    }
    this.mesh.count = n;
    if (n) { this.mesh.instanceMatrix.needsUpdate = true; this.fade.needsUpdate = true; }
  }

  /** Debug/e2e: live puffs. */
  count(): number { return this.puffs.length; }
}
