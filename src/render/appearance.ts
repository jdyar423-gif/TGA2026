// Pedestrian appearance (pure, no three.js): clothing colours, accessories, body proportions and pose from the sim
// ped (type + look seed + state). Shared by the crowd renderer and tests (M1-PED-015).
import type { Ped } from '../sim/peds/PedSystem';

export const TEEN = [0xff5c8a, 0xf7d417, 0xffffff, 0x1d1d1f, 0xe2402c, 0x3ab0ff, 0x9a5cff, 0x2fbf71, 0xf2f2ee, 0xff9a3c];
export const PANTS = [0x2b2d33, 0x1f2a44, 0x3a3a3a, 0x5a4a3a, 0x24304a, 0x6a6a70, 0x1a1a1c, 0x2f3f5f];
export const SHIRTS = [0xf2f2ee, 0x2b2d33, 0x3a5f8f, 0xc23b3b, 0x6a8f5a, 0xe2b84a, 0x8a6aa8, 0xd87a4a, 0x4a4a4a, 0xa8c8e0, 0xf0a0b0, 0x2f6f6a, 0x9a8a72, 0x1f3f6f, 0xe8d8c0, 0x5a2a3a];
/** Elders: muted cardigans and polo shirts; residents out with the trash: house clothes. */
export const ELDER = [0x8a7a6a, 0x6a6e78, 0xb8a890, 0x4a5a6a, 0x9a6a5a, 0xd8d0c0, 0x5a6a5a, 0x7a5a6a];
export const HOME = [0xe8e2d4, 0x9ab0c8, 0xd8a8a8, 0x6a8a9a, 0xc8c0a0, 0x7a7a7a, 0xb0c8a0, 0xf0d8b8];
export const UMB = [0x1f3f8f, 0xc23b3b, 0x2b2b2b, 0xe2b84a, 0x3a8f6a, 0xf2f2ee, 0x8a4aa8, 0xf08a1c];

/** Accessory ids (match the person geometry's accessory parts): 0 none, 1 backpack, 2 shoulder bag, 3 garbage bag in hand. */
export type Accessory = 0 | 1 | 2 | 3;
export interface PedLook { shirt: number; pants: number; acc: Accessory; phone: 0 | 1; width: number; height: number; scale: number; grey: number }

/** `out` lets the renderer reuse one object per frame instead of allocating per pedestrian. */
export function pedLook(p: Pick<Ped, 'type' | 'look' | 'carrying'>, out?: PedLook): PedLook {
  const { type, look } = p;
  const elder = type === 'elder';
  const scale = elder ? 0.93 : type === 'student' ? 0.97 + (look % 5) * 0.01 : 0.98 + (look % 9) * 0.012;
  const height = 0.92 + ((look >> 11) % 17) * 0.01 - (elder ? 0.05 : 0);          // ±8 %
  const width = 0.9 + ((look >> 13) % 11) * 0.02 + (elder ? 0.04 : 0);            // ±10 %
  // silhouettes: students carry backpacks, adults/office workers/tourists shoulder bags; many look at phones
  let acc: Accessory = type === 'student' ? ((look >> 4) % 4 !== 0 ? 1 : 0)
    : type === 'adult' || type === 'office' || type === 'tourist' ? ((look >> 4) % 3 === 0 ? 2 : (look >> 4) % 5 === 1 ? 1 : 0) : 0;
  let phone: 0 | 1 = type !== 'elder' && (look >> 9) % 4 === 0 ? 1 : 0;
  if (p.carrying === 1) { acc = 3; phone = 0; }                                    // hands full: the bag for the truck
  let shirt = type === 'student' || type === 'tourist' ? TEEN[(look >> 3) % TEEN.length]
    : elder ? ELDER[(look >> 3) % ELDER.length] : type === 'resident' ? HOME[(look >> 3) % HOME.length] : SHIRTS[(look >> 3) % SHIRTS.length];
  if (type === 'office') shirt = (look & 1) ? 0xf2f2ee : 0x2b2d33;
  let pants = PANTS[(look >> 7) % PANTS.length];
  if (type === 'office' && (look & 2)) pants = 0x1a1a1c;
  // grey hair for most elders, the odd salt-and-pepper adult
  const grey = elder ? 0.55 + ((look >> 15) % 4) * 0.15 : type === 'resident' && (look >> 15) % 5 === 0 ? 0.35 : 0;
  if (!out) return { shirt, pants, acc, phone, width, height, scale, grey };
  out.shirt = shirt; out.pants = pants; out.acc = acc; out.phone = phone; out.width = width; out.height = height; out.scale = scale; out.grey = grey;
  return out;
}

/** Shader pose ids: 0 walk, 1 stand, 2 film, 3 fall, 4 dance, 5 exercise (晨運), 6 worship (拜拜). */
export function pedPose(p: Pick<Ped, 'state' | 'speed'>): { pose: number; swing: number } {
  const s = p.state;
  const pose = s === 'fall' ? 3 : s === 'film' ? 2 : s === 'perform' ? 4 : s === 'exercise' ? 5 : s === 'worship' ? 6 : s === 'walk' || s === 'flee' ? 0 : 1;
  const swing = pose === 0 ? Math.min(0.75, p.speed * 0.42) : pose === 1 ? 0.02 : pose === 4 ? 1 : 0;
  return { pose, swing };
}
