// M1-SET-002: key rebinding through the UI actions swaps conflicting keys, and the binding map survives the settings
// round trip (sanitize + JSON) and re-applies to a fresh InputManager.
import { describe, it, expect, beforeAll } from 'vitest';
import { InputManager } from '../../src/input/Input';
import { createUIActions } from '../../src/ui/actions';
import { sanitizeSettings } from '../../src/ui/settings';
import { DEFAULT_SETTINGS } from '../../src/ui/types';
import type { Game } from '../../src/Game';

const noop = { addEventListener: () => {} };
beforeAll(() => { (globalThis as { window?: unknown }).window ??= noop; });

function fakeGame(): Game {
  const input = new InputManager(noop as unknown as HTMLElement);
  return { input, gfx: undefined, audio: null, opts: { quality: 'medium' }, settings: null, waypoint: null, paused: false } as unknown as Game;
}

describe('key rebinding', () => {
  it('swaps a conflicting key and reports which action lost it', () => {
    const g = fakeGame();
    const ui = createUIActions(g);
    expect(ui.rebind('horn', 'KeyF')).toEqual({ swappedWith: 'interact' });
    expect(g.input.bindings.horn[0]).toBe('KeyF');
    expect(g.input.bindings.interact).toContain('KeyH');
    expect(g.input.bindings.interact).not.toContain('KeyF');
    expect(ui.rebind('horn', 'KeyJ')).toEqual({ swappedWith: null });
    expect(ui.rebind('noSuchAction', 'KeyK')).toEqual({ swappedWith: null });
  });

  it('persists through settings and re-applies to a fresh game', () => {
    const g = fakeGame();
    const ui = createUIActions(g);
    ui.rebind('phone', 'KeyO');
    const stored = sanitizeSettings(JSON.parse(JSON.stringify({ ...DEFAULT_SETTINGS, bindings: ui.bindings!() })));
    const g2 = fakeGame();
    const ui2 = createUIActions(g2);
    ui2.applySettings(stored);
    expect(g2.input.bindings.phone[0]).toBe('KeyO');
    expect(g2.input.bindings).toEqual(g.input.bindings);
    expect(g2.input.invertY).toBe(false);
    ui2.resetBindings!();
    expect(g2.input.bindings.phone).toEqual(['Tab', 'KeyP']);
  });

  it('applies comfort/look settings and waypoints within the slice', () => {
    const g = fakeGame();
    (g as unknown as { world: unknown }).world = { manifest: { bounds: { minX: -700, minZ: -720, maxX: 700, maxZ: 720 } } };
    const ui = createUIActions(g);
    ui.applySettings({ ...DEFAULT_SETTINGS, invertY: true, sensitivity: 1.7 });
    expect(g.input.invertY).toBe(true);
    expect(g.input.sensitivity).toBe(1.7);
    expect(g.settings?.sensitivity).toBe(1.7);
    ui.setWaypoint(5000, -10);
    expect(g.waypoint).toEqual([700, -10]);
    ui.clearWaypoint();
    expect(g.waypoint).toBeNull();
    ui.pause(true);
    expect(g.paused).toBe(true);
  });
});

describe('keyboard + gamepad together (M1-VEH-019)', () => {
  it('a held key and a connected standard gamepad both drive the same frame', () => {
    // capture the window key listeners the InputManager installs
    const listeners: Record<string, ((e: { code: string; preventDefault(): void }) => void)[]> = {};
    const win = { addEventListener: (t: string, f: (e: { code: string; preventDefault(): void }) => void) => { (listeners[t] ??= []).push(f); } };
    const g = globalThis as { window?: unknown; navigator?: unknown };
    const prevWin = g.window, prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    g.window = win;
    const btn = (v: number) => ({ value: v, pressed: v > 0.5 });
    const buttons = Array.from({ length: 17 }, () => btn(0)); buttons[7] = btn(0.6); // right trigger: throttle 0.6
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { getGamepads: () => [{ mapping: 'standard', axes: [0.9, 0, 0, 0], buttons }] } });
    try {
      const input = new InputManager(noop as unknown as HTMLElement);
      const key = (t: string, code: string) => { for (const f of listeners[t] ?? []) f({ code, preventDefault() {} }); };
      key('keydown', 'KeyW'); key('keydown', 'KeyH'); // throttle on the keyboard, horn on the keyboard
      let f = input.sample(1 / 60, 0);
      for (let i = 0; i < 30; i++) f = input.sample(1 / 60, 0);
      expect(f.throttle).toBeCloseTo(1, 5);          // keyboard ramp reached full throttle (beats the pad's 0.6)
      expect(f.steer).toBeGreaterThan(0.8);          // steering from the pad's left stick at the same time
      expect(f.horn).toBe(true);                     // keyboard button still registers
      key('keyup', 'KeyW');
      for (let i = 0; i < 30; i++) f = input.sample(1 / 60, 0);
      expect(f.throttle).toBeCloseTo(0.6, 5);        // the pad's trigger takes over when the key is released
    } finally {
      g.window = prevWin;
      if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav); else delete g.navigator;
    }
  });
});
