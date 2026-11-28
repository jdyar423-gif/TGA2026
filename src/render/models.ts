// Procedural low-poly models built from boxes/cylinders with vertex colours.
// Attributes: color (vertex colour, multiplied by instance colour for body tint), emis (0..1 lamp mask),
// limb (people: 0 body, 1 left leg, 2 right leg, 3 left arm, 4 right arm, 5 backpack, 6 shoulder bag, 7 phone,
// 8 garbage bag, 9 hair) for GPU walk animation and per-instance accessories / tints.
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

interface PartOpts { color: number; emis?: number; limb?: number; rotX?: number; rotY?: number; rotZ?: number }

function finish(g: THREE.BufferGeometry, o: PartOpts): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  const n = geo.attributes.position.count;
  const c = new THREE.Color(o.color).convertSRGBToLinear();
  const col = new Float32Array(n * 3), em = new Float32Array(n), limb = new Float32Array(n);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; em[i] = o.emis ?? 0; limb[i] = o.limb ?? 0; }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('emis', new THREE.BufferAttribute(em, 1));
  geo.setAttribute('limb', new THREE.BufferAttribute(limb, 1));
  geo.deleteAttribute('uv');
  return geo;
}
function box(w: number, h: number, d: number, x: number, y: number, z: number, o: PartOpts): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (o.rotX) g.rotateX(o.rotX); if (o.rotY) g.rotateY(o.rotY); if (o.rotZ) g.rotateZ(o.rotZ);
  g.translate(x, y, z);
  return finish(g, o);
}
function rbox(w: number, h: number, d: number, x: number, y: number, z: number, o: PartOpts, r = 0.06): THREE.BufferGeometry {
  const g = new RoundedBoxGeometry(w, h, d, 1, Math.min(r, w / 2.2, h / 2.2, d / 2.2));
  if (o.rotX) g.rotateX(o.rotX); if (o.rotY) g.rotateY(o.rotY); if (o.rotZ) g.rotateZ(o.rotZ);
  g.translate(x, y, z);
  return finish(g, o);
}
function cyl(r: number, len: number, x: number, y: number, z: number, axis: 'x' | 'y' | 'z', o: PartOpts, seg = 10): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  if (axis === 'x') g.rotateZ(Math.PI / 2); else if (axis === 'z') g.rotateX(Math.PI / 2);
  g.translate(x, y, z);
  return finish(g, o);
}
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts, false)!;
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

const BODY = 0xffffff; // tinted by instance colour
const DARK = 0x1a1a1c, TIRE = 0x0c0c0c, METAL = 0x8a8c8e, GLASS = 0x182028, LAMP = 0xfff2d8, TAIL = 0xff2010, SEAT = 0x161616;

/** Taiwanese 125cc scooter, +z forward, ground at y=0. */
export function scooterGeometry(opts: { deliveryBox?: boolean; police?: boolean; lowpoly?: boolean } = {}): THREE.BufferGeometry {
  const rb = opts.lowpoly ? (w: number, h: number, d: number, x: number, y: number, z: number, o: PartOpts) => box(w, h, d, x, y, z, o) : rbox;
  const p: THREE.BufferGeometry[] = [
    cyl(0.25, 0.11, 0, 0.25, 0.64, 'x', { color: TIRE }), cyl(0.25, 0.12, 0, 0.25, -0.62, 'x', { color: TIRE }),
    cyl(0.12, 0.125, 0, 0.25, 0.64, 'x', { color: METAL }), cyl(0.12, 0.13, 0, 0.25, -0.62, 'x', { color: METAL }),
    box(0.34, 0.12, 0.85, 0, 0.36, 0.05, { color: DARK }),                       // floorboard
    rb(0.4, 0.42, 0.8, 0, 0.6, -0.36, { color: BODY }, 0.14),                  // rear body
    box(0.36, 0.2, 0.5, 0, 0.42, -0.55, { color: DARK }),                        // engine / swingarm
    rb(0.34, 0.11, 0.74, 0, 0.86, -0.3, { color: SEAT }, 0.05),                // seat
    rb(0.44, 0.72, 0.16, 0, 0.66, 0.42, { color: BODY, rotX: -0.25 }, 0.07),   // leg shield
    box(0.18, 0.5, 0.14, 0, 0.72, 0.6, { color: DARK, rotX: -0.35 }),            // fork / column
    rb(0.32, 0.22, 0.22, 0, 1.06, 0.55, { color: BODY }, 0.08),                // headset
    cyl(0.018, 0.72, 0, 1.12, 0.5, 'x', { color: DARK }),                        // handlebar
    box(0.18, 0.1, 0.05, 0, 1.06, 0.66, { color: LAMP, emis: 1 }),               // headlight
    box(0.22, 0.07, 0.04, 0, 0.74, -0.76, { color: TAIL, emis: 0.8 }),           // tail light
    box(0.16, 0.1, 0.02, 0, 0.6, -0.78, { color: 0xf2f2f2 }),                    // plate
    box(0.22, 0.04, 0.2, 0, 0.5, 0.64, { color: BODY }),                         // front fender
  ];
  if (opts.deliveryBox) p.push(rbox(0.4, 0.32, 0.4, 0, 1.02, -0.64, { color: 0x14a37f }, 0.05), rbox(0.41, 0.05, 0.41, 0, 1.2, -0.64, { color: 0xf3f0ea }, 0.02)); // 飽嗝 BURP teal box
  if (opts.police) p.push(box(0.3, 0.06, 0.1, 0, 1.25, 0.52, { color: 0x2050ff, emis: 1 }), box(0.15, 0.06, 0.1, 0.08, 1.25, 0.52, { color: 0xff2030, emis: 1 }));
  return merge(p);
}

/** Rider seated on a scooter (helmet colour via instance tint handled by caller as separate mesh). */
export function riderGeometry(helmet = 0xd8d8d8, shirt = 0x3a6ea5, pants = 0x2b2b30): THREE.BufferGeometry {
  // readable from the chase camera: round helmet with visor, broad shoulders above the delivery box, arms to the grips
  const SKIN = 0xd9ae8c;
  const arm = (side: number) => {
    // shoulder (±0.23, 1.36, -0.22) -> grip (±0.34, 1.13, 0.47)
    const sx = 0.23 * side, sy = 1.36, sz = -0.22, gx = 0.34 * side, gy = 1.13, gz = 0.47;
    const len = Math.hypot(gx - sx, gy - sy, gz - sz);
    const g = new THREE.CapsuleGeometry(0.055, len - 0.11, 2, 6);
    g.rotateX(Math.PI / 2);
    const m = new THREE.Matrix4().lookAt(new THREE.Vector3(0, 0, 0), new THREE.Vector3(gx - sx, gy - sy, gz - sz), new THREE.Vector3(0, 1, 0));
    g.applyMatrix4(m); g.translate((sx + gx) / 2, (sy + gy) / 2, (sz + gz) / 2);
    return finish(g, { color: shirt });
  };
  return merge([
    rbox(0.46, 0.5, 0.28, 0, 1.17, -0.25, { color: shirt, rotX: -0.18 }, 0.1),         // torso, leaning forward
    rbox(0.5, 0.16, 0.3, 0, 1.38, -0.21, { color: shirt }, 0.07),                      // shoulders (wider than the box)
    sphere(0.155, 0, 1.64, -0.17, { color: helmet }, 1.05),                            // helmet
    box(0.24, 0.09, 0.06, 0, 1.63, -0.03, { color: 0x111111 }),                        // visor
    cyl(0.055, 0.08, 0, 1.5, -0.2, 'y', { color: SKIN }, 6),                           // neck
    box(0.14, 0.14, 0.52, -0.12, 0.92, -0.02, { color: pants }), box(0.14, 0.14, 0.52, 0.12, 0.92, -0.02, { color: pants }), // thighs
    box(0.12, 0.42, 0.12, -0.13, 0.62, 0.22, { color: pants }), box(0.12, 0.42, 0.12, 0.13, 0.62, 0.22, { color: pants }), // shins
    arm(-1), arm(1),
    sphere(0.05, -0.34, 1.13, 0.47, { color: 0x222222 }), sphere(0.05, 0.34, 1.13, 0.47, { color: 0x222222 }),           // gloves
  ]);
}

/** Car body; kind decides details. +z forward. */
export function carGeometry(kind: 'car' | 'taxi' | 'police' | 'van' = 'car'): THREE.BufferGeometry {
  const L = kind === 'van' ? 4.6 : 4.4, W = 1.72;
  const p: THREE.BufferGeometry[] = [];
  for (const [x, z] of [[-0.78, 1.32], [0.78, 1.32], [-0.78, -1.3], [0.78, -1.3]]) { p.push(cyl(0.32, 0.22, x, 0.32, z, 'x', { color: TIRE })); p.push(cyl(0.17, 0.23, x, 0.32, z, 'x', { color: METAL })); }
  p.push(rbox(W, 0.64, L, 0, 0.66, 0, { color: BODY }, 0.16));                          // lower body
  p.push(box(W - 0.12, 0.08, L - 0.2, 0, 0.32, 0, { color: DARK }));                    // sill
  const cabinL = kind === 'van' ? 3.2 : 2.3, cabinZ = kind === 'van' ? -0.4 : -0.2;
  p.push(rbox(W - 0.14, 0.58, cabinL, 0, 1.25, cabinZ, { color: GLASS }, 0.12));         // glass house
  p.push(rbox(W - 0.1, 0.08, cabinL - 0.1, 0, 1.55, cabinZ, { color: BODY }, 0.03));     // roof
  p.push(box(0.06, 0.56, 0.1, -(W - 0.14) / 2, 1.25, cabinZ + cabinL / 2 - 0.05, { color: BODY }), box(0.06, 0.56, 0.1, (W - 0.14) / 2, 1.25, cabinZ + cabinL / 2 - 0.05, { color: BODY })); // A pillars
  p.push(box(0.36, 0.12, 0.05, -0.6, 0.78, L / 2, { color: LAMP, emis: 1 }), box(0.36, 0.12, 0.05, 0.6, 0.78, L / 2, { color: LAMP, emis: 1 }));
  p.push(box(0.34, 0.12, 0.05, -0.62, 0.82, -L / 2, { color: TAIL, emis: 0.7 }), box(0.34, 0.12, 0.05, 0.62, 0.82, -L / 2, { color: TAIL, emis: 0.7 }));
  p.push(box(0.36, 0.11, 0.03, 0, 0.6, -L / 2 - 0.01, { color: 0xf0f0f0 }));            // plate
  if (kind === 'taxi') p.push(box(0.56, 0.16, 0.26, 0, 1.68, cabinZ, { color: 0xfff2a8, emis: 0.9 }));
  if (kind === 'police') { p.push(box(1.2, 0.12, 0.3, -0.0, 1.66, cabinZ, { color: DARK })); p.push(box(0.5, 0.1, 0.26, -0.33, 1.73, cabinZ, { color: 0xff1e2c, emis: 1 }), box(0.5, 0.1, 0.26, 0.33, 1.73, cabinZ, { color: 0x1e50ff, emis: 1 })); p.push(box(W + 0.01, 0.12, L - 0.6, 0, 0.72, 0, { color: 0x1d4fa8 })); }
  return merge(p);
}

export function busGeometry(): THREE.BufferGeometry {
  // Taipei low-floor city bus: big windshield under an LED destination board, a run of side windows split by pillars,
  // a white livery band, doors on the kerb side (-x is the right-hand side), AC pod on the roof
  const p: THREE.BufferGeometry[] = [];
  for (const [x, z] of [[-1.05, 3.4], [1.05, 3.4], [-1.05, -3.3], [1.05, -3.3]]) p.push(cyl(0.5, 0.3, x, 0.5, z, 'x', { color: TIRE }));
  p.push(box(2.5, 2.8, 11.5, 0, 1.75, 0, { color: BODY }), box(1.7, 0.28, 2.6, 0, 3.29, -1.5, { color: 0xe8e8e4 }));
  p.push(box(2.52, 0.22, 11.3, 0, 1.25, 0, { color: 0xf2f2ee }), box(2.53, 1.15, 9.6, 0, 2.3, -0.6, { color: GLASS }));
  for (let z = -5.0; z <= 4.0; z += 1.55) p.push(box(2.545, 1.15, 0.12, 0, 2.3, z, { color: BODY }));
  p.push(box(2.3, 1.55, 0.05, 0, 2.05, 5.76, { color: GLASS }), box(2.2, 0.36, 0.05, 0, 2.95, 5.77, { color: 0x111111 }), box(2.5, 0.3, 0.08, 0, 0.5, 5.77, { color: 0x2a2a2a }));
  p.push(box(0.04, 2.1, 1.0, -1.27, 1.45, 4.5, { color: GLASS }), box(0.04, 2.1, 1.0, -1.27, 1.45, -0.6, { color: GLASS }));
  p.push(box(0.4, 0.15, 0.05, -0.9, 0.85, 5.79, { color: LAMP, emis: 1 }), box(0.4, 0.15, 0.05, 0.9, 0.85, 5.79, { color: LAMP, emis: 1 }));
  return merge(p);
}

export function garbageTruckGeometry(): THREE.BufferGeometry {
  // the yellow compactor everyone runs out to meet: white cab with an amber beacon, yellow body with the green stripe,
  // the rear hopper with its black mouth, a step and grab bars for the crew
  const p: THREE.BufferGeometry[] = [];
  for (const [x, z] of [[-0.95, 2.4], [0.95, 2.4], [-0.95, -1.6], [0.95, -1.6]]) p.push(cyl(0.48, 0.3, x, 0.48, z, 'x', { color: TIRE }));
  p.push(box(2.2, 1.8, 1.8, 0, 1.5, 2.9, { color: 0xf0f0ea }), box(2.0, 0.75, 0.05, 0, 1.95, 3.81, { color: GLASS }), box(2.21, 0.6, 1.2, 0, 1.95, 3.0, { color: GLASS }));
  p.push(box(0.32, 0.2, 0.32, 0, 2.5, 2.7, { color: 0xffa020, emis: 1 }));
  p.push(box(2.3, 2.3, 4.2, 0, 1.8, -0.2, { color: 0xf6c84a }), box(2.32, 0.3, 4.22, 0, 1.3, -0.2, { color: 0x1f7a3a }), box(2.1, 0.25, 3.8, 0, 3.05, -0.3, { color: 0xe8b83a }));
  p.push(box(2.3, 1.6, 1.4, 0, 1.25, -3.0, { color: 0xe0b030 }), box(2.3, 0.2, 1.5, 0, 2.15, -2.9, { color: 0xe0b030, rotX: -0.35 }));
  p.push(box(1.9, 0.7, 0.05, 0, 1.3, -3.72, { color: 0x111111 }), box(2.2, 0.08, 0.45, 0, 0.55, -3.95, { color: METAL }));
  p.push(cyl(0.025, 1.2, -0.95, 1.2, -3.8, 'y', { color: METAL }, 5), cyl(0.025, 1.2, 0.95, 1.2, -3.8, 'y', { color: METAL }, 5));
  p.push(box(0.5, 0.15, 0.05, -0.8, 1.0, 3.81, { color: LAMP, emis: 1 }), box(0.5, 0.15, 0.05, 0.8, 1.0, 3.81, { color: LAMP, emis: 1 }));
  return merge(p);
}

/** Pedestrian (~1.65 m), feet at y=0, +z forward. limb ids drive the walk cycle shader. Capsules for soft silhouettes. */
function capsule(r: number, len: number, x: number, y: number, z: number, o: PartOpts, sx = 1, sz = 1): THREE.BufferGeometry {
  const g = new THREE.CapsuleGeometry(r, len, 2, 7);
  g.scale(sx, 1, sz); g.translate(x, y, z);
  return finish(g, o);
}
function sphere(r: number, x: number, y: number, z: number, o: PartOpts, sy = 1, phiLen = Math.PI): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(r, 9, 7, 0, Math.PI * 2, 0, phiLen);
  g.scale(1, sy, 1); g.translate(x, y, z);
  return finish(g, o);
}
/** Partial sphere shell: horizontal sweep phi (around y; phi in (π, 2π) is the back, -z) × vertical theta from the top. */
function shell(r: number, x: number, y: number, z: number, o: PartOpts, sy: number, phiStart: number, phiLen: number, thetaStart: number, thetaLen: number): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(r, 9, 4, phiStart, phiLen, thetaStart, thetaLen);
  g.scale(1, sy, 1); g.translate(x, y, z);
  return finish(g, o);
}
function taperedTorso(): THREE.BufferGeometry {
  // shoulders wider than waist; flat bottom meets the hips flush (no intersecting hem)
  const g = new THREE.CylinderGeometry(0.2, 0.155, 0.56, 8, 2);
  g.scale(1, 1, 0.58); g.translate(0, 1.18, 0);
  return finish(g, { color: 0xffffff, limb: 0 });
}
/** Person, +z forward, feet at y=0. Vertex colours: 0xffffff = shirt, 0x0f0f0f = pants (tinted per instance).
 *  limb: 0 body, 1/2 legs, 3/4 arms (4 = right arm), 5 backpack, 6 shoulder bag, 7 phone (hand, filming/scrolling),
 *  8 garbage bag, 9 hair, 10 阿凱's helmet + delivery box, 11 小芸's headscarf + apron (player only). */
export function personGeometry(): THREE.BufferGeometry {
  const SKIN = 0xd9ae8c, HAIR = 0x1b1512, SHOE = 0xe8e6e0;
  const hips = new THREE.CylinderGeometry(0.155, 0.15, 0.16, 8, 1); hips.scale(1, 1, 0.62); hips.translate(0, 0.82, 0);
  return merge([
    taperedTorso(),                                                                   // torso (instance shirt colour)
    finish(hips, { color: 0x0f0f0f, limb: 0 }),                                       // hips (pants colour)
    cyl(0.05, 0.1, 0, 1.49, 0, 'y', { color: SKIN, limb: 0 }, 6),                    // neck
    sphere(0.108, 0, 1.62, 0.01, { color: SKIN, limb: 0 }, 1.12),                   // head
    sphere(0.116, 0, 1.636, -0.008, { color: HAIR, limb: 9 }, 1.05, Math.PI * 0.55), // hair cap (tinted per instance: grey for elders)
    shell(0.117, 0, 1.636, -0.012, { color: HAIR, limb: 9 }, 1.05, Math.PI * 1.08, Math.PI * 0.84, Math.PI * 0.5, Math.PI * 0.3), // back of the head down to the nape
    capsule(0.062, 0.66, -0.092, 0.45, 0, { color: 0x0f0f0f, limb: 1 }),             // legs (pants colour)
    capsule(0.062, 0.66, 0.092, 0.45, 0, { color: 0x0f0f0f, limb: 2 }),
    box(0.1, 0.075, 0.24, -0.092, 0.038, 0.035, { color: SHOE, limb: 1 }), box(0.1, 0.075, 0.24, 0.092, 0.038, 0.035, { color: SHOE, limb: 2 }),
    capsule(0.045, 0.46, -0.245, 1.13, 0, { color: 0xffffff, limb: 3 }, 1, 1),        // sleeves/arms (shirt colour)
    capsule(0.045, 0.46, 0.245, 1.13, 0, { color: 0xffffff, limb: 4 }, 1, 1),
    sphere(0.045, -0.245, 0.84, 0, { color: SKIN, limb: 3 }), sphere(0.045, 0.245, 0.84, 0, { color: SKIN, limb: 4 }), // hands
    rbox(0.3, 0.38, 0.16, 0, 1.17, -0.2, { color: 0x2b3f5f, limb: 5 }, 0.05),          // backpack
    box(0.06, 0.05, 0.36, 0.12, 1.32, -0.05, { color: 0x2b3f5f, limb: 5, rotX: 0.25 }),
    rbox(0.08, 0.26, 0.3, 0.27, 0.92, 0.02, { color: 0x6a4a32, limb: 6 }, 0.03),        // shoulder bag + strap
    box(0.03, 0.62, 0.03, 0.05, 1.2, 0.08, { color: 0x3a2a1e, limb: 6, rotZ: -0.75 }),
    box(0.075, 0.14, 0.012, 0.245, 0.86, 0.05, { color: 0x111418, limb: 7 }),          // phone in the right hand
    rbox(0.25, 0.32, 0.23, -0.292, 0.6, 0.03, { color: 0xf2c4d2, limb: 8 }, 0.09),       // garbage bag (專用垃圾袋) in the left hand
    box(0.07, 0.07, 0.05, -0.265, 0.79, 0.02, { color: 0xe8a8bc, limb: 8, rotZ: 0.6 }),   // its knotted handles
    // 阿凱's kit (limb 10): yellow half-helmet and the big square 飽嗝 BURP delivery box — the rider silhouette of Taipei
    shell(0.134, 0, 1.652, -0.004, { color: 0xf2c230, limb: 10 }, 0.92, 0, Math.PI * 2, 0, Math.PI * 0.5),
    box(0.2, 0.025, 0.07, 0, 1.655, 0.125, { color: 0xd9a821, limb: 10 }),               // visor
    rbox(0.46, 0.46, 0.34, 0, 1.2, -0.29, { color: 0x1fb5a8, limb: 10 }, 0.03),          // delivery box
    box(0.47, 0.07, 0.35, 0, 1.36, -0.29, { color: 0xeae6dc, limb: 10 }),                // its lid band
    box(0.05, 0.42, 0.05, -0.15, 1.16, -0.11, { color: 0x2b2b30, limb: 10 }), box(0.05, 0.42, 0.05, 0.15, 1.16, -0.11, { color: 0x2b2b30, limb: 10 }), // straps
    // 小芸's kit (limb 11): red headscarf and a navy stall apron
    shell(0.122, 0, 1.64, -0.006, { color: 0xc8323c, limb: 11 }, 1.05, 0, Math.PI * 2, 0, Math.PI * 0.44),
    box(0.08, 0.08, 0.06, 0, 1.6, -0.13, { color: 0xa82832, limb: 11, rotX: 0.5 }),        // knot
    box(0.3, 0.58, 0.02, 0, 1.03, 0.115, { color: 0x1f2f4f, limb: 11 }),                  // apron
    box(0.04, 0.24, 0.02, -0.11, 1.42, 0.1, { color: 0x1f2f4f, limb: 11 }), box(0.04, 0.24, 0.02, 0.11, 1.42, 0.1, { color: 0x1f2f4f, limb: 11 }),
  ]);
}

export function umbrellaGeometry(): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(0.55, 0.25, 8, 1, true); g.translate(0, 2.05, 0.05);
  return merge([finish(g, { color: 0xffffff }), cyl(0.012, 0.7, 0.12, 1.65, 0.05, 'y', { color: DARK })]);
}

export function treeGeometry(): THREE.BufferGeometry {
  const crown = new THREE.IcosahedronGeometry(1.8, 1); crown.scale(1, 1.15, 1); crown.translate(0, 4.6, 0);
  const crown2 = new THREE.IcosahedronGeometry(1.3, 0); crown2.translate(0.7, 5.6, 0.3);
  return merge([cyl(0.14, 3.4, 0, 1.7, 0, 'y', { color: 0x4a3b2c }, 6), finish(crown, { color: 0x2f5a2c }), finish(crown2, { color: 0x3b6b33 })]);
}

export function lampGeometry(): THREE.BufferGeometry {
  return merge([cyl(0.07, 7.5, 0, 3.75, 0, 'y', { color: 0x5a5e60 }, 6), box(0.1, 0.1, 1.6, 0, 7.4, 0.75, { color: 0x5a5e60 }), box(0.34, 0.12, 0.6, 0, 7.32, 1.5, { color: 0xfff1cf, emis: 1 })]);
}

export function signalPoleGeometry(): THREE.BufferGeometry {
  return merge([cyl(0.1, 5.6, 0, 2.8, 0, 'y', { color: 0x6e7275 }, 6), box(0.12, 0.12, 4.0, 0, 5.4, 2.0, { color: 0x6e7275 }),
    box(0.36, 1.0, 0.3, 0, 5.0, 3.6, { color: 0x1e1e1e }), box(0.26, 0.26, 0.04, 0, 5.32, 3.76, { color: 0x30ff60, emis: 1 }),
    box(0.3, 0.6, 0.26, -0.35, 2.6, 0, { color: 0x1e1e1e }), box(0.2, 0.2, 0.04, -0.35, 2.75, 0.14, { color: 0x30ff60, emis: 0.8 })]);
}

/** Night-market stall in four trades (art M1: stalls must read as food without the sign): 0 雞排／炸物, 1 滷味,
 *  2 手搖飲, 3 烤香腸. Canopy and skirt colours are part of the variant (instances are not tinted), a bulb string along
 *  the front, the food on the counter and the vendor behind it. +z faces the customers. */
export function stallGeometry(variant = 0): THREE.BufferGeometry {
  const canopy = [0xd8382c, 0xf2c230, 0x2f6fb8, 0x2f8a5a][variant % 4];
  const apron = [0xe8e2d4, 0x2f6fb8, 0xd8382c, 0xf08a2c][variant % 4];
  const parts: THREE.BufferGeometry[] = [
    box(2.2, 0.9, 1.1, 0, 0.45, 0, { color: 0xb8b8b2 }), box(2.22, 0.62, 0.03, 0, 0.5, 0.56, { color: canopy }),
    box(2.3, 0.05, 1.3, 0, 2.3, 0.1, { color: canopy }), box(2.3, 0.06, 0.05, 0, 2.26, 0.76, { color: 0xffffff }),
    cyl(0.03, 2.3, -1.05, 1.15, 0.6, 'y', { color: METAL }, 5), cyl(0.03, 2.3, 1.05, 1.15, 0.6, 'y', { color: METAL }, 5),
    box(2.0, 0.42, 0.04, 0, 2.02, 0.72, { color: 0xfff3d6, emis: 0.3 }),
    // vendor: trousers, apron over the shirt, face, cap
    box(0.34, 0.9, 0.22, 0, 0.45, -0.78, { color: 0x2a2a30 }), box(0.44, 0.62, 0.26, 0, 1.22, -0.78, { color: apron }),
    box(0.24, 0.26, 0.22, 0, 1.68, -0.78, { color: 0xd8a888 }), box(0.26, 0.08, 0.26, 0, 1.84, -0.78, { color: 0x1a1a1a }),
  ];
  for (let i = 0; i < 6; i++) parts.push(box(0.09, 0.11, 0.09, -0.95 + i * 0.38, 2.18, 0.78, { color: 0xffd38a, emis: 1 }));
  if (variant % 4 === 0) {          // fried chicken cutlets in a tray + the fryer
    parts.push(box(1.0, 0.04, 0.5, -0.45, 0.92, 0.18, { color: 0xd0d0cc }), box(0.6, 0.32, 0.46, 0.62, 1.06, -0.12, { color: 0x8f9396 }), box(0.5, 0.02, 0.36, 0.62, 1.23, -0.12, { color: 0xc89030, emis: 0.15 }));
    for (let i = 0; i < 6; i++) parts.push(box(0.26, 0.05, 0.16, -0.78 + (i % 3) * 0.32, 0.96, 0.06 + Math.floor(i / 3) * 0.22, { color: 0xd8952a }));
  } else if (variant % 4 === 1) {   // 滷味: baskets of braised tofu, eggs, greens + the pot
    const cols = [0x5a2e14, 0x7a4a20, 0x3f6a2a, 0x9a6a2a, 0x4a2410, 0xc0a060];
    for (let i = 0; i < 8; i++) parts.push(box(0.22, 0.07, 0.2, -0.85 + (i % 4) * 0.26, 0.95, 0.05 + Math.floor(i / 4) * 0.26, { color: cols[i % 6] }));
    parts.push(cyl(0.26, 0.36, 0.66, 1.08, -0.15, 'y', { color: 0x2a2a2a }, 10), cyl(0.24, 0.02, 0.66, 1.26, -0.15, 'y', { color: 0x6a3a18 }, 10));
  } else if (variant % 4 === 2) {   // 手搖飲: rows of cups with dark tapioca at the bottom, a shaker on the side
    for (let i = 0; i < 12; i++) {
      const x = -0.9 + (i % 6) * 0.2, z = 0.12 + Math.floor(i / 6) * 0.2;
      parts.push(cyl(0.055, 0.17, x, 0.99, z, 'y', { color: i % 3 === 0 ? 0xe8e4dc : 0xcda070 }, 6), cyl(0.056, 0.04, x, 0.92, z, 'y', { color: 0x2a1a12 }, 6));
    }
    parts.push(box(0.3, 0.42, 0.3, 0.75, 1.11, -0.1, { color: 0xd8dadb }));
  } else {                          // 烤香腸: a glowing grill with a row of sausages
    parts.push(box(1.3, 0.1, 0.55, -0.15, 0.96, 0.02, { color: 0x2a2a2a }), box(1.2, 0.02, 0.45, -0.15, 1.02, 0.02, { color: 0xff6a20, emis: 0.55 }));
    for (let i = 0; i < 7; i++) parts.push(box(0.06, 0.06, 0.4, -0.65 + i * 0.16, 1.06, 0.02, { color: 0x8a2a1a }));
  }
  return merge(parts);
}

export function waterTankGeometry(): THREE.BufferGeometry {
  return merge([cyl(0.6, 1.3, 0, 1.25, 0, 'y', { color: 0xd9d6cc }, 10), box(1.3, 0.5, 1.3, 0, 0.25, 0, { color: 0x6b6e70 })]);
}

export function incenseBurnerGeometry(): THREE.BufferGeometry {
  return merge([cyl(0.9, 0.9, 0, 0.75, 0, 'y', { color: 0x6a5a3a }, 10), cyl(0.7, 0.4, 0, 0.2, 0, 'y', { color: 0x4a3e2a }, 10), box(1.2, 0.5, 1.2, 0, 1.55, 0, { color: 0x7a6440 }), box(0.9, 0.3, 0.9, 0, 1.95, 0, { color: 0x8a1d12 })]);
}

/** Station entrance canopy; the sign shows the line colour(s) of the station (Ximen: 板南線 blue + 松山新店線 green). */
export function mrtEntranceGeometry(lineColor: number, line2?: number): THREE.BufferGeometry {
  const sign = line2 === undefined
    ? [box(1.6, 0.42, 0.12, 0, 3.2, 2.05, { color: lineColor, emis: 0.9 })]
    : [box(0.8, 0.42, 0.12, -0.42, 3.2, 2.05, { color: lineColor, emis: 0.9 }), box(0.8, 0.42, 0.12, 0.42, 3.2, 2.05, { color: line2, emis: 0.9 })];
  return merge([box(3.2, 0.12, 4.2, 0, 2.9, 0, { color: 0xd8dadb }), cyl(0.06, 2.9, -1.4, 1.45, 1.9, 'y', { color: METAL }, 5), cyl(0.06, 2.9, 1.4, 1.45, 1.9, 'y', { color: METAL }, 5),
    ...sign, box(3.0, 0.8, 0.08, 0, 0.6, -2.0, { color: 0x9aa0a4 })]);
}

export function utilityBoxGeometry(): THREE.BufferGeometry { return merge([box(0.9, 1.2, 0.5, 0, 0.6, 0, { color: 0x3c6e4a })]); }
export function hydrantGeometry(): THREE.BufferGeometry { return merge([cyl(0.12, 0.7, 0, 0.35, 0, 'y', { color: 0xc0261e }, 8), box(0.4, 0.1, 0.12, 0, 0.5, 0, { color: 0xc0261e })]); }
export function binGeometry(): THREE.BufferGeometry { return merge([box(0.5, 0.9, 0.5, 0, 0.45, 0, { color: 0x2e6b9e }), box(0.52, 0.06, 0.52, 0, 0.92, 0, { color: 0xf2f2f2 })]); }
export function bollardGeometry(): THREE.BufferGeometry { return merge([cyl(0.1, 0.8, 0, 0.4, 0, 'y', { color: 0xd7a020 }, 6)]); }
export function busStopGeometry(): THREE.BufferGeometry {
  return merge([box(3.0, 0.08, 1.5, 0, 2.5, 0, { color: 0x3a3f44 }), cyl(0.05, 2.5, -1.4, 1.25, -0.6, 'y', { color: METAL }, 5), cyl(0.05, 2.5, 1.4, 1.25, -0.6, 'y', { color: METAL }, 5),
    box(0.8, 1.9, 0.08, 1.2, 1.3, -0.7, { color: 0xf5f5f2, emis: 0.7 }), box(2.6, 0.45, 0.3, 0, 0.45, -0.5, { color: 0x7d8288 })]);
}
export function youbikeGeometry(): THREE.BufferGeometry {
  const p: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) { const x = (i - 2.5) * 0.7; p.push(cyl(0.3, 0.05, x, 0.3, 0.5, 'x', { color: DARK }), cyl(0.3, 0.05, x, 0.3, -0.5, 'x', { color: DARK }), box(0.06, 0.06, 1.0, x, 0.6, 0, { color: 0xf0b400 }), box(0.04, 0.04, 0.4, x, 1.0, 0.45, { color: DARK })); }
  return merge(p);
}
export function streetSignGeometry(): THREE.BufferGeometry { return merge([cyl(0.05, 3.2, 0, 1.6, 0, 'y', { color: 0x6e7275 }, 5)]); }
export function cctvGeometry(): THREE.BufferGeometry { return merge([cyl(0.06, 6, 0, 3, 0, 'y', { color: 0x6e7275 }, 5), box(0.18, 0.18, 0.4, 0, 6.0, 0.25, { color: 0xe8e8e8 }), box(0.06, 0.06, 0.02, 0, 6.0, 0.46, { color: 0xff2020, emis: 1 })]); }
export function lanternGeometry(): THREE.BufferGeometry {
  const p: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) { const g = new THREE.SphereGeometry(0.24, 8, 6); g.scale(1, 1.25, 1); g.translate((i - 3.5) * 1.1, -0.1 * Math.sin((i / 7) * Math.PI), 0); p.push(finish(g, { color: 0xe02418, emis: 1 })); }
  return merge(p);
}

export function stoolGeometry(): THREE.BufferGeometry {
  // the iconic plastic stool (塑膠椅): seat + four splayed legs, 45 cm
  const seat = new THREE.CylinderGeometry(0.15, 0.15, 0.04, 10); seat.translate(0, 0.45, 0);
  const p: THREE.BufferGeometry[] = [finish(seat, { color: 0xffffff })];
  for (const [x, z] of [[0.1, 0.1], [-0.1, 0.1], [0.1, -0.1], [-0.1, -0.1]]) p.push(box(0.035, 0.45, 0.035, x * 1.15, 0.22, z * 1.15, { color: 0xffffff }));
  return merge(p);
}
export function aframeGeometry(): THREE.BufferGeometry {
  return merge([box(0.46, 0.72, 0.03, 0, 0.38, 0.11, { color: 0xffffff, rotX: -0.22 }), box(0.46, 0.72, 0.03, 0, 0.38, -0.11, { color: 0x3a3a3c, rotX: 0.22 }),
    box(0.38, 0.12, 0.035, 0, 0.6, 0.1, { color: 0xc8161d, rotX: -0.22 }), box(0.34, 0.05, 0.035, 0, 0.42, 0.13, { color: 0x222222, rotX: -0.22 }), box(0.3, 0.05, 0.035, 0, 0.32, 0.15, { color: 0x222222, rotX: -0.22 })]);
}
export function shoeRackGeometry(): THREE.BufferGeometry {
  const p: THREE.BufferGeometry[] = [box(1.0, 1.0, 0.3, 0, 0.5, -0.04, { color: 0x4a4c4e })];
  const cols = [0xf2f2f2, 0x1d1d1f, 0xc42a24, 0x2a5aa8, 0xe2c440];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) p.push(box(0.24, 0.1, 0.28, -0.42 + c * 0.28, 0.18 + r * 0.26, 0.05, { color: cols[(r * 3 + c) % cols.length] }));
  return merge(p);
}
export function plantPotsGeometry(): THREE.BufferGeometry {
  const p: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    p.push(cyl(0.16, 0.3, (i - 1) * 0.38, 0.15, 0, 'y', { color: 0x8a4a2a }, 8));
    const lf = new THREE.IcosahedronGeometry(0.26, 0); lf.translate((i - 1) * 0.38, 0.48, 0); p.push(finish(lf, { color: 0x3f7a3a }));
  }
  return merge(p);
}
