// Traffic rendering: one InstancedMesh per agent kind (scooters include their riders), interpolated between ticks.
import * as THREE from 'three/webgpu';
import type { Sim } from '../sim/Sim';
import type { AgentKind } from '../sim/traffic/Traffic';
import * as M from './models';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const BODY_COLORS: Record<string, number[]> = {
  car: [0xe8e6e0, 0x2d2f33, 0xb8bcc0, 0x8a1a1a, 0x2a4a78, 0x5a6a7a, 0xf0f0f0, 0x3a3a3c, 0x6b7f5a, 0xc0c4c8],
  scooter: [0xe8e6e0, 0x2d2f33, 0xb8bcc0, 0xc42a24, 0x2a5aa8, 0xe2c440, 0x6aa86a, 0xf2a0b8, 0x7a4a2a, 0x9ab8d8, 0x1d1d1f, 0xd86a24, 0xffffff, 0x48506a, 0xa8a49a, 0x5a7a3a],
  taxi: [0xf2c21b], bus: [0x2f8a5a, 0x1f6fb0, 0xd8382c], police: [0xf4f4f2], policeScooter: [0xf4f4f2], garbageTruck: [0xf6c84a],
};
const CAPS: Record<AgentKind, number> = { car: 200, taxi: 60, scooter: 320, bus: 16, police: 20, policeScooter: 20, garbageTruck: 4 };

export class TrafficRenderer {
  readonly root = new THREE.Group();
  private meshes = new Map<AgentKind, THREE.InstancedMesh>();
  private m4 = new THREE.Matrix4(); private q = new THREE.Quaternion(); private p = new THREE.Vector3(); private s = new THREE.Vector3(1, 1, 1); private yAxis = new THREE.Vector3(0, 1, 0);
  private c = new THREE.Color();
  count = 0;

  constructor(mat: THREE.Material) {
    const riders = [M.riderGeometry(0xd8d8d8, 0x3a6ea5), M.riderGeometry(0xc42a24, 0xe8e6e0), M.riderGeometry(0x1d1d1f, 0x2d2f33), M.riderGeometry(0xf2c230, 0x6aa86a)];
    const scooter = mergeGeometries([M.scooterGeometry(), riders[0]], false)!;
    const geos: Record<AgentKind, THREE.BufferGeometry> = {
      car: M.carGeometry('car'), taxi: M.carGeometry('taxi'), scooter, bus: M.busGeometry(), police: M.carGeometry('police'),
      policeScooter: mergeGeometries([M.scooterGeometry({ police: true }), M.riderGeometry(0xf4f4f2, 0x1d3f7a)], false)!, garbageTruck: M.garbageTruckGeometry(),
    };
    for (const k of Object.keys(geos) as AgentKind[]) {
      const mesh = new THREE.InstancedMesh(geos[k], mat, CAPS[k]);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAPS[k] * 3).fill(1), 3);
      mesh.count = 0; mesh.frustumCulled = false; mesh.castShadow = k !== 'scooter';
      this.meshes.set(k, mesh); this.root.add(mesh);
    }
  }

  update(sim: Sim, alpha: number, cam: THREE.Camera): void {
    const counts = new Map<AgentKind, number>();
    const cp = cam.position;
    for (const a of sim.traffic.agents) {
      const mesh = this.meshes.get(a.kind);
      if (!mesh) continue;
      const n = counts.get(a.kind) ?? 0;
      if (n >= CAPS[a.kind]) continue;
      const x = a.px + (a.x - a.px) * alpha, z = a.pz + (a.z - a.pz) * alpha;
      if ((x - cp.x) ** 2 + (z - cp.z) ** 2 > 360 * 360) continue;
      let dh = a.h - a.ph; if (dh > Math.PI) dh -= Math.PI * 2; if (dh < -Math.PI) dh += Math.PI * 2;
      const h = a.ph + dh * alpha;
      if (a.state === 'hit' && a.body) { const r = a.body.rotation(); this.q.set(r.x, r.y, r.z, r.w); }
      else this.q.setFromAxisAngle(this.yAxis, h);
      // gentle lean for scooters in curves
      if (a.kind === 'scooter' || a.kind === 'policeScooter') {
        const lean = Math.max(-0.35, Math.min(0.35, -dh * 60 * Math.min(1, a.v / 6) * 0.25));
        this.q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), lean));
      }
      this.p.set(x, 0, z);
      this.m4.compose(this.p, this.q, this.s);
      mesh.setMatrixAt(n, this.m4);
      const pal = BODY_COLORS[a.kind] ?? BODY_COLORS.car;
      this.c.setHex(pal[a.color % pal.length]).convertSRGBToLinear();
      mesh.setColorAt(n, this.c);
      counts.set(a.kind, n + 1);
    }
    let total = 0;
    for (const [k, mesh] of this.meshes) {
      mesh.count = counts.get(k) ?? 0; total += mesh.count;
      mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    this.count = total;
  }
}
