// InputFrame: the only way input reaches the sim (devices, scripts and bots all produce these).
export interface InputFrame {
  moveX: number; moveY: number;        // on foot, -1..1 (moveY + = forward)
  throttle: number; brake: number;     // 0..1
  steer: number;                       // -1..1 (+ = right)
  handbrake: boolean; horn: boolean; sprint: boolean; jump: boolean;
  interact: boolean;                   // level; sim detects rising edge
  action: boolean;                     // shove / context action (level)
  switchChar: boolean;                 // level; rising edge
  lookYaw: number;                     // camera yaw (heading convention) for on-foot movement
  lookPitch: number;
}

export function neutralInput(): InputFrame {
  return { moveX: 0, moveY: 0, throttle: 0, brake: 0, steer: 0, handbrake: false, horn: false, sprint: false, jump: false, interact: false, action: false, switchChar: false, lookYaw: 0, lookPitch: 0 };
}

export function mergeInput(base: InputFrame, over: Partial<InputFrame> | null): InputFrame {
  if (!over) return base;
  const out = { ...base };
  for (const k of Object.keys(over) as (keyof InputFrame)[]) {
    const v = over[k];
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  }
  return out;
}
