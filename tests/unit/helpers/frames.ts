// Builders for AudioFrame test fixtures.

import type { AudioFrame, AudioSource } from '../../../src/audio/types';

export function makeFrame(over: Partial<Omit<AudioFrame, 'player'>> = {}, player: Partial<AudioFrame['player']> = {}): AudioFrame {
  return {
    dt: 1 / 60,
    listener: { x: 0, y: 1.6, z: 0, heading: 0 },
    clock: { hours: 21 },
    weather: { rain: 0, wind: 0 },
    ambience: { traffic: 0, crowd: 0, market: 0, temple: 0, cicadas: 0 },
    sources: [],
    ...over,
    player: {
      mode: 'foot',
      vehicleKind: null,
      speed: 0,
      throttle: 0,
      rpm01: 0,
      onGround: true,
      skid: 0,
      underArcade: false,
      ...player,
    },
  };
}

/** `n` vehicles orbiting the origin at different radii and speeds (deterministic in t). */
export function orbitingSources(n: number, t: number, extra: Partial<AudioSource>[] = []): AudioSource[] {
  const kinds: AudioSource['kind'][] = ['scooter', 'scooter', 'car', 'scooter', 'taxi', 'bus', 'scooter', 'police', 'car', 'scooter', 'garbageTruck', 'scooter'];
  const out: AudioSource[] = [];
  for (let i = 0; i < n; i++) {
    const r = 6 + i * 4;
    const w = 0.3 + (i % 5) * 0.12;
    const a = t * w + i;
    out.push({
      id: 100 + i,
      kind: kinds[i % kinds.length],
      x: Math.cos(a) * r,
      y: 0,
      z: Math.sin(a) * r,
      speed: r * w,
      throttle: 0.5 + 0.5 * Math.sin(t + i),
      ...(extra[i] ?? {}),
    });
  }
  return out.sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z));
}
