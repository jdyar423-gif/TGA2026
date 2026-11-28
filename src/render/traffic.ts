// Traffic rendering: one InstancedMesh per agent kind (scooters include their riders), interpolated between ticks.
import * as THREE from 'three/webgpu';
import type { Sim } from '../sim/Sim';
import type { AgentKind } from '../sim/traffic/Traffic';
import * as M from './models';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import T from './tsl';
import { uBoardTime } from './world/billboards';
const { vec2, vec3, step, fract, mix, uv, float, texture, attribute, smoothstep, uniform } = T;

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
  private bars: THREE.InstancedMesh;
  /** brake lights: bright red quads over the tail lamps of agents that are braking (M1-VEH-018) */
  private brakes: THREE.InstancedMesh;
  /** front LED destination boards of routed buses (route number in orange dot-matrix) */
  private led: THREE.InstancedMesh | null = null;
  private readonly cones: THREE.InstancedMesh;
  private readonly uBeams = uniform(0);
  private ledRow: THREE.InstancedBufferAttribute | null = null;
  private ledRoutes = '';

  constructor(mat: THREE.Material) {
    const riders = [M.riderGeometry(0xd8d8d8, 0x3a6ea5), M.riderGeometry(0xc42a24, 0xe8e6e0), M.riderGeometry(0x1d1d1f, 0x2d2f33), M.riderGeometry(0xf2c230, 0x6aa86a)];
    const scooter = mergeGeometries([M.scooterGeometry(), riders[0]], false)!;
    const geos: Record<AgentKind, THREE.BufferGeometry> = {
      car: M.carGeometry('car'), taxi: M.carGeometry('taxi'), scooter, bus: M.busGeometry(), police: M.carGeometry('police'),
      policeScooter: mergeGeometries([M.scooterGeometry({ police: true }), M.riderGeometry(0xf4f4f2, 0x1d3f7a)], false)!, garbageTruck: M.garbageTruckGeometry(),
    };
    // police light bars: red/blue halves alternate (~3 Hz), emissive so bloom makes them glow (M1-WNT-016)
    const barGeo = new THREE.BoxGeometry(1, 1, 1);
    const barMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.3 });
    const left = step(0.5, uv().x);
    const phase = step(0.5, fract(uBoardTime.mul(3.0)));
    const on = mix(left, float(1).sub(left), phase);
    const col = mix(vec3(0.15, 0.3, 1.0), vec3(1.0, 0.12, 0.1), left);
    barMat.colorNode = col.mul(0.4);
    barMat.emissiveNode = col.mul(on.mul(5.0).add(0.15));
    this.bars = new THREE.InstancedMesh(barGeo, barMat, 64);
    this.bars.count = 0; this.bars.frustumCulled = false;
    this.root.add(this.bars);
    const bkMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.4 });
    bkMat.colorNode = vec3(0.9, 0.05, 0.03); bkMat.emissiveNode = vec3(1.0, 0.06, 0.03).mul(4.5);
    this.brakes = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateY(Math.PI), bkMat, 400);
    this.brakes.count = 0; this.brakes.frustumCulled = false;
    this.root.add(this.brakes);
    // headlight beams on the road at night (M1-VEH-018 / REN-005): an additive ground fan in front of every vehicle
    const coneGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.5);   // uv.y 1 = at the bumper
    const coneMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: true });
    const along = float(1).sub(uv().y), across = uv().x.sub(0.5).abs().mul(2);
    const lat = across.div(along.mul(0.75).add(0.25));
    const beam = smoothstep(1.0, 0.25, lat).mul(smoothstep(0.0, 0.1, along)).mul(float(1).sub(along).pow(1.4));
    coneMat.colorNode = vec3(1.0, 0.9, 0.72).mul(beam).mul(this.uBeams);
    this.cones = new THREE.InstancedMesh(coneGeo, coneMat, 300);
    this.cones.count = 0; this.cones.frustumCulled = false; this.cones.renderOrder = 3;
    this.root.add(this.cones);
    for (const k of Object.keys(geos) as AgentKind[]) {
      const mesh = new THREE.InstancedMesh(geos[k], mat, CAPS[k]);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(CAPS[k] * 3).fill(1), 3);
      mesh.count = 0; mesh.frustumCulled = false; mesh.castShadow = k !== 'scooter';
      this.meshes.set(k, mesh); this.root.add(mesh);
    }
  }

  update(sim: Sim, alpha: number, cam: THREE.Camera): void {
    const counts = new Map<AgentKind, number>();
    let bars = 0, brakes = 0, cones = 0;
    const cp = cam.position;
    const night = sim.clock.night;
    this.uBeams.value = Math.max(0, (night - 0.25) / 0.75) * 0.5;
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
      if ((a.kind === 'police' || a.kind === 'policeScooter') && bars < 64) {
        const car = a.kind === 'police';
        const off = new THREE.Vector3(0, car ? 1.62 : 1.32, car ? -0.2 : 0.5).applyQuaternion(this.q);
        this.m4.compose(new THREE.Vector3(x + off.x, off.y, z + off.z), this.q, new THREE.Vector3(car ? 1.0 : 0.34, car ? 0.12 : 0.08, car ? 0.26 : 0.1));
        this.bars.setMatrixAt(bars++, this.m4);
      }
      if (night > 0.25 && cones < 300 && (x - cp.x) ** 2 + (z - cp.z) ** 2 < 150 * 150) {
        const two = a.kind === 'scooter' || a.kind === 'policeScooter';
        const off = new THREE.Vector3(0, 0.04, a.spec.len / 2).applyQuaternion(this.q);
        this.m4.compose(new THREE.Vector3(x + off.x, 0.04, z + off.z), this.q, new THREE.Vector3(two ? 1.7 : 3.4, 1, two ? 7 : 11));
        this.cones.setMatrixAt(cones++, this.m4);
      }
      // brake lights (cars, taxis, buses, police: a pair; scooters: one) while braking or stopped in a queue
      if ((a.braking || (a.v < 0.3 && a.kind !== 'garbageTruck')) && brakes < 398 && (x - cp.x) ** 2 + (z - cp.z) ** 2 < 140 * 140) {
        const two = a.kind !== 'scooter' && a.kind !== 'policeScooter';
        const half = a.spec.len / 2 + 0.035, yl = a.kind === 'bus' ? 1.0 : two ? 0.82 : 0.74;
        for (const sx of two ? [-0.62, 0.62] : [0]) {
          const off = new THREE.Vector3(sx * (a.kind === 'bus' ? 1.45 : 1), yl, -half).applyQuaternion(this.q);
          this.m4.compose(new THREE.Vector3(x + off.x, off.y, z + off.z), this.q, new THREE.Vector3(two ? 0.34 : 0.22, two ? 0.12 : 0.08, 1));
          this.brakes.setMatrixAt(brakes++, this.m4);
        }
      }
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
    this.bars.count = bars; this.bars.instanceMatrix.needsUpdate = true;
    this.brakes.count = brakes; this.brakes.instanceMatrix.needsUpdate = true;
    this.cones.count = cones; if (cones) this.cones.instanceMatrix.needsUpdate = true;
    this.updateLed(sim, alpha, cp);
  }

  /** Bus route numbers on the front LED board (M1-TRF-011). The atlas has one row per route. */
  private updateLed(sim: Sim, alpha: number, cp: THREE.Vector3): void {
    const routes = sim.traffic.busRoutes;
    const key = routes.map((r) => r.number).join(',');
    if (!routes.length) return;
    if (!this.led || key !== this.ledRoutes) {
      this.ledRoutes = key;
      const rows = routes.length, W = 128, H = 32 * rows;
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const ctx = cv.getContext('2d')!;
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#fff'; ctx.font = 'bold 26px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      routes.forEach((r, i) => ctx.fillText(r.number, W / 2, i * 32 + 17));
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.NoColorSpace; tex.flipY = false; tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false;
      const g = new THREE.PlaneGeometry(1, 1);
      this.ledRow = new THREE.InstancedBufferAttribute(new Float32Array(16), 1);
      g.setAttribute('ledRow', this.ledRow);
      const mat = new THREE.MeshBasicNodeMaterial();
      const row = attribute('ledRow', 'float');
      const cell = vec2(uv().x.mul(64), uv().y.mul(12));
      const dotD = vec2(fract(cell.x).sub(0.5), fract(cell.y).sub(0.5)).length();
      const dot = smoothstep(0.42, 0.28, dotD);
      const ink = texture(tex, vec2(uv().x, row.add(0.5).floor().add(float(1).sub(uv().y)).div(rows))).r;
      mat.colorNode = mix(vec3(0.05, 0.03, 0.02), vec3(1.0, 0.55, 0.08).mul(2.2), ink.mul(dot));
      if (this.led) { this.root.remove(this.led); this.led.geometry.dispose(); }
      this.led = new THREE.InstancedMesh(g, mat, 16); this.led.frustumCulled = false; this.led.count = 0;
      this.root.add(this.led);
    }
    let n = 0;
    for (const a of sim.traffic.agents) {
      if (a.kind !== 'bus' || a.route < 0 || a.dead || n >= 16) continue;
      const x = a.px + (a.x - a.px) * alpha, z = a.pz + (a.z - a.pz) * alpha;
      if ((x - cp.x) ** 2 + (z - cp.z) ** 2 > 200 * 200) continue;
      let dh = a.h - a.ph; if (dh > Math.PI) dh -= Math.PI * 2; if (dh < -Math.PI) dh += Math.PI * 2;
      const h = a.ph + dh * alpha;
      this.q.setFromAxisAngle(this.yAxis, h);
      const off = new THREE.Vector3(0, 2.95, 5.8).applyQuaternion(this.q);
      this.m4.compose(new THREE.Vector3(x + off.x, off.y, z + off.z), this.q, new THREE.Vector3(2.1, 0.3, 1));
      this.led!.setMatrixAt(n, this.m4);
      this.ledRow!.setX(n, a.route);
      n++;
    }
    this.led!.count = n;
    if (n) { this.led!.instanceMatrix.needsUpdate = true; this.ledRow!.needsUpdate = true; }
  }
}
