// Devices -> InputFrame. Keyboard steering is ramped (digital keys feel analog), gamepad sticks have dead zones.
// Bindings are rebindable and persisted (settings). Scripted input (debug API / bots) overrides devices.
import type { InputFrame } from '../sim/input';
import { neutralInput, mergeInput } from '../sim/input';
import { clamp, moveTowards } from '../core/math';

export type Action = 'forward' | 'back' | 'left' | 'right' | 'handbrake' | 'sprint' | 'interact' | 'horn' | 'switchChar' | 'action' | 'jump' | 'phone' | 'pause' | 'camera' | 'radio' | 'map';

export const DEFAULT_BINDINGS: Record<Action, string[]> = {
  forward: ['KeyW', 'ArrowUp'], back: ['KeyS', 'ArrowDown'], left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'],
  handbrake: ['Space'], sprint: ['ShiftLeft', 'ShiftRight'], interact: ['KeyF', 'Enter'], horn: ['KeyH'], switchChar: ['KeyQ'],
  action: ['KeyE'], jump: ['Space'], phone: ['Tab', 'KeyP'], pause: ['Escape'], camera: ['KeyC'], radio: ['KeyR'], map: ['KeyM'],
};

/** Pure gamepad mapping (unit-tested): standard layout axes/buttons -> partial InputFrame. */
export function mapGamepad(axes: readonly number[], buttons: readonly { value: number; pressed: boolean }[], dead = 0.14): Partial<InputFrame> & { lookX: number; lookY: number } {
  const dz = (v: number) => (Math.abs(v) < dead ? 0 : Math.sign(v) * ((Math.abs(v) - dead) / (1 - dead)));
  const lx = dz(axes[0] ?? 0), ly = dz(axes[1] ?? 0), rx = dz(axes[2] ?? 0), ry = dz(axes[3] ?? 0);
  const b = (i: number) => buttons[i]?.value ?? 0;
  return {
    moveX: lx, moveY: -ly, steer: lx, throttle: b(7), brake: b(6), handbrake: b(5) > 0.5 || b(2) > 0.5,
    interact: b(3) > 0.5, jump: b(0) > 0.5, sprint: b(0) > 0.5 || b(10) > 0.5, horn: b(11) > 0.5, switchChar: b(4) > 0.5, action: b(1) > 0.5,
    lookX: rx, lookY: ry,
  };
}

export class InputManager {
  private down = new Set<string>();
  private pressedEdge = new Set<Action>();
  bindings: Record<Action, string[]> = structuredClone(DEFAULT_BINDINGS);
  private steerK = 0; private throttleK = 0; private brakeK = 0;
  scripted: Partial<InputFrame> | null = null;
  private holdTicks = 0;
  look = { dx: 0, dy: 0 };
  invertY = false;
  sensitivity = 1;
  enabled = true;
  onAction: ((a: Action) => void) | null = null;

  constructor(private el: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (e.code === 'Tab') e.preventDefault();
      if (!this.down.has(e.code)) for (const a of this.actionsFor(e.code)) { this.pressedEdge.add(a); this.onAction?.(a); }
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
    el.addEventListener('click', () => { if (this.enabled && document.pointerLockElement !== el) el.requestPointerLock?.(); });
    window.addEventListener('mousemove', (e) => { if (document.pointerLockElement === el) { this.look.dx += e.movementX; this.look.dy += e.movementY; } });
  }

  actionsFor(code: string): Action[] { return (Object.keys(this.bindings) as Action[]).filter((a) => this.bindings[a].includes(code)); }
  held(a: Action): boolean { return this.bindings[a].some((k) => this.down.has(k)); }
  consume(a: Action): boolean { const had = this.pressedEdge.has(a); this.pressedEdge.delete(a); return had; }

  rebind(action: Action, code: string, slot = 0): { swappedWith: Action | null } {
    let swapped: Action | null = null;
    for (const a of Object.keys(this.bindings) as Action[]) {
      if (a === action) continue;
      const i = this.bindings[a].indexOf(code);
      if (i >= 0 && !(a === 'jump' && action === 'handbrake') && !(a === 'handbrake' && action === 'jump')) { this.bindings[a][i] = this.bindings[action][slot] ?? ''; swapped = a; }
    }
    this.bindings[action][slot] = code;
    return { swappedWith: swapped };
  }

  setScripted(f: Partial<InputFrame> | null, ticks = 0): void { this.scripted = f; this.holdTicks = ticks; }

  /** Build the frame for one sim tick (dt = 1/60). */
  sample(dt: number, lookYaw: number): InputFrame {
    const f = neutralInput();
    if (this.enabled) {
      const l = this.held('left') ? 1 : 0, r = this.held('right') ? 1 : 0;
      const steerT = r - l;
      const rate = steerT === 0 ? 7 : Math.sign(steerT) !== Math.sign(this.steerK) && this.steerK !== 0 ? 9 : 4.2;
      this.steerK = moveTowards(this.steerK, steerT, rate * dt);
      this.throttleK = moveTowards(this.throttleK, this.held('forward') ? 1 : 0, 9 * dt);
      this.brakeK = moveTowards(this.brakeK, this.held('back') ? 1 : 0, 10 * dt);
      f.steer = this.steerK; f.throttle = this.throttleK; f.brake = this.brakeK;
      f.moveX = r - l; f.moveY = (this.held('forward') ? 1 : 0) - (this.held('back') ? 1 : 0);
      f.handbrake = this.held('handbrake'); f.jump = this.held('jump'); f.sprint = this.held('sprint');
      f.interact = this.held('interact'); f.horn = this.held('horn'); f.switchChar = this.held('switchChar'); f.action = this.held('action');
      const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
      for (const gp of pads) {
        if (!gp || gp.mapping !== 'standard') continue;
        const g = mapGamepad(gp.axes, gp.buttons);
        if (Math.abs(g.steer!) > Math.abs(f.steer)) f.steer = g.steer!;
        f.throttle = Math.max(f.throttle, g.throttle!); f.brake = Math.max(f.brake, g.brake!);
        if (Math.abs(g.moveX!) + Math.abs(g.moveY!) > Math.abs(f.moveX) + Math.abs(f.moveY)) { f.moveX = g.moveX!; f.moveY = g.moveY!; }
        f.handbrake ||= !!g.handbrake; f.interact ||= !!g.interact; f.jump ||= !!g.jump; f.sprint ||= !!g.sprint; f.horn ||= !!g.horn; f.switchChar ||= !!g.switchChar; f.action ||= !!g.action;
        this.look.dx += g.lookX * 14; this.look.dy += g.lookY * 10 * (this.invertY ? -1 : 1);
      }
    }
    f.lookYaw = lookYaw;
    f.steer = clamp(f.steer, -1, 1);
    const out = mergeInput(f, this.scripted);
    if (this.holdTicks > 0 && --this.holdTicks === 0) this.scripted = null;
    return out;
  }

  takeLook(): { dx: number; dy: number } { const l = { dx: this.look.dx * 0.0022 * this.sensitivity, dy: this.look.dy * 0.0022 * this.sensitivity * (this.invertY ? -1 : 1) }; this.look.dx = 0; this.look.dy = 0; return l; }
}
