// UIRoot: owns the DOM UI layers inside #ui-root (HUD, phone, menus), the settings (persisted, applied through
// UIActions), toasts, the UI scale (--tr-u = min(vh/1080, vw/1920)) and the keyboard layer for menus.
// The game calls update(view, dtMs) once per rendered frame; nothing here reads the sim.
import { ActivityOverlay } from './activity';
import './tokens.css';
import './base.css';
import './hud.css';
import './phone.css';
import './menu.css';
import type { I18nVars, Settings, UIActions, UIView } from './types';
import { Hud, TOAST_MS, type ToastItem } from './hud';
import { Phone, APP_IDS, type AppId } from './phone';
import { Menus, type Screen } from './menus';
import { MapContext } from './mapContext';
import { injectIconSprite } from './icons';
import { h, relabel, setClass } from './dom';
import { getLang, onLangChange, setLang, t, tAlt } from './i18n';
import { cloneSettings, saveSettings } from './settings';
import { fmtClock, keyLabel } from './format';

export type { Screen } from './menus';

export interface UIRootOptions { version?: string; container?: HTMLElement }
/** Debug overlay merged over the game's view (window.__ui.mock): preview states whose systems do not exist yet. */
export type UIMock = Partial<Omit<UIView, 'player'>> & { player?: Partial<UIView['player']> };

export class UIRoot {
  onSettingsChanged?: (s: Settings) => void;
  readonly root: HTMLElement;
  readonly hud: Hud;
  readonly phone: Phone;
  readonly menus: Menus;
  private settings: Settings;
  private screen: Screen = 'hud';
  private view: UIView | null = null;
  private toasts: ToastItem[] = [];
  private fadeEl!: HTMLElement;
  private activity!: ActivityOverlay;
  private lastFade = 0;
  private toastId = 1;
  private readonly viewToasts = new Set<string>();
  private prev: { money: number; char: string; wanted: number; msgs: number } | null = null;
  private radioPending = false;
  private readonly frameMs: number[] = [];
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private mock: UIMock | null = null;
  private raw: UIView | null = null;
  private benching = false;

  constructor(private readonly actions: UIActions, settings: Settings, opts: UIRootOptions = {}) {
    injectIconSprite();
    this.settings = cloneSettings(settings);
    setLang(this.settings.lang);
    document.documentElement.lang = this.settings.lang === 'en' ? 'en' : 'zh-Hant-TW';
    const mc = new MapContext(actions.mapData());
    const keyFor = (a: string): string => keyLabel(this.bindings()[a]?.[0]);
    this.hud = new Hud(mc, keyFor);
    this.phone = new Phone(mc, actions, keyFor, (k, v) => this.toast(k, v, 'info'));
    this.menus = new Menus({
      actions, version: opts.version ?? '0.1.0',
      settings: () => this.settings, commit: (p) => this.commit(p), go: (s) => this.show(s),
      bindings: () => this.bindings(), toast: (k, v) => this.toast(k, v, 'info'), statusLine: () => this.statusLine(),
    });
    const catcher = h('div', { class: 'phone-catch' });
    this.fadeEl = h('div', { class: 'tr-fade' });
    this.fadeEl.style.cssText = 'position:fixed;inset:0;background:#000;opacity:0;pointer-events:none;z-index:50;';
    this.activity = new ActivityOverlay(actions);
    this.root = h('div', { class: 'tr-ui' }, this.hud.el, this.activity.el, catcher, this.phone.el, this.menus.el, this.hud.toastBox, this.fadeEl);
    (opts.container ?? document.getElementById('ui-root') ?? document.body).append(this.root);
    window.addEventListener('resize', () => this.layout());
    window.addEventListener('pagehide', () => { if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; saveSettings(this.settings); } });
    window.addEventListener('keydown', this.onKey, { capture: true });
    onLangChange(() => { relabel(this.root); this.menus.render(true); });
    this.layout();
    actions.applySettings(cloneSettings(this.settings));
    mc.prewarm();
    this.installDebug();
  }

  get currentScreen(): Screen { return this.screen; }
  get currentSettings(): Settings { return cloneSettings(this.settings); }

  show(screen: Screen): void {
    // leaving the title (新遊戲 / 繼續) swaps the whole game state: no money / wanted toasts for that jump
    if (this.screen === 'title' && screen !== 'title') this.prev = null;
    this.screen = screen;
    if (screen !== 'hud') { this.togglePhone(false); this.releasePointer(); }
    this.actions.pause(screen !== 'hud');
    this.menus.show(screen);
    setClass(this.root, 'menu-open', screen !== 'hud');
    setClass(this.root, 'title-open', screen === 'title');
  }

  /** Game actions routed from InputManager.onAction (phone / pause / map / radio). */
  handleAction(a: string): void {
    if (this.menus.capture) return;
    if (a === 'pause') {
      if (this.screen === 'hud') { if (this.phone.isOpen) this.togglePhone(false); else this.show('pause'); }
      else this.menus.back();
    } else if (this.screen !== 'hud') return;
    else if (a === 'phone') this.togglePhone();
    else if (a === 'map') { if (this.phone.isOpen && this.phone.app === 'map') this.togglePhone(false); else this.togglePhone(true, 'map'); }
    else if (a === 'radio') this.cycleRadio();
  }

  /** Debug/bot entry point (window.__ui.press). */
  press(key: string): void {
    if (key === 'back') { if (this.screen === 'hud') this.togglePhone(false); else this.menus.back(); return; }
    this.handleAction(key);
  }

  togglePhone(open?: boolean, app?: AppId): void {
    const want = open ?? !this.phone.isOpen;
    if (want && this.screen !== 'hud') return;
    this.phone.toggle(want, app);
    this.hud.setPhoneOpen(this.phone.isOpen);
    setClass(this.root, 'phone-open', this.phone.isOpen);
    if (this.phone.isOpen) this.releasePointer();
  }

  update(view: UIView, dtMs: number): void {
    const t0 = performance.now();
    this.raw = view;
    const fade = Math.max(0, Math.min(1, view.fade ?? 0));
    if (fade !== this.lastFade) { this.fadeEl.style.opacity = String(fade); this.lastFade = fade; }
    if (this.mock) view = { ...view, ...this.mock, player: { ...view.player, ...this.mock.player } };
    this.view = view;
    this.autoToasts(view, t0);
    this.toasts = this.toasts.filter((x) => t0 - x.born < TOAST_MS);
    this.activity.update(view);
    if (this.screen === 'hud') {
      this.hud.update(view, dtMs, t0, this.settings);
      this.phone.update(view, t0);
    }
    this.hud.syncToasts(this.toasts, t0);
    if (this.benching) return;
    const ms = performance.now() - t0;
    this.frameMs.push(ms);
    if (this.frameMs.length > 120) this.frameMs.shift();
  }

  /** Show a toast (UI-generated). */
  toast(key: string, vars?: I18nVars, kind: ToastItem['kind'] = 'info', born = performance.now()): void {
    this.toasts.push({ id: this.toastId++, kind, text: t(key, vars), sub: tAlt(key, vars), born });
    if (this.toasts.length > 4) this.toasts.splice(0, this.toasts.length - 4);
  }

  // ------------------------------------------------------------------ internals
  private bindings(): Record<string, string[]> { return this.actions.bindings?.() ?? this.settings.bindings; }

  private commit(patch: Partial<Settings>): void {
    const prevLang = this.settings.lang;
    this.settings = cloneSettings({ ...this.settings, ...patch, volumes: { ...this.settings.volumes, ...(patch.volumes ?? {}) }, bindings: patch.bindings ?? this.settings.bindings });
    this.actions.applySettings(cloneSettings(this.settings));
    if (this.settings.lang !== prevLang) { setLang(this.settings.lang); this.toast('toast.lang'); }
    this.onSettingsChanged?.(cloneSettings(this.settings));
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => { this.saveTimer = null; saveSettings(this.settings); }, 250);
  }

  private layout(): void {
    const u = Math.max(0.3, Math.min(window.innerHeight / 1080, window.innerWidth / 1920));
    document.documentElement.style.setProperty('--tr-u', `${u}px`);
    this.hud.layout(u);
    this.phone.layout(u);
  }

  private releasePointer(): void { if (document.pointerLockElement) document.exitPointerLock?.(); }

  private cycleRadio(): void {
    const cur = this.view?.radio.station ?? null;
    const next = cur === null ? 0 : cur === 0 ? 1 : null;
    this.actions.setRadio(next);
    this.radioPending = true;
  }

  private statusLine(): string {
    const v = this.view;
    if (!v) return '';
    const street = getLang() === 'en' ? v.player.streetEn || v.player.streetZh : v.player.streetZh;
    return `${fmtClock(v.time.hours)} ${t(`weather.${v.time.weather}`)} · ${t('place.wanhua')} ${street}`.trim();
  }

  /** Toasts for wanted changes, income and new messages (M1-UI-009), plus the view's own toast list. */
  private autoToasts(v: UIView, now: number): void {
    const p = v.player;
    const msgs = v.phone.messages.length;
    const prev = this.prev;
    if (prev) {
      if (prev.char === p.character && p.money !== prev.money) {
        const d = p.money - prev.money;
        const last = this.toasts[this.toasts.length - 1];
        const merged = last && last.kind === 'money' && now - last.born < 1500 && last.amount !== undefined && Math.sign(last.amount) === Math.sign(d);
        if (merged) { this.toasts.pop(); this.moneyToast(last.amount! + d, now); } else this.moneyToast(d, now);
      }
      if (v.wanted.level !== prev.wanted) {
        if (v.wanted.level === 0) this.toast('toast.wantedClear', undefined, 'wanted', now);
        else this.toast(v.wanted.level > prev.wanted ? 'toast.wantedUp' : 'toast.wantedDown', { level: v.wanted.level }, 'wanted', now);
      }
      if (msgs > prev.msgs) {
        const m = [...v.phone.messages].reverse().find((x) => !x.mine);
        if (m) {
          // a plain line is passed by key so each language of the bilingual toast resolves its own text; lines with
          // variables are resolved here (both toast lines then show the current language rather than mixing two)
          const text = [...t(m.key, m.vars)];
          const short = text.length > 22 ? `${text.slice(0, 21).join('')}…` : text.join('');
          this.toast('toast.message', { from: `@${m.fromKey}`, text: m.vars && Object.keys(m.vars).length ? short : `@${m.key}` }, 'message', now);
        }
      }
    }
    this.prev = { money: p.money, char: p.character, wanted: v.wanted.level, msgs };
    for (const tv of v.toasts) {
      const id = `${tv.key}|${tv.atMs}|${tv.vars ? JSON.stringify(tv.vars) : ''}`;
      if (this.viewToasts.has(id)) continue;
      this.viewToasts.add(id);
      if (this.viewToasts.size > 200) this.viewToasts.delete(this.viewToasts.values().next().value as string);
      const born = tv.atMs <= now && now - tv.atMs < TOAST_MS ? tv.atMs : now;
      if (now - born < TOAST_MS) this.toast(tv.key, tv.vars, tv.kind, born);
    }
    if (this.radioPending && v.radio) {
      this.radioPending = false;
      if (v.radio.station === null || !v.radio.nameKey) this.toast('toast.radioOff');
      else this.toast('toast.radio', { freq: v.radio.freq ?? '', name: `@${v.radio.nameKey}` });
    }
  }

  private moneyToast(d: number, now: number): void {
    this.toast(d > 0 ? 'toast.money' : 'toast.spend', { amount: Math.abs(d) }, d > 0 ? 'money' : 'info', now);
    this.toasts[this.toasts.length - 1].amount = d;
  }

  private onKey = (e: KeyboardEvent): void => {
    if (this.menus.capture) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) this.menus.captureKey(e.code);
      return;
    }
    if (this.screen !== 'hud') {
      e.preventDefault(); e.stopImmediatePropagation();
      const nav = e.code.startsWith('Arrow') || e.code === 'KeyA' || e.code === 'KeyD' || e.code === 'KeyW' || e.code === 'KeyS';
      if (e.repeat && !nav) return;
      this.menus.onKey(e.code);
      return;
    }
    if (this.phone.isOpen && /^Digit[1-4]$/.test(e.code)) {
      e.preventDefault(); e.stopImmediatePropagation();
      this.phone.selectApp(APP_IDS[Number(e.code.slice(5)) - 1]);
    }
  };

  private installDebug(): void {
    const api = {
      press: (key: string) => this.press(key),
      show: (s: Screen) => this.show(s),
      /** Activate a menu item / settings control by its data-act (e.g. 'settings', 'tab-audio', 'resume'). */
      select: (act: string) => this.menus.activate(act),
      app: (id: AppId) => { this.togglePhone(true, id); },
      state: () => ({ screen: this.screen, phone: { open: this.phone.isOpen, app: this.phone.app }, tab: this.menus.tab, capture: this.menus.capture, lang: getLang(), toasts: this.toasts.map((x) => x.text) }),
      settings: () => cloneSettings(this.settings),
      mock: (m: UIMock | null) => { this.mock = m; },
      /** Steady-state cost: re-run update() n times on the last view (forces a full minimap redraw each time). */
      bench: (n = 60) => {
        const v = this.raw;
        if (!v) return null;
        this.benching = true;
        this.update(v, 16.7);
        const t0 = performance.now();
        for (let i = 0; i < n; i++) this.update(v, 16.7);
        const avgMs = Math.round(((performance.now() - t0) / n) * 1000) / 1000;
        this.benching = false;
        return { n, avgMs };
      },
      view: () => this.view,
      /** What the maps drew last frame (street names, rotation, markers) — canvases can't be read from the DOM. */
      maps: () => ({ minimap: this.hud.minimap.debug(), phone: this.phone.map.debug() }),
      perf: () => {
        const a = this.frameMs;
        const avg = a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
        return { frames: a.length, avgMs: Math.round(avg * 1000) / 1000, maxMs: Math.round(Math.max(0, ...a) * 1000) / 1000 };
      },
    };
    (window as unknown as { __ui: typeof api }).__ui = api;
  }
}
