// Main missions played start-to-finish by a scripted-input bot (M1-MIS-001..007). The bot only produces InputFrames
// (walking toward markers, the driving autopilot, the character-switch key) — no teleports or state pokes.
import { describe, it, expect, beforeAll } from 'vitest';
import { join, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import type { WorldData } from '../../src/sim/world/types';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
import type { SimEvent } from '../../src/sim/events';
import { MissionBot } from '../../src/debug/bot';
import { TABLES, interpolate } from '../../src/ui/i18n';

const ROOT = resolve(import.meta.dirname, '../..');
let W: WorldData;
beforeAll(async () => { W = await loadWorld(nodeLoader(join(ROOT, 'public'))); }, 120000);

async function makeSim(hours: number, spawn: string, seed = 21): Promise<Sim> {
  const sim = await Sim.create({ seed, world: W, startTime: hours, weather: 'clear', spawn });
  sim.clock.weatherLocked = true;
  sim.peds.prewarm(); sim.traffic.prewarm();
  return sim;
}

/** Walk the player to a mission's start marker (on foot) — mirrors a player walking into the marker. */
function walkToStart(sim: Sim, id: string, bot: MissionBot, maxS = 120, events?: SimEvent[]): boolean {
  const def = sim.missions.defs.find((d) => d.id === id)!;
  const [sx, sz] = sim.missions.startPos(def);
  let still = 0, last = [sim.player.pos.x, sim.player.pos.z];
  for (let i = 0; i < maxS * 60 && !sim.missions.active; i++) {
    const pos = sim.player.pos;
    // press interact at the centre, or anywhere inside the marker once something (a kerb, a parked bike) stops the walk
    still = Math.hypot(pos.x - last[0], pos.z - last[1]) < 0.01 ? still + 1 : 0; last = [pos.x, pos.z];
    const d = Math.hypot(pos.x - sx, pos.z - sz);
    sim.step(d > 2 && !(d < def.start.radius - 1 && still > 60) ? bot.ap.walk(sx, sz, false) : { ...neutralInput(), interact: (i & 7) < 4 });
    if (events) for (const e of sim.events) events.push(e); // the first lines are spoken on the tick the mission starts
  }
  return sim.missions.active?.def.id === id;
}

function play(sim: Sim, bot: MissionBot, maxS: number): { events: SimEvent[]; t: number } {
  const events: SimEvent[] = [];
  const t0 = sim.tick;
  for (let i = 0; i < maxS * 60 && sim.missions.active; i++) {
    sim.step(bot.input());
    for (const e of sim.events) if (e.type.startsWith('mission') || e.type === 'subtitle' || e.type === 'arrest' || e.type === 'wantedLevel') events.push(e);
  }
  return { events, t: (sim.tick - t0) / 60 };
}

describe('missions', () => {
  it('M1-MIS-001/006: data-defined steps with objective keys and markers; unlock order', async () => {
    const sim = await makeSim(21, 'ximending');
    const m = sim.missions;
    expect(m.defs.map((d) => d.id)).toEqual(['lastOrder', 'nightRun', 'temple']);
    for (const d of m.defs) for (const s of d.steps) { expect(s.objKey).toMatch(/^mis\./); expect(typeof s.check).toBe('function'); }
    expect(m.available().map((d) => d.id)).toEqual(['lastOrder']);
    m.completed.add('lastOrder');
    expect(m.available().map((d) => d.id)).toEqual(['nightRun']);
    m.completed.add('nightRun');
    expect(m.available().map((d) => d.id)).toEqual(['temple']);
    const saved = JSON.stringify(m.serialize());
    const sim2 = await makeSim(21, 'ximending'); sim2.missions.load(JSON.parse(saved));
    console.log(`[mis006] unlock lastOrder>nightRun>temple, saved=${saved}`);
    expect(sim2.missions.available().map((d) => d.id)).toEqual(['temple']);
  });

  it('M1-MIS-002: 〈最後一單〉 completes with scripted input (pickup, timed delivery, 彪哥 call subtitles)', async () => {
    const sim = await makeSim(21, 'ximending', 31);
    const bot = new MissionBot(sim);
    const startEvents: SimEvent[] = [];
    const money0 = sim.player.chars.kai.money;
    expect(walkToStart(sim, 'lastOrder', bot, 120, startEvents)).toBe(true);
    const played = play(sim, bot, 900); const t = played.t;
    const events = [...startEvents, ...played.events];
    const subs = events.filter((e) => e.type === 'subtitle').map((e) => (e as { key: string }).key);
    const fails = events.filter((e) => e.type === 'missionFail').map((e) => (e as { reason: string }).reason);
    console.log(`[mis002] complete=${sim.missions.completed.has('lastOrder')} t=${t.toFixed(0)}s steps=${bot.log.join('>')} fails=${fails.join(',') || 'none'} money ${money0}->${sim.player.chars.kai.money} subs=${subs.filter((k) => k.startsWith('mis.')).length}`);
    expect(sim.missions.completed.has('lastOrder')).toBe(true);
    expect(subs).toContain('mis.lastorder.sub.call1');
    expect(subs).toContain('mis.lastorder.sub.call2');
    expect(subs).toContain('mis.lastorder.sub.shop1');
    expect(sim.player.chars.kai.money).toBeGreaterThan(money0);
  }, 300000);

  it('M1-MIS-003: 〈夜市逃亡〉 completes: passenger, lose a level-2 chase, reach the safe point', async () => {
    const sim = await makeSim(21, 'nightmarket', 41);
    sim.missions.completed.add('lastOrder');
    sim.switchCharacter('yun');
    const bot = new MissionBot(sim);
    expect(walkToStart(sim, 'nightRun', bot)).toBe(true);
    const { events, t } = play(sim, bot, 900);
    const levels = events.filter((e) => e.type === 'wantedLevel').map((e) => (e as { level: number }).level);
    const fails = events.filter((e) => e.type === 'missionFail').map((e) => (e as { reason: string }).reason);
    console.log(`[mis003] complete=${sim.missions.completed.has('nightRun')} t=${t.toFixed(0)}s levels=${levels.join('>')} fails=${fails.join(',') || 'none'} steps=${bot.log.join('>')}`);
    expect(levels).toContain(2);
    expect(sim.missions.completed.has('nightRun')).toBe(true);
  }, 400000);

  it('M1-MIS-004: 〈龍福寺前〉 completes, requires switching characters, ends at the temple', async () => {
    const sim = await makeSim(21, 'kunming', 51);
    sim.missions.completed.add('lastOrder'); sim.missions.completed.add('nightRun');
    const bot = new MissionBot(sim);
    expect(walkToStart(sim, 'temple', bot)).toBe(true);
    const debt0 = sim.player.chars.kai.debt;
    const switches: string[] = [];
    const t0 = sim.tick;
    for (let i = 0; i < 900 * 60 && sim.missions.active; i++) { sim.step(bot.input()); for (const e of sim.events) if (e.type === 'characterSwitch') switches.push(e.to); }
    const lf = W.manifest.places.find((p) => p.id === 'longfu')!;
    const pp = sim.player.pos;
    console.log(`[mis004] complete=${sim.missions.completed.has('temple')} t=${((sim.tick - t0) / 60).toFixed(0)}s switches=${switches.join(',')} debt ${debt0}->${sim.player.chars.kai.debt} distToTemple=${Math.hypot(pp.x - lf.x, pp.z - lf.z).toFixed(0)}`);
    expect(sim.missions.completed.has('temple')).toBe(true);
    expect(switches.length).toBeGreaterThanOrEqual(1);
    expect(sim.player.chars.kai.debt).toBeLessThan(debt0);
    expect(Math.hypot(pp.x - lf.x, pp.z - lf.z)).toBeLessThan(60);
  }, 400000);

  it('M1-MIS-005: failing shows a reason and retries from the checkpoint in < 3 s', async () => {
    const sim = await makeSim(21, 'ximending', 61);
    const bot = new MissionBot(sim);
    expect(walkToStart(sim, 'lastOrder', bot)).toBe(true);
    // get to the timed delivery leg, then stand still until the deadline passes
    for (let i = 0; i < 400 * 60 && sim.missions.objective()?.key !== 'mis.lastorder.obj.deliver'; i++) sim.step(bot.input());
    expect(sim.missions.objective()?.key).toBe('mis.lastorder.obj.deliver');
    let failAt = -1, reason = '', backAt = -1;
    for (let i = 0; i < 600 * 60 && backAt < 0; i++) {
      sim.step({ ...neutralInput(), brake: 1 });
      for (const e of sim.events) if (e.type === 'missionFail' && failAt < 0) { failAt = sim.tick; reason = (e as { reason: string }).reason; }
      if (failAt >= 0 && sim.missions.active && sim.missions.active.failT <= 0) backAt = sim.tick;
    }
    console.log(`[mis005] reason=${reason} retryAfter=${((backAt - failAt) / 60).toFixed(2)}s step=${sim.missions.objective()?.key}`);
    expect(reason).toBe('mis.fail.late');
    expect((backAt - failAt) / 60).toBeLessThan(3);
    expect(sim.missions.active).not.toBeNull();
  }, 300000);

  it('M1-MIS-007: every mission line has zh-TW and English text', () => {
    const zh = JSON.parse(readFileSync(join(ROOT, 'src/core/i18n/zh-TW.json'), 'utf8')), en = JSON.parse(readFileSync(join(ROOT, 'src/core/i18n/en.json'), 'utf8'));
    const src = readFileSync(join(ROOT, 'src/sim/missions/main.ts'), 'utf8') + readFileSync(join(ROOT, 'src/sim/missions/Missions.ts'), 'utf8');
    const keys = [...new Set([...src.matchAll(/'((?:mis|npc|char)\.[a-zA-Z0-9_.]+)'/g)].map((m) => m[1]))];
    const missing = keys.filter((k) => !zh[k] || !en[k]);
    console.log(`[mis007] keys=${keys.length} missing=${missing.join(',') || 'none'}`);
    expect(keys.length).toBeGreaterThan(50);
    expect(missing).toEqual([]);
  });
  it('M1-MIS-007b: receipt lines of every mission resolve all placeholders (no raw {var}, no NaN) in both languages', async () => {
    const bad: string[] = []; let lines = 0;
    for (const [id, done] of [['lastOrder', []], ['nightRun', ['lastOrder']], ['temple', ['lastOrder', 'nightRun']]] as [string, string[]][]) {
      const sim = await makeSim(21, 'ximending');
      sim.missions.load({ completed: done });
      const bot = new MissionBot(sim);
      // teleport next to the start marker (on foot), then walk in like a player
      const def = sim.missions.defs.find((d) => d.id === id)!; const [sx, sz] = sim.missions.startPos(def);
      if (def.character !== 'any' && sim.player.active !== def.character) sim.switchCharacter(def.character); // = pressing Q
      sim.player.teleport(sx + 3, 1, sz, 0);
      expect(walkToStart(sim, id, bot, 60)).toBe(true);
      for (let k = 0; k < 30; k++) sim.step(neutralInput());
      const o = sim.missions.objective()!;
      o.steps.forEach((st, i) => {
        const vars = i === o.stepIndex ? o.vars : st.vars;
        for (const lang of ['zh-TW', 'en'] as const) {
          const out = interpolate(TABLES[lang][st.key], vars ?? {}, lang); lines++;
          if (/[{}]|NaN|undefined|…/.test(out)) bad.push(`${id}/${st.key}/${lang}: ${out}`);
        }
      });
    }
    console.log(`[mis007b] receipt lines checked=${lines} unresolved=${bad.length ? bad.join(' | ') : 'none'}`);
    expect(bad).toEqual([]);
  }, 200000);
});
