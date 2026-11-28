// Shared routing for one-shot sounds: non-positional sounds go to a "near" bus, positional ones through a
// distance lowpass and an equal-power PannerNode to the cabin-filtered "far" bus, with an optional reverb send.

import { distanceToListener, type AudioEnv } from '../env';
import type { AudioEvent, VehicleSoundKind } from '../types';
import { distance3, distanceCutoff, finite } from '../util/math';
import { Shot } from '../util/shots';

export type BusKind = 'sfx' | 'voice' | 'amb' | 'ui' | 'music';

export interface Route {
  ref: number;        // PannerNode refDistance (bigger = carries further)
  rolloff?: number;
  send: number;       // reverb send level
  bus: BusKind;
  cull?: number;      // skip entirely beyond this distance (m)
}

export interface Pos {
  x: number;
  y: number;
  z: number;
}

export function eventPos(ev: AudioEvent, env: AudioEnv): Pos | null {
  if (typeof ev.x !== 'number' || typeof ev.z !== 'number' || !Number.isFinite(ev.x) || !Number.isFinite(ev.z)) return null;
  return { x: ev.x, y: finite(ev.y, env.listener.y), z: ev.z };
}

function nearBus(env: AudioEnv, bus: BusKind): AudioNode {
  const m = env.mix;
  switch (bus) {
    case 'ui': return m.ui;
    case 'voice': return m.voiceNear;
    case 'amb': return m.amb;
    case 'music': return m.stingers;
    default: return m.sfxNear;
  }
}

function farBus(env: AudioEnv, bus: BusKind): AudioNode {
  const m = env.mix;
  return bus === 'voice' ? m.voiceFar : bus === 'amb' ? m.amb : m.sfxFar;
}

function wetBus(env: AudioEnv, bus: BusKind): AudioNode | null {
  const m = env.mix;
  if (bus === 'ui' || bus === 'music') return null;
  return bus === 'voice' ? m.voiceWet : bus === 'amb' ? m.ambWet : m.sfxWet;
}

/** Creates a Shot routed for `pos` (null = non-positional) or returns null when culled / over the voice limit. */
export function begin(env: AudioEnv, type: string, maxOfType: number, pos: Pos | null, r: Route): { shot: Shot; input: AudioNode } | null {
  if (!env.shots.allow(type, maxOfType)) return null;
  const d = pos ? distanceToListener(env, pos.x, pos.y, pos.z) : 0;
  if (pos && d > (r.cull ?? 250)) return null;
  const shot = new Shot(env, type);
  const input = shot.gain(1);
  const wet = wetBus(env, r.bus);
  if (!pos) {
    input.connect(nearBus(env, r.bus));
    if (wet && r.send > 0) {
      const s = shot.gain(r.send);
      input.connect(s);
      s.connect(wet);
    }
    return { shot, input };
  }
  const lp = shot.filter('lowpass', distanceCutoff(d), 0.5);
  const pan = shot.panner(pos.x, pos.y, pos.z, r.ref, r.rolloff ?? 1);
  input.connect(lp);
  lp.connect(pan);
  pan.connect(farBus(env, r.bus));
  if (wet && r.send > 0) {
    const s = shot.gain(r.send);
    pan.connect(s);
    s.connect(wet);
  }
  return { shot, input };
}

/** Kind of the vehicle nearest to `pos` (within 8 m), else the player's vehicle, else a car. */
export function inferKind(env: AudioEnv, pos: Pos | null): VehicleSoundKind {
  if (pos) {
    let best: VehicleSoundKind | null = null;
    let bestD = 8;
    for (const s of env.world.sources) {
      const d = distance3(s.x, finite(s.y, 0), s.z, pos.x, pos.y, pos.z);
      if (d < bestD) {
        bestD = d;
        best = s.kind;
      }
    }
    if (best) return best;
    return 'car';
  }
  return env.world.mode === 'vehicle' && env.world.kind ? env.world.kind : 'scooter';
}

export function intensityOf(ev: AudioEvent, fallback: number): number {
  const v = finite(ev.intensity, fallback);
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function variantOf(ev: AudioEvent, env: AudioEnv): number {
  const v = ev.variant;
  return typeof v === 'number' && Number.isFinite(v) ? Math.abs(Math.floor(v)) : env.rng.int(0, 999);
}
