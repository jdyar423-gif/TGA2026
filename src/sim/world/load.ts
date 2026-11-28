// Load built world data (public/world) in browser (fetch) or Node (fs) through an injected text loader.
import type { ChunkData, RoadNetwork, WorldData, WorldManifest, Zone } from './types';

export type TextLoader = (path: string) => Promise<string>;

export async function loadWorld(load: TextLoader, onProgress?: (done: number, total: number) => void): Promise<WorldData> {
  const manifest = JSON.parse(await load('world/manifest.json')) as WorldManifest;
  const [roadsTxt, zonesTxt] = await Promise.all([load('world/roads.json'), load('world/zones.json')]);
  const roads = JSON.parse(roadsTxt) as RoadNetwork;
  const zones = JSON.parse(zonesTxt) as Zone[];
  const chunks = new Map<string, ChunkData>();
  let done = 0;
  const total = manifest.chunks.length;
  const queue = manifest.chunks.slice();
  const worker = async () => {
    for (;;) {
      const c = queue.shift();
      if (!c) return;
      chunks.set(c.id, JSON.parse(await load(`world/${c.file}`)) as ChunkData);
      done++;
      onProgress?.(done, total);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return { manifest, roads, zones, chunks };
}

/** Node helper: read from a directory containing `world/…` (usually `public/`). */
export function nodeLoader(publicDir: string): TextLoader {
  return async (path: string) => {
    const fs = await import('node:fs/promises');
    return fs.readFile(`${publicDir}/${path}`, 'utf8');
  };
}
