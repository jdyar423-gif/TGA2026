// M1-I18N-001 / M1-I18N-002: zh-TW and en string tables are complete and parallel, zh-TW is Traditional only,
// and the UI code never hard-codes player-facing CJK text or uses a key that is missing from the tables.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import zhTW from '../../src/core/i18n/zh-TW.json';
import en from '../../src/core/i18n/en.json';
import { findSimplified } from '../../src/core/i18n/simplified';
import { t, tAlt, setLang, getLang, onLangChange, has } from '../../src/ui/i18n';

const ROOT = resolve(import.meta.dirname, '../..');
const zh = zhTW as Record<string, string>;
const eng = en as Record<string, string>;
const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

/** Every string literal (and template text) in a TS file, with comments and regex literals excluded by the parser. */
function stringLiterals(file: string): string[] {
  const src = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const out: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push(n.text);
    else if (ts.isTemplateExpression(n)) { out.push(n.head.text); for (const sp of n.templateSpans) out.push(sp.literal.text); }
    ts.forEachChild(n, visit);
  };
  visit(src);
  return out;
}

const uiFiles = [
  ...readdirSync(join(ROOT, 'src/ui')).filter((f) => f.endsWith('.ts')).map((f) => join(ROOT, 'src/ui', f)),
  join(ROOT, 'src/main.ts'), join(ROOT, 'src/Game.ts'),
];

describe('i18n tables', () => {
  it('zh-TW and en have identical key sets', () => {
    expect(Object.keys(eng).sort()).toEqual(Object.keys(zh).sort());
    expect(Object.keys(zh).length).toBeGreaterThan(250);
  });

  it('every entry is non-empty and uses the same {placeholders} in both languages', () => {
    for (const k of Object.keys(zh)) {
      expect(zh[k].trim(), k).not.toBe('');
      expect(eng[k].trim(), k).not.toBe('');
      expect(placeholders(eng[k]), k).toEqual(placeholders(zh[k]));
    }
  });

  it('zh-TW contains no Simplified-only characters', () => {
    const bad = Object.entries(zh).filter(([, v]) => findSimplified(v).length > 0).map(([k, v]) => `${k}: ${findSimplified(v).join('')}`);
    expect(bad).toEqual([]);
  });

  it('covers the mockup vocabulary (characters, prompts, phone apps, boards, wanted, weather)', () => {
    const want: Record<string, string> = {
      'char.kai': '阿凱', 'char.yun': '小芸', 'prompt.ride': '上車', 'hud.press': '按', 'app.burp': '飽嗝外送', 'app.bbs': '鄉民夜市',
      'bbs.board.gossip': '八卦', 'bbs.board.wanhua': '萬華', 'bbs.board.ximen': '西門', 'hud.wanted': '通緝', 'hud.pursuit': '追捕中',
      'weather.afterRain': '雨後', 'phone.name': '芭樂機', 'brand.allday': '全日便利', 'place.longfu': '艋舺龍福寺',
    };
    for (const [k, v] of Object.entries(want)) expect(zh[k], k).toBe(v);
    expect(eng['prompt.ride']).toBe('Ride');
  });
});

describe('i18n runtime', () => {
  it('interpolates vars, groups digits and resolves @key vars; switches language with listeners', () => {
    setLang('zh-TW');
    expect(t('toast.money', { amount: 3560 })).toBe('收入 NT$ 3,560');
    expect(t('obj.goto', { place: '@place.longfu' })).toBe('前往 艋舺龍福寺');
    expect(tAlt('obj.goto', { place: '@place.longfu' })).toBe('Go to Longfu Temple');
    let seen = '';
    const off = onLangChange((l) => { seen = l; });
    setLang('en');
    expect(getLang()).toBe('en');
    expect(seen).toBe('en');
    expect(t('obj.goto', { place: '@place.longfu' })).toBe('Go to Longfu Temple');
    off();
    setLang('zh-TW');
    expect(seen).toBe('en');
    expect(has('hud.cash')).toBe(true);
    expect(t('no.such.key')).toBe('no.such.key');
  });
});

describe('UI source uses the string tables', () => {
  const namespaces = new Set(Object.keys(zh).map((k) => k.split('.')[0]));
  it('has no hard-coded CJK text in UI/boot code', () => {
    const cjk = /[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;
    const bad: string[] = [];
    for (const f of uiFiles) for (const s of stringLiterals(f)) if (cjk.test(s)) bad.push(`${f.slice(ROOT.length + 1)}: ${s}`);
    expect(bad).toEqual([]);
  });

  it('every literal i18n key in UI/boot code exists in the tables', () => {
    const missing: string[] = [];
    let checked = 0;
    for (const f of uiFiles) {
      for (const s of stringLiterals(f)) {
        if (!/^[a-z][a-zA-Z]*(\.[A-Za-z0-9_-]+)+$/.test(s) || !namespaces.has(s.split('.')[0])) continue;
        checked++;
        if (!(s in zh)) missing.push(`${f.slice(ROOT.length + 1)}: ${s}`);
      }
    }
    expect(missing).toEqual([]);
    expect(checked).toBeGreaterThan(150);
  });
});
