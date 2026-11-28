// Pure formatting helpers shared by HUD, phone and menus (Node-testable: no DOM).
import { groupInt, has, t } from './i18n';

export function pad2(n: number): string { return n < 10 ? `0${n}` : String(n); }

/** 21.07 -> "21:04" */
export function fmtClock(hours: number): string {
  const total = Math.floor((((hours % 24) + 24) % 24) * 60 + 1e-6);
  return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
}

/** Countdown seconds -> "04:32" (negative clamps to 00:00; >= 1 h -> "1:02:03"). */
export function fmtTimer(s: number): string {
  const v = Math.max(0, Math.ceil(s));
  const h = Math.floor(v / 3600), m = Math.floor((v % 3600) / 60), sec = v % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(sec)}` : `${pad2(m)}:${pad2(sec)}`;
}

export function fmtMoney(n: number): string { return `${t('unit.currency')} ${groupInt(n)}`; }

/** 742 -> "740 m", 1340 -> "1.3 km". */
export function fmtDist(m: number): string {
  if (!Number.isFinite(m)) return '';
  if (m < 1000) return `${Math.max(0, Math.round(m / 10) * 10)} ${t('unit.m')}`;
  return `${(m / 1000).toFixed(1)} ${t('unit.km')}`;
}

/** In-game day index -> weekday key. Day 0 is a Wednesday, so 第 3 天 (index 2) is a Friday (ui-mockup §8). */
export function weekdayKey(day: number): string { return `day.${(((day + 3) % 7) + 7) % 7}`; }

/** atGameMin (day * 1440 + minute of day) -> "21:03" today, "第 2 天 21:03" otherwise. */
export function fmtGameMin(atGameMin: number, nowDay: number): string {
  const day = Math.floor(atGameMin / 1440);
  const time = fmtClock((atGameMin - day * 1440) / 60);
  return day === nowDay ? time : t('time.dayAt', { n: day + 1, time });
}

/** KeyboardEvent.code -> keycap label ("KeyW" -> "W", "ShiftLeft" -> "左 Shift"). */
export function keyLabel(code: string | undefined | null): string {
  if (!code) return t('key.none');
  if (has(`key.${code}`)) return t(`key.${code}`);
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^Numpad\d$/.test(code)) return `Num ${code.slice(6)}`;
  if (/^F\d{1,2}$/.test(code)) return code;
  const map: Record<string, string> = { Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Backquote: '`', Backslash: '\\', Comma: ',', Period: '.', Slash: '/' };
  return map[code] ?? code;
}

/** OSM English street names -> compact map labels: "Section 1, Huanhe South Road" -> "Huanhe S. Rd. Sec. 1". */
export function abbrevEn(name: string): string {
  if (!name) return '';
  let s = name.trim();
  const sec = /^Section (\d+),\s*(.+)$/i.exec(s);
  if (sec) s = `${sec[2]} Section ${sec[1]}`;
  s = s.replace(/\bLane(\d)/g, 'Lane $1');
  const words: [RegExp, string][] = [
    [/\bRoad\b/g, 'Rd.'], [/\bStreet\b/g, 'St.'], [/\bAvenue\b/g, 'Ave.'], [/\bBoulevard\b/g, 'Blvd.'], [/\bSection\b/g, 'Sec.'],
    [/\bLane\b/g, 'Ln.'], [/\bAlley\b/g, 'Aly.'], [/\bWest\b/g, 'W.'], [/\bEast\b/g, 'E.'], [/\bSouth\b/g, 'S.'], [/\bNorth\b/g, 'N.'],
  ];
  for (const [re, r] of words) s = s.replace(re, r);
  return s.replace(/\s+/g, ' ');
}

/** Lane / alley names (巷, 弄) are not labelled on overview maps. */
export function isLaneName(name: string): boolean { return /[巷弄]/.test(name); }

/** Net BBS score -> badge text and class: >=100 爆 (red), 10-99 yellow, 1-9 green, <0 grey X1..X9 / XX. */
export function bbsScore(push: number, boo: number): { text: string; cls: 'bao' | 'y' | 'g' | 'x' | 'n' } {
  const net = push - boo;
  if (net >= 100) return { text: t('bbs.hot'), cls: 'bao' };
  if (net >= 10) return { text: String(net), cls: 'y' };
  if (net >= 1) return { text: String(net), cls: 'g' };
  if (net <= -100) return { text: 'XX', cls: 'x' };
  if (net <= -10) return { text: `X${Math.min(9, Math.floor(-net / 10))}`, cls: 'x' };
  if (net < 0) return { text: 'X', cls: 'x' };
  return { text: '', cls: 'n' };
}

/** Speaker key ("char.biao") -> line colour class used by subtitle tags, avatars and chips. */
export function speakerColor(key: string): 'bl' | 'g' | 'r' | 'br' | 'y' {
  const id = key.replace(/^char\./, '').split('.')[0];
  if (id === 'kai') return 'bl';
  if (id === 'yun') return 'g';
  if (id === 'biao' || id === 'police') return 'r';
  if (id === 'radio') return 'y';
  return 'br';
}
