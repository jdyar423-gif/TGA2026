// 芭樂機 Guava Phone (ui-mockup/phone.html): slides in at the right edge; the world keeps running. Apps: 01 地圖 (map,
// waypoint), 02 訊息 (threads), 03 鄉民夜市 BBS (boards, push/boo, replies), 04 飽嗝外送 BURP (offers, active order).
// Panes re-render only when their data signature changes; countdowns update in place.
import type { DeliveryOfferView, I18nVars, UIActions, UIView } from './types';
import { h, L, A, setText, setVis, setClass, setStyle, replaceKids, rebindLabel } from './dom';
import { icon, setIcon, type IconId } from './icons';
import { t, tAlt, tOr, getLang } from './i18n';
import { fmtClock, fmtDist, fmtGameMin, fmtMoney, fmtTimer, bbsScore, speakerColor } from './format';
import { PhoneMap, markerFilter, type MapFilter } from './phoneMap';
import type { MapContext } from './mapContext';

export type AppId = 'map' | 'messages' | 'bbs' | 'burp';
export const APP_IDS: readonly AppId[] = ['map', 'messages', 'bbs', 'burp'];
const APPS: Record<AppId, { key: string; short: string; ic: IconId; col: 'bl' | 'g' | 'br' | 'o' }> = {
  map: { key: 'app.map', short: 'app.map', ic: 'map', col: 'bl' },
  messages: { key: 'app.messages', short: 'app.messages', ic: 'chat', col: 'g' },
  bbs: { key: 'app.bbs', short: 'app.bbs.short', ic: 'board', col: 'br' },
  burp: { key: 'app.burp', short: 'app.burp.short', ic: 'bowl', col: 'o' },
};
const BOARDS = ['gossip', 'wanhua', 'ximen'] as const;
const FILTERS: [MapFilter, string][] = [['all', 'map.filter.all'], ['story', 'map.filter.story'], ['delivery', 'map.filter.delivery'], ['side', 'map.filter.side'], ['places', 'map.filter.places']];

const charId = (key: string): string => key.replace(/^char\./, '').split('.')[0];
const avatarText = (key: string): string => (key.startsWith('char.') ? tOr(`char.${charId(key)}.short`, [...t(key)][0] ?? '?') : [...t(key)][0] ?? '?');

export class Phone {
  readonly el: HTMLElement;
  isOpen = false;
  app: AppId = 'map';
  readonly map: PhoneMap;
  private readonly statusTime = h('span', { class: 'num' });
  private readonly head: HTMLElement;
  private readonly headIc: SVGSVGElement;
  private readonly headZh = L('app.map');
  private readonly headEn = A('app.map', 'en caps');
  private readonly headRight = h('span', { class: 'right' });
  private readonly panes = {} as Record<AppId, HTMLElement>;
  private readonly dock = {} as Record<AppId, HTMLElement>;
  private readonly unread = h('b', { class: 'ubadge is-off' });
  private readonly hint = h('div', { class: 'phone-hint' });
  private readonly filterEls = {} as Record<MapFilter, { el: HTMLElement; n: HTMLElement }>;
  private readonly cur = h('div', { class: 'lcur' });
  private curSig = '';
  private readonly curTimer = h('span', { class: 'num big' });
  private readonly clearBtn: HTMLButtonElement;
  private thread: string | null = null;
  private msgSig = '';
  private readonly msgBox = h('div', { class: 'msgs-wrap' });
  private board: string = 'ximen';
  private post: number | null = null;
  private bbsSig = '';
  private readonly bbsBox = h('div', { class: 'bbs-body' });
  private readonly boardsEl = h('div', { class: 'boards' });
  private seenPost: Record<string, number> = {};
  private burpSig = '';
  private readonly burpBox = h('div', { class: 'burp-body' });
  private burpLive: { timer: HTMLElement; prog: HTMLElement; dist: HTMLElement; del: DeliveryOfferView } | null = null;
  private headSig = '';

  constructor(mc: MapContext, private readonly actions: UIActions, private readonly keyFor: (a: string) => string,
    private readonly notify: (key: string, vars?: I18nVars) => void) {
    this.map = new PhoneMap(mc, (x, z) => { this.actions.setWaypoint(x, z); this.notify('toast.waypoint'); });
    this.headIc = icon('map');
    this.head = h('header', { class: 'apphead bg-bl' }, h('span', { class: 'picto' }, this.headIc), h('span', null, this.headZh, this.headEn), this.headRight);
    // --- map pane
    const filters = h('div', { class: 'filters' }, FILTERS.map(([f, key]) => {
      const n = h('b', { class: 'cnt' });
      const el = h('button', { class: `f${f === 'all' ? ' on' : ''}`, type: 'button', onclick: () => this.setFilter(f) }, L(key, 'fl'), n);
      this.filterEls[f] = { el, n };
      return el;
    }));
    this.clearBtn = h('button', { class: 'pbtn', type: 'button', onclick: () => { this.actions.clearWaypoint(); this.notify('toast.waypointCleared'); this.map.invalidate(); } }, icon('pin'), L('map.clear', 'bl'));
    const recenter = h('button', { class: 'pbtn', type: 'button', onclick: () => { const v = this.lastView; if (v) this.map.recenter(v.player.x, v.player.z); } }, icon('nav'), L('map.center', 'bl'));
    this.panes.map = h('div', { class: 'pane p-map' }, filters, this.map.el,
      h('div', { class: 'legend' }, this.cur, h('div', { class: 'rule' }), h('div', { class: 'pbtns' }, recenter, this.clearBtn), L('map.hint', 'hint', undefined, 'div')));
    // --- messages / bbs / burp panes (content rendered on data change)
    this.panes.messages = h('div', { class: 'pane p-msg' }, this.msgBox);
    this.panes.bbs = h('div', { class: 'pane p-bbs bbs' }, this.boardsEl, this.bbsBox, h('div', { class: 'bbs-foot' }, L('bbs.hint', 'hint')));
    this.panes.burp = h('div', { class: 'pane p-burp' }, this.burpBox);
    for (const id of APP_IDS) {
      const a = APPS[id];
      this.dock[id] = h('button', { class: 'dk', type: 'button', onclick: () => this.selectApp(id) }, h('span', { class: `t bg-${a.col}` }, icon(a.ic)), L(a.short, 'dl'), id === 'messages' ? this.unread : null);
    }
    const status = h('div', { class: 'status' }, this.statusTime, h('span', { class: 'cam' }, h('i')),
      h('span', { class: 'sys' }, h('span', { class: 'sig' }, h('i'), h('i'), h('i'), h('i')), L('phone.net', 'net'), h('span', { class: 'bat' }, h('i'))));
    const screen = h('div', { class: 'screen' }, status, this.head, h('div', { class: 'content' }, ...APP_IDS.map((id) => this.panes[id])),
      h('nav', { class: 'dock' }, ...APP_IDS.map((id) => this.dock[id])), h('i', { class: 'home-ind' }));
    this.el = h('div', { class: 'phone-wrap', 'aria-hidden': 'true' }, this.hint, h('article', { class: 'phone' }, screen));
    this.selectApp('map');
  }

  private lastView: UIView | null = null;

  layout(u: number): void { this.map.layout(u); }

  toggle(open = !this.isOpen, app?: AppId): void {
    if (app) this.selectApp(app);
    if (open === this.isOpen) return;
    this.isOpen = open;
    setClass(this.el, 'open', open);
    this.el.setAttribute('aria-hidden', open ? 'false' : 'true');
    if (open) { this.map.invalidate(); this.msgSig = ''; this.bbsSig = ''; this.burpSig = ''; }
  }

  selectApp(id: AppId): void {
    this.app = id;
    for (const a of APP_IDS) { setVis(this.panes[a], a === id); setClass(this.dock[a], 'on', a === id); }
    const d = APPS[id];
    this.head.className = `apphead bg-${d.col}`;
    setIcon(this.headIc, d.ic);
    rebindLabel(this.headZh, d.key); rebindLabel(this.headEn, d.key);
    this.headSig = '';
    if (id === 'map') this.map.invalidate();
  }

  private setFilter(f: MapFilter): void {
    this.map.filter = f;
    for (const [k] of FILTERS) setClass(this.filterEls[k].el, 'on', k === f);
    this.map.invalidate();
  }

  update(v: UIView, now: number): void {
    this.lastView = v;
    setText(this.hint, t('phone.hint', { key: this.keyFor('phone') }));
    const unread = v.phone.unread;
    setVis(this.unread, unread > 0);
    setText(this.unread, unread > 9 ? '9+' : String(unread));
    if (!this.isOpen) return;
    setText(this.statusTime, fmtClock(v.time.hours));
    this.updateHeadRight(v);
    if (this.app === 'map') this.updateMap(v, now);
    else if (this.app === 'messages') this.updateMessages(v);
    else if (this.app === 'bbs') this.updateBbs(v);
    else this.updateBurp(v);
  }

  private updateHeadRight(v: UIView): void {
    let sig = `${getLang()}|${this.app}`;
    if (this.app === 'messages') sig += `|${v.phone.unread}`;
    if (this.app === 'bbs') sig += `|${Math.floor((v.time.day * 1440 + v.time.hours * 60) / 7)}`;
    if (sig === this.headSig) return;
    this.headSig = sig;
    if (this.app === 'map') replaceKids(this.headRight, h('span', null, t('place.wanhua')), h('span', { class: 'en caps' }, tAlt('place.wanhua')));
    else if (this.app === 'messages') replaceKids(this.headRight, v.phone.unread > 0 ? h('span', { class: 'chip bg-r' }, t('msg.unread', { n: v.phone.unread })) : null);
    else if (this.app === 'bbs') {
      const n = 900 + ((Math.floor((v.time.day * 1440 + v.time.hours * 60) / 7) * 37) % 600);
      replaceKids(this.headRight, h('span', null, t('bbs.online', { n })));
    } else replaceKids(this.headRight, h('span', { class: 'chip online' }, h('i', { class: 'dot' }), t('burp.online')));
  }

  // ------------------------------------------------------------------ 01 map
  private updateMap(v: UIView, now: number): void {
    const counts: Record<MapFilter, number> = { all: v.markers.length, story: 0, delivery: 0, side: 0, places: 0 };
    for (const m of v.markers) counts[markerFilter(m.kind)]++;
    if (v.phone.activeDelivery) { counts.delivery++; counts.all++; }
    for (const [f] of FILTERS) setText(this.filterEls[f].n, String(counts[f]));
    setVis(this.clearBtn, !!v.waypoint);
    this.map.update(v, now);
    // current target card
    const del = v.phone.activeDelivery, o = v.objective;
    const target = o?.target ?? (del ? (del.stage === 'dropoff' ? del.dropoff : del.pickup) : null) ?? v.waypoint;
    const title = del ? t(del.stage === 'dropoff' ? 'obj.delivery.dropoff' : 'obj.delivery.pickup', { place: del.stage === 'dropoff' ? del.dropoffStreet : del.pickupStreet })
      : o ? t(o.titleKey, o.vars) : v.waypoint ? t('map.waypoint') : '';
    const d = target ? Math.hypot(target[0] - v.player.x, target[1] - v.player.z) : 0;
    const sig = `${getLang()}|${title}|${target ? Math.round(d / 10) : -1}`;
    if (sig !== this.curSig) {
      this.curSig = sig;
      const mk = del ? 'o' : o ? 'y' : 'w';
      replaceKids(this.cur, target
        ? [h('span', { class: `pmk ${mk}` }, del ? t('marker.delivery') : o ? t('marker.mission') : icon('pin')),
          h('span', { class: 'ct' }, h('span', { class: 'zh' }, title), h('span', { class: 'en' }, t('map.distance', { d: fmtDist(d), min: Math.max(1, Math.round(d / 250)) }))),
          this.curTimer]
        : [h('span', { class: 'pmk n' }, icon('map')), h('span', { class: 'ct' }, h('span', { class: 'zh' }, t('map.noTarget')))]);
    }
    const timer = del?.timeLeftS ?? o?.timerS;
    setVis(this.curTimer, timer !== undefined);
    if (timer !== undefined) setText(this.curTimer, fmtTimer(timer));
  }

  // ------------------------------------------------------------------ 02 messages
  private updateMessages(v: UIView): void {
    const msgs = v.phone.messages;
    const sig = `${getLang()}|${v.player.character}|${this.thread}|${msgs.length}|${msgs.length ? msgs[msgs.length - 1].id : 0}`;
    if (sig === this.msgSig) return;
    this.msgSig = sig;
    if (!msgs.length) {
      replaceKids(this.msgBox, h('div', { class: 'empty' }, icon('chat'), h('p', { class: 'e1' }, t('msg.empty')), h('p', { class: 'e2' }, t('msg.emptyHint'))));
      return;
    }
    // threads, most recent first
    const by = new Map<string, typeof msgs>();
    for (const m of msgs) { const l = by.get(m.thread); if (l) l.push(m); else by.set(m.thread, [m]); }
    const threads = [...by.entries()].map(([id, l]) => ({ id, l: [...l].sort((a, b) => a.atGameMin - b.atGameMin || a.id - b.id) }))
      .sort((a, b) => b.l[b.l.length - 1].atGameMin - a.l[a.l.length - 1].atGameMin);
    if (!this.thread || !by.has(this.thread)) this.thread = threads[0].id;
    const contact = (l: typeof msgs, id: string) => l.find((m) => !m.mine)?.fromKey ?? `char.${id}`;
    const chips = h('div', { class: 'threads' }, threads.map((th) => {
      const who = contact(th.l, th.id);
      return h('button', { class: `th${th.id === this.thread ? ' on' : ''}`, type: 'button', onclick: () => { this.thread = th.id; this.msgSig = ''; } },
        h('span', { class: `av bg-${speakerColor(who)}` }, avatarText(who)), h('span', { class: 'nm' }, t(who)));
    }));
    const cur = threads.find((x) => x.id === this.thread)!;
    const who = contact(cur.l, cur.id);
    const roleKey = `char.${charId(who)}.role`;
    const head = h('div', { class: 'convo-head' }, h('span', { class: `av bg-${speakerColor(who)}` }, avatarText(who)),
      h('span', null, h('span', { class: 'zh' }, t(who)), h('span', { class: 'en' }, tOr(roleKey, tAlt(who)))),
      h('span', { class: 'call' }, icon('phone')));
    const day = v.time.day;
    const mine = v.player.character === 'yun' ? 'g' : 'bl';
    const list = h('div', { class: 'msgs' }, cur.l.map((m) => h('div', { class: `b ${m.mine ? `out ${mine}` : 'in'}` }, t(m.key, m.vars),
      h('time', null, fmtGameMin(m.atGameMin, day), m.mine ? ` · ${t('msg.read')}` : ''))));
    replaceKids(this.msgBox, chips, head, list);
    list.scrollTop = list.scrollHeight;
  }

  // ------------------------------------------------------------------ 03 BBS
  private updateBbs(v: UIView): void {
    const posts = v.phone.forum;
    const sig = `${getLang()}|${this.board}|${this.post}|${posts.length}|${posts.map((p) => `${p.id}:${p.push}:${p.boo}:${p.comments.length}`).join(',')}`;
    if (sig === this.bbsSig) return;
    this.bbsSig = sig;
    const latest: Record<string, number> = {};
    for (const p of posts) latest[p.board] = Math.max(latest[p.board] ?? -1, p.id);
    this.seenPost[this.board] = latest[this.board] ?? -1;
    replaceKids(this.boardsEl, BOARDS.map((b) => {
      const isNew = (latest[b] ?? -1) > (this.seenPost[b] ?? -1);
      return h('button', { class: `bd${b === this.board ? ' on' : ''}`, type: 'button', onclick: () => { this.board = b; this.post = null; this.bbsSig = ''; } },
        h('span', null, t(`bbs.board.${b}`), isNew ? h('b', null, t('bbs.new')) : null), h('span', { class: 'en caps' }, tAlt(`bbs.board.${b}`)));
    }));
    const day = v.time.day;
    const sel = this.post !== null ? posts.find((p) => p.id === this.post) : undefined;
    if (sel) {
      const title = t(sel.titleKey, sel.vars);
      const m = /^(\[[^\]]+\])\s*(.*)$/.exec(title);
      replaceKids(this.bbsBox,
        h('button', { class: 'back', type: 'button', onclick: () => { this.post = null; this.bbsSig = ''; } }, '← ', t('bbs.back')),
        h('div', { class: 'thread' },
          h('div', { class: 'tt' }, m ? h('b', null, m[1]) : null, m ? ` ${m[2]}` : title),
          h('div', { class: 'meta' }, h('span', null, `${t('bbs.author')} `, h('b', null, sel.author)), h('span', null, t('bbs.score', { push: sel.push, boo: sel.boo }))),
          sel.bodyKey ? h('p', null, t(sel.bodyKey, sel.bodyVars)) : null,
          sel.comments.length
            ? sel.comments.map((c) => { const tag = c.tag ?? (c.push ? 'push' : 'boo'); return h('div', { class: 'push' }, h('span', { class: `tag ${tag}` }, t(`bbs.tag.${tag}`)), h('span', { class: 'id' }, c.author), h('span', { class: 'tx' }, t(c.key, c.vars))); })
            : h('div', { class: 'none' }, t('bbs.noComments'))));
      return;
    }
    const list = posts.filter((p) => p.board === this.board).sort((a, b) => b.atGameMin - a.atGameMin || b.id - a.id);
    if (!list.length) { replaceKids(this.bbsBox, h('div', { class: 'empty' }, icon('board'), h('p', { class: 'e1' }, t('bbs.empty')), h('p', { class: 'e2' }, t('bbs.emptyHint')))); return; }
    replaceKids(this.bbsBox, h('div', { class: 'posts' }, list.slice(0, 30).map((p) => {
      const sc = bbsScore(p.push, p.boo);
      const title = t(p.titleKey, p.vars);
      const m = /^(\[[^\]]+\])\s*(.*)$/.exec(title);
      return h('button', { class: 'post', type: 'button', onclick: () => { this.post = p.id; this.bbsSig = ''; } },
        h('span', { class: `n ${sc.cls}` }, sc.text),
        h('span', null, h('span', { class: 'tt' }, m ? h('b', null, m[1]) : null, m ? ` ${m[2]}` : title), h('span', { class: 'by' }, `${p.author} · ${fmtGameMin(p.atGameMin, day)}`)));
    })));
  }

  // ------------------------------------------------------------------ 04 BURP
  private updateBurp(v: UIView): void {
    const ph = v.phone, del = ph.activeDelivery, e = ph.earnings;
    const sig = `${getLang()}|${del ? `${del.id}:${del.stage}:${del.payout}` : '-'}|${ph.offers.map((o) => `${o.id}:${o.payout}`).join(',')}|${e ? `${e.today}:${e.orders}:${e.log.length}` : ''}|${Math.round(v.player.x / 25)},${Math.round(v.player.z / 25)}`;
    if (sig !== this.burpSig) { this.burpSig = sig; this.renderBurp(v); }
    const live = this.burpLive;
    if (live) {
      const left = live.del.timeLeftS ?? v.objective?.timerS ?? live.del.timeLimitS;
      setText(live.timer, fmtTimer(left));
      setClass(live.timer, 'low', left < 30);
      setStyle(live.prog, 'width', `${Math.round(100 * Math.min(1, Math.max(0, 1 - left / Math.max(1, live.del.timeLimitS))))}%`);
      const tg = live.del.stage === 'dropoff' ? live.del.dropoff : live.del.pickup;
      setText(live.dist, fmtDist(Math.hypot(tg[0] - v.player.x, tg[1] - v.player.z)));
    }
  }

  private renderBurp(v: UIView): void {
    const ph = v.phone, del = ph.activeDelivery, e = ph.earnings;
    const name = (o: DeliveryOfferView) => tOr(o.restaurantKey, o.restaurantName);
    const parts: HTMLElement[] = [];
    if (e) parts.push(h('div', { class: 'burp-earn' }, h('span', null, t('burp.today', { n: e.orders })), h('span', { class: 'num' }, fmtMoney(e.today))));
    this.burpLive = null;
    if (del) {
      const timer = h('span', { class: 'num' }), prog = h('i'), dist = h('span', { class: 'r num' });
      const dropoff = del.stage === 'dropoff';
      parts.push(h('div', { class: 'receipt order' },
        h('div', { class: 'top' }, h('span', null, t('burp.order', { id: String(del.id).padStart(4, '0') })), h('span', { class: 'state' }, t(dropoff ? 'burp.stage.dropoff' : 'burp.stage.pickup'))),
        h('div', { class: 'oclock' }, timer, h('span', { class: 'lbl' }, t('burp.timeLeft'), h('span', { class: 'en caps' }, tAlt('burp.timeLeft')))),
        h('div', { class: 'prog' }, prog),
        h('div', { class: 'rule' }),
        h('div', { class: 'stops' },
          h('div', { class: `stop${dropoff ? ' done' : ''}` }, h('span', { class: 'dot' }, dropoff ? icon('check') : null),
            h('span', null, h('span', { class: 'k' }, t('burp.pickup')), h('span', { class: 'v' }, name(del)), h('span', { class: 's' }, del.pickupStreet)),
            dropoff ? h('span', { class: 'r' }, t('burp.done')) : dist),
          h('div', { class: 'stop' }, h('span', { class: 'dot' }),
            h('span', null, h('span', { class: 'k' }, t('burp.dropoff')), h('span', { class: 'v' }, del.dropoffStreet)),
            dropoff ? dist : null)),
        h('div', { class: 'rule solid' }),
        h('div', { class: 'row sum' }, h('span', null, t('burp.payout')), h('span', { class: 'num' }, fmtMoney(del.payout))),
        h('div', { class: 'barcode' })));
      const tg = dropoff ? del.dropoff : del.pickup;
      parts.push(h('div', { class: 'burp-btns' }, h('button', { class: 'go', type: 'button', onclick: () => { this.actions.setWaypoint(tg[0], tg[1]); this.notify('toast.waypoint'); } }, icon('nav'), t('burp.navigate'))));
      this.burpLive = { timer, prog, dist, del };
    }
    if (ph.offers.length) {
      parts.push(h('div', { class: 'sec' }, t('burp.offers')));
      for (const o of ph.offers.slice(0, 4)) {
        const d = Math.hypot(o.pickup[0] - v.player.x, o.pickup[1] - v.player.z);
        parts.push(h('div', { class: 'offer' }, h('span', { class: 'picto' }, icon('bowl')),
          h('span', { class: 'ot' }, h('span', { class: 'v' }, name(o)), h('span', { class: 's' }, t('burp.route', { from: o.pickupStreet, to: o.dropoffStreet })),
            h('span', { class: 's' }, `${fmtDist(d)} · ${t('burp.limit', { min: Math.max(1, Math.round(o.timeLimitS / 60)) })}`)),
          h('span', { class: 'op' }, h('span', { class: 'num' }, fmtMoney(o.payout)),
            del ? null : h('button', { class: 'acc', type: 'button', onclick: () => { this.actions.acceptDelivery(o.id); this.notify('toast.delivery', { name: name(o) }); this.burpSig = ''; } }, t('burp.accept')))));
      }
    }
    if (!del && !ph.offers.length) parts.push(h('div', { class: 'empty' }, icon('scooter'), h('p', { class: 'e1' }, t('burp.noOffers')), h('p', { class: 'e2' }, t('burp.noOffersHint'))));
    if (e && e.log.length) {
      parts.push(h('div', { class: 'sec' }, t('burp.history')));
      parts.push(h('div', { class: 'receipt hist' }, e.log.slice(-5).reverse().map((l) => h('div', { class: 'row' }, h('span', null, tOr(l.nameKey, l.name)), h('span', { class: 'num' }, fmtMoney(l.payout))))));
    }
    replaceKids(this.burpBox, parts);
  }
}
