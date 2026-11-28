// Renders sim vehicles (player-drivable dynamic vehicles) with interpolation, lean and lights.
import * as THREE from 'three/webgpu';
import type { Sim } from '../sim/Sim';
import type { Vehicle } from '../sim/vehicles/Vehicle';
import * as M from './models';
import T from './tsl';
const { vec3 } = T;

interface VView { v: Vehicle; group: THREE.Group; body: THREE.Mesh; rider: THREE.Mesh | null; headlight: THREE.SpotLight | null; color: THREE.Color; brake: THREE.Group }

const PALETTE = [0xe8e6e0, 0x2d2f33, 0xb8bcc0, 0xc42a24, 0x2a5aa8, 0x5a6a7a, 0x8a1a1a, 0xf0f0f0];

export class VehicleRenderer {
  readonly root = new THREE.Group();
  private views = new Map<number, VView>();
  private geos: Record<string, THREE.BufferGeometry> = {};
  private q0 = new THREE.Quaternion(); private q1 = new THREE.Quaternion();
  private brakeGeo = new THREE.PlaneGeometry(1, 1).rotateY(Math.PI);
  private brakeMat = (() => { const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.4 }); m.colorNode = vec3(0.9, 0.05, 0.03); m.emissiveNode = vec3(1.0, 0.06, 0.03).mul(4.5); return m; })();

  constructor(private mat: THREE.Material) {
    this.geos.scooter = M.scooterGeometry({ deliveryBox: true });
    this.geos.scooterPlain = M.scooterGeometry();
    this.geos.policeScooter = M.scooterGeometry({ police: true });
    this.geos.car = M.carGeometry('car'); this.geos.taxi = M.carGeometry('taxi'); this.geos.police = M.carGeometry('police');
    this.geos.bus = M.busGeometry(); this.geos.garbageTruck = M.garbageTruckGeometry();
    this.geos.riderKai = M.riderGeometry(0xf2c230, 0xe2531d, 0x2b2b30); // yellow helmet, orange rider jacket
    this.geos.riderYun = M.riderGeometry(0xf2f0ea, 0xb8324a, 0x2b2b30);
  }

  private make(v: Vehicle, isPlayer: boolean): VView {
    const group = new THREE.Group();
    const kind = v.def.kind;
    const geo = kind === 'scooter' ? (isPlayer ? this.geos.scooter : this.geos.scooterPlain) : this.geos[kind] ?? this.geos.car;
    const color = new THREE.Color(kind === 'taxi' ? 0xf2c21b : kind === 'police' ? 0xf4f4f2 : kind === 'scooter' && isPlayer ? 0x3d6fa5 : PALETTE[v.id % PALETTE.length]).convertSRGBToLinear();
    const m = (this.mat as THREE.MeshStandardNodeMaterial).clone();
    m.color = color.clone();
    const body = new THREE.Mesh(geo, m);
    body.castShadow = true;
    group.add(body);
    let headlight: THREE.SpotLight | null = null;
    if (isPlayer) {
      headlight = new THREE.SpotLight(0xfff2d8, 30, 40, 0.5, 0.6, 1.6);
      headlight.position.set(0, kind === 'scooter' ? 1.05 : 0.8, kind === 'scooter' ? 0.7 : 2.2);
      headlight.target.position.set(0, 0, 14);
      group.add(headlight); group.add(headlight.target);
    }
    // brake lights over the tail lamps (lit while braking / holding still)
    const brake = new THREE.Group();
    const two = !v.def.twoWheel, L = v.def.half[2];
    for (const sx of two ? [-0.62, 0.62] : [0]) {
      const q = new THREE.Mesh(this.brakeGeo, this.brakeMat);
      q.position.set(sx, two ? 0.82 : 0.74, -(two ? L : 0.76) - 0.04); q.scale.set(two ? 0.34 : 0.22, two ? 0.12 : 0.08, 1);
      brake.add(q);
    }
    brake.visible = false; body.add(brake);
    this.root.add(group);
    return { v, group, body, rider: null, headlight, color, brake };
  }

  update(sim: Sim, alpha: number, night: number): void {
    const seen = new Set<number>();
    for (const v of sim.vehicles.values()) {
      seen.add(v.id);
      const isPlayer = sim.player.vehicle === v;
      let view = this.views.get(v.id);
      // a loaded save / new game can hand an id to a different vehicle (other kind): rebuild its view
      if (view && view.v !== v) { this.root.remove(view.group); view = undefined; }
      if (!view) { view = this.make(v, isPlayer || v.def.kind === 'scooter'); this.views.set(v.id, view); }
      const p = v.body.translation(), r = v.body.rotation(), pr = v.prev;
      const x = pr.x + (p.x - pr.x) * alpha, y = pr.y + (p.y - pr.y) * alpha, z = pr.z + (p.z - pr.z) * alpha;
      this.q0.set(pr.qx, pr.qy, pr.qz, pr.qw); this.q1.set(r.x, r.y, r.z, r.w);
      this.q0.slerp(this.q1, alpha);
      const d = v.def;
      const cy = -d.half[1] * 0.45;
      const rideY = d.suspRest + d.wheelRadius - cy;
      view.group.position.set(x, y - rideY + 0.02, z);
      view.group.quaternion.copy(this.q0);
      const lean = pr.lean + (v.lean - pr.lean) * alpha;
      view.body.rotation.set(v.pitchVis, 0, d.twoWheel ? -lean : -v.rollVis);
      // rider
      const wantRider = (isPlayer || v.driver === 'ai') && d.kind !== 'bus' && d.kind !== 'garbageTruck' && d.twoWheel;
      if (wantRider && !view.rider) {
        view.rider = new THREE.Mesh(sim.player.active === 'yun' ? this.geos.riderYun : this.geos.riderKai, this.mat);
        view.body.add(view.rider);
      } else if (!wantRider && view.rider) { view.body.remove(view.rider); view.rider = null; }
      if (view.headlight) { view.headlight.visible = night > 0.25; view.headlight.intensity = 26 * night; }
      view.brake.visible = (isPlayer && (v.brakeIn > 0.1 || v.handbrake)) || (!isPlayer && Math.abs(v.speed) < 0.3 && v.driver !== 'none');
    }
    for (const [id, view] of this.views) if (!seen.has(id)) { this.root.remove(view.group); this.views.delete(id); }
  }
}
