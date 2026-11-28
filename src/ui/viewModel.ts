// Game -> UIView adapter (the UI counterpart of AudioBridge). Fills what exists today; the remaining fields keep
// their empty defaults until their systems land — see the "TODO(<feature>)" lines for where each one plugs in.
import * as THREE from 'three/webgpu';
import type { Game } from '../Game';
import type { DeliveryOfferView, ForumPostView, I18nVars, Lang, MessageView, ObjectiveView, UIView } from './types';
import type { ForumPost, PhoneMessage } from '../sim/social/Social';
import type { DeliveryOrder } from '../sim/activities/Delivery';
import type { Loc } from '../sim/social/streets';
import { getLang } from './i18n';
import { keyLabel } from './format';
import { wetGrip } from '../sim/vehicles/tuning';
import { distPointPolyline } from '../core/geom';
import { Gps } from '../sim/nav/Gps';
import { RACE_TRACKS } from '../sim/activities/Race';
import { EventCursor } from '../sim/EventCursor';

interface SocialCache { key: string; forum: ForumPostView[]; messages: MessageView[] }
interface Cache { gps: Gps | null; route: { key: string; t: number; pts: [number, number][] | null }; sx: number; sz: number; zh: string; en: string; markers: UIView['markers']; plates: Map<number, string>; segGrid: Map<number, number[]>; subs: UIView['subtitles']; toasts: UIView['toasts']; cams: [number, number][]; fadeAt: number; social: SocialCache }
const CELL = 50;
const cellKey = (gx: number, gz: number): number => (gx + 1000) * 2000 + (gz + 1000);
const caches = new WeakMap<Game, Cache>();
const tmp = new THREE.Vector3();

/** Static map markers from the world's named places (stations, temple, store, police box, claw arcade). */
const PLACE_MARKERS: Record<string, UIView['markers'][number]['kind']> = {
  mrt_ximen: 'mrt', mrt_longshan: 'mrt', longfu: 'temple', store: 'store', police: 'police', claw: 'claw',
};

const PLATE_L = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // Taiwanese plates skip I and O
const PLATE_D = '012356789';                // ...and the digit 4 (sounds like 死)
/** Deterministic Taiwanese-style plate per vehicle id ("MKA-0520"). */
export function plateFor(id: number): string {
  let x = Math.imul(id + 0x9e37, 0x85ebca6b) >>> 0;
  const next = (n: number) => { x = (Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0; return x % n; };
  const l = () => PLATE_L[next(PLATE_L.length)], d = () => PLATE_D[next(PLATE_D.length)];
  return `${l()}${l()}${l()}-${d()}${d()}${d()}${d()}`;
}

function cache(game: Game): Cache {
  let c = caches.get(game);
  if (!c) {
    const markers: UIView['markers'] = [];
    for (const p of game.world.manifest.places) {
      const kind = PLACE_MARKERS[p.id];
      if (kind) markers.push({ kind, x: p.x, z: p.z, labelKey: `place.${p.id}` });
    }
    // named road segments (pedestrian streets included: they have no lanes) bucketed for the street-name fallback
    const segGrid = new Map<number, number[]>();
    game.world.roads.segments.forEach((sg, i) => {
      if (!sg.name) return;
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const [x, z] of sg.pts) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
      for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++) for (let gz = Math.floor(z0 / CELL); gz <= Math.floor(z1 / CELL); gz++) {
        const k = cellKey(gx, gz); const l = segGrid.get(k); if (l) l.push(i); else segGrid.set(k, [i]);
      }
    });
    c = { gps: null, route: { key: '', t: 0, pts: null }, sx: Infinity, sz: Infinity, zh: '', en: '', markers, plates: new Map(), segGrid, subs: [], toasts: [], cams: game.sim.wanted.cameras.map((q) => [q.x, q.z] as [number, number]), fadeAt: -1e9,
      social: { key: '', forum: [], messages: [] } };
    caches.set(game, c);
    const cc = c;
    // sim events -> subtitles / toasts (collected per tick, expired here)
    // a cursor, not sim.events: events emitted between ticks (a mission started from the phone or the debug API, UI
    // actions) land in the previous tick's array after this hook ran, and Sim.step() starts each tick with a new array
    const cursor = new EventCursor(); cursor.attach(game.sim);
    game.onTick.push((g) => {
      const now = performance.now();
      cursor.take(g.sim, (e) => {
        if (e.type === 'subtitle') cc.subs.push({ speakerKey: e.speaker, key: e.key, vars: e.vars, untilMs: now + e.duration * 1000 });
        else if (e.type === 'toast') cc.toasts.push({ key: e.key, vars: e.vars, kind: e.key.startsWith('toast.evaded') ? 'wanted' : 'info', atMs: now });
        else if (e.type === 'arrest' || e.type === 'hospital') cc.fadeAt = now;
        else if (e.type === 'missionStart' || e.type === 'missionComplete') { const d = g.sim.missions.defs.find((x) => x.id === e.id); if (d) cc.toasts.push({ key: e.type === 'missionStart' ? 'toast.missionStart' : 'toast.missionComplete', vars: { title: `@${d.titleKey}` }, kind: 'info', atMs: now }); }
        else if (e.type === 'missionFail') cc.toasts.push({ key: 'toast.missionFailed', vars: { reason: `@${e.reason}` }, kind: 'wanted', atMs: now });
        else if (e.type === 'money' && (e.reason === 'fine' || e.reason === 'hospital')) cc.toasts.push({ key: e.reason === 'fine' ? 'toast.arrested' : 'toast.hospital', vars: { amount: -e.delta }, kind: 'wanted', atMs: now });
      });
      if (cc.subs.length > 12) cc.subs.splice(0, cc.subs.length - 12);
      if (cc.toasts.length > 12) cc.toasts.splice(0, cc.toasts.length - 12);
    });
  }
  return c;
}

/** Race / claw state for the activity overlay (plain numbers and strings). */
function activityView(game: Game): UIView['activity'] {
  const sim = game.sim;
  const cl = sim.claw.active;
  if (cl) return { kind: 'claw', data: { x: cl.x, y: cl.y, t: Math.max(0, cl.t), phase: cl.phase, result: cl.result, prizes: cl.prizes.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.kind}`).join(';'), won: cl.won } };
  const r = sim.race.active;
  if (r) return { kind: 'race', data: { countdown: Math.max(0, r.countdown), cp: r.next, total: r.checkpoints.length, rank: sim.race.rank(), time: r.t, titleKey: r.track.titleKey } };
  return { kind: null, data: {} };
}

/** GPS polyline along the directed lane graph (one-way streets respected), refreshed every 1.5 s or on target change. */
function gpsRoute(game: Game, c: Cache, target: [number, number] | null | undefined): [number, number][] | null {
  if (!target) { c.route = { key: '', t: 0, pts: null }; return null; }
  const sim = game.sim, p = sim.player, pos = p.pos;
  const key = `${target[0].toFixed(0)},${target[1].toFixed(0)}`;
  const now = performance.now();
  if (key === c.route.key && now - c.route.t < 1500) return c.route.pts;
  if (!c.gps) c.gps = new Gps(game.world.roads, sim.query);
  const heading = p.mode === 'vehicle' && p.vehicle ? p.vehicle.heading() : p.heading;
  const r = c.gps.route(pos.x, pos.z, heading, target[0], target[1], sim.player.mode === 'vehicle' && !!sim.player.vehicle && !sim.player.vehicle.def.twoWheel);
  c.route = { key, t: now, pts: r ? r.pts.map((q) => [q[0], q[1]] as [number, number]) : [[pos.x, pos.z], target] };
  return c.route.pts;
}

// ---------------------------------------------------------------- 鄉民夜市 BBS, messages, 飽嗝外送 BURP
const pickLoc = (l: Loc, lang: Lang): string => (lang === 'en' ? l.en || l.zh : l.zh);
/** Language-neutral sim vars plus the bilingual ones (street names, addresses) resolved for the current language. */
function withLoc(vars: I18nVars | undefined, loc: Record<string, Loc> | undefined, lang: Lang): I18nVars | undefined {
  if (!loc) return vars;
  const out: I18nVars = { ...vars };
  for (const k of Object.keys(loc)) out[k] = pickLoc(loc[k], lang);
  return out;
}
function postView(p: ForumPost, lang: Lang): ForumPostView {
  const vars = withLoc(p.vars, p.loc, lang) ?? {};
  return {
    id: p.id, board: p.board, titleKey: p.titleKey, vars, author: p.author, push: p.push, boo: p.boo, atGameMin: p.atGameMin, bodyKey: p.bodyKey, bodyVars: vars,
    // comments may quote the post's street/time; follow-ups carry their own street
    comments: p.comments.map((cm) => ({ author: cm.author, key: cm.key, vars: cm.vars || cm.loc ? { ...vars, ...withLoc(cm.vars, cm.loc, lang) } : vars, push: cm.tag === 'push', tag: cm.tag })),
  };
}
function messageView(m: PhoneMessage, lang: Lang): MessageView {
  return { id: m.id, thread: m.thread, fromKey: m.fromKey, key: m.key, vars: withLoc(m.vars, m.loc, lang), mine: m.mine, atGameMin: m.atGameMin };
}
/** Forum + the active lead's phone, re-mapped only when the social system changed (or language / lead switched). */
function socialViews(game: Game, c: Cache, lang: Lang): SocialCache {
  const s = game.sim.social, who = game.sim.player.active;
  const key = `${s.version}|${lang}|${who}`;
  if (c.social.key !== key) c.social = { key, forum: s.forum.map((p) => postView(p, lang)), messages: s.phone(who).map((m) => messageView(m, lang)) };
  return c.social;
}
function offerView(o: DeliveryOrder, payout: number, lang: Lang): DeliveryOfferView {
  return {
    id: o.id, restaurantKey: '', restaurantName: o.pickup.name, pickup: [o.pickup.x, o.pickup.z], dropoff: [o.dropoff.x, o.dropoff.z],
    pickupStreet: pickLoc(o.pickupLabel, lang), dropoffStreet: pickLoc(o.dropoffLabel, lang), payout, timeLimitS: o.timeLimitS,
  };
}

export function buildUIView(game: Game): UIView {
  const sim = game.sim, p = sim.player, c = cache(game);
  const v = p.mode === 'vehicle' ? p.vehicle : null;
  const pos = p.pos;
  const ch = p.chars[p.active];
  const w = sim.clock.weather;
  // street name: segment of the nearest lane; pedestrian streets have no lanes, so a closer named segment wins
  // (re-queried after moving 3 m)
  if (Math.hypot(pos.x - c.sx, pos.z - c.sz) > 3) {
    c.sx = pos.x; c.sz = pos.z;
    const segs = game.world.roads.segments;
    const hit = sim.query.nearestLane(pos.x, pos.z, 40, (l) => !!segs[l.seg]?.name);
    let seg = hit ? segs[hit.lane.seg] : null, best = hit ? hit.d : 40;
    const gx = Math.floor(pos.x / CELL), gz = Math.floor(pos.z / CELL);
    for (let ix = gx - 1; ix <= gx + 1; ix++) for (let iz = gz - 1; iz <= gz + 1; iz++) {
      for (const i of c.segGrid.get(cellKey(ix, iz)) ?? []) {
        const d = distPointPolyline(pos.x, pos.z, segs[i].pts).d + 2;
        if (d < best) { best = d; seg = segs[i]; }
      }
    }
    c.zh = seg?.name ?? ''; c.en = seg?.nameEn ?? '';
  }
  let plate: string | null = null;
  if (v) { plate = c.plates.get(v.id) ?? plateFor(v.id); c.plates.set(v.id, plate); }
  // interaction prompt: a rideable vehicle within the sim's mount radius (Sim.step: 3.2 m), anchored above it
  let prompt: UIView['prompt'] = null;
  const startable = sim.missions.startable();
  const raceAt = startable ? null : sim.race.markerNear(sim);
  if (game.cutscene) prompt = null;   // story shot: the dialogue has the screen (no 「按住 F 下車」 over the subtitles)
  else if (startable) prompt = { key: 'prompt.mission', vars: { title: `@${startable.titleKey}` }, keyLabel: keyLabel(game.input.bindings.interact[0]) };
  // street-race marker: on the bike F (or stopping) starts it; on foot, say what it wants (no key to press)
  else if (raceAt && p.mode === 'vehicle') prompt = { key: 'prompt.mission', vars: { title: `@${raceAt.titleKey}` }, keyLabel: keyLabel(game.input.bindings.interact[0]) };
  else if (raceAt) prompt = { key: 'prompt.raceFoot', vars: { title: `@${raceAt.titleKey}` }, keyLabel: '' };
  else if (p.mode === 'vehicle' && v && Math.abs(v.speed) < 3) prompt = { key: 'prompt.exit', keyLabel: keyLabel(game.input.bindings.interact[0]), hold: true };
  else if (p.mode === 'foot' && sim.claw.canPlay()) prompt = { key: 'prompt.claw', keyLabel: keyLabel(game.input.bindings.interact[0]) };
  else if (p.mode === 'foot' && sim.storeNear()) prompt = { key: 'prompt.store', keyLabel: keyLabel(game.input.bindings.interact[0]) };
  else if (p.mode === 'foot') {
    const near = sim.nearestVehicle(pos.x, pos.z, 3.2);
    if (!near) {
      const ag = sim.traffic.agents.find((a) => !a.dead && !a.scripted && a.v < 4 && (a.kind === 'car' || a.kind === 'taxi' || a.kind === 'scooter') && Math.hypot(a.x - pos.x, a.z - pos.z) < (a.kind === 'scooter' ? 3.4 : 4.6));
      if (ag) prompt = { key: 'prompt.hijack', keyLabel: keyLabel(game.input.bindings.interact[0]) };
    }
    if (near) {
      prompt = { key: 'prompt.ride', keyLabel: keyLabel(game.input.bindings.interact[0]) };
      const cam = game.gfx?.rig.camera;
      if (cam) {
        const vp = near.position();
        tmp.set(vp.x, vp.y + 1.1, vp.z).project(cam);
        if (tmp.z < 1 && Math.abs(tmp.x) < 1.2 && Math.abs(tmp.y) < 1.2) prompt.screen = [(tmp.x + 1) / 2, (1 - tmp.y) / 2];
      }
    }
  }
  // mission receipt: title, step lines (done / active / todo), timer, payout, marker
  const mo = sim.missions.objective();
  let objective: UIView['objective'] = null;
  if (mo) {
    objective = {
      id: mo.id, titleKey: mo.titleKey,
      lines: mo.steps.map((st, i) => ({ key: st.key, vars: i === mo.stepIndex ? mo.vars : st.vars, state: i < mo.stepIndex ? 'done' as const : i === mo.stepIndex ? 'active' as const : 'todo' as const })),
      timerS: mo.timerS, payout: mo.payout, target: mo.target ?? undefined,
    };
    if (mo.failReason) objective.lines.unshift({ key: 'toast.missionFailed', vars: { reason: `@${mo.failReason}` }, state: 'active' });
  }
  const rr = sim.race.active;
  if (!objective && rr) {
    const cpS = rr.checkpoints[Math.min(rr.next, rr.checkpoints.length - 1)];
    let acc = 0, tx = rr.line[0][0], tz = rr.line[0][1];
    for (let i = 1; i < rr.line.length; i++) { const L = Math.hypot(rr.line[i][0] - rr.line[i - 1][0], rr.line[i][1] - rr.line[i - 1][1]); if (acc + L >= cpS) { const t = (cpS - acc) / (L || 1); tx = rr.line[i - 1][0] + (rr.line[i][0] - rr.line[i - 1][0]) * t; tz = rr.line[i - 1][1] + (rr.line[i][1] - rr.line[i - 1][1]) * t; break; } acc += L; }
    objective = { id: 'race', titleKey: rr.track.titleKey, lines: [{ key: 'race.obj.cp', vars: { n: rr.next, total: rr.checkpoints.length }, state: 'active' }, { key: 'race.obj.rank', vars: { rank: sim.race.rank() }, state: 'active' }], target: [tx, tz] };
  }
  const station = game.audio?.radioStation ?? null;
  const info = station !== null ? game.audio?.engine.stations().find((s) => s.id === station) : undefined;
  // phone: forum + messages (cached), BURP offers / active order (receipt objective, map target)
  const lang = getLang();
  const soc = socialViews(game, c, lang);
  const dl = sim.delivery, act = dl.active;
  let activeDelivery: DeliveryOfferView | null = null, payNow = 0;
  if (act) {
    payNow = dl.payoutNow().total;
    activeDelivery = { ...offerView(act, payNow, lang), stage: act.stage, timeLeftS: Math.max(0, act.timeLeftS) };
    const tg = act.stage === 'pickup' ? act.pickup : act.dropoff;
    const d = Math.hypot(tg.x - pos.x, tg.z - pos.z);
    const lines: ObjectiveView['lines'] = [
      { key: 'obj.delivery.pickup', vars: { place: act.pickup.name }, state: act.stage === 'pickup' ? 'active' : 'done', distM: act.stage === 'pickup' ? d : undefined },
      { key: 'obj.delivery.dropoff', vars: { place: activeDelivery.dropoffStreet }, state: act.stage === 'dropoff' ? 'active' : 'todo', distM: act.stage === 'dropoff' ? d : undefined },
    ];
    if (act.stage === 'dropoff') lines.push({ key: 'obj.delivery.food', vars: { pct: Math.round(act.condition * 100) }, state: 'todo' });
    if (act.late) lines.push({ key: 'obj.delivery.late', state: 'active' });
    objective = { id: `burp-${act.id}`, titleKey: 'obj.delivery.title', vars: { id: String(act.id).padStart(4, '0') }, lines, timerS: Math.max(0, act.timeLeftS), payout: payNow, target: [tg.x, tg.z], storeKey: 'brand.burp' };
  }
  const offers = dl.offers.map((o) => offerView(o, dl.quote(o), lang))
    .sort((a, b) => Math.hypot(a.pickup[0] - pos.x, a.pickup[1] - pos.z) - Math.hypot(b.pickup[0] - pos.x, b.pickup[1] - pos.z));
  const earned = dl.earningsToday();
  return {
    lang,
    paused: game.paused,
    time: { hours: sim.clock.state.hours, day: sim.clock.state.day, weather: w.kind, rain: w.rain },
    player: {
      character: p.active, money: ch.money, debt: ch.debt, mode: p.mode,
      vehicleKind: v ? v.def.kind : null, vehicleNameKey: v ? `vehicle.${v.def.kind}` : null, plate,
      speedKmh: Math.abs(v ? v.speed : p.speed) * 3.6, health: p.health, stamina: p.stamina, vehicleCondition: v ? 1 - v.damage : 1,
      x: pos.x, z: pos.z, heading: v ? v.heading() : p.heading, streetZh: c.zh, streetEn: c.en,
      wetGripPct: -Math.round((1 - wetGrip(w.wetness)) * 100),
    },
    wanted: {
      level: sim.wanted.level, heat: sim.wanted.heat, searching: sim.wanted.level > 0 && sim.wanted.searching,
      searchCenter: sim.wanted.level > 0 && sim.wanted.searching ? sim.wanted.lastSeen : null, searchRadius: 50 + sim.wanted.level * 25,
      police: sim.wanted.police.filter((a) => !a.dead).map((a) => [a.x, a.z] as [number, number]), pursuit: sim.wanted.level > 0 && !sim.wanted.searching,
    },
    objective,
    waypoint: game.waypoint,
    // nothing on: the GPS points at the next story marker for whoever you are playing (playtest M1 m-11)
    route: gpsRoute(game, c, objective?.target ?? game.waypoint ?? nextStoryMarker(game)),
    prompt,
    subtitles: c.subs.filter((x) => x.untilMs > performance.now()),
    toasts: c.toasts,
    radio: { station, nameKey: info?.nameKey ?? null, freq: info?.freq ?? null },
    phone: {
      messages: soc.messages, forum: soc.forum, offers, activeDelivery, unread: sim.social.unread(p.active),
      earnings: { today: earned.today, orders: earned.orders, log: dl.history.slice(-12).map((r) => ({ id: r.id, name: r.name, payout: r.payout, atGameMin: r.atGameMin })) },
    },
    // static places, mission/race starts, the street cameras around you (路口監視器: crimes they see are reported) and
    // BURP offers (pickups; the active order's pickup/dropoff are drawn from phone.activeDelivery)
    markers: c.markers.concat(mo ? [] : sim.missions.available().map((d) => { const [x, z] = sim.missions.startPos(d); return { kind: 'mission' as const, x, z, labelKey: d.titleKey }; }))
      .concat(mo || rr ? [] : RACE_TRACKS.map((t) => { const [x, z] = sim.race.startPos(t); return { kind: 'race' as const, x, z, labelKey: t.titleKey }; }))
      .concat(c.cams.filter(([x, z]) => Math.abs(x - pos.x) < 160 && Math.abs(z - pos.z) < 160).map(([x, z]) => ({ kind: 'cctv' as const, x, z, labelKey: 'marker.cctv' })))
      .concat(act ? [] : dl.offers.map((o) => ({ kind: 'delivery' as const, x: o.pickup.x, z: o.pickup.z, labelKey: 'marker.delivery' }))),
    activity: act ? { kind: 'delivery', data: { id: act.id, stage: act.stage, timeLeftS: Math.ceil(Math.max(0, act.timeLeftS)), condition: Math.round(act.condition * 100), payout: payNow } } : activityView(game),
    // black, then fade back in over ~2 s after an arrest or a knock-out
    fade: Math.max(0, Math.min(1, 1.25 - (performance.now() - c.fadeAt) / 1600)),
  };
}

/** The nearest available main-mission marker for the active character, when no mission, race or delivery is running. */
function nextStoryMarker(game: Game): [number, number] | null {
  const sim = game.sim;
  if (sim.missions.active || sim.race.active || sim.delivery.active) return null;
  const p = sim.player.pos;
  let best: [number, number] | null = null, bd = Infinity;
  for (const d of sim.missions.available()) {
    if (d.character !== 'any' && d.character !== sim.player.active) continue;
    const [x, z] = sim.missions.startPos(d);
    const dd = Math.hypot(x - p.x, z - p.z);
    if (dd > 8 && dd < bd) { bd = dd; best = [x, z]; }
  }
  return best;
}
