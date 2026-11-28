// On-foot player (Rapier kinematic character controller) + vehicle mounting + two leads (阿凱 / 小芸).
import { RAPIER, IG_CHAR, groups, G_STATIC, G_VEHICLE, G_TRAFFIC, G_BOUNDS, type Physics } from '../physics/Physics';
import type { InputFrame } from '../input';
import type { Vehicle } from '../vehicles/Vehicle';
import { clamp, damp, DT, wrapAngle } from '../../core/math';

export type CharacterId = 'kai' | 'yun';
export const WALK = 1.7, RUN = 3.6, SPRINT = 5.6;

export interface CharacterState {
  id: CharacterId;
  x: number; y: number; z: number; heading: number;
  money: number; debt: number; stamina: number; health: number;
  vehicleId: number | null;   // vehicle they were last riding (left parked when switching)
}

export class Player {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  readonly kcc: RAPIER.KinematicCharacterController;
  mode: 'foot' | 'vehicle' = 'foot';
  vehicle: Vehicle | null = null;
  heading = 0;
  vy = 0;
  speed = 0;
  grounded = true;
  stamina = 1;
  health = 1;
  /** seconds since last injury */
  hurtT = 99;
  anim: 'idle' | 'walk' | 'run' | 'sprint' | 'jump' = 'idle';
  active: CharacterId = 'kai';
  chars: Record<CharacterId, CharacterState>;
  prev = { x: 0, y: 0, z: 0, heading: 0 };
  private wasJump = false;

  constructor(private phys: Physics, x: number, z: number, heading: number) {
    const W = phys.world;
    this.body = W.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, 1.0, z));
    this.collider = W.createCollider(RAPIER.ColliderDesc.capsule(0.55, 0.3).setCollisionGroups(IG_CHAR), this.body);
    this.kcc = W.createCharacterController(0.02);
    this.kcc.setUp({ x: 0, y: 1, z: 0 });
    this.kcc.enableAutostep(0.4, 0.2, false);
    this.kcc.enableSnapToGround(0.3);
    this.kcc.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    this.kcc.setApplyImpulsesToDynamicBodies(true);
    this.kcc.setCharacterMass(70);
    this.heading = heading;
    this.chars = {
      kai: { id: 'kai', x, y: 1, z, heading, money: 820, debt: 1280000, stamina: 1, health: 1, vehicleId: null },
      yun: { id: 'yun', x: x + 3, y: 1, z: z + 3, heading, money: 3200, debt: 0, stamina: 1, health: 1, vehicleId: null },
    };
  }

  get pos(): { x: number; y: number; z: number } {
    if (this.mode === 'vehicle' && this.vehicle) return this.vehicle.position();
    return this.body.translation();
  }

  savePrev(): void { const p = this.pos; this.prev.x = p.x; this.prev.y = p.y; this.prev.z = p.z; this.prev.heading = this.mode === 'vehicle' && this.vehicle ? this.vehicle.heading() : this.heading; }

  stepFoot(inp: InputFrame): void {
    const mx = clamp(inp.moveX, -1, 1), my = clamp(inp.moveY, -1, 1);
    const mag = Math.min(1, Math.hypot(mx, my));
    const sprinting = inp.sprint && this.stamina > 0.05 && mag > 0.3;
    const target = mag * (sprinting ? SPRINT : mag > 0.75 ? RUN : WALK * 1.3);
    this.stamina = clamp(this.stamina + (sprinting ? -DT * 0.12 : DT * 0.08), 0, 1);
    this.speed = damp(this.speed, target, 10, DT);
    if (mag > 0.05) {
      // camera-relative: lookYaw is the camera heading; +moveY forward, +moveX right
      const want = wrapAngle(inp.lookYaw + Math.atan2(-mx, my));
      this.heading = wrapAngle(this.heading + wrapAngle(want - this.heading) * Math.min(1, DT * 12));
    }
    const fx = Math.sin(this.heading) * this.speed, fz = Math.cos(this.heading) * this.speed;
    if (this.grounded) {
      this.vy = -1;
      if (inp.jump && !this.wasJump) { this.vy = 4.6; this.anim = 'jump'; }
    } else this.vy -= 9.81 * DT * 1.6;
    this.wasJump = inp.jump;
    const desired = { x: fx * DT, y: this.vy * DT, z: fz * DT };
    this.kcc.computeColliderMovement(this.collider, desired, undefined, groups(0xffff, G_STATIC | G_VEHICLE | G_TRAFFIC | G_BOUNDS));
    const mv = this.kcc.computedMovement();
    const p = this.body.translation();
    let ny = p.y + mv.y;
    if (ny < 0.85) { ny = 0.85; this.vy = 0; } // capsule centre never below ground (half height 0.55 + r 0.3)
    this.body.setNextKinematicTranslation({ x: p.x + mv.x, y: ny, z: p.z + mv.z });
    this.grounded = this.kcc.computedGrounded() || ny <= 0.86;
    if (this.grounded && this.vy > 0) this.vy = 0;
    if (this.anim !== 'jump' || this.grounded) this.anim = this.speed < 0.2 ? 'idle' : this.speed < 2.6 ? 'walk' : this.speed < 4.6 ? 'run' : 'sprint';
  }

  mount(v: Vehicle): void {
    this.mode = 'vehicle'; this.vehicle = v; v.driver = 'player';
    this.collider.setEnabled(false);
    this.chars[this.active].vehicleId = v.id;
  }

  dismount(): void {
    const v = this.vehicle; if (!v) return;
    const p = v.position(), h = v.heading();
    const side = v.def.twoWheel ? 0.9 : v.def.half[0] + 0.7;
    const x = p.x - Math.cos(h) * side, z = p.z + Math.sin(h) * side; // left side of vehicle
    this.body.setTranslation({ x, y: 0.9, z }, true);
    this.body.setNextKinematicTranslation({ x, y: 0.9, z });
    this.collider.setEnabled(true);
    this.heading = h; this.speed = 0;
    v.driver = 'none';
    this.mode = 'foot'; this.vehicle = null;
  }

  teleport(x: number, y: number, z: number, heading?: number): void {
    if (heading !== undefined) this.heading = heading;
    if (this.mode === 'vehicle' && this.vehicle) { this.vehicle.setPose(x, z, heading ?? this.vehicle.heading()); return; }
    this.body.setTranslation({ x, y: Math.max(0.9, y), z }, true);
    this.body.setNextKinematicTranslation({ x, y: Math.max(0.9, y), z });
    this.vy = 0;
  }

  dispose(): void { this.phys.world.removeCharacterController(this.kcc); }
}
