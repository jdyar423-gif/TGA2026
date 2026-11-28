// Tiny DOM toolkit for the UI: element builder, cached setters (no DOM write when the value is unchanged) and
// i18n-bound labels that relabel() re-translates after a language switch.
import type { I18nVars } from './types';
import { t, tAlt } from './i18n';

export type Child = Node | string | number | null | undefined | false;
export type Props = Record<string, unknown> | null | undefined;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Props, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = String(v);
      else if (k === 'text') el.textContent = String(v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  appendAll(el, children);
  return el;
}

export function appendAll(el: Element, children: (Child | Child[])[]): void {
  for (const c of children) {
    if (Array.isArray(c)) appendAll(el, c);
    else if (c === null || c === undefined || c === false) continue;
    else el.append(typeof c === 'number' ? String(c) : c);
  }
}

/** Replace all children (used when a list's signature changes, never per frame). */
export function replaceKids(el: Element, ...children: (Child | Child[])[]): void {
  el.textContent = '';
  appendAll(el, children);
}

const TXT = new WeakMap<Node, string>();
export function setText(el: Node, s: string): void {
  if (TXT.get(el) === s) return;
  TXT.set(el, s);
  el.textContent = s;
}

const CLS = new WeakMap<Element, Record<string, boolean>>();
export function setClass(el: Element, name: string, on: boolean): void {
  let m = CLS.get(el);
  if (!m) { m = {}; CLS.set(el, m); }
  if (m[name] === on) return;
  m[name] = on;
  el.classList.toggle(name, on);
}
/** Show/hide with the .is-off utility class (display: none). */
export function setVis(el: Element, on: boolean): void { setClass(el, 'is-off', !on); }

const STY = new WeakMap<Element, Record<string, string>>();
export function setStyle(el: HTMLElement | SVGElement, prop: string, value: string): void {
  let m = STY.get(el);
  if (!m) { m = {}; STY.set(el, m); }
  if (m[prop] === value) return;
  m[prop] = value;
  el.style.setProperty(prop, value);
}

const ATTR = new WeakMap<Element, Record<string, string>>();
export function setAttr(el: Element, name: string, value: string): void {
  let m = ATTR.get(el);
  if (!m) { m = {}; ATTR.set(el, m); }
  if (m[name] === value) return;
  m[name] = value;
  el.setAttribute(name, value);
}

/** Primary label in the current language (re-translated by relabel()). */
export function L(key: string, cls = 'zh', vars?: I18nVars, tag: 'span' | 'b' | 'p' | 'div' | 'h3' | 'h1' = 'span'): HTMLElement {
  const el = h(tag, { class: cls, 'data-k': key, 'data-v': vars ? JSON.stringify(vars) : undefined });
  setText(el, t(key, vars));
  return el;
}

/** Secondary label in the other language (bilingual signage). Hidden when identical to the primary text. */
export function A(key: string, cls = 'en caps', vars?: I18nVars): HTMLElement {
  const el = h('span', { class: cls, 'data-ka': key, 'data-v': vars ? JSON.stringify(vars) : undefined });
  fillAlt(el, key, vars);
  return el;
}

function fillAlt(el: HTMLElement, key: string, vars?: I18nVars): void {
  const s = tAlt(key, vars);
  setText(el, s);
  setVis(el, s !== t(key, vars) && s !== '');
}

/** Update a bound label's key/vars in place (e.g. weather or character chips). */
export function rebindLabel(el: HTMLElement, key: string, vars?: I18nVars): void {
  const v = vars ? JSON.stringify(vars) : '';
  const alt = el.dataset.ka !== undefined;
  if ((alt ? el.dataset.ka : el.dataset.k) === key && (el.dataset.v ?? '') === v) return;
  if (alt) el.dataset.ka = key; else el.dataset.k = key;
  if (v) el.dataset.v = v; else delete el.dataset.v;
  if (alt) fillAlt(el, key, vars); else setText(el, t(key, vars));
}

/** Re-translate every bound label under root (after setLang). */
export function relabel(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('[data-k]').forEach((el) => {
    const v = el.dataset.v ? (JSON.parse(el.dataset.v) as I18nVars) : undefined;
    setText(el, t(el.dataset.k!, v));
  });
  root.querySelectorAll<HTMLElement>('[data-ka]').forEach((el) => {
    const v = el.dataset.v ? (JSON.parse(el.dataset.v) as I18nVars) : undefined;
    fillAlt(el, el.dataset.ka!, v);
  });
}

/** Device-pixel-aware canvas sizing; returns true when the backing store changed. */
export function fitCanvas(c: HTMLCanvasElement, cssW: number, cssH: number): boolean {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.round(cssW * dpr)), hh = Math.max(1, Math.round(cssH * dpr));
  if (c.width === w && c.height === hh) return false;
  c.width = w; c.height = hh;
  return true;
}
