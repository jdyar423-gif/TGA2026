// Soft particle puffs (one CPU pool, camera-facing quads): engine smoke from damaged vehicles (M1-VEH-011), steam and
// frying smoke over night-market stalls (M1-WLD-007) and incense smoke rising from temple burners (M1-WLD-008).
import * as THREE from 'three/webgpu';
import T from './tsl';
import type { Sim } from '../sim/Sim';
const { Fn, uv, vec2, vec4, float, smoothstep, attribute } = T;

const MAX = 700;

interface Puff { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; life: number; size: number; dark: number; alpha: number; stretch?: number }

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
      // pa.y: 0 = white steam … 1 = dark smoke
      const grey = float(0.92).sub(pa.y.mul(0.75));
      return vec4(grey, grey, grey.add(0.02), soft.mul(pa.x));
    })();
    this.mesh = new THREE.InstancedMesh(g, mat, MAX);
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.renderOrder = 4;
  }

  private emitAcc = new Map<string, number>();
  private emit(key: string, rate: number, dt: number, make: () => Puff): void {
    let a = (this.emitAcc.get(key) ?? Math.random()) + rate * dt;
    while (a >= 1 && this.puffs.length < MAX) { a -= 1; this.puffs.push(make()); }
    this.emitAcc.set(key, Math.min(a, 2));
  }

  update(sim: Sim, cam: THREE.Camera, dt: number): void {
    const cx = cam.position.x, cz = cam.position.z;
    const h = sim.clock.state.hours, rain = sim.clock.weather.rain;
    // incense burners at temples: a thin column all day; night-market stalls: steam and frying smoke while open
    let stalls = 0;
    for (const c of sim.world.chunks.values()) {
      const b = c.bounds;
      if (cx < b.minX - 90 || cx > b.maxX + 90 || cz < b.minZ - 90 || cz > b.maxZ + 90) continue;
      for (const p of c.props) {
        if (p.kind === 'incense_burner') {
          if ((p.x - cx) ** 2 + (p.z - cz) ** 2 > 80 * 80) continue;
          // a column of thin wisps that rises, stretches and drifts off (not round blobs: art M1)
          this.emit(`i${p.x},${p.z}`, 10, dt, () => ({ x: p.x + (Math.random() - 0.5) * 0.5, y: 1.25, z: p.z + (Math.random() - 0.5) * 0.5, vx: (Math.random() - 0.5) * 0.12 + 0.12, vy: 0.7 + Math.random() * 0.35, vz: (Math.random() - 0.5) * 0.12,
            age: 0, life: 3.6 + Math.random() * 2.2, size: 0.16, dark: 0.3, alpha: 0.34, stretch: 2.8 }));
        } else if (p.kind === 'stall' && stalls < 26 && (h >= 17 || h < 1) && rain < 0.7) {
          const d2 = (p.x - cx) ** 2 + (p.z - cz) ** 2;
          if (d2 > 55 * 55) continue;
          // only some stalls cook at any time (seeded by position so it doesn't flicker)
          if (((Math.floor(p.x * 3.1) * 73856093) ^ (Math.floor(p.z * 2.7) * 19349663)) % 2 !== 0) continue;
          stalls++;
          const fry = ((Math.floor(p.x) + Math.floor(p.z)) & 1) === 0;
          this.emit(`s${p.x},${p.z}`, fry ? 5 : 4, dt, () => ({ x: p.x + (Math.random() - 0.5) * 0.8, y: 1.55, z: p.z + (Math.random() - 0.5) * 0.8, vx: (Math.random() - 0.5) * 0.3, vy: 1.0 + Math.random() * 0.5, vz: (Math.random() - 0.5) * 0.3,
            age: 0, life: 1.5 + Math.random() * 0.9, size: 0.42, dark: fry ? 0.3 : 0.0, alpha: fry ? 0.36 : 0.5, stretch: 1.5 }));
        }
      }
    }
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
          age: 0, life: 1.6 + Math.random() * 1.2, size: 0.35 + v.damage * 0.4, dark: 0.55 + Math.min(0.45, (v.damage - 0.55) * 1.2), alpha: 0.55 });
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
      // wisps stretch upward while young and spread as they cool
      const st = 1 + ((f.stretch ?? 1) - 1) * (1 - k * 0.6);
      this.p.set(f.x, f.y, f.z); this.s.set(sz, sz * st, sz);
      this.m.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(n, this.m);
      this.fade.setXY(n, (1 - k) * Math.min(1, f.age * 4) * f.alpha, f.dark);
      n++;
    }
    this.mesh.count = n;
    if (n) { this.mesh.instanceMatrix.needsUpdate = true; this.fade.needsUpdate = true; }
  }

  /** Debug/e2e: live puffs. */
  count(): number { return this.puffs.length; }
}
