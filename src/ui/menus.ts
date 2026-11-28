// Menus (ui-mockup/menu.html): title screen, pause, settings (6 tabs), credits. Menus are drawn as an MRT line
// (stations); settings are segmented controls, MRT-line sliders and a key table with conflict swap. Keyboard:
// ↑↓ move, ←→ adjust, Enter select, Q/E tabs, Esc back. Mouse works everywhere.
import type { SaveSummaryView, Settings, UIActions } from './types';
import { h, L, A, setText, setClass, setStyle, replaceKids } from './dom';
import { icon } from './icons';
import { t, tAlt } from './i18n';
import { fmtClock, fmtMoney, keyLabel, speakerColor } from './format';
import { FOV_MAX, FOV_MIN, SENS_MAX, SENS_MIN } from './settings';
import { CREDITS, CREDIT_SECTIONS } from './credits';

export type Screen = 'title' | 'hud' | 'pause' | 'settings' | 'credits';
export type Tab = 'graphics' | 'controls' | 'subtitles' | 'comfort' | 'audio' | 'language';
export const TABS: readonly Tab[] = ['graphics', 'controls', 'subtitles', 'comfort', 'audio', 'language'];
const TAB_COL: Record<Tab, string> = { graphics: 'bl', controls: 'o', subtitles: 'g', comfort: 'y', audio: 'r', language: 'br' };
/** Rebinding table order; 'pause' stays on Esc (menus always need a way back). */
export const ACTIONS = ['forward', 'back', 'left', 'right', 'handbrake', 'jump', 'sprint', 'interact', 'action', 'horn', 'switchChar', 'phone', 'map', 'radio', 'camera', 'pause'] as const;
const FIXED = new Set(['pause']);

export interface MenuHost {
  readonly actions: UIActions;
  readonly version: string;
  settings(): Settings;
  commit(patch: Partial<Settings>): void;
  go(screen: Screen): void;
  bindings(): Record<string, string[]>;
  toast(key: string, vars?: Record<string, string | number>): void;
  statusLine(): string;
}

interface Focusable { el: HTMLElement; activate?: () => void; adjust?: (dir: -1 | 1) => void }

export class Menus {
  readonly el = h('div', { class: 'menus' });
  current: Screen = 'hud';
  tab: Tab = 'graphics';
  /** action being rebound (keyboard capture active) */
  capture: string | null = null;
  private returnTo: 'title' | 'pause' = 'pause';
  private focus: Focusable[] = [];
  private fi = 0;
  private notice = '';
  private refreshers: (() => void)[] = [];

  constructor(private readonly host: MenuHost) {}

  show(screen: Screen): void {
    if ((screen === 'settings' || screen === 'credits') && (this.current === 'title' || this.current === 'pause')) this.returnTo = this.current;
    this.current = screen;
    this.capture = null;
    this.notice = '';
    this.render();
  }

  /** Rebuild the visible screen (language change, bindings change). */
  render(keepFocus = false): void {
    const fi = this.fi;
    this.focus = []; this.fi = 0; this.refreshers = [];
    setClass(this.el, 'on', this.current !== 'hud');
    if (this.current === 'hud') { replaceKids(this.el); return; }
    const s = this.current === 'title' ? this.title() : this.current === 'pause' ? this.pause() : this.current === 'settings' ? this.settingsScreen() : this.credits();
    replaceKids(this.el, s);
    if (keepFocus) this.fi = Math.min(fi, Math.max(0, this.focus.length - 1));
    this.paintFocus();
  }

  back(): void {
    if (this.capture) { this.capture = null; this.render(); return; }
    if (this.current === 'pause') this.host.go('hud');
    else if (this.current === 'settings' || this.current === 'credits') this.host.go(this.returnTo);
  }

  onKey(code: string): void {
    switch (code) {
      case 'ArrowUp': case 'KeyW': this.move(-1); break;
      case 'ArrowDown': case 'KeyS': this.move(1); break;
      case 'ArrowLeft': case 'KeyA': this.focus[this.fi]?.adjust?.(-1); break;
      case 'ArrowRight': case 'KeyD': this.focus[this.fi]?.adjust?.(1); break;
      case 'Enter': case 'Space': case 'NumpadEnter': this.focus[this.fi]?.activate?.(); break;
      case 'KeyQ': if (this.current === 'settings') this.setTab(TABS[(TABS.indexOf(this.tab) + TABS.length - 1) % TABS.length]); break;
      case 'KeyE': if (this.current === 'settings') this.setTab(TABS[(TABS.indexOf(this.tab) + 1) % TABS.length]); break;
      case 'Escape': case 'Backspace': this.back(); break;
      default: break;
    }
  }

  /** Keyboard capture while rebinding: Esc cancels, anything else becomes the new key. */
  captureKey(code: string): void {
    const action = this.capture;
    if (!action) return;
    this.capture = null;
    if (code === 'Escape') { this.render(); return; }
    const before = this.host.bindings();
    const oldKey = before[action]?.[0];
    const r = this.host.actions.rebind(action, code);
    this.host.commit({ bindings: this.host.bindings() });
    if (r.swappedWith) {
      this.notice = t('set.controls.swapped', { other: t(`action.${r.swappedWith}`), key: keyLabel(oldKey) });
      this.host.toast('toast.keySwap', { a: t(`action.${action}`), b: t(`action.${r.swappedWith}`) });
    } else this.notice = '';
    const idx = this.fi;
    this.render();
    this.fi = Math.min(idx, this.focus.length - 1);
    this.paintFocus();
  }

  /** Testing / debug: activate an item by its data-act attribute. */
  activate(act: string): boolean {
    const f = this.focus.find((x) => x.el.dataset.act === act);
    if (f?.activate) { f.activate(); return true; }
    const el = this.el.querySelector<HTMLElement>(`[data-act="${CSS.escape(act)}"]`);
    if (!el) return false;
    el.click();
    return true;
  }

  private move(d: number): void {
    if (!this.focus.length) return;
    this.fi = (this.fi + d + this.focus.length) % this.focus.length;
    this.paintFocus();
    this.focus[this.fi].el.scrollIntoView?.({ block: 'nearest' });
  }

  private paintFocus(): void {
    this.focus.forEach((f, i) => setClass(f.el, 'focus', i === this.fi));
  }

  private add(f: Focusable): Focusable {
    const i = this.focus.length;
    this.focus.push(f);
    f.el.addEventListener('pointerenter', () => { if (this.fi !== i) { this.fi = i; this.paintFocus(); } });
    return f;
  }

  // ------------------------------------------------------------------ building blocks
  private station(key: string, act: string, run: () => void, meta?: string): HTMLElement {
    const li = h('li', { 'data-act': act, role: 'button', tabindex: '-1' }, h('span', { class: 'stn' }), h('span', { class: 'lbl' }, L(key), A(key)), meta ? h('span', { class: 'meta' }, meta) : null);
    li.addEventListener('click', run);
    this.add({ el: li, activate: run });
    return li;
  }

  private hints(keys: [string[], string][], cls: string): HTMLElement {
    return h('div', { class: `hints ${cls}` }, keys.map(([ks, k]) => h('span', null, ks.map((c) => h('span', { class: `key sm${c.length > 1 ? ' wide' : ''}` }, c)), L(k, 'hl'), A(k, 'en'))));
  }

  private shade(cls = ''): HTMLElement { return h('div', { class: `shade ${cls}` }); }

  // ------------------------------------------------------------------ title
  private title(): HTMLElement {
    const a = this.host.actions;
    const save = a.hasSave();
    const items: HTMLElement[] = [];
    if (save) items.push(this.station('menu.continue', 'continue', () => { a.continueGame(); this.host.go('hud'); }));
    items.push(this.station('menu.newGame', 'newGame', () => { a.newGame(); this.host.go('hud'); }));
    items.push(this.station('menu.settings', 'settings', () => this.host.go('settings')));
    items.push(this.station('menu.credits', 'credits', () => this.host.go('credits')));
    const sum = save ? a.saveSummary?.() ?? null : null;
    return h('div', { class: 'scr scr-title' },
      this.shade('t-shade'),
      h('div', { class: 't-panel' }),
      h('div', { class: 'lockup' },
        h('div', { class: 'badges' },
          h('div', { class: 'mini-badge bg-bl' }, h('div', { class: 'b', text: 'BL' }), h('div', { class: 'f' }, t('char.kai.short'))),
          h('div', { class: 'mini-badge bg-g' }, h('div', { class: 'b', text: 'G' }), h('div', { class: 'f' }, t('char.yun.short'))),
          h('div', { class: 'tag' }, L('game.tagline', 'tg'), A('game.tagline', 'en'))),
        h('h1', null, t('game.title')),
        h('span', { class: 'rush' }, t('game.wordmark')),
        h('div', { class: 'rule6' }),
        h('div', { class: 'loc' }, L('game.place', 'lc'), A('game.place', 'en caps'))),
      h('ol', { class: 'stations t-menu' }, items),
      this.hints([[[t('key.ArrowUp'), t('key.ArrowDown')], 'hint.move'], [['Enter'], 'hint.select']], 't-hints'),
      sum ? this.slip(sum) : null,
      h('div', { class: 'ver' }, h('b', null, t('game.version', { version: this.host.version })), h('br'), t('game.mapAttr')));
  }

  private slip(s: SaveSummaryView): HTMLElement {
    const row = (k: string, v: string, cls = '') => h('div', { class: `row ${cls}` }, h('span', null, t(k)), h('span', { class: 'num' }, v));
    const played = `${Math.floor(s.playedS / 3600)}:${String(Math.floor((s.playedS % 3600) / 60)).padStart(2, '0')}:${String(Math.floor(s.playedS % 60)).padStart(2, '0')}`;
    const filled = Math.round(Math.max(0, Math.min(1, s.progress)) * 10);
    return h('section', { class: 'receipt slip' },
      h('div', { class: 'h' }, h('span', { class: 'logo' }, icon('allday')), h('span', null, L('slip.title'), A('slip.title', 'en caps'))),
      h('div', { class: 'rule' }),
      h('div', { class: 'row big' }, h('span', null, t('slip.slot')), h('span', { class: 'num' }, t('time.day', { n: s.day + 1 }))),
      h('div', { class: 'rule' }),
      row('slip.character', t(`char.${s.character}`)),
      row('slip.location', s.streetZh),
      row('slip.time', `${fmtClock(s.hours)} ${t(`weather.${s.weather}`)}`),
      row('slip.cash', fmtMoney(s.money)),
      s.debt > 0 ? row('slip.debt', fmtMoney(s.debt), 'debt') : null,
      row('slip.played', played),
      h('div', { class: 'rule' }),
      row('slip.progress', `${Math.round(s.progress * 100)}%`),
      h('div', { class: 'prog' }, Array.from({ length: 10 }, (_, i) => h('i', { class: i < filled ? 'f' : '' }))),
      h('div', { class: 'barcode' }),
      h('div', { class: 'foot' }, h('span', { class: 'num' }, `SAVE-01-${String(s.day + 1).padStart(2, '0')}${fmtClock(s.hours).replace(':', '')}`), h('span', null, t('hud.thanks'))));
  }

  // ------------------------------------------------------------------ pause
  private pause(): HTMLElement {
    const a = this.host.actions;
    return h('div', { class: 'scr scr-pause' },
      this.shade('p-shade'),
      h('div', { class: 'p-left' },
        h('div', { class: 'p-sign' }, L('menu.paused'), A('menu.paused', 'en caps'), h('div', { class: 'st' }, `${t('menu.pausedSub')} · ${this.host.statusLine()}`)),
        h('ol', { class: 'stations sm p-menu' },
          this.station('menu.resume', 'resume', () => this.host.go('hud')),
          this.station('menu.settings', 'settings', () => this.host.go('settings')),
          this.station('menu.save', 'save', () => { this.host.toast(a.save() ? 'toast.saved' : 'toast.saveUnavailable'); }),
          // 讀檔: back to the last save (UI-010 / art M1: the pause menu had no way to load)
          a.hasSave() ? this.station('menu.load', 'load', () => { a.continueGame(); this.host.toast('toast.loaded'); this.host.go('hud'); }) : null,
          this.station('menu.credits', 'credits', () => this.host.go('credits')),
          this.station('menu.quitTitle', 'quitTitle', () => { a.quitToTitle(); this.host.go('title'); }))),
      this.creditsReceipt(true),
      this.hints([[[t('key.ArrowUp'), t('key.ArrowDown')], 'hint.move'], [['Enter'], 'hint.select'], [[t('key.Escape')], 'hint.resume']], 'p-hints'));
  }

  // ------------------------------------------------------------------ credits
  private creditsReceipt(compact: boolean): HTMLElement {
    const secKey: Record<(typeof CREDIT_SECTIONS)[number], string> = { data: 'credits.data', type: 'credits.type', software: 'credits.software', music: 'credits.music' };
    const rows: (HTMLElement | null)[] = [];
    for (const sec of CREDIT_SECTIONS) {
      const list = CREDITS.filter((c) => c.section === sec && (!compact || c.compact));
      if (!list.length) continue;
      if (!compact) rows.push(h('div', { class: 'sec' }, t(secKey[sec])));
      for (const c of list) rows.push(h('p', { class: 'c' }, h('b', null, c.name ?? t(c.nameKey!)), h('span', null, t(c.licKey))));
    }
    return h('section', { class: `receipt credits${compact ? ' compact' : ' full'}` },
      h('h3', null, t('credits.title'), h('span', { class: 'en caps' }, tAlt('credits.title'))),
      h('div', { class: 'rule' }),
      rows,
      h('div', { class: 'rule' }),
      h('p', { class: 'c note' }, h('span', null, t('credits.synth'))),
      compact ? null : h('p', { class: 'c note' }, h('span', null, t('credits.parody'))),
      h('div', { class: 'barcode' }),
      compact ? null : h('div', { class: 'foot' }, h('span', { class: 'num' }, `v${this.host.version}`), h('span', null, t('credits.thanks'))));
  }

  private credits(): HTMLElement {
    return h('div', { class: 'scr scr-credits' },
      this.shade('c-shade'),
      h('div', { class: 'c-left' },
        h('div', { class: 'p-sign' }, L('menu.credits'), A('menu.credits', 'en caps')),
        h('ol', { class: 'stations sm' }, this.station('menu.back', 'back', () => this.back()))),
      this.creditsReceipt(false),
      this.hints([[['Enter'], 'hint.select'], [[t('key.Escape')], 'hint.back']], 'p-hints'));
  }

  // ------------------------------------------------------------------ settings
  private setTab(tb: Tab): void { this.tab = tb; this.capture = null; this.notice = ''; this.render(); }

  private settingsScreen(): HTMLElement {
    const tabs = h('div', { class: 'tabs' }, TABS.map((tb) => {
      const el = h('button', { class: `tb${tb === this.tab ? ' on' : ''}`, type: 'button', 'data-act': `tab-${tb}`, onclick: () => this.setTab(tb) }, h('i', { class: `bg-${TAB_COL[tb]}` }), L(`set.tab.${tb}`, 'tl'), A(`set.tab.${tb}`, 'en caps'));
      return el;
    }), h('span', { class: 'ql' }, h('span', { class: 'key sm' }, 'Q'), h('span', { class: 'key sm' }, 'E'), L('hint.tabs', 'hl')));
    const body = h('div', { class: `tab-body tb-${this.tab}` }, this.tabBody());
    return h('div', { class: 'scr scr-settings' },
      this.shade('p-shade'),
      h('div', { class: 'p-left' },
        h('div', { class: 'p-sign' }, L('set.title'), A('set.title', 'en caps'), h('div', { class: 'st' }, this.host.statusLine())),
        h('ol', { class: 'stations sm' }, this.station('menu.back', 'back', () => this.back()))),
      h('section', { class: 'panel' }, tabs, body),
      this.hints([[[t('key.ArrowLeft'), t('key.ArrowRight')], 'hint.adjust'], [['Enter'], 'hint.select'], [['Q', 'E'], 'hint.tabs'], [[t('key.Escape')], 'hint.back']], 'p-hints'));
  }

  private tabBody(): HTMLElement[] {
    const set = (patch: Partial<Settings>) => { this.host.commit(patch); for (const r of this.refreshers) r(); };
    switch (this.tab) {
      case 'graphics': {
        const help = h('div', { class: 'help big' });
        const q = this.seg('set.quality', [['low', 'set.quality.low'], ['medium', 'set.quality.medium'], ['high', 'set.quality.high']] as const, () => this.host.settings().quality, (v) => set({ quality: v }), true);
        const refreshHelp = () => setText(help, t(`set.quality.help.${this.host.settings().quality}`));
        this.refreshers.push(refreshHelp); refreshHelp();
        return [this.group('set.tab.graphics', 'bl', [q, help])];
      }
      case 'controls': {
        const b = this.host.bindings();
        const rows = ACTIONS.map((a) => this.keyRow(a, b[a] ?? []));
        const table = h('table', { class: 'ktab' },
          h('thead', null, h('tr', null, h('th', null, L('set.controls.action', 'zh'), A('set.controls.action', 'en caps')), h('th', null, L('set.controls.keys', 'zh'), A('set.controls.keys', 'en caps')))),
          h('tbody', null, rows));
        const reset = this.button('set.controls.reset', 'resetKeys', () => { this.host.actions.resetBindings?.(); this.host.commit({ bindings: this.host.bindings() }); this.notice = ''; this.render(); });
        const side = [
          this.seg('set.controls.invertY', [[false, 'set.off'], [true, 'set.on']] as const, () => this.host.settings().invertY, (v) => set({ invertY: v })),
          this.slider('set.controls.sensitivity', SENS_MIN, SENS_MAX, 0.1, [0.2, 1, 2, 3], () => this.host.settings().sensitivity, (v) => set({ sensitivity: Math.round(v * 10) / 10 }), (v) => `${v.toFixed(1)}×`),
          reset,
          h('div', { class: 'help' }, t('set.controls.help')),
          this.notice ? h('div', { class: 'notice' }, icon('check'), h('span', null, this.notice)) : null,
        ].filter((x): x is HTMLElement => !!x);
        return [h('div', { class: 'cols two' }, this.group('set.tab.controls', 'o', [table]), this.group(null, 'o', side))];
      }
      case 'subtitles': {
        const prev = h('div', { class: 'subprev' }, h('span', { class: `spk bg-${speakerColor('char.biao')}` }, t('char.biao')), h('p', null, t('set.subtitles.preview')));
        const refreshPrev = () => { const st = this.host.settings(); setClass(prev, 'off', !st.subtitles); setStyle(prev, '--sz', String({ small: 24, medium: 30, large: 38 }[st.subtitleSize])); };
        this.refreshers.push(refreshPrev); refreshPrev();
        return [this.group('set.tab.subtitles', 'g', [
          this.seg('set.subtitles.show', [[false, 'set.off'], [true, 'set.on']] as const, () => this.host.settings().subtitles, (v) => set({ subtitles: v })),
          this.seg('set.subtitles.size', [['small', 'set.size.small'], ['medium', 'set.size.medium'], ['large', 'set.size.large']] as const, () => this.host.settings().subtitleSize, (v) => set({ subtitleSize: v })),
          prev])];
      }
      case 'comfort':
        return [this.group('set.tab.comfort', 'y', [
          this.slider('set.comfort.fov', FOV_MIN, FOV_MAX, 1, [50, 60, 70, 80, 90], () => this.host.settings().fov, (v) => set({ fov: Math.round(v) }), (v) => `${Math.round(v)}°`, true),
          this.seg('set.comfort.shake', [[false, 'set.off'], [true, 'set.on']] as const, () => this.host.settings().cameraShake, (v) => set({ cameraShake: v })),
          this.seg('set.comfort.motionBlur', [[false, 'set.off'], [true, 'set.on']] as const, () => this.host.settings().motionBlur, (v) => set({ motionBlur: v })),
          this.seg('set.comfort.speedFov', [[false, 'set.off'], [true, 'set.on']] as const, () => this.host.settings().speedFov, (v) => set({ speedFov: v })),
          this.seg('set.comfort.autoCenter', [[false, 'set.off'], [true, 'set.on']] as const, () => this.host.settings().autoCenter, (v) => set({ autoCenter: v })),
          h('div', { class: 'help' }, t('set.comfort.help'))])];
      case 'audio': {
        const vol = (key: keyof Settings['volumes'], label: string) => this.slider(label, 0, 1, 0.05, [0, 0.25, 0.5, 0.75, 1],
          () => this.host.settings().volumes[key], (v) => set({ volumes: { ...this.host.settings().volumes, [key]: Math.round(v * 100) / 100 } }), (v) => `${Math.round(v * 100)}`);
        return [this.group('set.tab.audio', 'r', [vol('master', 'set.audio.master'), vol('music', 'set.audio.music'), vol('sfx', 'set.audio.sfx'), vol('ambience', 'set.audio.ambience'), vol('voice', 'set.audio.voice')])];
      }
      case 'language':
        return [this.group('set.tab.language', 'br', [
          this.seg('set.lang.ui', [['zh-TW', 'lang.zh-TW'], ['en', 'lang.en']] as const, () => this.host.settings().lang, (v) => set({ lang: v }), true),
          h('div', { class: 'help big' }, t('set.lang.help'))])];
      default: return [];
    }
  }

  private group(key: string | null, col: string, kids: HTMLElement[]): HTMLElement {
    return h('div', { class: 'grp' }, key ? h('h3', { class: 'sec-h' }, h('i', { class: `bg-${col}` }), L(key, 'sl'), A(key, 'en caps')) : null, kids);
  }

  private label(key: string): HTMLElement { return h('span', { class: 'l' }, L(key, 'zh'), A(key, 'en caps')); }

  private seg<T extends string | boolean>(key: string, opts: readonly (readonly [T, string])[], get: () => T, put: (v: T) => void, stack = false): HTMLElement {
    const btns = opts.map(([v, k]) => {
      const b = h('button', { class: 'opt', type: 'button', 'data-v': String(v) }, L(k, 'ov'), A(k, 'en caps'));
      b.addEventListener('click', () => { put(v); paint(); });
      return b;
    });
    const paint = () => { const cur = get(); btns.forEach((b, i) => setClass(b, 'on', opts[i][0] === cur)); };
    const row = h('div', { class: `set${stack ? ' stack' : ''}`, 'data-act': `set-${key}` }, this.label(key), h('div', { class: 'seg' }, btns));
    this.refreshers.push(paint); paint();
    const step = (d: -1 | 1) => { const i = opts.findIndex((o) => o[0] === get()); const n = opts[(i + d + opts.length) % opts.length]; put(n[0]); paint(); };
    this.add({ el: row, adjust: step, activate: () => step(1) });
    return row;
  }

  private slider(key: string, min: number, max: number, stepV: number, ticks: number[], get: () => number, put: (v: number) => void, fmt: (v: number) => string, stack = true): HTMLElement {
    const val = h('span', { class: 'sval num' });
    const fill = h('div', { class: 'fill' }), knob = h('span', { class: 'knob' });
    const tickEls = ticks.map((tv) => h('span', { class: 'tick', style: `left:${((tv - min) / (max - min)) * 100}%` }, h('b', null, fmt(tv))));
    const track = h('div', { class: 'slider' }, h('div', { class: 'track' }), fill, tickEls, knob);
    const paint = () => {
      const v = get(), f = Math.max(0, Math.min(1, (v - min) / (max - min)));
      setText(val, fmt(v));
      setStyle(fill, 'width', `${(f * 100).toFixed(1)}%`); setStyle(knob, 'left', `${(f * 100).toFixed(1)}%`);
      ticks.forEach((tv, i) => setClass(tickEls[i], 'p', tv <= v + 1e-9));
    };
    const fromX = (clientX: number) => {
      const r = track.getBoundingClientRect();
      const f = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
      put(Math.round((min + f * (max - min)) / stepV) * stepV); paint();
    };
    track.addEventListener('pointerdown', (e) => { track.setPointerCapture?.(e.pointerId); fromX(e.clientX); });
    track.addEventListener('pointermove', (e) => { if (track.hasPointerCapture?.(e.pointerId)) fromX(e.clientX); });
    const row = h('div', { class: `set slide${stack ? ' stack' : ''}`, 'data-act': `set-${key}` }, h('span', { class: 'l lrow' }, h('span', null, L(key, 'zh'), A(key, 'en caps')), val), track);
    this.refreshers.push(paint); paint();
    this.add({ el: row, adjust: (d) => { const big = (max - min) / stepV > 30 ? 5 : 1; put(Math.max(min, Math.min(max, Math.round((get() + d * stepV * big) / stepV) * stepV))); paint(); } });
    return row;
  }

  private keyRow(action: string, codes: string[]): HTMLElement {
    const waiting = this.capture === action;
    const fixed = FIXED.has(action);
    const keys = waiting ? h('span', { class: 'wait' }, h('i'), t('set.controls.press'))
      : h('span', { class: 'kcs' }, codes.filter(Boolean).map((c) => h('span', { class: `key paper${keyLabel(c).length > 1 ? ' wide' : ''}` }, keyLabel(c))), fixed ? h('span', { class: 'fx' }, t('set.controls.fixed')) : null);
    const tr = h('tr', { class: waiting ? 'rebind' : '', 'data-act': `key-${action}` }, h('td', null, L(`action.${action}`, 'an'), A(`action.${action}`, 'en caps')), h('td', null, keys));
    const start = () => { if (fixed) return; this.capture = action; const i = this.fi; this.render(); this.fi = i; this.paintFocus(); };
    tr.addEventListener('click', start);
    this.add({ el: tr, activate: start });
    return tr;
  }

  private button(key: string, act: string, run: () => void): HTMLElement {
    const b = h('button', { class: 'btn', type: 'button', 'data-act': act }, L(key, 'bl'), A(key, 'en caps'));
    b.addEventListener('click', run);
    this.add({ el: b, activate: run });
    return b;
  }
}
