// HUD (ui-mockup/hud.html): character chips, clock + weather, wanted blocks, cash/debt, objective receipt, minimap,
// vehicle plate + speed badge, subtitles, interaction prompt, toasts, radio chip. update() only writes the DOM when
// a displayed value changes (cached setters); lists re-render when their signature changes.
import type { ObjectiveView, Settings, UIView } from './types';
import { h, L, A, setText, setVis, setClass, setStyle, rebindLabel, replaceKids } from './dom';
import { icon, setIcon, type IconId } from './icons';
import { t, tAlt, getLang, groupInt, otherLang } from './i18n';
import { fmtClock, fmtDist, fmtMoney, fmtTimer, pad2, speakerColor, weekdayKey } from './format';
import { Minimap } from './minimap';
import type { MapContext } from './mapContext';

export interface ToastItem { id: number; kind: 'info' | 'money' | 'wanted' | 'message'; text: string; sub: string; born: number; amount?: number }
export const TOAST_MS = 4200;

const vclass = (kind: string | null): 'scooter' | 'car' | 'heavy' => (kind === 'scooter' || kind === 'policeScooter' ? 'scooter' : kind === 'bus' || kind === 'garbageTruck' ? 'heavy' : 'car');
const vicon = (kind: string | null): IconId => { const c = vclass(kind); return c === 'scooter' ? 'scooter' : c === 'heavy' ? 'bus' : 'car'; };

function hash(s: string): number { let x = 2166136261; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); } return x >>> 0; }

export class Hud {
  readonly el: HTMLElement;
  readonly minimap: Minimap;
  private readonly charKai: HTMLElement;
  private readonly charYun: HTMLElement;
  private readonly charKey = h('span', { class: 'key sm wide' });
  private readonly hpKai = h('span', { class: 'hp' }, h('i'));
  private readonly hpYun = h('span', { class: 'hp' }, h('i'));
  private readonly hurt = h('div', { class: 'hurt' });
  private readonly clockNum = h('span', { class: 'num' });
  private readonly dayZh = L('day.0', 'zh-day');
  private readonly dayEn = A('day.0', 'en caps');
  private readonly wxIc = icon('rain');
  private readonly wxZh = h('span', { class: 'zh' });
  private readonly wxEn = h('span', { class: 'en caps' });
  private readonly wanted: HTMLElement;
  private readonly pursuit: HTMLElement;
  private readonly pursuitZh = L('hud.pursuit');
  private readonly pursuitEn = A('hud.pursuit');
  private readonly blocks: HTMLElement[] = [];
  private readonly cash = h('span', { class: 'v' });
  private readonly debtRow: HTMLElement;
  private readonly debt = h('span', { class: 'v' });
  private readonly money: HTMLElement;
  private readonly obj: HTMLElement;
  private readonly objBrandZh = L('brand.allday');
  private readonly objBrandEn = A('brand.allday', 'en');
  private readonly objTitle = h('span', { class: 'num' });
  private readonly objItems = h('div', { class: 'items' });
  private readonly objTimer: HTMLElement;
  private readonly objTimerNum = h('span', { class: 'num' });
  private readonly objTotal: HTMLElement;
  private readonly objTotalNum = h('span', { class: 'num' });
  private readonly objFoot = h('span', { class: 'num code' });
  private objSig = '';
  private objDist: (HTMLElement | null)[] = [];
  private readonly ride: HTMLElement;
  private readonly vehIc = icon('scooter');
  private readonly vehZh = h('span', { class: 'zh' });
  private readonly vehEn = h('span', { class: 'en caps' });
  private readonly plate = h('span', { class: 'plateno' });
  private readonly condNum = h('span', { class: 'num' });
  private readonly bars: HTMLElement[] = [];
  private readonly badge: HTMLElement;
  private readonly speed = h('span', { class: 'num' });
  private readonly gripLbl: HTMLElement;
  private readonly gripVal = h('span', { class: 'num' });
  private readonly sub = h('section', { class: 'subs', 'aria-live': 'polite' });
  private subSig = '';
  private readonly prompt: HTMLElement;
  private readonly promptKey = h('span', { class: 'key' });
  private readonly promptZh = h('span', { class: 'zh' });
  private readonly pressL = L('hud.press', 'press');
  private readonly promptEn = h('span', { class: 'en caps' });
  private promptPos: [number, number] | null = null;
  /** Mounted by UIRoot above every layer, so toasts also show over menus. */
  readonly toastBox = h('section', { class: 'toasts', 'aria-live': 'polite' });
  private readonly toastEls = new Map<number, HTMLElement>();
  private readonly radio: HTMLElement;
  private readonly radioFreq = h('span', { class: 'freq num' });
  private readonly radioZh = h('span', { class: 'zh' });
  private readonly radioEn = h('span', { class: 'en caps' });
  private readonly radioKey = h('span', { class: 'key sm' });

  constructor(mc: MapContext, private readonly keyFor: (action: string) => string) {
    const chip = (id: 'kai' | 'yun') => h('div', { class: `char ${id}` },
      h('span', { class: 'code', 'data-k': `char.${id}.short`, text: t(`char.${id}.short`) }),
      h('span', null, L(`char.${id}`), A(`char.${id}.role`, 'en caps')));
    this.charKai = chip('kai');
    this.charYun = chip('yun');
    // health: a bar under the active character, and a red edge on the screen when one more knock means the clinic
    this.charKai.appendChild(this.hpKai); this.charYun.appendChild(this.hpYun);
    const chars = h('section', { class: 'chars' }, this.charKai, this.charYun, h('div', { class: 'char-key' }, this.charKey, L('hud.switch', 'en caps')));
    const clock = h('section', { class: 'clock' },
      h('div', { class: 'time' }, this.clockNum, h('span', { class: 'day' }, this.dayZh, this.dayEn)),
      h('div', { class: 'wx' }, h('span', { class: 'picto' }, this.wxIc), h('span', null, this.wxZh, this.wxEn)));
    for (let i = 0; i < 3; i++) this.blocks.push(h('div', { class: 'blk off' }, icon('beacon')));
    this.pursuit = h('div', { class: 'pursuit' }, h('i', { class: 'dot' }), h('span', null, this.pursuitZh, this.pursuitEn));
    this.wanted = h('section', { class: 'wanted' }, this.pursuit, h('div', { class: 'label' }, L('hud.wanted'), A('hud.wanted')), ...this.blocks);
    this.debtRow = h('div', { class: 'row debt' }, h('span', { class: 'lbl' }, L('hud.debt'), A('hud.debt')), h('span', { class: 'num' }, h('span', { class: 'cur', 'data-k': 'unit.currency', text: t('unit.currency') }), this.debt));
    this.money = h('section', { class: 'money' },
      h('div', { class: 'row cash' }, h('span', { class: 'lbl' }, L('hud.cash'), A('hud.cash')), h('span', { class: 'num' }, h('span', { class: 'cur', 'data-k': 'unit.currency', text: t('unit.currency') }), this.cash)),
      this.debtRow);
    this.objTimer = h('div', { class: 'timer' }, h('span', { class: 'lbl' }, icon('timer'), L('hud.timeLeft', 'zh'), A('hud.timeLeft', 'en caps')), this.objTimerNum);
    this.objTotal = h('div', { class: 'row total' }, h('span', null, L('hud.payout', 'zh'), ' ', A('hud.payout', 'en caps')), this.objTotalNum);
    this.obj = h('section', { class: 'receipt obj is-off' },
      h('div', { class: 'head' }, h('span', { class: 'logo' }, icon('allday')), h('span', { class: 'brand' }, this.objBrandZh, this.objBrandEn), L('hud.h24', 'h24')),
      h('div', { class: 'rule r-head' }),
      h('div', { class: 'row meta' }, h('span', null, L('hud.receipt', 'm-zh'), ' ', A('hud.receipt', 'muted caps')), this.objTitle),
      h('div', { class: 'rule r-meta' }),
      this.objItems,
      h('div', { class: 'rule r-timer' }),
      this.objTimer,
      h('div', { class: 'rule solid r-total' }),
      this.objTotal,
      h('div', { class: 'barcode' }),
      h('div', { class: 'foot' }, this.objFoot, L('hud.thanks', 'thanks')));
    for (let i = 0; i < 10; i++) this.bars.push(h('i'));
    this.gripLbl = h('span', null, L('hud.grip', 'g-zh'), ' ', A('hud.grip', 'en caps'));
    this.badge = h('div', { class: 'badge' },
      h('div', { class: 'band' }, L('hud.speed'), L('hud.kmh', 'code')),
      h('div', { class: 'field' }, this.speed),
      h('div', { class: 'gear' }, this.gripLbl, this.gripVal));
    this.ride = h('section', { class: 'ride is-off' },
      h('div', { class: 'veh plate' },
        h('div', { class: 'kind' }, h('span', { class: 'picto' }, this.vehIc), h('span', null, this.vehZh, this.vehEn)),
        this.plate,
        h('div', { class: 'cond' }, h('span', null, L('hud.condition'), A('hud.condition', 'en caps')), this.condNum),
        h('div', { class: 'bar' }, ...this.bars)),
      this.badge);
    this.prompt = h('section', { class: 'prompt is-off' },
      h('span', { class: 'keyzone' }, this.pressL, this.promptKey),
      h('span', { class: 'act' }, this.promptZh, this.promptEn),
      h('i', { class: 'tail' }));
    this.radio = h('section', { class: 'radio is-off' }, h('span', { class: 'picto' }, icon('radio')), this.radioFreq, h('span', { class: 'nm' }, this.radioZh, this.radioEn), this.radioKey);
    this.minimap = new Minimap(mc);
    this.el = h('div', { class: 'hud' }, this.hurt, chars, clock, this.wanted, this.money, this.obj, this.minimap.el, this.radio, this.ride, this.sub, this.prompt);
  }

  layout(u: number): void { this.minimap.layout(u); }

  update(v: UIView, dtMs: number, now: number, s: Settings): void {
    const p = v.player;
    // characters
    setClass(this.charKai, 'on', p.character === 'kai'); setClass(this.charKai, 'off', p.character !== 'kai');
    setClass(this.charYun, 'on', p.character === 'yun'); setClass(this.charYun, 'off', p.character !== 'yun');
    setText(this.charKey, this.keyFor('switchChar'));
    const hp = Math.max(0, Math.min(1, p.health));
    for (const [el, on] of [[this.hpKai, p.character === 'kai'], [this.hpYun, p.character === 'yun']] as const) {
      setVis(el, on);
      const bar = el.firstChild as HTMLElement;
      const wv = `${Math.round(hp * 100)}%`; if (bar.style.width !== wv) bar.style.width = wv;
      setClass(el, 'mid', hp < 0.6 && hp >= 0.35); setClass(el, 'low', hp < 0.35);
    }
    const hurtA = hp < 0.45 ? ((0.45 - hp) / 0.45 * 0.7).toFixed(2) : '0';
    if (this.hurt.style.opacity !== hurtA) this.hurt.style.opacity = hurtA;
    setClass(this.hurt, 'pulse', hp < 0.3);
    // clock + weather
    setText(this.clockNum, fmtClock(v.time.hours));
    const dk = weekdayKey(v.time.day);
    rebindLabel(this.dayZh, dk); rebindLabel(this.dayEn, dk);
    const night = v.time.hours < 6 || v.time.hours >= 18.5;
    const wk = v.time.weather;
    setIcon(this.wxIc, wk === 'clear' ? (night ? 'moon' : 'sun') : wk === 'cloudy' ? 'cloud' : wk === 'storm' ? 'storm' : 'rain');
    const wet = p.wetGripPct <= -5;
    const wx = (lang: 'zh-TW' | 'en') => t(`weather.${wk}`, undefined, lang) + (wet ? ` · ${t('weather.wet', undefined, lang)}` : '');
    setText(this.wxZh, wx(getLang()));
    setText(this.wxEn, wx(otherLang()));
    // wanted
    const w = v.wanted;
    setVis(this.wanted, w.level > 0);
    if (w.level > 0) {
      this.blocks.forEach((b, i) => { setClass(b, 'on', i < w.level); setClass(b, 'off', i >= w.level); });
      setVis(this.pursuit, w.pursuit || w.searching);
      setClass(this.pursuit, 'search', !w.pursuit && w.searching);
      const pk = w.pursuit ? 'hud.pursuit' : 'hud.searching';
      rebindLabel(this.pursuitZh, pk); rebindLabel(this.pursuitEn, pk);
    }
    // money
    setText(this.cash, groupInt(p.money));
    setVis(this.debtRow, p.debt > 0);
    setText(this.debt, groupInt(p.debt));
    // objective receipt
    // in a vehicle the slip is always compact: the speed badge and vehicle plate share the right column
    this.updateObjective(v.objective, v, p.mode === 'vehicle');
    // vehicle
    const inVeh = p.mode === 'vehicle';
    setVis(this.ride, inVeh);
    if (inVeh) {
      setIcon(this.vehIc, vicon(p.vehicleKind));
      setText(this.vehZh, p.vehicleNameKey ? t(p.vehicleNameKey) : t(`vclass.${vclass(p.vehicleKind)}`));
      setText(this.vehEn, tAlt(`vclass.${vclass(p.vehicleKind)}`));
      setText(this.plate, p.plate ?? '');
      setVis(this.plate, !!p.plate);
      const cond = Math.max(0, Math.min(1, p.vehicleCondition));
      const pct = Math.round(cond * 100);
      setText(this.condNum, `${pct}%`);
      const filled = Math.round(cond * 10);
      this.bars.forEach((b, i) => { setClass(b, 'f', i < filled && cond > 0.3); setClass(b, 'w', i < filled && cond <= 0.3); });
      setText(this.speed, String(Math.min(999, Math.round(p.speedKmh))).padStart(3, '0'));
      setClass(this.badge, 'yun', p.character === 'yun');
      const wg = p.wetGripPct <= -1;
      setVis(this.gripLbl, true);
      rebindLabel(this.gripLbl.firstElementChild as HTMLElement, wg ? 'hud.grip' : 'hud.gripDry');
      rebindLabel(this.gripLbl.lastElementChild as HTMLElement, wg ? 'hud.grip' : 'hud.gripDry');
      setText(this.gripVal, wg ? `−${Math.abs(Math.round(p.wetGripPct))}%` : '');
    }
    // radio chip (only audible in a vehicle)
    const r = v.radio;
    const showRadio = inVeh && r.station !== null && !!r.nameKey;
    setVis(this.radio, showRadio);
    if (showRadio) {
      setText(this.radioFreq, r.freq ?? '');
      setText(this.radioZh, t(r.nameKey!)); setText(this.radioEn, tAlt(r.nameKey!));
      setText(this.radioKey, this.keyFor('radio'));
    }
    this.updateSubs(v, now, s);
    this.updatePrompt(v, dtMs);
    this.minimap.update(v, dtMs);
  }

  private updateObjective(o: ObjectiveView | null, v: UIView, compact: boolean): void {
    setVis(this.obj, !!o);
    if (!o) { this.objSig = ''; return; }
    setClass(this.obj, 'compact', compact);
    const sig = `${getLang()}|${o.id}|${o.titleKey}|${JSON.stringify(o.vars ?? null)}|${o.storeKey ?? ''}|${o.lines.map((l) => `${l.key}:${l.state}:${JSON.stringify(l.vars ?? null)}`).join(';')}`;
    if (sig !== this.objSig) {
      this.objSig = sig;
      const store = o.storeKey ?? 'brand.allday';
      rebindLabel(this.objBrandZh, store); rebindLabel(this.objBrandEn, store);
      setText(this.objTitle, t(o.titleKey, o.vars));
      this.objDist = [];
      const shown = o.lines.slice(0, 5);
      replaceKids(this.objItems, shown.map((l, i) => {
        const cls = l.state === 'done' ? 'done' : l.state === 'active' ? 'now' : l.state === 'optional' ? 'opt' : 'todo';
        const box = h('span', { class: 'box' }, l.state === 'done' ? icon('check') : l.state === 'active' ? icon('play') : null);
        const right = h('span', { class: 'r' }, l.state === 'done' ? t('hud.done') : l.state === 'optional' ? t('hud.optional') : '');
        this.objDist.push(l.state === 'active' || l.state === 'todo' ? right : null);
        return h('div', { class: `item ${cls}` }, box,
          h('span', null, h('span', { class: 't' }, h('span', { class: 'no' }, pad2(i + 1)), ...keepParen(t(l.key, l.vars))), h('span', { class: 'en' }, tAlt(l.key, l.vars))),
          right);
      }));
      const code = (hash(o.id) % 9000) + 1000;
      setText(this.objFoot, `TR-${code}-${fmtClock(v.time.hours).replace(':', '')}`);
    }
    o.lines.slice(0, 5).forEach((l, i) => {
      const el = this.objDist[i];
      if (el) { setClass(el, 'num', l.distM !== undefined); setText(el, l.distM !== undefined ? fmtDist(l.distM) : ''); }
    });
    setVis(this.objTimer, o.timerS !== undefined);
    if (o.timerS !== undefined) { setText(this.objTimerNum, fmtTimer(o.timerS)); setClass(this.objTimer, 'low', o.timerS < 30); }
    setVis(this.objTotal, o.payout !== undefined);
    if (o.payout !== undefined) setText(this.objTotalNum, fmtMoney(o.payout));
  }

  private updateSubs(v: UIView, now: number, s: Settings): void {
    const live = s.subtitles ? v.subtitles.filter((x) => x.untilMs > now).slice(-2) : [];
    setClass(this.sub, 's-small', s.subtitleSize === 'small');
    setClass(this.sub, 's-large', s.subtitleSize === 'large');
    const sig = `${getLang()}|${live.map((x) => `${x.speakerKey}|${x.key}|${JSON.stringify(x.vars ?? null)}|${x.untilMs}`).join('§')}`;
    if (sig === this.subSig) return;
    this.subSig = sig;
    replaceKids(this.sub, live.map((x) => h('div', { class: 'sub' },
      h('span', { class: `spk bg-${speakerColor(x.speakerKey)}` }, h('span', { class: 'zh' }, t(x.speakerKey)), h('span', { class: 'en caps' }, tAlt(x.speakerKey))),
      h('p', null, t(x.key, x.vars)))));
  }

  private updatePrompt(v: UIView, dtMs: number): void {
    const pr = v.prompt;
    setVis(this.prompt, !!pr);
    if (!pr) { this.promptPos = null; return; }
    setText(this.promptKey, pr.keyLabel);
    this.prompt.classList.toggle('nokey', !pr.keyLabel);   // an instruction, not a key to press
    rebindLabel(this.pressL, pr.hold ? 'hud.hold' : 'hud.press');   // 「按住 F 下車」: getting off is a short hold
    setText(this.promptZh, t(pr.key, pr.vars));
    setText(this.promptEn, tAlt(pr.key, pr.vars));
    const target: [number, number] = pr.screen ? [Math.min(0.92, Math.max(0.08, pr.screen[0])), Math.min(0.85, Math.max(0.2, pr.screen[1]))] : [0.5, 0.7];
    if (!this.promptPos) this.promptPos = [...target];
    const a = 1 - Math.exp(-Math.min(0.1, dtMs / 1000) * 14);
    this.promptPos[0] += (target[0] - this.promptPos[0]) * a;
    this.promptPos[1] += (target[1] - this.promptPos[1]) * a;
    const x = Math.round(this.promptPos[0] * window.innerWidth), y = Math.round(this.promptPos[1] * window.innerHeight);
    setStyle(this.prompt, 'transform', `translate(calc(${x}px - 60 * var(--tr-u)), calc(${y}px - 100% - 14 * var(--tr-u)))`);
  }

  /** Toast list is owned by UIRoot (view toasts + UI-generated ones); this only syncs DOM nodes. */
  syncToasts(items: readonly ToastItem[], now: number): void {
    const keep = new Set<number>();
    for (const it of items) {
      keep.add(it.id);
      let el = this.toastEls.get(it.id);
      if (!el) {
        el = h('div', { class: `toast t-${it.kind}` }, h('span', { class: 'tag' }), h('span', { class: 'tx' }, h('span', { class: 'zh' }, it.text), it.sub && it.sub !== it.text ? h('span', { class: 'en' }, it.sub) : null));
        this.toastEls.set(it.id, el);
        this.toastBox.prepend(el);
      }
      setClass(el, 'out', now - it.born > TOAST_MS - 350);
    }
    for (const [id, el] of this.toastEls) if (!keep.has(id)) { el.remove(); this.toastEls.delete(id); }
  }

  setPhoneOpen(open: boolean): void { setClass(this.el, 'phone-open', open); }
}

/** A receipt line may wrap before a full-width parenthesis, never inside it (art M1: 「（餐點完好度／100%）」). */
function keepParen(text: string): (string | HTMLElement)[] {
  const i = text.indexOf(String.fromCharCode(0xff08));   // full-width opening parenthesis
  return i <= 0 ? [text] : [text.slice(0, i), h('span', { class: 'nb' }, text.slice(i))];
}
