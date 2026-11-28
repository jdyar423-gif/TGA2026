// TAIPEI RUSH procedural WebAudio engine (M1-AUD-001..008). Everything is synthesised at runtime:
// no samples, no network. See types.ts for the contract and AudioEngine.ts for lifecycle rules.

import { AudioEngine, type AudioEngineOptions } from './AudioEngine';
import type { IAudioEngine } from './types';

export type * from './types';
export { AudioEngine, type AudioEngineOptions } from './AudioEngine';
export { RADIO_STATIONS } from './music/styles';

export function createAudioEngine(opts?: AudioEngineOptions): IAudioEngine {
  return new AudioEngine(opts);
}
