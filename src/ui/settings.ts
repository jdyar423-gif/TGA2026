// Settings persistence (localStorage 'taipeirush.settings.v1'). Storage can be unavailable (private mode, sandboxed
// iframes, Node tests): every access is wrapped and falls back to defaults. Stored data is untrusted -> sanitized.
import { DEFAULT_SETTINGS, type Settings } from './types';

export const SETTINGS_KEY = 'taipeirush.settings.v1';
export const FOV_MIN = 50, FOV_MAX = 90;
export const SENS_MIN = 0.2, SENS_MAX = 3;

export function cloneSettings(s: Settings): Settings {
  return { ...s, volumes: { ...s.volumes }, bindings: Object.fromEntries(Object.entries(s.bindings).map(([k, v]) => [k, [...v]])) };
}

const num = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const pick = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);

/** Merge untrusted stored data over the defaults, clamping every value to its valid range. */
export function sanitizeSettings(raw: unknown): Settings {
  const d = DEFAULT_SETTINGS;
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const vol = (r.volumes && typeof r.volumes === 'object' ? r.volumes : {}) as Record<string, unknown>;
  const bindings: Record<string, string[]> = {};
  if (r.bindings && typeof r.bindings === 'object') {
    for (const [a, codes] of Object.entries(r.bindings as Record<string, unknown>)) {
      if (Array.isArray(codes) && codes.every((c) => typeof c === 'string' && c.length < 32)) bindings[a] = (codes as string[]).slice(0, 4);
    }
  }
  return {
    quality: pick(r.quality, ['low', 'medium', 'high'] as const, d.quality),
    lang: pick(r.lang, ['zh-TW', 'en'] as const, d.lang),
    subtitles: bool(r.subtitles, d.subtitles),
    subtitleSize: pick(r.subtitleSize, ['small', 'medium', 'large'] as const, d.subtitleSize),
    fov: Math.round(num(r.fov, FOV_MIN, FOV_MAX, d.fov)),
    cameraShake: bool(r.cameraShake, d.cameraShake),
    motionBlur: bool(r.motionBlur, d.motionBlur),
    speedFov: bool(r.speedFov, d.speedFov),
    autoCenter: bool(r.autoCenter, d.autoCenter),
    invertY: bool(r.invertY, d.invertY),
    sensitivity: num(r.sensitivity, SENS_MIN, SENS_MAX, d.sensitivity),
    volumes: {
      master: num(vol.master, 0, 1, d.volumes.master), music: num(vol.music, 0, 1, d.volumes.music), sfx: num(vol.sfx, 0, 1, d.volumes.sfx),
      ambience: num(vol.ambience, 0, 1, d.volumes.ambience), voice: num(vol.voice, 0, 1, d.volumes.voice),
    },
    bindings,
  };
}

export function loadSettings(): Settings {
  try {
    const raw = globalThis.localStorage?.getItem(SETTINGS_KEY);
    if (raw) return sanitizeSettings(JSON.parse(raw));
  } catch { /* storage blocked or corrupt JSON: defaults */ }
  return cloneSettings(DEFAULT_SETTINGS);
}

export function saveSettings(s: Settings): boolean {
  try { globalThis.localStorage?.setItem(SETTINGS_KEY, JSON.stringify(s)); return true; } catch { return false; }
}
