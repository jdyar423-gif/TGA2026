// 鄉民夜市 BBS + phone messages (M1-PHN-004..006). Netizens post about filmed or reported crimes and accidents within
// 30 game-seconds (nearest real street name, HH:MM and weather of the event); push/boo and comments evolve over game
// time; ambient posts (weather, night market, garbage truck, MRT…) keep the three boards alive. Phone threads (彪哥,
// 小芸, BURP customers) react to story progress; missions add lines through postMessage(). All randomness comes from a
// private stream seeded from sim.rng's state, so the forum never changes what other systems roll.
import type { Sim, SimSystem } from '../Sim';
import type { InputFrame } from '../input';
import type { SimEvent } from '../events';
import type { CharacterId } from '../player/Player';
import type { WeatherKind } from '../clock/Clock';
import type { CrimeKind } from '../wanted/Wanted';
import { Rng } from '../../core/rng';
import { DT, clamp } from '../../core/math';
import { EventCursor } from '../EventCursor';
import { gameMinOf, hasKey, hhmm, streetIndex, templateUses, type Loc, type StreetIndex, type Vars } from './streets';
import { AGAIN_COMMENTS, AMBIENT, ANY_COMMENTS, CHASE_UP_KEY, FAMILY, TOPICS, pttId, type AmbientCtx, type AmbientTopic, type Board, type IncidentTopic, type Tag, type Topic } from './content';

export type CommentTag = 'push' | 'boo' | 'arrow';
export interface ForumComment { author: string; key: string; tag: CommentTag; vars?: Vars; loc?: Record<string, Loc> }
export interface ForumPost {
  id: number; board: Board; topic: Topic; titleKey: string; bodyKey: string;
  /** language-neutral vars (numbers, ASCII, "@i18n.key" refs); bilingual ones (street names) are in `loc` */
  vars: Vars; loc: Record<string, Loc>;
  author: string; atGameMin: number; push: number; boo: number; comments: ForumComment[];
  /** the crime this post is about (-1 none) and whether the player caused it */
  crimeId: number; player: boolean; x: number; z: number;
  // evolution state (this system's game-second clock)
  bornS: number; reach: number; silent: number; tauMin: number; pushRatio: number; nextCommentS: number; maxComments: number;
}
export interface PhoneMessage {
  id: number; owner: CharacterId; thread: string; fromKey: string; key: string; vars?: Vars; loc?: Record<string, Loc>;
  mine: boolean; atGameMin: number; read: boolean; atS: number;
}

interface Snapshot { hours: number; day: number; weather: WeatherKind }
interface CrimeInfo { kind: CrimeKind; x: number; z: number; at: Snapshot; who: string; ride: string; severity: number; witnesses: number }
interface Pending {
  crimeId: number; topic: Topic; x: number; z: number; dueS: number; at: Snapshot; vars: Vars;
  filmers: number; witnesses: number; severity: number; player: boolean;
}
interface Scheduled { atS: number; owner: CharacterId; thread: string; fromKey: string; key: string; vars?: Vars; loc?: Record<string, Loc>; mine: boolean }

export const MAX_POSTS = 60;
// the phone UI detects new messages by a growing count: trim only far beyond a long session
const MAX_MESSAGES = 600;
/** game seconds from a pedFilm / report to the post (acceptance M1-PHN-005: ≤ 30) */
const DELAY_FILM: [number, number] = [5, 22];
const DELAY_REPORT: [number, number] = [8, 26];
const MERGE_WINDOW_S = 20 * 60;
const MERGE_DIST = 300;
/** unread phone messages count as read after this many game minutes (the UI has no read receipt yet) */
export const READ_AFTER_MIN = 90;
const BOARDS: readonly Board[] = ['gossip', 'wanhua', 'ximen'];
const INCIDENTS = new Set<Topic>(['hitPed', 'hitVehicle', 'steal', 'shove', 'arcadeRide', 'redLight', 'wrongWay', 'reckless', 'chase', 'arrest', 'evaded', 'crash', 'mission']);
const isIncident = (t: Topic): t is IncidentTopic => INCIDENTS.has(t);
const TAG: Record<Tag, CommentTag> = { p: 'push', b: 'boo', a: 'arrow' };

export class SocialSystem implements SimSystem {
  readonly name = 'social';
  forum: ForumPost[] = [];
  messages: PhoneMessage[] = [];
  /** bumped on every visible change (view caches) */
  version = 0;
  /** game seconds since this system started (timeScale-aware; independent of clock jumps) */
  gs = 0;
  stats = { posts: 0, incidentPosts: 0, merged: 0, comments: 0 };
  private rng: Rng;
  private readonly streets: StreetIndex;
  private readonly cursor = new EventCursor();
  private nextId = 1;
  private nextMsgId = 1;
  private nextAmbientS = 0;
  private lastWeather: WeatherKind;
  private lastToastS = -1e9;
  private crashS = -1e9;
  private flags: Record<string, boolean> = {};
  private deliveries = 0;
  private pending: Pending[] = [];
  private scheduled: Scheduled[] = [];
  private lastTpl: Record<string, number> = {};
  private lastAmbient: AmbientTopic[] = [];
  private readonly crimes = new Map<number, CrimeInfo>();
  /** crime id -> post id that covers it (published or merged), so late film/report events don't post twice */
  private readonly crimePost = new Map<number, number>();
  private readonly randomStreets: [number, number][] = [];
  private lastPos: [number, number] = [0, 0];

  constructor(private readonly sim: Sim) {
    const s = sim.rng.state();
    this.rng = new Rng((s[0] ^ Math.imul(s[3], 0x9e3779b1) ^ 0x50c1a1) >>> 0);
    this.streets = streetIndex(sim.world, sim.query);
    this.lastWeather = sim.clock.weather.kind;
    const b = sim.world.manifest.bounds;
    for (const sg of sim.world.roads.segments) {
      if (!sg.name || sg.len < 40 || (sg.cls !== 'residential' && sg.cls !== 'tertiary' && sg.cls !== 'secondary' && sg.cls !== 'primary')) continue;
      const p = sg.pts[Math.floor(sg.pts.length / 2)];
      if (p[0] > b.minX + 60 && p[0] < b.maxX - 60 && p[1] > b.minZ + 60 && p[1] < b.maxZ - 60) this.randomStreets.push([p[0], p[1]]);
    }
    const pp = sim.player.pos; this.lastPos = [pp.x, pp.z];
    this.seedForum();
    this.seedMessages();
    this.nextAmbientS = 60 * this.rng.range(6, 16);
    this.cursor.attach(sim);
  }

  // ------------------------------------------------------------------ public API
  /** Post a phone message. thread = contact id ('biao', 'yun', 'kai', 'customer'…), fromKey = speaker key
   *  ('char.biao'); mine = sent by the player. Lands on the active lead's phone unless opts.owner says otherwise;
   *  a thread between the two leads also appears (mirrored) on the other lead's phone. */
  postMessage(thread: string, fromKey: string, key: string, vars?: Vars, mine = false, opts: { owner?: CharacterId; loc?: Record<string, Loc>; ageMin?: number } = {}): PhoneMessage {
    const owner = opts.owner ?? this.sim.player.active;
    const age = Math.max(0, opts.ageMin ?? 0);
    const atGameMin = gameMinOf(this.sim.clock.state) - Math.round(age);
    const old = age > READ_AFTER_MIN;
    const m: PhoneMessage = { id: this.nextMsgId++, owner, thread, fromKey, key, vars, loc: opts.loc, mine, atGameMin, read: mine || old, atS: this.gs - age * 60 };
    this.messages.push(m);
    if ((thread === 'kai' || thread === 'yun') && thread !== owner) {
      this.messages.push({ ...m, id: this.nextMsgId++, owner: thread, thread: owner, mine: !mine, read: !mine || old });
    }
    if (this.messages.length > MAX_MESSAGES) this.messages.splice(0, this.messages.length - MAX_MESSAGES);
    // the phone buzzes for incoming lines (audio plays a chime on `message`), not for the player's own replies
    if (!mine) this.sim.emit({ type: 'message', thread, id: m.id });
    this.version++;
    return m;
  }

  /** Messages on a lead's phone. */
  phone(owner: CharacterId): PhoneMessage[] { return this.messages.filter((m) => m.owner === owner); }
  unread(owner: CharacterId): number { let n = 0; for (const m of this.messages) if (m.owner === owner && !m.mine && !m.read) n++; return n; }
  /** Thread ids on a lead's phone (most recent first). */
  threads(owner: CharacterId): string[] {
    const last = new Map<string, number>();
    for (const m of this.messages) if (m.owner === owner) last.set(m.thread, Math.max(last.get(m.thread) ?? -Infinity, m.atGameMin));
    return [...last.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  }
  markRead(owner: CharacterId, thread?: string): void {
    for (const m of this.messages) if (m.owner === owner && (!thread || m.thread === thread) && !m.read) { m.read = true; this.version++; }
  }

  // ------------------------------------------------------------------ step
  step(sim: Sim, _input: InputFrame): void {
    void _input;
    this.gs += Math.max(0, sim.clock.state.timeScale) * DT;
    this.cursor.take(sim, (e) => this.onEvent(sim, e));
    this.watchWeather(sim);
    if (this.pending.length) this.flushPending(sim);
    if (this.gs >= this.nextAmbientS) {
      this.nextAmbientS = this.gs + 60 * this.rng.range(14, 32);
      const topic = this.pickAmbient(this.ctx(sim.clock.state.hours));
      if (topic) this.makeAmbient(sim, topic, this.snap(), 0);
    }
    for (const p of this.forum) if (p.comments.length < p.maxComments && this.gs >= p.nextCommentS) { this.addComment(p); this.version++; }
    if (sim.tick % 10 === 0) for (const p of this.forum) this.react(p);
    for (let i = this.scheduled.length - 1; i >= 0; i--) {
      const s = this.scheduled[i];
      if (this.gs < s.atS) continue;
      this.scheduled.splice(i, 1);
      this.postMessage(s.thread, s.fromKey, s.key, s.vars, s.mine, { owner: s.owner, loc: s.loc });
    }
    if (sim.tick % 60 === 0) for (const m of this.messages) if (!m.read && this.gs - m.atS > READ_AFTER_MIN * 60) { m.read = true; this.version++; }
    const pp = sim.player.pos; this.lastPos[0] = pp.x; this.lastPos[1] = pp.z;
  }

  // ------------------------------------------------------------------ events
  private onEvent(sim: Sim, e: SimEvent): void {
    switch (e.type) {
      case 'crime': {
        const w = this.whoNow(sim);
        const wc = sim.wanted.crimes.find((c) => c.id === e.id);
        this.crimes.set(e.id, { kind: e.crime as CrimeKind, x: e.x, z: e.z, at: this.snap(), who: w.who, ride: w.ride, severity: e.severity, witnesses: wc ? wc.witnesses.length : 0 });
        if (this.crimes.size > 48) this.crimes.delete(this.crimes.keys().next().value as number);
        break;
      }
      case 'pedFilm': this.onSeen(sim, e.crimeId, true); break;
      case 'report': this.onSeen(sim, e.crimeId, false); break;
      case 'wantedLevel':
        if (e.level >= 2 && e.level > e.prev) this.onChase(sim, e.level);
        break;
      case 'arrest':
        // the player is already at the station: the stop happened where they were last tick
        this.queue(sim, 'arrest', this.lastPos[0], this.lastPos[1], {}, [6, 20], 0, 3);
        if (sim.player.active === 'kai' && this.once('arrest')) this.later(this.rng.range(2, 6), 'kai', 'yun', 'char.yun', 'msg.yun.arrest');
        break;
      case 'hospital':
        if (sim.player.active === 'kai' && this.once('hospital')) this.later(this.rng.range(2, 5), 'kai', 'yun', 'char.yun', 'msg.yun.hospital');
        break;
      case 'toast':
        if (e.key === 'toast.evaded') { const pp = sim.player.pos; this.queue(sim, 'evaded', pp.x, pp.z, {}, [8, 24], 0, 2); }
        break;
      case 'crash': this.onCrash(sim, e); break;
      case 'missionComplete': { const pp = sim.player.pos; this.queue(sim, 'mission', pp.x, pp.z, {}, [10, 28], 0, 2); break; }
      case 'garbageTruck':
        if (e.state === 'arrive' && !this.pending.some((p) => p.topic === 'garbage')) this.queueAmbient('garbage', this.rng.range(40, 160), [e.x, e.z], { tune: `@forum.tune.${e.tune}` });
        break;
      case 'activity':
        if (e.kind === 'delivery' && e.state === 'deliver') this.onDelivered(sim);
        break;
      default: break;
    }
  }

  /** A crime got filmed (pedFilm) or reported: one post per crime, due within 30 game-seconds. */
  private onSeen(sim: Sim, crimeId: number, filmed: boolean): void {
    const covered = this.crimePost.get(crimeId);
    if (covered !== undefined) {
      const post = this.forum.find((p) => p.id === covered);
      if (post && filmed) post.reach += 4;
      return;
    }
    const pd = this.pending.find((p) => p.crimeId === crimeId);
    if (pd) { if (filmed) pd.filmers++; return; }
    let info = this.crimes.get(crimeId);
    if (!info) {
      const c = sim.wanted.crimes.find((x) => x.id === crimeId);
      if (!c) return;
      const w = this.whoNow(sim);
      info = { kind: c.kind, x: c.x, z: c.z, at: this.snap(), who: w.who, ride: w.ride, severity: c.severity, witnesses: c.witnesses.length };
    }
    const [lo, hi] = filmed ? DELAY_FILM : DELAY_REPORT;
    this.pending.push({ crimeId, topic: info.kind, x: info.x, z: info.z, dueS: this.gs + this.rng.range(lo, hi), at: info.at, vars: { who: info.who, ride: info.ride },
      filmers: filmed ? 1 : 0, witnesses: info.witnesses, severity: info.severity, player: true });
  }

  private onChase(sim: Sim, level: number): void {
    const units = Math.max(sim.wanted.police.length, [0, 1, 3, 5][level] ?? 5);
    const open = this.forum.find((p) => p.topic === 'chase' && this.gs - p.bornS < 25 * 60);
    if (open) {
      open.comments.push({ author: pttId(this.rng), key: CHASE_UP_KEY, tag: 'arrow', vars: { n: units } });
      open.reach += 25; open.maxComments++; this.stats.comments++; this.version++;
    } else if (!this.pending.some((p) => p.topic === 'chase')) {
      const pp = sim.player.pos;
      this.queue(sim, 'chase', pp.x, pp.z, { n: units }, [8, 24], 0, 3);
    }
    if (sim.player.active === 'kai' && this.once('wanted')) this.later(this.rng.range(1, 3), 'kai', 'biao', 'char.biao', 'msg.biao.wanted');
  }

  /** A hard solo crash in front of people is an accident worth posting about. */
  private onCrash(sim: Sim, e: Extract<SimEvent, { type: 'crash' }>): void {
    const pv = sim.player.vehicle;
    if (!pv || pv.id !== e.vehicleId || e.other !== 'static' || e.force < 0.45 || this.gs - this.crashS < 30 * 60) return;
    let seen = 0;
    for (const ped of sim.peds.peds) {
      if (ped.state === 'fall' || Math.abs(ped.x - e.x) > 25 || Math.abs(ped.z - e.z) > 25 || Math.hypot(ped.x - e.x, ped.z - e.z) > 25) continue;
      if (sim.phys.lineOfSight(ped.x, 1.6, ped.z, e.x, 1.0, e.z) && ++seen >= 6) break;
    }
    if (seen < 2) return;
    this.crashS = this.gs;
    const w = this.whoNow(sim);
    this.queue(sim, 'crash', e.x, e.z, { who: w.who, ride: w.ride }, [6, 22], Math.ceil(seen / 2), 2, seen);
  }

  private onDelivered(sim: Sim): void {
    this.deliveries++;
    if (sim.player.active !== 'kai') return;
    if (this.once('firstDelivery')) this.later(this.rng.range(1, 3), 'kai', 'yun', 'char.yun', 'msg.yun.firstDelivery');
    if (this.deliveries >= 3 && this.once('deliveries3')) this.later(this.rng.range(2, 5), 'kai', 'biao', 'char.biao', 'msg.biao.deliveries', { n: this.deliveries });
  }

  private watchWeather(sim: Sim): void {
    const k = sim.clock.weather.kind;
    if (k === this.lastWeather) return;
    const prev = this.lastWeather;
    this.lastWeather = k;
    const wet = (w: WeatherKind) => w === 'rain' || w === 'storm';
    if (wet(k) && !wet(prev)) this.queueAmbient('rain', this.rng.range(30, 150));
    else if (k === 'afterRain') this.queueAmbient('afterRain', this.rng.range(60, 300));
  }

  // ------------------------------------------------------------------ posting
  private queue(sim: Sim, topic: IncidentTopic, x: number, z: number, vars: Vars, delay: [number, number], filmers: number, severity: number, witnesses = 0): void {
    const w = this.whoNow(sim);
    this.pending.push({ crimeId: -1, topic, x, z, dueS: this.gs + this.rng.range(delay[0], delay[1]), at: this.snap(), vars: { who: w.who, ride: w.ride, ...vars }, filmers, witnesses, severity, player: true });
  }

  private queueAmbient(topic: AmbientTopic, delayS: number, near?: [number, number], vars: Vars = {}): void {
    this.pending.push({ crimeId: -1, topic, x: near ? near[0] : NaN, z: near ? near[1] : NaN, dueS: this.gs + delayS, at: this.snap(), vars, filmers: 0, witnesses: 0, severity: 1, player: false });
  }

  private flushPending(sim: Sim): void {
    const due = this.pending.filter((p) => this.gs >= p.dueS).sort((a, b) => a.dueS - b.dueS);
    if (!due.length) return;
    this.pending = this.pending.filter((p) => this.gs < p.dueS);
    for (const pd of due) {
      if (!isIncident(pd.topic)) { this.makeAmbient(sim, pd.topic, pd.at, 0, Number.isFinite(pd.x) ? [pd.x, pd.z] : undefined, pd.vars); continue; }
      this.publishIncident(sim, pd as Pending & { topic: IncidentTopic });
    }
  }

  private publishIncident(sim: Sim, pd: Pending & { topic: IncidentTopic }): void {
    const street = this.streets.nearest(pd.x, pd.z)?.name ?? null;
    const fam = FAMILY[pd.topic];
    const recent = this.forum.find((p) => p.player && isIncident(p.topic) && FAMILY[p.topic] === fam && this.gs - p.bornS < MERGE_WINDOW_S && Math.hypot(p.x - pd.x, p.z - pd.z) < MERGE_DIST);
    if (recent) {
      // same rider, same streets, minutes later: the thread grows instead of a new post
      const i = this.rng.int(0, AGAIN_COMMENTS - 1);
      const c: ForumComment = { author: pttId(this.rng), key: `forum.c.again.${i}`, tag: i === 3 ? 'push' : 'arrow', vars: { time: hhmm(pd.at.hours) } };
      if (street) c.loc = { street }; else c.vars!.street = '@place.wanhua';
      recent.comments.push(c);
      if (i === 3) recent.push++;
      recent.reach += 22 + 4 * pd.filmers; recent.maxComments += 2; recent.tauMin += 6;
      this.cover(pd.crimeId, recent.id);
      this.stats.merged++; this.stats.comments++; this.version++;
      return;
    }
    const n = pd.topic === 'chase' ? (Number(pd.vars.n) || 1) : Math.max(pd.filmers, Math.min(pd.witnesses, 9));
    let viral = TOPICS[pd.topic].viral * (0.7 + 0.15 * pd.severity) * (1 + 0.06 * Math.min(10, pd.filmers) + 0.02 * Math.min(15, pd.witnesses));
    const h = pd.at.hours;
    viral *= h >= 19 || h < 1 ? 1.2 : h < 6 ? 0.7 : 1;
    if (pd.vars.who === '@forum.who.burp') viral *= 1.15;
    viral *= this.rng.range(0.75, 1.3);
    const board: Board = this.rng.chance(0.55) ? 'gossip' : this.localBoard(pd.x, pd.z);
    const post = this.createPost(pd.topic, board, pd.x, pd.z, pd.at, { ...pd.vars, n }, street, viral, pd.crimeId, pd.player, 0);
    this.cover(pd.crimeId, post.id);
    this.stats.incidentPosts++;
    if (pd.player && this.gs - this.lastToastS > 40 * 60) {
      this.lastToastS = this.gs;
      sim.emit({ type: 'toast', key: 'toast.forum', vars: { board: `@bbs.board.${post.board}` } });
    }
  }

  private makeAmbient(sim: Sim, topic: AmbientTopic, at: Snapshot, ageS: number, near?: [number, number], extra: Vars = {}, board?: Board): ForumPost {
    const spec = AMBIENT[topic];
    const placeId = topic === 'mrt' && board && board !== 'gossip' ? (board === 'ximen' ? 'mrt_ximen' : 'mrt_longshan')
      : typeof spec.place === 'function' ? spec.place(this.rng) : spec.place;
    const place = placeId ? sim.world.manifest.places.find((p) => p.id === placeId) : undefined;
    let x: number, z: number;
    if (near) [x, z] = near;
    else if (place) { x = place.x + this.rng.range(-25, 25); z = place.z + this.rng.range(-25, 25); }
    else if (board === 'ximen') { const pl = sim.world.manifest.places.find((p) => p.id === 'ximending'); x = (pl?.x ?? 0) + this.rng.range(-120, 120); z = (pl?.z ?? 0) + this.rng.range(-120, 120); }
    else {
      let pick = this.rng.pick(this.randomStreets) ?? [0, 0];
      for (let k = 0; k < 8 && board === 'wanhua' && this.localBoard(pick[0], pick[1]) !== 'wanhua'; k++) pick = this.rng.pick(this.randomStreets);
      [x, z] = pick;
    }
    const street = this.streets.nearest(x, z)?.name ?? null;
    const vars: Vars = { ...extra };
    if (placeId && hasKey(`place.${placeId}`)) vars.place = `@place.${placeId}`;
    if (topic === 'nightmarket') vars.n = 80 + 5 * this.rng.int(0, 7);
    if (topic === 'garbage' && vars.tune === undefined) vars.tune = `@forum.tune.${this.rng.chance(0.5) ? 'elise' : 'prayer'}`;
    const b = board ?? (spec.board === 'local' ? this.localBoard(x, z) : spec.board);
    this.lastAmbient = [topic, ...this.lastAmbient].slice(0, 3);
    return this.createPost(topic, b, x, z, at, vars, street, TOPICS[topic].viral * this.rng.range(0.6, 1.5), -1, false, ageS);
  }

  private createPost(topic: Topic, board: Board, x: number, z: number, at: Snapshot, vars: Vars, street: Loc | null, viral: number, crimeId: number, player: boolean, ageS: number): ForumPost {
    const spec = TOPICS[topic];
    const hasN = typeof vars.n === 'number' && vars.n >= 2;
    const all: Vars = { time: hhmm(at.hours), weather: `@weather.${at.weather}`, ...vars };
    const loc: Record<string, Loc> = {};
    if (street) loc.street = street; else all.street = '@place.wanhua';
    const born = this.gs - ageS;
    const [ti, bi] = this.pickTemplates(topic, hasN);
    const post: ForumPost = {
      id: this.nextId++, board, topic, titleKey: `forum.t.${topic}.${ti}`, bodyKey: `forum.b.${topic}.${bi}`,
      vars: all, loc, author: pttId(this.rng), atGameMin: gameMinOf(this.sim.clock.state) - Math.round(ageS / 60), push: 0, boo: 0, comments: [], crimeId, player, x, z,
      bornS: born, reach: Math.round(viral * 60 * this.rng.range(0.7, 1.3)), silent: 0, tauMin: this.rng.range(18, 45), pushRatio: clamp(spec.push + this.rng.range(-0.12, 0.12), 0.15, 0.95),
      nextCommentS: born + this.rng.range(20, 80), maxComments: Math.min(18, 4 + Math.round(viral * 6) + this.rng.int(0, 2)),
    };
    this.forum.push(post);
    this.stats.posts++;
    // catch up a back-dated post; then make room (never empty a board)
    while (post.comments.length < post.maxComments && post.nextCommentS <= this.gs) this.addComment(post);
    this.react(post);
    while (this.forum.length > MAX_POSTS) {
      const counts: Record<string, number> = {};
      for (const p of this.forum) counts[p.board] = (counts[p.board] ?? 0) + 1;
      let oldest = -1;
      for (let i = 0; i < this.forum.length; i++) {
        const p = this.forum[i];
        if (p === post || counts[p.board] <= 3) continue;
        if (oldest < 0 || p.atGameMin < this.forum[oldest].atGameMin) oldest = i;
      }
      if (oldest < 0) break;
      this.forum.splice(oldest, 1);
    }
    this.sim.emit({ type: 'forumPost', id: post.id });
    this.version++;
    return post;
  }

  /** Title, then a body that tells the same story (TopicSpec.pairs); templates quoting a crowd size {n} need n ≥ 2.
   *  Avoids repeating the previous title/body of the topic. */
  private pickTemplates(topic: Topic, hasN: boolean): [number, number] {
    const spec = TOPICS[topic];
    const all = (n: number) => Array.from({ length: n }, (_, i) => i);
    const bodiesOf = (t: number) => spec.pairs?.[t] ?? all(spec.bodies);
    const okBody = (b: number) => hasN || !templateUses(`forum.b.${topic}.${b}`, 'n');
    const okTitle = (t: number) => (hasN || !templateUses(`forum.t.${topic}.${t}`, 'n')) && bodiesOf(t).some(okBody);
    const pick = (key: string, l: number[]) => {
      const fresh = l.length > 1 ? l.filter((i) => i !== this.lastTpl[key]) : l;
      const i = this.rng.pick(fresh.length ? fresh : l);
      this.lastTpl[key] = i;
      return i;
    };
    const titles = all(spec.titles).filter(okTitle);
    const ti = pick(`t.${topic}`, titles.length ? titles : all(spec.titles));
    const bodies = bodiesOf(ti).filter(okBody);
    const bi = pick(`b.${topic}`, bodies.length ? bodies : [...bodiesOf(ti)]);
    return [ti, bi];
  }

  private addComment(p: ForumPost): void {
    const spec = TOPICS[p.topic];
    const r = this.rng.next();
    let tag: Tag = r < p.pushRatio * 0.8 ? 'p' : r < 0.8 ? 'b' : 'a';
    let key: string | null = null;
    for (let tries = 0; tries < 3 && !key; tries++) {
      const own: string[] = [], any: string[] = [];
      for (let i = 0; i < spec.comments[tag]; i++) own.push(`forum.c.${p.topic}.${tag}${i}`);
      for (let i = 0; i < ANY_COMMENTS[tag]; i++) any.push(`forum.c.any.${tag}${i}`);
      const free = (l: string[]) => l.filter((k) => !p.comments.some((c) => c.key === k));
      const a = free(own), b = free(any);
      if (a.length && (!b.length || this.rng.chance(0.6))) key = this.rng.pick(a);
      else if (b.length) key = this.rng.pick(b);
      else tag = tag === 'p' ? 'a' : tag === 'a' ? 'b' : 'p';
    }
    p.nextCommentS += 60 * this.rng.range(0.5, 2.0) * (1 + 0.3 * p.comments.length);
    if (!key) { p.maxComments = p.comments.length; return; }
    p.comments.push({ author: pttId(this.rng), key, tag: TAG[tag] });
    if (tag === 'p') p.push++; else if (tag === 'b') p.boo++;
    this.stats.comments++;
  }

  /** Silent push/boo grow towards the post's reach with a per-post time constant (game minutes). */
  private react(p: ForumPost): void {
    const age = Math.max(0, (this.gs - p.bornS) / 60);
    const target = Math.floor(p.reach * (1 - Math.exp(-age / p.tauMin)));
    const add = target - p.silent;
    if (add <= 0) return;
    const ups = this.binom(add, p.pushRatio);
    p.push += ups; p.boo += add - ups; p.silent = target;
    this.version++;
    if (p.player && p.push - p.boo >= 25 && this.sim.player.active === 'kai' && this.once('forumFame')) {
      this.later(this.rng.range(1, 3), 'kai', 'yun', 'char.yun', 'msg.yun.forum', undefined, false, p.loc.street ? { street: p.loc.street } : undefined);
      this.later(this.rng.range(4, 6), 'kai', 'yun', 'char.kai', 'msg.kai.forum', undefined, true);
    }
  }

  private binom(n: number, q: number): number {
    if (n <= 12) { let k = 0; for (let i = 0; i < n; i++) if (this.rng.next() < q) k++; return k; }
    return clamp(Math.round(n * q + this.rng.normal(0, Math.sqrt(n * q * (1 - q)))), 0, n);
  }

  // ------------------------------------------------------------------ helpers
  private snap(): Snapshot { const c = this.sim.clock; return { hours: c.state.hours, day: c.state.day, weather: c.weather.kind }; }
  private ctx(hours: number): AmbientCtx { const w = this.sim.clock.weather; return { hours, weather: w.kind, rain: w.rain, wetness: w.wetness }; }

  private pickAmbient(ctx: AmbientCtx, board?: Board): AmbientTopic | null {
    const ids = Object.keys(AMBIENT) as AmbientTopic[];
    const w = ids.map((t) => {
      const spec = AMBIENT[t];
      if (board && spec.board !== board && spec.board !== 'local') return 0;
      return spec.weight(ctx) * (this.lastAmbient.includes(t) ? 0.15 : 1);
    });
    if (!w.some((x) => x > 0)) return null;
    return this.rng.weighted(ids, w);
  }

  private localBoard(x: number, z: number): Board {
    const near = (id: string, r: number) => { const p = this.sim.world.manifest.places.find((q) => q.id === id); return !!p && Math.hypot(p.x - x, p.z - z) < r; };
    return near('ximending', 380) || near('mrt_ximen', 260) || near('octagon', 230) ? 'ximen' : 'wanhua';
  }

  /** Who did it, as the forum sees it: the vehicle class (a BURP rider when on an active order). */
  private whoNow(sim: Sim): { who: string; ride: string } {
    const v = sim.player.mode === 'vehicle' ? sim.player.vehicle : null;
    if (!v) return { who: '@forum.who.foot', ride: '@forum.ride.scooter' };
    const k = v.def.kind;
    const cls = k === 'scooter' || k === 'policeScooter' ? 'scooter' : k === 'taxi' ? 'taxi' : k === 'police' ? 'police' : k === 'bus' || k === 'garbageTruck' ? 'truck' : 'car';
    const who = cls === 'scooter' && sim.delivery?.active ? 'burp' : cls;
    return { who: `@forum.who.${who}`, ride: `@forum.ride.${cls}` };
  }

  private cover(crimeId: number, postId: number): void {
    if (crimeId < 0) return;
    this.crimePost.set(crimeId, postId);
    if (this.crimePost.size > 64) this.crimePost.delete(this.crimePost.keys().next().value as number);
  }

  private once(flag: string): boolean { if (this.flags[flag]) return false; this.flags[flag] = true; return true; }
  private later(delayMin: number, owner: CharacterId, thread: string, fromKey: string, key: string, vars?: Vars, mine = false, loc?: Record<string, Loc>): void {
    this.scheduled.push({ atS: this.gs + delayMin * 60, owner, thread, fromKey, key, vars, loc, mine });
  }

  // ------------------------------------------------------------------ seeding (new game)
  private seedForum(): void {
    const now = this.snap();
    const nowMin = now.hours * 60;
    const n = 9;
    for (let i = 0; i < n; i++) {
      const ageMin = Math.min(nowMin, 6 + (i / n) * 220 + this.rng.range(0, 18));
      const hours = now.hours - ageMin / 60;
      const board = BOARDS[i % 3];
      const topic = this.pickAmbient(this.ctx(hours), board) ?? 'scooter';
      this.makeAmbient(this.sim, topic, { hours, day: now.day, weather: now.weather }, ageMin * 60, undefined, {}, board);
    }
  }

  private seedMessages(): void {
    const c = this.sim.player.chars;
    const wet = this.sim.clock.weather.wetness > 0.3;
    const msg = (thread: string, fromKey: string, key: string, ageMin: number, mine = false, vars?: Vars) =>
      this.postMessage(thread, fromKey, key, vars, mine, { owner: 'kai', ageMin });
    msg('biao', 'char.biao', 'msg.biao.0', 96, false, { amount: c.kai.debt });
    msg('biao', 'char.kai', 'msg.kai.0', 94, true);
    msg('biao', 'char.biao', 'msg.biao.1', 91);
    msg('biao', 'char.biao', 'msg.biao.2', 7);
    msg('yun', 'char.yun', 'msg.yun.0', 41);
    msg('yun', 'char.kai', 'msg.kai.1', 39, true);
    msg('yun', 'char.yun', wet ? 'msg.yun.1w' : 'msg.yun.1d', 36);
  }

  // ------------------------------------------------------------------ save
  serialize(): unknown {
    return JSON.parse(JSON.stringify({
      v: 1, gs: this.gs, nextId: this.nextId, nextMsgId: this.nextMsgId, rng: this.rng.state(), nextAmbientS: this.nextAmbientS, lastWeather: this.lastWeather,
      lastToastS: this.lastToastS, crashS: this.crashS, flags: this.flags, deliveries: this.deliveries, lastTpl: this.lastTpl, lastAmbient: this.lastAmbient,
      forum: this.forum, messages: this.messages, pending: this.pending, scheduled: this.scheduled, stats: this.stats,
    }));
  }

  load(d: unknown): void {
    const o = d as Partial<{ v: number; gs: number; nextId: number; nextMsgId: number; rng: number[]; nextAmbientS: number; lastWeather: WeatherKind; lastToastS: number; crashS: number;
      flags: Record<string, boolean>; deliveries: number; lastTpl: Record<string, number>; lastAmbient: AmbientTopic[]; forum: ForumPost[]; messages: PhoneMessage[]; pending: Pending[]; scheduled: Scheduled[]; stats: SocialSystem['stats'] }> | null;
    if (!o || o.v !== 1) return;
    const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
    this.gs = o.gs ?? 0; this.nextId = o.nextId ?? 1; this.nextMsgId = o.nextMsgId ?? 1;
    if (Array.isArray(o.rng) && o.rng.length === 4) this.rng.setState(o.rng);
    this.nextAmbientS = o.nextAmbientS ?? this.gs; this.lastWeather = o.lastWeather ?? this.sim.clock.weather.kind;
    this.lastToastS = o.lastToastS ?? -1e9; this.crashS = o.crashS ?? -1e9; this.flags = { ...(o.flags ?? {}) }; this.deliveries = o.deliveries ?? 0;
    this.lastTpl = { ...(o.lastTpl ?? {}) }; this.lastAmbient = [...(o.lastAmbient ?? [])];
    this.forum = copy(o.forum ?? []); this.messages = copy(o.messages ?? []); this.pending = copy(o.pending ?? []); this.scheduled = copy(o.scheduled ?? []);
    if (o.stats) this.stats = { ...this.stats, ...o.stats };
    this.crimes.clear(); this.crimePost.clear();
    for (const p of this.forum) if (p.crimeId >= 0) this.crimePost.set(p.crimeId, p.id);
    this.version++;
  }
}
