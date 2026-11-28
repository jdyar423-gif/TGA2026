// 鄉民夜市 BBS + phone messages (M1-PHN-004, M1-PHN-005, M1-PHN-006). Real world data, fixed seeds, no GPU.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { join, resolve } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import type { WorldData } from '../../src/sim/world/types';
import { Sim } from '../../src/sim/Sim';
import { neutralInput, type InputFrame } from '../../src/sim/input';
import type { SimEvent } from '../../src/sim/events';
import type { CrimeKind } from '../../src/sim/wanted/Wanted';
import type { Game } from '../../src/Game';
import type { UIView } from '../../src/ui/types';
import { buildUIView } from '../../src/ui/viewModel';
import { t, setLang } from '../../src/ui/i18n';
import zhTW from '../../src/core/i18n/zh-TW.json';
import enTab from '../../src/core/i18n/en.json';
import { TOPICS, ANY_COMMENTS, AGAIN_COMMENTS, CHASE_UP_KEY, INCIDENT_VARS, AMBIENT_VARS, type Topic } from '../../src/sim/social/content';
import { MAX_POSTS, type ForumPost } from '../../src/sim/social/Social';
import { DT } from '../../src/core/math';

const ROOT = resolve(import.meta.dirname, '../..');
const ZH = zhTW as Record<string, string>, EN = enTab as Record<string, string>;
let W: WorldData;
beforeAll(async () => { W = await loadWorld(nodeLoader(join(ROOT, 'public'))); }, 120000);
afterAll(() => setLang('zh-TW'));
const inp = neutralInput();

async function makeSim(hours: number, spawn = 'zhonghua', seed = 11, weather: 'clear' | 'afterRain' | 'rain' = 'clear'): Promise<Sim> {
  const sim = await Sim.create({ seed, world: W, startTime: hours, weather, spawn });
  sim.clock.weatherLocked = true;
  return sim;
}
/** No pedestrians, no ambient traffic: only what the test places (peds frozen). */
function quiet(sim: Sim): Sim {
  sim.peds.maxPeds = 0; sim.peds.peds.length = 0;
  sim.traffic.densityScale = 0;
  for (const a of [...sim.traffic.agents]) sim.traffic.despawn(a);
  const i = sim.systems.findIndex((s) => s.name === 'peds'); if (i >= 0) sim.systems.splice(i, 1);
  return sim;
}
function run(sim: Sim, secs: number, onEvent?: (e: SimEvent) => void, input: InputFrame = inp, each?: () => void): void {
  const n = Math.round(secs * 60);
  for (let i = 0; i < n; i++) { each?.(); sim.step(input); if (onEvent) for (const e of sim.events) onEvent(e); }
}
/** Game seconds per tick (the clock runs 60× real time by default). */
const gsPerTick = (sim: Sim) => sim.clock.state.timeScale * DT;
/** Step until `game` game-seconds have passed. */
const runGame = (sim: Sim, gameSecs: number, onEvent?: (e: SimEvent) => void) => run(sim, gameSecs / gsPerTick(sim) / 60, onEvent);
/** The UI adapter on a headless game (the view the HUD and phone render). */
function view(sim: Sim, lang: 'zh-TW' | 'en' = 'zh-TW'): UIView {
  setLang(lang);
  const game = { sim, world: sim.world, paused: false, waypoint: null, input: { bindings: { interact: ['KeyE'] } }, gfx: undefined, audio: null, onTick: [] } as unknown as Game;
  return buildUIView(game);
}
function postText(v: UIView, id: number): string {
  const p = v.phone.forum.find((x) => x.id === id)!;
  return `${t(p.titleKey, p.vars)}\n${t(p.bodyKey!, p.bodyVars)}`;
}
const mins = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const segMid = (w: WorldData, id: number): [number, number] => { const s = w.roads.segments[id]; const p = s.pts[Math.floor(s.pts.length / 2)]; return [p[0], p[1]]; };
/** Road points far apart from each other inside the slice (separate incidents never share a thread). */
function spreadSpots(w: WorldData, n: number, gap: number): [number, number][] {
  const b = w.manifest.bounds; const out: [number, number][] = [];
  for (const s of w.roads.segments) {
    if (!s.name || (s.cls !== 'residential' && s.cls !== 'tertiary' && s.cls !== 'secondary')) continue;
    const p = segMid(w, s.id);
    if (p[0] < b.minX + 80 || p[0] > b.maxX - 80 || p[1] < b.minZ + 80 || p[1] > b.maxZ - 80) continue;
    if (out.every((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) > gap)) out.push(p);
    if (out.length === n) return out;
  }
  throw new Error('not enough spots');
}
/** A police car parked with line of sight to (x,z): any crime there is reported at once. */
function placePolice(sim: Sim, x: number, z: number): void {
  for (let k = 0; k < 400; k++) {
    const a = (k * 2.399) % (Math.PI * 2), r = 10 + (k % 15);
    const px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r;
    if (sim.query.buildingAt(px, pz) || !sim.phys.lineOfSight(px, 1.5, pz, x, 1.2, z)) continue;
    const nl = sim.query.nearestLane(px, pz, 60)!;
    const cop = sim.traffic.spawnOnLane(nl.lane.id, nl.s, 'police', true);
    cop.x = px; cop.z = pz; cop.px = px; cop.pz = pz; cop.v = 0;
    return;
  }
  throw new Error('no police spot');
}

describe('forum content', () => {
  it('every template exists in zh-TW and en, uses only the vars the system provides, and incident bodies quote street, time and weather', () => {
    const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    const incident = new Set<Topic>(['hitPed', 'hitVehicle', 'steal', 'shove', 'arcadeRide', 'redLight', 'wrongWay', 'reckless', 'chase', 'arrest', 'evaded', 'crash', 'mission']);
    let keys = 0;
    const check = (key: string, allowed: readonly string[]) => {
      keys++;
      expect(ZH[key], key).toBeTruthy(); expect(EN[key], key).toBeTruthy();
      for (const v of ph(ZH[key])) expect(allowed, `${key} {${v}}`).toContain(v);
    };
    for (const [topic, spec] of Object.entries(TOPICS) as [Topic, (typeof TOPICS)[Topic]][]) {
      const vars = incident.has(topic) ? INCIDENT_VARS : AMBIENT_VARS;
      for (let i = 0; i < spec.titles; i++) check(`forum.t.${topic}.${i}`, vars);
      for (let i = 0; i < spec.bodies; i++) {
        check(`forum.b.${topic}.${i}`, vars);
        if (incident.has(topic)) for (const v of ['street', 'time', 'weather']) expect(ph(ZH[`forum.b.${topic}.${i}`]), `forum.b.${topic}.${i}`).toContain(v);
      }
      for (const tag of ['p', 'b', 'a'] as const) for (let i = 0; i < spec.comments[tag]; i++) check(`forum.c.${topic}.${tag}${i}`, vars);
      expect(ZH[`forum.t.${topic}.${spec.titles}`], `no extra title for ${topic}`).toBeUndefined();
      expect(ZH[`forum.b.${topic}.${spec.bodies}`], `no extra body for ${topic}`).toBeUndefined();
      if (spec.pairs) {
        expect(spec.pairs.length).toBe(spec.titles);
        for (const l of spec.pairs) { expect(l.length).toBeGreaterThan(0); for (const b of l) expect(b).toBeLessThan(spec.bodies); }
      }
    }
    for (const tag of ['p', 'b', 'a'] as const) for (let i = 0; i < ANY_COMMENTS[tag]; i++) check(`forum.c.any.${tag}${i}`, ['street']);
    for (let i = 0; i < AGAIN_COMMENTS; i++) check(`forum.c.again.${i}`, ['street', 'time']);
    check(CHASE_UP_KEY, ['n']);
    console.log(`[phn005c] topics=${Object.keys(TOPICS).length} templates=${keys}`);
  });
});

describe('鄉民夜市 BBS', () => {
  it('M1-PHN-005: a scooter knocks a pedestrian over in crowded Ximending at 20:00; within 30 game-seconds of the first phone filming it a post names the street, time and weather', async () => {
    const sim = await makeSim(20, 'ximending', 5, 'afterRain');
    sim.peds.prewarm();
    run(sim, 1);
    const pp = sim.player.pos, h = sim.player.heading;
    const v = sim.spawnVehicle('scooter', pp.x, pp.z, h);
    sim.player.mount(v);
    sim.peds.spawnNear(pp.x + Math.sin(h) * 1.2, pp.z + Math.cos(h) * 1.2);
    v.body.setLinvel({ x: Math.sin(h) * 12, y: 0, z: Math.cos(h) * 12 }, true);
    let crime: Extract<SimEvent, { type: 'crime' }> | null = null;
    let crimeHours = 0, filmTick = -1, postTick = -1, filmers = 0;
    run(sim, 2, (e) => {
      if (e.type === 'crime' && e.crime === 'hitPed' && !crime) { crime = e; crimeHours = sim.clock.state.hours; }
      if (e.type === 'pedFilm' && crime && e.crimeId === crime.id) { filmers++; if (filmTick < 0) filmTick = sim.tick; }
      if (e.type === 'forumPost' && crime && postTick < 0 && sim.social.forum.find((p) => p.id === e.id)?.crimeId === crime.id) postTick = sim.tick;
    }, { ...inp, brake: 1 });
    expect(crime).not.toBeNull();
    const c = crime!;
    expect(filmers).toBeGreaterThan(0);
    expect(postTick).toBeGreaterThan(0);
    const afterGameS = (postTick - filmTick) * gsPerTick(sim);
    expect(afterGameS).toBeLessThanOrEqual(30);
    const post = sim.social.forum.find((p) => p.crimeId === c.id)!;
    expect(post.topic).toBe('hitPed');
    expect(Math.abs(mins(String(post.vars.time)) - Math.floor(crimeHours * 60))).toBeLessThanOrEqual(1);
    // the street the HUD shows at the crime spot is the one the netizens name
    sim.player.dismount(); sim.player.teleport(c.x, 1, c.z);
    const vz = view(sim, 'zh-TW');
    const zh = postText(vz, post.id);
    const ve = view(sim, 'en');
    const en = postText(ve, post.id);
    setLang('zh-TW');
    console.log(`[phn005] crime=hitPed filmers=${filmers} post +${afterGameS.toFixed(0)} game-s board=${post.board} street=${vz.player.streetZh}/${ve.player.streetEn} time=${post.vars.time} :: ${zh.replace('\n', ' || ')} :: ${en.split('\n')[0]}`);
    expect(vz.player.streetZh).not.toBe('');
    expect(zh).toContain(vz.player.streetZh);
    expect(zh).toContain(String(post.vars.time));
    expect(zh).toContain(t('weather.afterRain', undefined, 'zh-TW'));
    expect(zh).toContain(t('forum.who.scooter', undefined, 'zh-TW'));
    expect(en).toContain(ve.player.streetEn || ve.player.streetZh);
    expect(en).toContain(t('weather.afterRain', undefined, 'en'));
    expect(post.author).toMatch(/^[A-Za-z][A-Za-z0-9]{1,11}$/);
  });

  it('M1-PHN-005: every offence kind and the police storyline (chase, arrest, evaded) gets its own post with the right topic', async () => {
    const kinds: CrimeKind[] = ['hitPed', 'hitVehicle', 'steal', 'shove', 'arcadeRide', 'redLight', 'wrongWay', 'reckless'];
    const spots = spreadSpots(W, kinds.length, 320);
    const found: string[] = [];
    for (let k = 0; k < kinds.length; k++) {
      const sim = quiet(await makeSim(22, 'zhonghua', 30 + k));
      sim.wanted.arrestsEnabled = false;
      const [x, z] = spots[k];
      sim.player.teleport(x + 2, 1, z);
      placePolice(sim, x, z);
      const crime = sim.wanted.commit(kinds[k], x, z)!;
      const rep = sim.events.find((e) => e.type === 'report' && e.crimeId === crime.id);
      const report = rep && rep.type === 'report' ? rep.by : '';
      expect(report, kinds[k]).toBe('police');
      runGame(sim, 30);
      const post = sim.social.forum.find((p) => p.crimeId === crime.id);
      expect(post, kinds[k]).toBeDefined();
      expect(post!.topic).toBe(kinds[k]);
      const txt = postText(view(sim), post!.id);
      expect(txt).toContain(post!.loc.street.zh);
      expect(txt).toContain(String(post!.vars.time));
      found.push(`${kinds[k]}(${report}):${post!.titleKey.split('.').pop()}`);
    }
    // police storyline: a level-2 chase, then evading, then an arrest
    const sim = quiet(await makeSim(22, 'zhonghua', 40));
    sim.wanted.arrestsEnabled = false;
    const [cx, cz] = spots[0];
    sim.player.teleport(cx, 1, cz);
    sim.wanted.setLevel(2);
    runGame(sim, 30);
    expect(sim.social.forum.some((p) => p.topic === 'chase'), 'chase').toBe(true);
    sim.player.teleport(spots[4][0], 1, spots[4][1]); // hide far away: heat decays to 0
    let evadedAt = -1;
    run(sim, 60, (e) => { if (e.type === 'toast' && e.key === 'toast.evaded' && evadedAt < 0) evadedAt = sim.tick; });
    expect(evadedAt).toBeGreaterThan(0);
    expect(sim.social.forum.some((p) => p.topic === 'evaded'), 'evaded').toBe(true);
    sim.wanted.arrestsEnabled = true;
    sim.wanted.setLevel(1);
    const pp = sim.player.pos;
    const nl = sim.query.nearestLane(pp.x + 3, pp.z, 60)!;
    const cop = sim.traffic.spawnOnLane(nl.lane.id, nl.s, 'police', true);
    cop.x = pp.x + 3; cop.z = pp.z; cop.px = cop.x; cop.pz = cop.z; cop.v = 0;
    sim.wanted.police.push(cop);
    let arrested = false;
    run(sim, 6, (e) => { if (e.type === 'arrest') arrested = true; });
    runGame(sim, 30);
    expect(arrested).toBe(true);
    const arrest = sim.social.forum.find((p) => p.topic === 'arrest');
    expect(arrest, 'arrest').toBeDefined();
    console.log(`[phn005b] ${found.join(' ')} chase+evaded+arrest ok arrest@${arrest!.loc.street?.zh}`);
  });

  it('M1-PHN-006: push/boo counts evolve over game time and posts accumulate ≥ 3 templated comments', async () => {
    const sim = quiet(await makeSim(21, 'zhonghua', 8, 'afterRain'));
    sim.wanted.arrestsEnabled = false;
    const [x, z] = spreadSpots(W, 1, 1)[0];
    sim.player.teleport(x + 2, 1, z);
    placePolice(sim, x, z);
    const crime = sim.wanted.commit('hitVehicle', x, z)!;
    runGame(sim, 30);
    const post = sim.social.forum.find((p) => p.crimeId === crime.id)!;
    expect(post).toBeDefined();
    const samples: string[] = [];
    let changes = 0, prev = `${post.push}/${post.boo}`;
    for (let m = 0; m < 30; m++) {
      runGame(sim, 60);
      const cur = `${post.push}/${post.boo}`;
      if (cur !== prev) changes++;
      prev = cur;
      if (m % 3 === 0) samples.push(`${cur}(${post.comments.length})`);
    }
    const v = view(sim);
    const pv = v.phone.forum.find((p) => p.id === post.id)!;
    console.log(`[phn006] post #${post.id} ${post.titleKey}: push/boo(comments) every 3 game-min ${samples.join(' > ')}; ${changes}/30 minutes changed; comments=${pv.comments.map((c) => `${c.tag}:${t(c.key, c.vars)}`).join(' | ')}`);
    expect(changes).toBeGreaterThanOrEqual(8);
    expect(post.push + post.boo).toBeGreaterThan(10);
    expect(pv.comments.length).toBeGreaterThanOrEqual(3);
    for (const c of pv.comments) {
      expect(ZH[c.key], c.key).toBeTruthy();
      expect(typeof c.push).toBe('boolean');
      expect(['push', 'boo', 'arrow']).toContain(c.tag);
      expect(t(c.key, c.vars)).not.toMatch(/\{\w+\}/);
      expect(c.author).toMatch(/^[A-Za-z][A-Za-z0-9]{1,11}$/);
    }
    expect(post.push).toBeGreaterThanOrEqual(post.comments.filter((c) => c.tag === 'push').length);
    // every post that has been up for 30 game-minutes has ≥ 3 comments
    const nowMin = sim.clock.state.day * 1440 + sim.clock.state.hours * 60;
    const old = sim.social.forum.filter((p) => nowMin - p.atGameMin >= 30);
    expect(old.length).toBeGreaterThan(5);
    for (const p of old) expect(p.comments.length, p.titleKey).toBeGreaterThanOrEqual(3);
  });

  it('M1-PHN-005: the boards are never empty, ambient posts follow the weather and the clock, storage stays capped', async () => {
    const sim = quiet(await makeSim(21, 'zhonghua', 12, 'clear'));
    const boards = (s: Sim) => { const n: Record<string, number> = { gossip: 0, wanhua: 0, ximen: 0 }; for (const p of s.social.forum) n[p.board]++; return n; };
    const b0 = boards(sim);
    for (const k of Object.keys(b0)) expect(b0[k], k).toBeGreaterThanOrEqual(2);
    // a sudden downpour: the locals post about it within a few game-minutes, quoting the weather
    sim.clock.setWeather('rain');
    let rainPost: ForumPost | undefined;
    runGame(sim, 200, (e) => { if (e.type === 'forumPost' && !rainPost) { const p = sim.social.forum.find((q) => q.id === e.id); if (p?.topic === 'rain') rainPost = p; } });
    expect(rainPost).toBeDefined();
    const txt = postText(view(sim), rainPost!.id);
    expect(txt).toContain(t('weather.rain', undefined, 'zh-TW'));
    // a long fast-forward (10 game-min per tick, 300 game-hours): hundreds of posts, storage capped, every board alive
    sim.clock.weatherLocked = false;
    sim.clock.state.timeScale = 36000;
    const topics = new Set<string>();
    run(sim, 30, (e) => { if (e.type === 'forumPost') { const p = sim.social.forum.find((q) => q.id === e.id); if (p) topics.add(p.topic); } });
    const b1 = boards(sim);
    console.log(`[phn005d] seeded boards=${JSON.stringify(b0)} rain post=${rainPost!.titleKey} "${txt.split('\n')[0]}" after fast-forward posts=${sim.social.stats.posts} stored=${sim.social.forum.length} boards=${JSON.stringify(b1)} topics=${[...topics].join(',')}`);
    expect(sim.social.stats.posts).toBeGreaterThan(MAX_POSTS + 20);
    expect(sim.social.forum.length).toBeLessThanOrEqual(MAX_POSTS);
    for (const k of Object.keys(b1)) expect(b1[k], k).toBeGreaterThanOrEqual(3);
    for (const want of ['nightmarket', 'garbage', 'mrt', 'breakfast', 'latenight']) expect([...topics], want).toContain(want);
  });
});

describe('phone messages', () => {
  it('M1-PHN-004: 彪哥 and 小芸 threads are seeded, postMessage feeds missions, customers and story beats follow progress, each lead has a phone', async () => {
    const sim = quiet(await makeSim(21, 'ximending', 3, 'afterRain'));
    run(sim, 0.2);
    let v = view(sim);
    const threads = (vv: UIView) => [...new Set(vv.phone.messages.map((m) => m.thread))];
    expect(threads(v)).toEqual(expect.arrayContaining(['biao', 'yun']));
    const debt = v.phone.messages.find((m) => m.thread === 'biao' && m.fromKey === 'char.biao' && m.vars?.amount !== undefined)!;
    expect(debt.vars!.amount).toBe(1280000);
    expect(t(debt.key, debt.vars)).toContain('1,280,000');
    expect(v.phone.messages.some((m) => m.thread === 'yun' && m.fromKey === 'char.yun' && !m.mine)).toBe(true);
    expect(v.phone.messages.some((m) => m.thread === 'yun' && m.mine)).toBe(true);
    expect(v.phone.unread).toBeGreaterThan(0);
    // missions post through the API: a message event, on the active lead's phone
    const ev: SimEvent[] = [];
    const m = sim.social.postMessage('biao', 'char.biao', 'msg.biao.wanted');
    for (const e of sim.events) if (e.type === 'message') ev.push(e);
    expect(ev.some((e) => e.type === 'message' && e.id === m.id && e.thread === 'biao')).toBe(true);
    v = view(sim);
    expect(v.phone.messages[v.phone.messages.length - 1].key).toBe('msg.biao.wanted');
    // a BURP order: the customer writes when it is accepted and when it arrives; 小芸 cheers the first delivery
    const id = sim.delivery.start()!;
    expect(id).not.toBeNull();
    const a = sim.delivery.active!;
    sim.player.teleport(a.pickup.x, 1, a.pickup.z);
    run(sim, 1);
    sim.player.teleport(a.dropoff.x, 1, a.dropoff.z);
    run(sim, 1);
    expect(sim.delivery.stats.delivered).toBe(1);
    runGame(sim, 4 * 60);
    v = view(sim);
    const cust = v.phone.messages.filter((x) => x.thread === 'customer');
    expect(cust.length).toBeGreaterThanOrEqual(2);
    expect(cust.every((x) => x.fromKey === 'char.customer' && !x.mine)).toBe(true);
    for (const x of cust) expect(t(x.key, x.vars)).not.toMatch(/\{\w+\}/);
    expect(v.phone.messages.some((x) => x.key === 'msg.yun.firstDelivery')).toBe(true);
    // 小芸's own phone: the same conversation with 阿凱 (mirrored), not 阿凱's other threads
    sim.switchCharacter('yun');
    const vy = view(sim);
    expect(threads(vy)).toContain('kai');
    expect(threads(vy)).not.toContain('biao');
    expect(vy.phone.messages.filter((x) => x.thread === 'kai' && x.fromKey === 'char.kai' && !x.mine).length).toBeGreaterThanOrEqual(1);
    setLang('zh-TW');
    console.log(`[phn004] kai threads=${threads(v).join(',')} (${v.phone.messages.length} msgs, unread ${v.phone.unread}) yun threads=${threads(vy).join(',')}; customer=${cust.map((x) => x.key).join(',')}; debt="${t(debt.key, debt.vars)}"`);
  });
});

describe('save', () => {
  it('serialize()/load() round-trips the forum and phones as plain JSON and evolves identically afterwards', async () => {
    const a = quiet(await makeSim(21, 'zhonghua', 21));
    runGame(a, 20 * 60);
    const json = JSON.stringify(a.social.serialize());
    const b = quiet(await makeSim(9, 'zhonghua', 99));
    b.social.load(JSON.parse(json));
    b.clock.state = { ...a.clock.state }; b.clock.setWeather(a.clock.weather.kind);
    expect(JSON.stringify(b.social.forum)).toBe(JSON.stringify(a.social.forum));
    expect(JSON.stringify(b.social.messages)).toBe(JSON.stringify(a.social.messages));
    runGame(a, 15 * 60); runGame(b, 15 * 60);
    console.log(`[social_save] ${json.length} bytes, posts=${a.social.forum.length} msgs=${a.social.messages.length}; after 15 more game-min identical=${JSON.stringify(a.social.forum) === JSON.stringify(b.social.forum)}`);
    expect(JSON.stringify(b.social.forum)).toBe(JSON.stringify(a.social.forum));
  });
});
