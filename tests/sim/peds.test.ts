// Pedestrians (M1-PED-002..008, 012, 013, 015, 016, 018): routing, crossings, the daily rhythm, rain, queues,
// appearance variety, performance and spawn validity. Real world data, fixed seeds, Node (no GPU).
// Schedule tests freeze the clock (timeScale 0) so "at 08:00" is 08:00 for the whole measurement.
import { describe, it, expect, beforeAll } from 'vitest';
import { join, resolve } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import type { Building, WorldData } from '../../src/sim/world/types';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
import { GREEN } from '../../src/sim/traffic/Signals';
import { groundRing } from '../../src/sim/world/buildingGeom';
import { centroid, distPointPolyline, pointInPolygon, segmentsIntersect, signedArea } from '../../src/core/geom';
import { Rng } from '../../src/core/rng';
import { pedLook } from '../../src/render/appearance';
import type { Ped } from '../../src/sim/peds/PedSystem';

const ROOT = resolve(import.meta.dirname, '../..');
let W: WorldData;
beforeAll(async () => { W = await loadWorld(nodeLoader(join(ROOT, 'public'))); }, 120000);
const inp = neutralInput();

/** A sim at a fixed hour (clock frozen), neighbourhood prewarmed like a teleport/bookmark does. */
async function at(hours: number, spawn: string, seed = 21, weather: 'clear' | 'storm' = 'clear'): Promise<Sim> {
  const sim = await Sim.create({ seed, world: W, startTime: hours, weather, spawn });
  sim.clock.weatherLocked = true;
  sim.clock.state.timeScale = 0;
  sim.peds.prewarm(); sim.traffic.prewarm();
  return sim;
}
function run(sim: Sim, secs: number, each?: () => void): void { for (let i = 0, n = Math.round(secs * 60); i < n; i++) { sim.step(inp); each?.(); } }
/** Mean of f() sampled once per second over `secs`. */
function avgOver(sim: Sim, secs: number, f: () => number): number { let s = 0; for (let i = 0; i < secs; i++) { run(sim, 1); s += f(); } return s / secs; }
const place = (id: string) => W.manifest.places.find((p) => p.id === id)!;
const pois = () => [...W.chunks.values()].flatMap((c) => c.pois);
const props = () => [...W.chunks.values()].flatMap((c) => c.props);
const signs = () => [...W.chunks.values()].flatMap((c) => c.signs);
const buildings = () => [...W.chunks.values()].flatMap((c) => c.buildings);
const within = (p: { x: number; z: number }, pts: { x: number; z: number }[], r: number) => pts.some((q) => Math.abs(p.x - q.x) < r && Math.abs(p.z - q.z) < r && Math.hypot(p.x - q.x, p.z - q.z) < r);
const countNear = (sim: Sim, pts: { x: number; z: number }[], r: number, pred?: (p: Ped) => boolean) => sim.peds.peds.filter((p) => (!pred || pred(p)) && within(p, pts, r)).length;
/** Signed distance to the nearest solid ground-floor footprint (negative = inside a wall; 騎樓 arcades are open). */
function clearance(sim: Sim, x: number, z: number): number {
  let best = 5;
  for (const b of sim.query.buildingsNear(x, z, 5)) {
    const ring = groundRing(b);
    const d = distPointPolyline(x, z, [...ring, ring[0]]).d;
    if (pointInPolygon(x, z, ring)) return -d;
    best = Math.min(best, d);
  }
  return best;
}
/** In the 騎樓: walking an arcade edge of the ped graph, or (standing off the graph at a shop / door) under an arcade roof. */
function inArcade(sim: Sim, p: Ped): boolean {
  if (!p.task) return sim.world.roads.pedEdges[p.edge].kind === 'arcade';
  const b = sim.query.buildingAt(p.x, p.z);
  return !!b && b.arcade.length > 0 && !pointInPolygon(p.x, p.z, groundRing(b));
}

// ---------------------------------------------------------------------------------------------------------------

describe('ped graph navigation', () => {
  it('M1-PED-002: 500 random origin/destination pairs on the ped graph are routed and walked to the end (≥ 98%)', async () => {
    const sim = await Sim.create({ seed: 5, world: W, startTime: 14, weather: 'clear', spawn: 'zhonghua' });
    sim.clock.weatherLocked = true; sim.clock.state.timeScale = 0;
    const P = sim.peds;
    // only the walkers we place: no ambient crowd, no errands, nobody despawned for being far from the player
    P.maxPeds = 0; P.densityScale = 0; P.sitesEnabled = false; P.spawnRadius = 1e5;
    sim.traffic.densityScale = 0; for (const a of [...sim.traffic.agents]) sim.traffic.despawn(a);
    const net = W.roads, N = net.pedNodes.length;
    const rng = new Rng(2026);
    const walkers: { p: Ped; dest: number; len: number; done: number }[] = [];
    let routed = 0;
    for (let k = 0; k < 500; k++) {
      const o = rng.int(0, N - 1);
      let d = rng.int(0, N - 1);
      while (d === o) d = rng.int(0, N - 1);
      const path = P.router.route(o, d);
      if (path) routed++;
      const p = P.spawnNear(net.pedNodes[o].x, net.pedNodes[o].z);
      if (!p || p.a !== o || !path || !P.walkTo(p, d)) continue;
      p.state = 'walk';
      walkers.push({ p, dest: d, len: P.router.pathLength(path), done: -1 });
    }
    // walk (signals and peds only: no traffic in this test, so the physics step adds nothing)
    let t = 0;
    for (; t < 60 * 3600 && walkers.some((w) => w.done < 0); t++) {
      sim.signals.step(sim); P.step(sim, inp); sim.tick++;
      if (t % 30 === 0) for (const w of walkers) if (w.done < 0 && w.p.reached === w.dest) w.done = t / 60;
    }
    const arrived = walkers.filter((w) => w.done >= 0);
    const okRate = arrived.length / 500;
    const lens = walkers.map((w) => w.len).sort((a, b) => a - b);
    console.log(`[ped002] pairs=500 routed=${routed} walked=${arrived.length} success=${(okRate * 100).toFixed(1)}% medianPath=${lens[lens.length >> 1].toFixed(0)}m maxPath=${lens[lens.length - 1].toFixed(0)}m simTime=${(t / 60).toFixed(0)}s components=${new Set(P.router.comp).size}`);
    expect(routed / 500).toBeGreaterThanOrEqual(0.98);
    expect(okRate).toBeGreaterThanOrEqual(0.98);
  }, 300000);

  it('M1-PED-003: roads are crossed only on crossing edges, and nobody steps off the curb on red', async () => {
    // (a) the graph: every pedestrian edge that cuts across a car carriageway is a crossing
    const net = W.roads;
    const car = net.segments.filter((s) => !s.pedOnly && s.cls !== 'service' && s.cls !== 'alley');
    let bad = 0;
    for (const e of net.pedEdges) {
      if (e.kind === 'crossing') continue;
      const A = net.pedNodes[e.a], B = net.pedNodes[e.b];
      for (const s of car) {
        if (Math.min(...s.pts.map((p) => Math.hypot(p[0] - A.x, p[1] - A.z))) > s.len + 30) continue;
        let hit = false;
        for (let k = 0; k < s.pts.length - 1 && !hit; k++) hit = segmentsIntersect([A.x, A.z], [B.x, B.z], s.pts[k], s.pts[k + 1]);
        if (hit) { bad++; break; }
      }
    }
    const crossings = net.pedEdges.filter((e) => e.kind === 'crossing');
    const signalised = crossings.filter((e) => e.signal >= 0);
    // (b) behaviour at the busy 中華路 junctions in the evening rush
    const sim = await at(18, 'zhonghua', 31);
    const prev = new Map<number, { edge: number; t: number }>();
    let starts = 0, onRed = 0;
    const waited = new Set<number>();
    run(sim, 240, () => {
      for (const p of sim.peds.peds) {
        const e = net.pedEdges[p.edge];
        const q = prev.get(p.id);
        if (p.state === 'wait' && e.kind === 'crossing') waited.add(p.id);
        if (q && q.edge === p.edge && e.kind === 'crossing' && e.signal >= 0 && q.t < 0.3 && p.t >= 0.3 && !p.task && p.state !== 'flee') {
          starts++;
          if (sim.signals.get(e.signal, e.group) !== GREEN) onRed++;
        }
        prev.set(p.id, { edge: p.edge, t: p.t });
      }
    });
    console.log(`[ped003] crossingEdges=${crossings.length} signalised=${signalised.length} nonCrossingEdgesAcrossCarriageways=${bad} startsOnSignalisedCrossings=${starts} startedOnRed=${onRed} pedsWaitedAtRed=${waited.size}`);
    expect(bad).toBe(0);
    expect(signalised.length).toBeGreaterThan(500);
    expect(starts).toBeGreaterThan(20);
    expect(onRed).toBe(0);
    expect(waited.size).toBeGreaterThan(10);
  }, 240000);
});

describe('the city runs on the clock', () => {
  it('M1-PED-004: 06:00–09:00 — breakfast shops get busy and elders are out (晨運 in the park, slow strolls)', async () => {
    const shops = signs().filter((s) => s.kind === 'horizontal' && /豆漿|蛋餅|飯糰|早餐|燒餅/.test(s.text)).map((s) => ({ x: s.x, z: s.z }));
    // the neighbourhood with the most breakfast shops
    const pl = W.manifest.places.map((p) => ({ p, n: shops.filter((s) => Math.hypot(s.x - p.x, s.z - p.z) < 120).length })).sort((a, b) => b.n - a.n)[0].p;
    const measure = async (h: number) => {
      const sim = await at(h, pl.id, 41);
      run(sim, 20);
      const local = shops.filter((s) => Math.hypot(s.x - sim.player.pos.x, s.z - sim.player.pos.z) < 140);
      let tot = 0;
      // people at the shopfront (waiting for 蛋餅 / 豆漿 to go, eating at the counter), not just walking the block
      const nb = avgOver(sim, 30, () => { tot += sim.peds.peds.length; return countNear(sim, local, 8); });
      return { nb, share: nb / (tot / 30), shops: local.length };
    };
    const morning = await measure(7.5), afternoon = await measure(15);
    // elders at dawn by Bangka Park (艋舺公園, next to the temple): 晨運 groups and slow walkers
    const sim = await at(6.5, 'longfu', 43);
    run(sim, 20);
    const peds = sim.peds.peds;
    const elders = peds.filter((p) => p.type === 'elder');
    const exercising = elders.filter((p) => p.state === 'exercise');
    const strolling = elders.filter((p) => p.state === 'walk');
    const elderSpeed = strolling.reduce((a, p) => a + p.baseSpeed, 0) / Math.max(1, strolling.length);
    const otherSpeed = peds.filter((p) => p.type !== 'elder' && p.state === 'walk').reduce((a, p, _, arr) => a + p.baseSpeed / arr.length, 0);
    console.log(`[ped004] place=${pl.id} breakfastShops=${morning.shops} near@07:30=${morning.nb.toFixed(1)} near@15:00=${afternoon.nb.toFixed(1)} share@07:30=${morning.share.toFixed(3)} share@15:00=${afternoon.share.toFixed(3)} | 06:30 longfu peds=${peds.length} elders=${elders.length} (${(elders.length / peds.length * 100).toFixed(0)}%) exercising=${exercising.length} strollSpeed=${elderSpeed.toFixed(2)} vs others ${otherSpeed.toFixed(2)} m/s`);
    expect(morning.nb).toBeGreaterThanOrEqual(2 * Math.max(1, afternoon.nb));
    expect(morning.share).toBeGreaterThan(afternoon.share * 1.5);
    expect(elders.length / peds.length).toBeGreaterThanOrEqual(0.3);
    expect(exercising.length).toBeGreaterThanOrEqual(4);
    expect(elderSpeed).toBeLessThan(otherSpeed);
  }, 180000);

  it('M1-PED-005: rush hour — at 08:00 MRT exits are ≥ 4× as busy as at 03:00', async () => {
    const exits = [
      ...W.manifest.places.filter((p) => p.id === 'mrt_ximen' || p.id === 'mrt_longshan'),
      ...pois().filter((p) => p.kind === 'mrt'), ...props().filter((p) => p.kind === 'mrt_entrance'),
    ].map((p) => ({ x: p.x, z: p.z }));
    const out: string[] = [];
    for (const pid of ['mrt_ximen', 'mrt_longshan']) {
      const c: Record<number, number> = {};
      for (const h of [3, 8]) { const sim = await at(h, pid, 51); run(sim, 20); c[h] = avgOver(sim, 30, () => countNear(sim, exits, 30)); }
      out.push(`${pid} 03:00=${c[3].toFixed(1)} 08:00=${c[8].toFixed(1)} ratio=${(c[8] / Math.max(1, c[3])).toFixed(1)}`);
      expect(c[8]).toBeGreaterThanOrEqual(4 * Math.max(1, c[3]));
    }
    console.log(`[ped005] ${out.join(' | ')}`);
  }, 180000);

  it('M1-PED-006: the night market at 20:00 has ≥ 3× the people of 14:00', async () => {
    const zones = W.zones.filter((z) => z.kind === 'nightmarket');
    const inside = (p: Ped) => zones.some((z) => pointInPolygon(p.x, p.z, z.poly));
    const c: Record<number, number> = {};
    for (const h of [14, 20]) { const sim = await at(h, 'nightmarket', 61); run(sim, 20); c[h] = avgOver(sim, 30, () => sim.peds.peds.filter(inside).length); }
    console.log(`[ped006] nightmarket 14:00=${c[14].toFixed(1)} 20:00=${c[20].toFixed(1)} ratio=${(c[20] / Math.max(1, c[14])).toFixed(1)}`);
    expect(c[20]).toBeGreaterThanOrEqual(3 * Math.max(1, c[14]));
  }, 180000);

  it('M1-PED-007: at 19:00 the 艋舺龍福寺 forecourt holds ≥ 15 people and worshippers face the hall', async () => {
    const lf = place('longfu');
    const hall = buildings().find((b) => b.landmark === 'longfu')!;
    const hc = centroid(hall.poly);
    const cluster: Building[] = buildings().filter((b) => b.style === 'temple' && Math.hypot(centroid(b.poly)[0] - hc[0], centroid(b.poly)[1] - hc[1]) < 70);
    // forecourt: from 20 m behind the temple's street front out to the bookmark spot in the park, temple-wide
    let ax = 0, az = 0, aw = 0;
    for (const b of cluster) { const c = centroid(b.poly), w = Math.abs(signedArea(b.poly)); ax += c[0] * w; az += c[1] * w; aw += w; }
    const cx = ax / aw, cz = az / aw;
    const L = Math.hypot(lf.x - cx, lf.z - cz), ux = (lf.x - cx) / L, uz = (lf.z - cz) / L, rx = -uz, rz = ux;
    let front = -Infinity, wMin = Infinity, wMax = -Infinity;
    for (const b of cluster) for (const p of b.poly) { const a = (p[0] - cx) * ux + (p[1] - cz) * uz, w = (p[0] - cx) * rx + (p[1] - cz) * rz; front = Math.max(front, a); wMin = Math.min(wMin, w); wMax = Math.max(wMax, w); }
    const inForecourt = (p: Ped) => { const a = (p.x - cx) * ux + (p.z - cz) * uz, w = (p.x - cx) * rx + (p.z - cz) * rz; return a > front - 20 && a < L && w > wMin - 4 && w < wMax + 4; };
    const counts: Record<number, { n: number; worship: number }> = {};
    let facing = 0, worshippers = 0;
    for (const h of [14, 19]) {
      const sim = await at(h, 'longfu', 71);
      run(sim, 20);
      let wsum = 0;
      const n = avgOver(sim, 20, () => { wsum += sim.peds.peds.filter((p) => inForecourt(p) && p.state === 'worship').length; return sim.peds.peds.filter(inForecourt).length; });
      counts[h] = { n, worship: wsum / 20 };
      if (h === 19) for (const p of sim.peds.peds.filter((q) => inForecourt(q) && q.state === 'worship')) {
        worshippers++;
        const dx = hc[0] - p.x, dz = hc[1] - p.z, d = Math.hypot(dx, dz);
        if ((Math.sin(p.heading) * dx + Math.cos(p.heading) * dz) / d > 0.8) facing++;
      }
    }
    console.log(`[ped007] forecourt@19:00 people=${counts[19].n.toFixed(1)} worshipping=${counts[19].worship.toFixed(1)} facingHall=${facing}/${worshippers} | @14:00 people=${counts[14].n.toFixed(1)} worshipping=${counts[14].worship.toFixed(1)}`);
    expect(counts[19].n).toBeGreaterThanOrEqual(15);
    expect(counts[19].worship).toBeGreaterThanOrEqual(5);
    expect(facing).toBe(worshippers);
    expect(counts[19].worship).toBeGreaterThan(counts[14].worship * 2);
  }, 180000);

  it('M1-PED-008: at 01:00 the streets are quiet but convenience stores still have people at the door', async () => {
    const stores = pois().filter((p) => p.kind === 'convenience');
    const fronts = signs().filter((sg) => sg.kind === 'storefront');
    const byId = new Map(buildings().map((b) => [b.id, b]));
    // the door: the store's own storefront sign (what the player sees), else where its building meets the street
    const door = (s: (typeof stores)[number]) => {
      const sg = fronts.filter((f) => f.building === s.building && f.text === s.nameZh).sort((a, b) => Math.hypot(a.x - s.x, a.z - s.z) - Math.hypot(b.x - s.x, b.z - s.z))[0];
      if (sg) return { x: sg.x, z: sg.z };
      const b = byId.get(s.building);
      if (!b) return { x: s.x, z: s.z };
      const r = distPointPolyline(s.x, s.z, [...b.poly, b.poly[0]]);
      return pointInPolygon(s.x, s.z, b.poly) || r.d < 6 ? { x: r.x, z: r.z } : { x: s.x, z: s.z };
    };
    // stores a player can see: a storefront sign, or the POI on its building's outline (OSM nodes adrift in the
    // street with no sign are not a store anyone could find)
    const visible = (s: (typeof stores)[number]) => {
      if (fronts.some((f) => f.building === s.building && f.text === s.nameZh)) return true;
      const b = byId.get(s.building);
      return !!b && (pointInPolygon(s.x, s.z, b.poly) || distPointPolyline(s.x, s.z, [...b.poly, b.poly[0]]).d < 3);
    };
    const res: Record<number, { total: number; staffed: number; stores: number; skipped: number }> = {};
    for (const h of [1, 19]) {
      const sim = await at(h, 'store', 81);
      run(sim, 30);
      const pp = sim.player.pos;
      const around = stores.filter((s) => Math.hypot(s.x - pp.x, s.z - pp.z) < 130);
      const local = around.filter(visible).map(door);
      let staffed = 0;
      const total = avgOver(sim, 30, () => { staffed += local.filter((d) => countNear(sim, [d], 7) > 0).length; return sim.peds.peds.length; });
      res[h] = { total, staffed: staffed / 30, stores: local.length, skipped: around.length - local.length };
    }
    console.log(`[ped008] 01:00 peds=${res[1].total.toFixed(1)} storesWithPeopleAtDoor=${res[1].staffed.toFixed(1)}/${res[1].stores} (POIs without a visible storefront skipped: ${res[1].skipped}) | 19:00 peds=${res[19].total.toFixed(1)}`);
    expect(res[1].stores).toBeGreaterThanOrEqual(3);
    expect(res[1].total).toBeLessThanOrEqual(0.3 * res[19].total);
    expect(res[1].staffed / res[1].stores).toBeGreaterThanOrEqual(0.75);
  }, 180000);
});

describe('weather and street life', () => {
  it('M1-PED-012: rain — ≥ 40% fewer people on the street, more of them under the 騎樓, umbrellas up', async () => {
    const sim = await at(17, 'arcade_xining', 91);
    run(sim, 20);
    const measure = () => {
      let n = 0, arc = 0, open = 0, umb = 0;
      for (let i = 0; i < 20; i++) {
        run(sim, 1);
        for (const p of sim.peds.peds) {
          n++;
          if (inArcade(sim, p)) arc++;
          else if (p.state !== 'fall') { open++; if (p.umbrella) umb++; }
        }
      }
      return { n: n / 20, share: arc / Math.max(1, n), umb: umb / Math.max(1, open) };
    };
    const dry = measure();
    sim.clock.setWeather('storm');
    run(sim, 90); // a minute and a half of downpour: people duck inside and under the arcades
    const wet = measure();
    console.log(`[ped012] dry peds=${dry.n.toFixed(1)} inArcades=${(dry.share * 100).toFixed(0)}% umbrellas=${(dry.umb * 100).toFixed(0)}% | storm peds=${wet.n.toFixed(1)} (−${((1 - wet.n / dry.n) * 100).toFixed(0)}%) inArcades=${(wet.share * 100).toFixed(0)}% umbrellasInTheOpen=${(wet.umb * 100).toFixed(0)}%`);
    expect(wet.n).toBeLessThanOrEqual(0.6 * dry.n);
    expect(wet.share).toBeGreaterThan(dry.share + 0.05);
    expect(dry.umb).toBe(0);
    expect(wet.umb).toBeGreaterThanOrEqual(0.6);
  }, 180000);

  it('M1-PED-013: evening queues line up in front of 雞排 / 珍奶 counters and night-market stalls', async () => {
    const lines: { tag: string; n: number }[] = [];
    let geometryOk = 0, geometryBad = 0;
    for (const pid of ['nightmarket', 'ximending']) {
      const sim = await at(20.5, pid, 101);
      run(sim, 40);
      const pp = sim.player.pos;
      for (const s of sim.peds.sites) {
        if (s.kind !== 'queue' || Math.hypot(s.cx - pp.x, s.cz - pp.z) > 110) continue;
        const q = sim.peds.peds.filter((p) => p.state === 'queue' && p.task && p.task.site === s.id).sort((a, b) => a.task!.slot - b.task!.slot);
        if (q.length < 2) continue;
        lines.push({ tag: s.tag, n: q.length });
        // lined up: consecutive slots from the counter, ~0.72 m apart, each standing on their spot facing forward
        for (const [i, p] of q.entries()) {
          const sp = s.spots[i];
          const onSpot = p.task!.slot === i && Math.hypot(p.x - sp.x, p.z - sp.z) < 0.45;
          const ahead = i === 0 ? { x: s.x, z: s.z } : s.spots[i - 1];
          const dx = ahead.x - p.x, dz = ahead.z - p.z, d = Math.hypot(dx, dz) || 1;
          const faces = (Math.sin(p.heading) * dx + Math.cos(p.heading) * dz) / d > 0.7;
          const gap = i === 0 ? Math.hypot(sp.x - s.x, sp.z - s.z) : Math.hypot(sp.x - s.spots[i - 1].x, sp.z - s.spots[i - 1].z);
          if (onSpot && faces && (i === 0 ? gap < 1.3 : Math.abs(gap - 0.72) < 0.06)) geometryOk++; else geometryBad++;
        }
      }
    }
    // morning: the night-market stalls and fried-chicken shops are shut, no lines there
    const morning = await at(10, 'nightmarket', 103);
    run(morning, 30);
    const closed = morning.peds.peds.filter((p) => p.state === 'queue' && p.task && ['stall', 'friedchicken'].includes(morning.peds.sites[p.task.site]?.tag ?? '')).length;
    const tags = [...new Set(lines.map((l) => l.tag))];
    console.log(`[ped013] lines(≥2)=${lines.length} [${tags.map((t) => `${t}:${lines.filter((l) => l.tag === t).length}`).join(' ')}] queuers=${lines.reduce((a, l) => a + l.n, 0)} longest=${Math.max(...lines.map((l) => l.n))} lineGeometryOk=${geometryOk}/${geometryOk + geometryBad} | 10:00 stall/雞排 queuers=${closed}`);
    expect(lines.length).toBeGreaterThanOrEqual(5);
    expect(tags).toContain('stall');
    expect(tags.some((t) => t === 'friedchicken' || t === 'bubbletea')).toBe(true);
    expect(geometryOk / (geometryOk + geometryBad)).toBeGreaterThanOrEqual(0.9);
    expect(closed).toBe(0);
  }, 180000);

  it('M1-PED-015: ≥ 8 distinct looks (type × clothing × accessories) in the real crowd', async () => {
    const seen = new Set<string>(), types = new Set<string>(), shirts = new Set<number>(), acc = new Set<number>();
    let elders = 0, greyElders = 0;
    for (const [h, pid] of [[20, 'ximending'], [7, 'longfu']] as [number, string][]) {
      const sim = await at(h, pid, 111);
      run(sim, 10);
      for (const p of sim.peds.peds) {
        const l = pedLook(p);
        seen.add(`${p.type}|${l.shirt}|${l.pants}|${l.acc}|${l.phone}`);
        types.add(p.type); shirts.add(l.shirt); acc.add(l.acc);
        if (p.type === 'elder') { elders++; if (l.grey > 0) greyElders++; }
      }
    }
    const bag = pedLook({ type: 'resident', look: 12345, carrying: 1 });
    console.log(`[ped015] distinctLooks=${seen.size} types=${[...types].join(',')} shirtColours=${shirts.size} accessories=${[...acc].sort().join(',')} greyHairedElders=${greyElders}/${elders} garbageBagAccessory=${bag.acc}`);
    expect(seen.size).toBeGreaterThanOrEqual(8);
    expect(types.size).toBeGreaterThanOrEqual(6);
    expect(acc.size).toBeGreaterThanOrEqual(3);
    expect(bag.acc).toBe(3);
    expect(greyElders).toBe(elders);
  }, 120000);

  it('M1-PED-016: 400+ pedestrians step in < 2 ms per tick (Node)', async () => {
    const sim = await at(20.5, 'ximending', 121);
    sim.peds.densityScale = 1.4;
    run(sim, 10);
    const P = sim.peds;
    const orig = P.step.bind(P);
    let ms = 0, n = 0, minPeds = Infinity;
    P.step = (s, i) => { const t0 = performance.now(); orig(s, i); ms += performance.now() - t0; n++; minPeds = Math.min(minPeds, P.peds.length); };
    const t0 = performance.now();
    run(sim, 10);
    const simMs = (performance.now() - t0) / n;
    console.log(`[ped016] peds=${P.peds.length} (min ${minPeds}) pedStep=${(ms / n).toFixed(3)}ms/tick wholeSim=${simMs.toFixed(2)}ms/tick agents=${sim.traffic.agents.length}`);
    expect(minPeds).toBeGreaterThanOrEqual(400);
    expect(ms / n).toBeLessThan(2);
  }, 120000);

  it('M1-PED-018: no pedestrian ever appears inside a building (every spawn ≥ 0.3 m clear of walls)', async () => {
    let spawns = 0, bad = 0, worst = Infinity;
    const scenes: [number, string, 'clear' | 'storm'][] = [[20.5, 'ximending', 'clear'], [20, 'nightmarket', 'clear'], [7, 'longfu', 'clear'], [8, 'mrt_ximen', 'clear'], [17, 'arcade_xining', 'storm'], [1, 'store', 'clear'], [19.3, 'kunming', 'clear']];
    for (const [h, pid, w] of scenes) {
      const sim = await Sim.create({ seed: 131, world: W, startTime: h, weather: w, spawn: pid });
      sim.clock.weatherLocked = true;
      const seen = new Set<number>();
      const check = () => {
        for (const p of sim.peds.peds) {
          if (seen.has(p.id)) continue;
          seen.add(p.id); spawns++;
          const c = clearance(sim, p.x, p.z);
          worst = Math.min(worst, c);
          if (c < 0.3) bad++;
        }
      };
      sim.peds.prewarm(); check();
      run(sim, 40, check);
    }
    // explicit requests right against (and inside) walls are moved out
    const sim = await at(20, 'arcade_kangding', 133);
    const rng = new Rng(7);
    const bs = sim.query.buildingsNear(sim.player.pos.x, sim.player.pos.z, 120);
    let pushed = 0;
    for (let k = 0; k < 60; k++) {
      const b = bs[rng.int(0, bs.length - 1)];
      const ring = groundRing(b);
      const i = rng.int(0, ring.length - 1), p = ring[i], q = ring[(i + 1) % ring.length];
      const ex = q[0] - p[0], ez = q[1] - p[1], el = Math.hypot(ex, ez) || 1, nx = ez / el, nz = -ex / el;
      const off = k % 2 ? 0.1 : -0.5;
      const ped = sim.peds.spawnNear((p[0] + q[0]) / 2 + nx * off, (p[1] + q[1]) / 2 + nz * off);
      if (!ped) continue;
      pushed++;
      const c = clearance(sim, ped.x, ped.z);
      worst = Math.min(worst, c);
      if (c < 0.3) bad++;
    }
    console.log(`[ped018] spawns=${spawns} + wall-hugging requests=${pushed}: inside or < 0.3 m from a wall=${bad}, closest=${worst.toFixed(2)} m`);
    expect(spawns).toBeGreaterThan(500);
    expect(bad).toBe(0);
  }, 300000);
});
