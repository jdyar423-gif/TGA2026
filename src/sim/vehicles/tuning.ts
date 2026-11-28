// Vehicle tuning tables. Feel is tuned like a fighting game: change one number, re-run tests/sim/vehicle_envelope.
// Envelope targets live in features.json (M1-VEH-001..010) and tests/sim/vehicles.test.ts.

export type VehicleKind = 'scooter' | 'car' | 'taxi' | 'police' | 'policeScooter' | 'bus' | 'garbageTruck';

export interface VehicleDef {
  kind: VehicleKind;
  twoWheel: boolean;
  mass: number;                 // kg incl. rider
  half: [number, number, number]; // chassis collider half extents (x width, y height, z length)
  comY: number;                 // centre of mass offset (m, relative to collider centre)
  wheelbase: number;            // m
  track: number;                // m (two-wheelers: 0.24 pseudo-track)
  wheelRadius: number;
  suspRest: number; suspStiff: number; suspComp: number; suspRelax: number; suspTravel: number;
  maxForce: number;             // N at the contact patch (launch)
  power: number;                // W (force = min(maxForce, power / v))
  reverseForce: number;
  brakeForce: number;           // controller brake impulse scale
  maxSteer: number;             // rad at standstill
  steerAtSpeed: number;         // rad at 25 m/s
  steerRate: number;            // rad/s
  frictionSlip: number;         // dry grip
  sideStiffness: number;
  dragArea: number;             // 0.5*rho*CdA
  rolling: number;              // N
  maxLean: number;              // rad (two-wheelers)
  leanRate: number;             // 1/s exponential response
  topSpeed: number;             // m/s soft limiter
  handbrakeGripScale: number;
  yawAssist: number;            // stabilising yaw-rate damping
}

export const VEHICLES: Record<VehicleKind, VehicleDef> = {
  scooter: {
    kind: 'scooter', twoWheel: true, mass: 185, half: [0.34, 0.42, 0.92], comY: -0.25, wheelbase: 1.3, track: 0.24, wheelRadius: 0.27,
    suspRest: 0.28, suspStiff: 38, suspComp: 3.2, suspRelax: 3.6, suspTravel: 0.18,
    maxForce: 980, power: 8400, reverseForce: 300, brakeForce: 23, maxSteer: 0.62, steerAtSpeed: 0.075, steerRate: 6.5,
    frictionSlip: 2.6, sideStiffness: 1.6, dragArea: 0.36, rolling: 30, maxLean: 0.72, leanRate: 15, topSpeed: 28.5, handbrakeGripScale: 0.7, yawAssist: 0.5,
  },
  policeScooter: {
    kind: 'policeScooter', twoWheel: true, mass: 220, half: [0.36, 0.45, 1.0], comY: -0.25, wheelbase: 1.4, track: 0.24, wheelRadius: 0.3,
    suspRest: 0.3, suspStiff: 38, suspComp: 3.2, suspRelax: 3.6, suspTravel: 0.18,
    maxForce: 1400, power: 15000, reverseForce: 340, brakeForce: 26, maxSteer: 0.6, steerAtSpeed: 0.07, steerRate: 6,
    frictionSlip: 2.6, sideStiffness: 1.6, dragArea: 0.4, rolling: 35, maxLean: 0.7, leanRate: 14, topSpeed: 36, handbrakeGripScale: 0.7, yawAssist: 0.5,
  },
  car: {
    kind: 'car', twoWheel: false, mass: 1300, half: [0.86, 0.55, 2.2], comY: -0.35, wheelbase: 2.62, track: 1.5, wheelRadius: 0.32,
    suspRest: 0.32, suspStiff: 30, suspComp: 3.6, suspRelax: 4.0, suspTravel: 0.22,
    maxForce: 5200, power: 62000, reverseForce: 3800, brakeForce: 140, maxSteer: 0.6, steerAtSpeed: 0.09, steerRate: 3.6,
    frictionSlip: 2.4, sideStiffness: 1.3, dragArea: 0.42, rolling: 160, maxLean: 0, leanRate: 0, topSpeed: 46, handbrakeGripScale: 0.42, yawAssist: 1.2,
  },
  taxi: {
    kind: 'taxi', twoWheel: false, mass: 1350, half: [0.87, 0.6, 2.3], comY: -0.35, wheelbase: 2.7, track: 1.52, wheelRadius: 0.32,
    suspRest: 0.33, suspStiff: 28, suspComp: 3.6, suspRelax: 4.0, suspTravel: 0.24,
    maxForce: 5000, power: 58000, reverseForce: 3800, brakeForce: 140, maxSteer: 0.6, steerAtSpeed: 0.11, steerRate: 3.5,
    frictionSlip: 2.3, sideStiffness: 1.3, dragArea: 0.44, rolling: 170, maxLean: 0, leanRate: 0, topSpeed: 44, handbrakeGripScale: 0.42, yawAssist: 1.2,
  },
  police: {
    kind: 'police', twoWheel: false, mass: 1450, half: [0.9, 0.6, 2.35], comY: -0.38, wheelbase: 2.75, track: 1.56, wheelRadius: 0.33,
    suspRest: 0.32, suspStiff: 32, suspComp: 3.8, suspRelax: 4.2, suspTravel: 0.22,
    maxForce: 8800, power: 110000, reverseForce: 4200, brakeForce: 160, maxSteer: 0.6, steerAtSpeed: 0.12, steerRate: 4,
    frictionSlip: 2.6, sideStiffness: 1.4, dragArea: 0.42, rolling: 170, maxLean: 0, leanRate: 0, topSpeed: 52, handbrakeGripScale: 0.42, yawAssist: 1.3,
  },
  bus: {
    kind: 'bus', twoWheel: false, mass: 11000, half: [1.25, 1.5, 5.6], comY: -0.6, wheelbase: 6.0, track: 2.1, wheelRadius: 0.5,
    suspRest: 0.4, suspStiff: 30, suspComp: 4, suspRelax: 4.5, suspTravel: 0.25,
    maxForce: 30000, power: 180000, reverseForce: 15000, brakeForce: 900, maxSteer: 0.55, steerAtSpeed: 0.1, steerRate: 2,
    frictionSlip: 2.2, sideStiffness: 1.2, dragArea: 2.4, rolling: 1200, maxLean: 0, leanRate: 0, topSpeed: 20, handbrakeGripScale: 0.6, yawAssist: 1.5,
  },
  garbageTruck: {
    kind: 'garbageTruck', twoWheel: false, mass: 9000, half: [1.15, 1.4, 4.0], comY: -0.6, wheelbase: 4.2, track: 2.0, wheelRadius: 0.48,
    suspRest: 0.4, suspStiff: 30, suspComp: 4, suspRelax: 4.5, suspTravel: 0.25,
    maxForce: 24000, power: 140000, reverseForce: 12000, brakeForce: 750, maxSteer: 0.55, steerAtSpeed: 0.1, steerRate: 2,
    frictionSlip: 2.2, sideStiffness: 1.2, dragArea: 2.0, rolling: 1000, maxLean: 0, leanRate: 0, topSpeed: 16, handbrakeGripScale: 0.6, yawAssist: 1.5,
  },
};

/** Grip multiplier from road wetness (0 dry .. 1 flooded). */
export function wetGrip(wetness: number): number { return 1 - 0.32 * Math.min(1, Math.max(0, wetness)); }
