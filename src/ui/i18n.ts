// i18n: string tables live in src/core/i18n/*.json (zh-TW primary, en secondary). Every player-facing UI string goes
// through t(). Interpolation: "{name}" is replaced by vars.name. Numbers >= 1000 are digit-grouped ("3,560"); a string
// var starting with "@" is itself a key ("@place.longfu" -> 艋舺龍福寺). Missing keys fall back to zh-TW, then the key.
import zhTW from '../core/i18n/zh-TW.json';
import en from '../core/i18n/en.json';
import type { I18nVars, Lang } from './types';

export const LANGS: readonly Lang[] = ['zh-TW', 'en'];
export const TABLES: Readonly<Record<Lang, Readonly<Record<string, string>>>> = { 'zh-TW': zhTW, en };

let current: Lang = 'zh-TW';
const listeners = new Set<(lang: Lang) => void>();
const warned = new Set<string>();

export function isLang(v: unknown): v is Lang { return v === 'zh-TW' || v === 'en'; }
export function getLang(): Lang { return current; }
export function otherLang(l: Lang = current): Lang { return l === 'zh-TW' ? 'en' : 'zh-TW'; }

/** Switch language and notify listeners (HUD/phone/menus re-render their labels). */
export function setLang(lang: Lang): void {
  if (!isLang(lang) || lang === current) return;
  current = lang;
  if (typeof document !== 'undefined') document.documentElement.lang = lang === 'zh-TW' ? 'zh-Hant-TW' : 'en';
  for (const fn of [...listeners]) fn(lang);
}

/** Subscribe to language changes; returns an unsubscribe function. */
export function onLangChange(fn: (lang: Lang) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function has(key: string, lang: Lang = current): boolean { return Object.prototype.hasOwnProperty.call(TABLES[lang], key); }

export function t(key: string, vars?: I18nVars, lang: Lang = current): string {
  const raw = TABLES[lang][key] ?? TABLES['zh-TW'][key];
  if (raw === undefined) {
    if (!warned.has(key)) { warned.add(key); if (typeof console !== 'undefined') console.warn(`[i18n] missing key ${key}`); }
    return key;
  }
  return raw.includes('{') ? interpolate(raw, vars ?? {}, lang) : raw;
}

/** Same key in the other language (bilingual sublabels, like Taipei street signs). */
export function tAlt(key: string, vars?: I18nVars): string { return t(key, vars, otherLang()); }

/** Translation if the key exists in the tables, otherwise the given fallback (e.g. raw POI names from world data). */
export function tOr(key: string | null | undefined, fallback: string, vars?: I18nVars): string {
  return key && (has(key) || has(key, 'zh-TW')) ? t(key, vars) : fallback;
}

const warnedVars = new Set<string>();
function warnMissing(s: string, m: string): void {
  if (warnedVars.has(s)) return; warnedVars.add(s);
  if (import.meta.env?.DEV) console.warn(`[i18n] missing ${m} in "${s}"`);
}

export function interpolate(s: string, vars: I18nVars, lang: Lang = current): string {
  return s.replace(/\{(\w+)\}/g, (m, name: string) => {
    const v = vars[name];
    if (v === undefined) { warnMissing(s, m); return '…'; } // never show a raw {placeholder} to the player
    if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) >= 1000 ? groupInt(v) : String(v);
    return v.startsWith('@') ? t(v.slice(1), undefined, lang) : v;
  });
}

/** 1280000 -> "1,280,000" (Taiwan uses comma grouping in both languages). */
export function groupInt(n: number): string {
  const s = Math.abs(Math.round(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return n < 0 ? `−${s}` : s;
}
