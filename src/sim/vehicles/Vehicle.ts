// Drivable vehicle: Rapier dynamic chassis + DynamicRayCastVehicleController + arcade assists (ADR-005).
// Roll and pitch are locked in world space (never flips); lean/body-roll are computed here for the renderer.
import { RAPIER, IG_VEHICLE, type Physics } from '../physics/Physics';
import type { VehicleDef, VehicleKind } from './tuning';
import { VEHICLES, wetGrip } from './tuning';
import { clamp, damp, moveTowards, DT, headingFromQuat, quatFromHeading, roundCm, roundMrad } from '../../core/math';

export interface DriveInput { throttle: number; brake: number; steer: number; handbrake: boolean }
/** Saved vehicle (save games): ground pose (x, z to 1 cm, heading to 1 mrad; roll/pitch are locked, the height follows
 *  from the ground and the suspension), paint, damage. Restored at rest (no velocities). */
export interface VehicleSave { id: number; kind: VehicleKind; x: number; z: number; heading: number; color: number; damage: number }

export class Vehicle {
  readonly def: VehicleDef;
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  readonly ctrl: RAPIER.DynamicRayCastVehicleController;
  steer = 0;            // current front wheel angle (rad, + = right turn)
  lean = 0;             // visual lean (rad, + = leaning right)
  pitchVis = 0;         // visual pitch from accel (rad)
  rollVis = 0;          // visual body roll for cars
  speed = 0;            // signed forward speed m/s
  rpm01 = 0;
  throttleIn = 0; brakeIn = 0; steerIn = 0; handbrake = false;
  damage = 0;           // 0..1
  lastImpact = 0;       // N of last strong contact
  skid = 0;
  grounded = true;
  driver: 'player' | 'ai' | 'none' = 'none';
  wetness = 0;
  /** terrain speed cap (m/s), e.g. riding on a 騎樓 arcade */
  speedCap = Infinity;
  /** paint index (render palette) */
  color = 0;
  private prevSpeed = 0;
  /** speed (m/s) lost to impacts in the last tick, and seconds since spawn (no crash injuries while settling) */
  impactLoss = 0;
  /** world velocity at the end of the previous tick (= just before this tick's contacts) */
  preVx = 0; preVz = 0;
  private curVx = 0; private curVz = 0;
  age = 0;
  private readonly yaw0Axis = { x: 0, y: 1, z: 0 };

  constructor(readonly id: number, readonly kind: VehicleKind, private phys: Physics, x: number, z: number, heading: number) {
    const d = (this.def = VEHICLES[kind]);
    const W = phys.world;
    const cy = -d.half[1] * 0.45;
    const rideY = d.suspRest + d.wheelRadius - cy + 0.02;
    const q = quatFromHeading(heading);
    const desc = RAPIER.RigidBodyDesc.dynamic().setTranslation(x, rideY + 0.05, z).setRotation(q)
      .setCcdEnabled(true).setLinearDamping(0.02).setAngularDamping(d.twoWheel ? 2.5 : 1.2).setCanSleep(false);
    this.body = W.createRigidBody(desc);
    this.body.setEnabledRotations(false, true, false, true);
    const vol = 8 * d.half[0] * d.half[1] * d.half[2];
    this.collider = W.createCollider(RAPIER.ColliderDesc.cuboid(d.half[0], d.half[1], d.half[2]).setDensity(d.mass / vol)
      .setFriction(0.25).setRestitution(0.05).setCollisionGroups(IG_VEHICLE)
      .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(d.mass * 6), this.body);
    this.ctrl = W.createVehicleController(this.body);
    this.ctrl.indexUpAxis = 1;
    this.ctrl.setIndexForwardAxis = 2;
    const wb = d.wheelbase / 2;
    const wheels: [number, number][] = d.twoWheel ? [[0, wb], [0, -wb]] : [[-d.track / 2, wb], [d.track / 2, wb], [-d.track / 2, -wb], [d.track / 2, -wb]];
    for (const [wx, wz] of wheels) {
      this.ctrl.addWheel({ x: wx, y: cy, z: wz }, { x: 0, y: -1, z: 0 }, { x: -1, y: 0, z: 0 }, d.suspRest, d.wheelRadius);
    }
    const n = this.ctrl.numWheels();
    for (let i = 0; i < n; i++) {
      this.ctrl.setWheelSuspensionStiffness(i, d.suspStiff);
      this.ctrl.setWheelSuspensionCompression(i, d.suspComp);
      this.ctrl.setWheelSuspensionRelaxation(i, d.suspRelax);
      this.ctrl.setWheelMaxSuspensionTravel(i, d.suspTravel);
      this.ctrl.setWheelMaxSuspensionForce(i, d.mass * 40);
      this.ctrl.setWheelFrictionSlip(i, d.frictionSlip);
      this.ctrl.setWheelSideFrictionStiffness(i, d.sideStiffness);
    }
  }

  readonly prev = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, lean: 0 };
  savePrevPose(): void {
    const p = this.body.translation(), q = this.body.rotation();
    const s = this.prev; s.x = p.x; s.y = p.y; s.z = p.z; s.qx = q.x; s.qy = q.y; s.qz = q.z; s.qw = q.w; s.lean = this.lean;
  }

  get frontWheels(): number[] { return this.def.twoWheel ? [0] : [0, 1]; }
  get rearWheels(): number[] { return this.def.twoWheel ? [1] : [2, 3]; }

  heading(): number { return headingFromQuat(this.body.rotation()); }
  position(): { x: number; y: number; z: number } { return this.body.translation(); }

  /** Call before Physics.step(). */
  preStep(inp: DriveInput, wetness: number): void {
    const d = this.def;
    this.wetness = wetness;
    this.throttleIn = clamp(inp.throttle, 0, 1); this.brakeIn = clamp(inp.brake, 0, 1); this.steerIn = clamp(inp.steer, -1, 1); this.handbrake = inp.handbrake;
    const lv = this.body.linvel();
    const h = this.heading();
    const fx = Math.sin(h), fz = Math.cos(h);
    const v = lv.x * fx + lv.z * fz;
    this.speed = v;
    const av = Math.abs(v);
    const grip = wetGrip(wetness);

    // --- steering
    const steerMax = d.maxSteer + (d.steerAtSpeed - d.maxSteer) * clamp(av / 25, 0, 1) ** 0.7;
    let target: number;
    if (d.twoWheel) {
      // lean follows input fast; steering derives from lean above walking pace (bike-like weight, arcade speed)
      const leanMaxV = d.maxLean * clamp((av - 0.5) / 6, 0.15, 1);
      this.lean = damp(this.lean, this.steerIn * leanMaxV, d.leanRate, DT);
      const direct = this.steerIn * steerMax;
      if (av > 4) {
        // ×2 arcade agility: a 125 cc scooter should out-turn a car through Taipei traffic (playtest M1 m-10)
        const fromLean = 2.0 * Math.atan((d.wheelbase * 9.81 * Math.tan(Math.abs(this.lean))) / (av * av)) * Math.sign(this.lean);
        const blend = clamp((av - 4) / 4, 0, 1);
        target = clamp(direct * (1 - blend) + fromLean * blend, -steerMax, steerMax);
      } else target = direct;
      this.steer = target;
    } else {
      target = this.steerIn * steerMax;
      const rate = d.steerRate * (Math.abs(target) < Math.abs(this.steer) ? 1.6 : 1);
      this.steer = moveTowards(this.steer, target, rate * DT);
    }
    // controller: positive steering angle turns left (verified in tests), so negate
    for (const i of this.frontWheels) this.ctrl.setWheelSteering(i, -this.steer);

    // --- engine / brakes
    let engine = 0, brake = 0;
    const reversing = v < 0.5 && this.brakeIn > 0.1 && this.throttleIn < 0.05;
    if (this.throttleIn > 0) {
      if (v < -0.5) brake = d.brakeForce * this.throttleIn;
      else engine = Math.min(d.maxForce, d.power / Math.max(1, av)) * this.throttleIn * (av > Math.min(d.topSpeed, this.speedCap) ? 0 : 1);
    }
    if (this.brakeIn > 0) {
      if (v > 0.5) brake = d.brakeForce * this.brakeIn;
      // cars reverse; scooters paddle backwards with the rider's feet (slow walking pace)
      else if (reversing && d.reverseForce > 0) engine = -d.reverseForce * this.brakeIn * (v < (d.twoWheel ? -1.3 : -6) ? 0 : 1);
      else if (d.reverseForce === 0) brake = d.brakeForce * this.brakeIn;
    }
    if (av > this.speedCap + 0.5 && this.brakeIn < 0.3) brake = Math.max(brake, d.brakeForce * 0.35);
    // wet roads: braking is grip-limited (ABS-like), so stopping distances grow in rain
    brake *= grip;
    if (!this.throttleIn && !this.brakeIn && av < 0.4) brake = d.brakeForce * 0.3; // hold still
    const perDrive = engine / this.rearWheels.length;
    for (let i = 0; i < this.ctrl.numWheels(); i++) {
      const isRear = this.rearWheels.includes(i);
      this.ctrl.setWheelEngineForce(i, isRear ? perDrive : 0);
      const hb = this.handbrake && isRear ? d.brakeForce * 0.9 : 0;
      this.ctrl.setWheelBrake(i, (brake * (isRear ? 0.45 : 0.55)) * 2 / this.ctrl.numWheels() + hb);
      const slip = d.frictionSlip * grip * (this.handbrake && isRear ? d.handbrakeGripScale : 1);
      this.ctrl.setWheelFrictionSlip(i, slip);
    }
    this.ctrl.updateVehicle(DT, undefined, IG_VEHICLE);

    // --- aero drag + rolling resistance (impulses)
    const sp = Math.hypot(lv.x, lv.z);
    if (sp > 0.01) {
      const f = d.dragArea * sp * sp + d.rolling * Math.min(1, sp);
      const k = (f * DT) / sp;
      this.body.applyImpulse({ x: -lv.x * k, y: 0, z: -lv.z * k }, true);
    }
    // --- yaw stabilisation (prevents twitchy spin-outs; weaker with handbrake)
    const w = this.body.angvel();
    const yawRateWanted = av > 1 ? (v * Math.tan(this.steer)) / d.wheelbase * -1 : 0;
    const err = yawRateWanted - w.y;
    const assist = d.yawAssist * (this.handbrake ? 0.15 : 1) * clamp(av / 6, 0, 1);
    const inertia = (d.mass * (d.half[2] * d.half[2] * 4 + d.half[0] * d.half[0] * 4)) / 12;
    this.body.applyTorqueImpulse({ x: 0, y: err * assist * inertia * DT * 6, z: 0 }, true);
    void this.yaw0Axis;
  }

  /** Call after Physics.step(). */
  postStep(): void {
    const d = this.def;
    const lv = this.body.linvel();
    const h = this.heading();
    const fx = Math.sin(h), fz = Math.cos(h);
    const v = lv.x * fx + lv.z * fz;
    const lat = lv.x * fz - lv.z * fx;
    const accel = (v - this.prevSpeed) / DT;
    // velocity lost in one tick beyond what brakes can do (~1 g) = an impact
    this.impactLoss = Math.max(0, Math.hypot(this.prevSpeed) - Math.hypot(v, lat) - 0.2);
    this.preVx = this.curVx; this.preVz = this.curVz; this.curVx = lv.x; this.curVz = lv.z;
    this.age += DT;
    this.prevSpeed = v;
    this.speed = v;
    this.skid = clamp((Math.abs(lat) - 1.2) / 5, 0, 1) + (this.handbrake && Math.abs(v) > 4 ? 0.4 : 0);
    this.pitchVis = damp(this.pitchVis, clamp(-accel * 0.006, -0.06, 0.06), 8, DT);
    const yawRate = this.body.angvel().y;
    if (!d.twoWheel) this.rollVis = damp(this.rollVis, clamp(yawRate * v * 0.012, -0.07, 0.07), 6, DT);
    // CVT-ish rpm: rises fast with throttle, plateaus
    const target = d.twoWheel ? clamp(0.18 + this.throttleIn * 0.5 + Math.abs(v) / d.topSpeed * 0.35, 0, 1) : clamp(0.15 + ((Math.abs(v) % 12) / 12) * 0.6 + this.throttleIn * 0.25, 0, 1);
    this.rpm01 = damp(this.rpm01, target, 6, DT);
    let contact = 0;
    for (let i = 0; i < this.ctrl.numWheels(); i++) if (this.ctrl.wheelIsInContact(i)) contact++;
    this.grounded = contact > 0;
    // never let a vehicle sink below the road (belt and braces vs. tunnelling through the ground box)
    const p = this.body.translation();
    if (p.y < 0.1) { this.body.setTranslation({ x: p.x, y: 0.6, z: p.z }, true); this.body.setLinvel({ x: lv.x, y: 0, z: lv.z }, true); }
  }

  setPose(x: number, z: number, heading: number): void {
    const d = this.def;
    const cy = -d.half[1] * 0.45;
    this.body.setTranslation({ x, y: d.suspRest + d.wheelRadius - cy + 0.05, z }, true);
    this.body.setRotation(quatFromHeading(heading), true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.lean = 0; this.steer = 0;
  }

  serialize(): VehicleSave {
    const p = this.body.translation();
    return { id: this.id, kind: this.kind, x: roundCm(p.x), z: roundCm(p.z), heading: roundMrad(this.heading()), color: this.color, damage: this.damage };
  }

  /** Restore a saved pose at rest, at ride height over whatever is below (road, curb, arcade floor); driving state
   *  starts from zero. */
  load(s: VehicleSave): void {
    const d = this.def;
    const y = this.phys.groundY(s.x, s.z) + d.suspRest + d.wheelRadius + d.half[1] * 0.45;
    this.body.setTranslation({ x: s.x, y, z: s.z }, true);
    this.body.setRotation(quatFromHeading(s.heading), true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.color = s.color; this.damage = s.damage;
    this.steer = 0; this.lean = 0; this.pitchVis = 0; this.rollVis = 0; this.speed = 0; this.prevSpeed = 0; this.rpm01 = 0;
    this.skid = 0; this.lastImpact = 0; this.impactLoss = 0; this.age = 0; this.preVx = this.preVz = this.curVx = this.curVz = 0;
    this.savePrevPose();
  }

  dispose(): void {
    this.phys.world.removeVehicleController(this.ctrl);
    this.phys.world.removeRigidBody(this.body);
  }
}
