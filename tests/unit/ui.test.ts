// Pure UI logic (Node, no DOM): settings sanitizing/persistence, formatting, GPS turn detection, label placement.
import { describe, it, expect, afterEach } from 'vitest';
import { sanitizeSettings, loadSettings, saveSettings, SETTINGS_KEY } from '../../src/ui/settings';
import { DEFAULT_SETTINGS } from '../../src/ui/types';
import { fmtClock, fmtTimer, fmtDist, abbrevEn, weekdayKey, bbsScore, keyLabel, isLaneName } from '../../src/ui/format';
import { groupInt, setLang } from '../../src/ui/i18n';
import { analyzeRoute, routeGuide, placeLabels, buildAnchors, simplify, type P2 } from '../../src/ui/mapRender';

describe('settings', () => {
  afterEach(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });

  it('sanitizes untrusted stored data (ranges, enums, bindings)', () => {
    const s = sanitizeSettings({ fov: 200, lang: 'fr', quality: 'ultra', sensitivity: -3, subtitles: 'yes', volumes: { master: 4, music: -1 }, bindings: { horn: ['KeyH', 'KeyJ'], bad: 'KeyX', worse: [1, 2] } });
    expect(s.fov).toBe(90);
    expect(s.lang).toBe('zh-TW');
    expect(s.quality).toBe('medium');
    expect(s.sensitivity).toBe(0.2);
    expect(s.subtitles).toBe(true);
    expect(s.volumes).toEqual({ ...DEFAULT_SETTINGS.volumes, master: 1, music: 0 });
    expect(s.bindings).toEqual({ horn: ['KeyH', 'KeyJ'] });
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });

  it('round-trips through localStorage and survives blocked storage', () => {
    const mem = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    const s = { ...DEFAULT_SETTINGS, fov: 75, lang: 'en' as const, subtitleSize: 'large' as const, bindings: { phone: ['KeyP'] } };
    expect(saveSettings(s)).toBe(true);
    expect(mem.has(SETTINGS_KEY)).toBe(true);
    expect(loadSettings()).toEqual(s);
    mem.set(SETTINGS_KEY, '{not json');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(saveSettings(s)).toBe(false);
  });
});

describe('format', () => {
  it('formats clock, timers, money, distances, weekdays', () => {
    setLang('zh-TW');
    expect(fmtClock(21.07)).toBe('21:04');
    expect(fmtClock(23.999)).toBe('23:59');
    expect(fmtTimer(272)).toBe('04:32');
    expect(fmtTimer(-5)).toBe('00:00');
    expect(groupInt(1280000)).toBe('1,280,000');
    expect(fmtDist(742)).toBe('740 m');
    expect(fmtDist(1340)).toBe('1.3 km');
    expect(weekdayKey(2)).toBe('day.5'); // 第 3 天 is a Friday (ui-mockup §8)
    expect(keyLabel('KeyW')).toBe('W');
    expect(keyLabel('ShiftLeft')).toBe('左 Shift');
    setLang('en');
    expect(keyLabel('ShiftLeft')).toBe('L Shift');
    setLang('zh-TW');
  });

  it('abbreviates OSM English street names for map labels', () => {
    expect(abbrevEn('Section 1, Huanhe South Road')).toBe('Huanhe S. Rd. Sec. 1');
    expect(abbrevEn('Heping West Road Section 3')).toBe('Heping W. Rd. Sec. 3');
    expect(abbrevEn('Lane152, Guangzhou Street')).toBe('Ln. 152, Guangzhou St.');
    expect(isLaneName('康定路173巷')).toBe(true);
    expect(isLaneName('康定路')).toBe(false);
  });

  it('scores BBS posts like the boards do (爆 / number / X)', () => {
    setLang('zh-TW');
    expect(bbsScore(128, 9)).toEqual({ text: '爆', cls: 'bao' });
    expect(bbsScore(60, 4)).toEqual({ text: '56', cls: 'y' });
    expect(bbsScore(5, 1)).toEqual({ text: '4', cls: 'g' });
    expect(bbsScore(2, 40)).toEqual({ text: 'X3', cls: 'x' });
    expect(bbsScore(0, 0).text).toBe('');
  });
});

describe('GPS route guidance', () => {
  it('detects left/right turns with x = east, z = south', () => {
    // heading south (+z) then east (+x): east is on the rider's left
    const left = analyzeRoute([[0, 0], [0, 50], [0, 100], [100, 100]]);
    expect(left.turns).toEqual([{ i: 1, dir: 'L' }]);
    expect(left.total).toBeCloseTo(200);
    const right = analyzeRoute([[0, 0], [0, 100], [-100, 100]]);
    expect(right.turns.map((x) => x.dir)).toEqual(['R']);
    const g = routeGuide(left, 1, 30)!;
    expect(g.next?.dir).toBe('L');
    expect(g.next?.dist).toBeCloseTo(70, 0);
    expect(g.remaining).toBeCloseTo(170, 0);
    const after = routeGuide(left, 60, 101)!;
    expect(after.next).toBeNull();
    expect(after.remaining).toBeCloseTo(40, 0);
  });

  it('simplifies jittery polylines but keeps corners', () => {
    const pts: P2[] = [[0, 0], [0.5, 20], [-0.4, 40], [0.3, 60], [0, 80], [40, 80.5], [80, 80]];
    const s = simplify(pts, 2);
    expect(s[0]).toEqual([0, 0]);
    expect(s[s.length - 1]).toEqual([80, 80]);
    expect(s.length).toBeLessThanOrEqual(4);
  });
});

describe('street-name labels', () => {
  const streets = [
    { pts: [[0, 0], [200, 0]] as [number, number][], width: 12, name: '康定路', nameEn: 'Kangding Road', cls: 'secondary' },
    { pts: [[0, 2], [200, 2]] as [number, number][], width: 6, name: '康定路173巷', nameEn: '', cls: 'residential' },
    { pts: [[100, -100], [100, 100]] as [number, number][], width: 14, name: '中華路一段', nameEn: 'Section 1, Zhonghua Road', cls: 'primary' },
    { pts: [[0, 4], [200, 4]] as [number, number][], width: 8, name: '峨眉街', nameEn: 'Emei Street', cls: 'tertiary' },
  ];
  const anchors = buildAnchors(streets);
  const base = {
    w: 600, h: 600, margin: 4, max: 10, rot: 0, glyph: 17, minRank: 2,
    project: (x: number, z: number, o: number[]) => { o[0] = 300 + x; o[1] = 300 + z; },
    measure: (s: string) => ({ w: [...s].length * 18, h: 22 }),
  };

  it('skips lanes, places one label per street, never overlapping', () => {
    expect(anchors.some((a) => a.name.includes('巷'))).toBe(false);
    const placed = placeLabels(anchors, { ...base, lang: 'zh-TW' });
    const names = placed.map((p) => p.text);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain('中華路一段');
    // 峨眉街 runs 4 m from 康定路: their labels would collide, so only the higher-ranked one is placed
    expect(names.includes('康定路') && names.includes('峨眉街')).toBe(false);
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i].box, b = placed[j].box;
      expect(a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0).toBe(false);
    }
    expect(placed.find((p) => p.text === '中華路一段')?.vertical).toBe(true); // N–S street: upright CJK column
  });

  it('uses abbreviated English names in English and never stacks Latin vertically', () => {
    const placed = placeLabels(anchors, { ...base, lang: 'en' });
    const zh = placed.find((p) => p.text.startsWith('Zhonghua'));
    expect(zh?.text).toBe('Zhonghua Rd. Sec. 1');
    expect(zh?.vertical).toBe(false);
  });
});
