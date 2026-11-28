// Shared runtime environment handed to every synthesis module once an AudioContext exists.

import type { MixerGraph } from './MixerGraph';
import type { SharedResources } from './resources';
import type { AudioSource, VehicleSoundKind } from './types';
import { distance3 } from './util/math';
import type { Random } from './util/rng';
import type { ShotTracker } from './util/shots';

export interface ListenerState {
  x: number;
  y: number;
  z: number;
  heading: number;
}

/** What modules may know about the latest frame (updated by AudioRuntime before modules run). */
export interface WorldState {
  mode: 'foot' | 'vehicle';
  kind: VehicleSoundKind | null;
  speed: number;
  rain: number;
  underArcade: boolean;
  hours: number;
  sources: readonly AudioSource[];
}

export interface AudioEnv {
  readonly ctx: BaseAudioContext;
  readonly res: SharedResources;
  readonly mix: MixerGraph;
  readonly shots: ShotTracker;
  readonly rng: Random;
  readonly listener: ListenerState;
  readonly world: WorldState;
}

export function distanceToListener(env: AudioEnv, x: number, y: number, z: number): number {
  const l = env.listener;
  return distance3(x, y, z, l.x, l.y, l.z);
}
