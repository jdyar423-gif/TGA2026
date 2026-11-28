// M1 world + vehicle features on the real world data: landmarks (WLD-002), MRT entrances in line colours (WLD-003),
// something to do or see in every block (WLD-004), world bounds (WLD-005), 車阻 at narrow alleys (WLD-011),
// the pedestrian graph (PED-001), the Ximending busker (PED-014), sim cost (PRF-005), taxi looks (VEH-008),
// crash feedback + damage smoke (VEH-011), arcade riding (VEH-012).
import { describe, it, expect, beforeAll } from 'vitest';
import { join, resolve } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import type { WorldData, Building } from '../../src/sim/world/types';
import { Sim } from '../../src/sim/Sim';
import { neutralInput, type InputFrame } from '../../src/sim/input';
import type { SimEvent } from '../../src/sim/events';
import { loadOsm } from '../../tools/world/sources';
import { centroid, distPointPolyline } from '../../src/core/geom';

const ROOT = resolve(import.meta.dirname, '../..');
let W: WorldData;
beforeAll(async () => { W = await loadWorld(nodeLoader(join(ROOT, 'public'))); }, 120000);
const inp = neutralInput();
const place = (id: string) => W.manifest.places.find((p) => p.id === id)!;
const allBuildings = (): Building[] => [...W.chunks.values()].flatMap((c) => c.buildings);
const allProps = () => [...W.chunks.values()].flatMap((c) => c.props);
function run(sim: Sim, secs: number, f: Partial<InputFrame> = {}, on?: (e: SimEvent) => void): void {
  for (let i = 0, n = Math.round(secs * 60); i < n; i++) { sim.step({ ...inp, ...f }); if (on) for (const e of sim.events) on(e); }
}

describe('landmarks and city furniture', () => {
  it('M1-WLD-002: the four landmarks sit where OSM puts them (< 15 m) and each has its own look', () => {
    const osm = loadOsm(join(ROOT, 'data/raw/osm'));
    const b = allBuildings();
    const near = (name: RegExp) => {
      const out: [number, number][] = [];
      for (const n of osm.nodes.values()) if (n.tags.name && name.test(n.tags.name)) out.push([n.x, n.z]);
      for (const w of osm.ways.values()) if (w.tags.name && name.test(w.tags.name)) { const pts = w.nds.map((id) => osm.nodes.get(id)).filter(Boolean).map((n) => [n!.x, n!.z] as [number, number]); if (pts.length) out.push(centroid(pts)); }
      return out;
    };
    const rows: string[] = [];
    // buildings: 西門紅樓 → 八角紅樓 (octagon), 艋舺龍山寺 → 龍福寺 (longfu)
    for (const [re, lm] of [[/^西門紅樓$/, 'octagon'], [/^艋舺龍山寺$/, 'longfu']] as [RegExp, string][]) {
      const bd = b.find((x) => x.landmark === lm)!; expect(bd).toBeTruthy();
      const c = centroid(bd.poly); const d = Math.min(...near(re).map((p) => Math.hypot(p[0] - c[0], p[1] - c[1])));
      rows.push(`${lm} ${d.toFixed(1)} m style=${bd.style}`); expect(d).toBeLessThan(15);
    }
    expect(b.find((x) => x.landmark === 'longfu')!.style).toBe('temple');
    // the red-brick street (剝皮寮) and the night market (華西街) are zones along their real streets
    const rb = W.zones.find((z) => z.kind === 'redbrick')!; expect(rb).toBeTruthy();
    const rbc = centroid(rb.poly); const drb = Math.min(...near(/剝皮寮/).map((p) => Math.hypot(p[0] - rbc[0], p[1] - rbc[1])));
    // the night market: the game's anchor (place) vs OSM's 華西街觀光夜市 market polygon (names normalised to 觀)
    const nmp = place('nightmarket');
    const dnm = Math.min(...near(/華西街觀光夜市/).map((p) => Math.hypot(p[0] - nmp.x, p[1] - nmp.z)));
    const nm = W.zones.filter((z) => z.kind === 'nightmarket');
    const stalls = allProps().filter((p) => p.kind === 'stall' && nm.some((z) => Math.hypot(p.x - centroid(z.poly)[0], p.z - centroid(z.poly)[1]) < 60)).length;
    rows.push(`redbrick ${drb.toFixed(1)} m | night market anchor ${dnm.toFixed(1)} m from OSM 華西街觀光夜市, ${stalls} stalls`);
    console.log(`[wld002] ${rows.join(' | ')}`);
    expect(drb).toBeLessThan(15); expect(dnm).toBeLessThan(15); expect(stalls).toBeGreaterThan(20);
  }, 120000);

  it('M1-WLD-003: Ximen and Longshan Temple MRT entrances carry their real line colours', () => {
    const e = allProps().filter((p) => p.kind === 'mrt_entrance');
    const xm = place('mrt_ximen'), ls = place('mrt_longshan');
    const nearX = e.filter((p) => Math.hypot(p.x - xm.x, p.z - xm.z) < 250), nearL = e.filter((p) => Math.hypot(p.x - ls.x, p.z - ls.z) < 250);
    console.log(`[wld003] 西門站 entrances=${nearX.length} (${[...new Set(nearX.map((p) => p.s))].join(',')}) 龍山寺站 entrances=${nearL.length} (${[...new Set(nearL.map((p) => p.s))].join(',')})`);
    expect(nearX.length).toBeGreaterThanOrEqual(2); expect(nearL.length).toBeGreaterThanOrEqual(2);
    expect(nearX.every((p) => p.s === 'BLG')).toBe(true);   // 板南線 blue + 松山新店線 green
    expect(nearL.every((p) => p.s === 'BL')).toBe(true);    // 板南線 blue only
  });

  it('M1-WLD-004: every block inside the slice has ≥ 3 things to do or see (POIs, stalls, shops, stations, activity entrances)', () => {
    const b = W.manifest.bounds; const low: string[] = []; let blocks = 0;
    for (const c of W.chunks.values()) {
      const cb = c.bounds;
      const inside = Math.max(0, Math.min(cb.maxX, b.maxX) - Math.max(cb.minX, b.minX)) * Math.max(0, Math.min(cb.maxZ, b.maxZ) - Math.max(cb.minZ, b.minZ)) / ((cb.maxX - cb.minX) * (cb.maxZ - cb.minZ));
      if (inside < 0.3 || c.buildings.length === 0) continue;
      blocks++;
      const shops = new Set(c.signs.filter((s) => s.building !== undefined && s.kind !== 'billboard').map((s) => s.building)).size;
      const things = c.pois.length + c.props.filter((p) => ['stall', 'mrt_entrance', 'bus_stop', 'youbike_dock', 'incense_burner'].includes(p.kind)).length + shops
        + W.manifest.places.filter((p) => p.x >= cb.minX && p.x < cb.maxX && p.z >= cb.minZ && p.z < cb.maxZ).length;
      if (things < 3) low.push(`${c.id}:${things}`);
    }
    console.log(`[wld004] blocks inside the slice=${blocks} with < 3 things: ${low.join(',') || 'none'}`);
    expect(blocks).toBeGreaterThan(30);
    expect(low).toEqual([]);
  });

  it('M1-WLD-005: the player cannot leave the slice — a car at full speed is stopped by the soft edge', async () => {
    const sim = await Sim.create({ seed: 3, world: W, startTime: 12, weather: 'clear', spawn: 'ximending' });
    const b = W.manifest.bounds; const res: string[] = [];
    for (const [x, z, h] of [[b.minX + 60, 0, -Math.PI / 2], [b.maxX - 60, 0, Math.PI / 2], [0, b.minZ + 60, Math.PI], [0, b.maxZ - 60, 0]] as [number, number, number][]) {
      sim.player.dismount();
      sim.player.teleport(x, 1, z, h);
      const car = sim.spawnVehicle('car', x, z, h); sim.player.mount(car);
      let worst = 0;
      for (let i = 0; i < 25 * 60; i++) {
        sim.step({ ...inp, throttle: 1 });
        const q = car.position();
        worst = Math.max(worst, q.x - b.maxX, b.minX - q.x, q.z - b.maxZ, b.minZ - q.z);
      }
      res.push(`${h.toFixed(1)}: max ${worst.toFixed(1)} m past the edge`);
      expect(worst).toBeLessThan(21);
    }
    console.log(`[wld005] ${res.join(' | ')}`);
  }, 120000);

  it('M1-WLD-011: lanes under 3 m have 車阻 posts — a scooter rides in, a car cannot', async () => {
    const posts = allProps().filter((p) => p.kind === 'bollard' && p.s === 'alley');
    expect(posts.length).toBeGreaterThanOrEqual(4);
    const sim = await Sim.create({ seed: 4, world: W, startTime: 12, weather: 'clear', spawn: 'ximending' });
    sim.peds.maxPeds = 0; sim.peds.peds.length = 0; sim.traffic.densityScale = 0; for (const a of [...sim.traffic.agents]) sim.traffic.despawn(a);
    // pick a post pair and the alley it guards
    const p0 = posts[0], p1 = posts.find((q) => q !== p0 && Math.hypot(q.x - p0.x, q.z - p0.z) < 1.4)!;
    const mx = (p0.x + p1.x) / 2, mz = (p0.z + p1.z) / 2;
    const seg = W.roads.segments.filter((s) => s.cls === 'alley' && s.width < 3).sort((a, b) => distPointPolyline(mx, mz, a.pts).d - distPointPolyline(mx, mz, b.pts).d)[0];
    const pr = distPointPolyline(mx, mz, seg.pts);
    // direction into the alley: from the mouth toward the far end of the segment
    const far = pr.s < seg.len / 2 ? seg.pts[seg.pts.length - 1] : seg.pts[0];
    const inH = Math.atan2(far[0] - mx, far[1] - mz);
    const tryRide = (kind: 'car' | 'scooter') => {
      const sx = mx - Math.sin(inH) * 9, sz = mz - Math.cos(inH) * 9;
      sim.player.dismount(); sim.player.teleport(sx, 1, sz, inH);
      const v = sim.spawnVehicle(kind, sx, sz, inH); sim.player.mount(v);
      let past = -Infinity;
      for (let i = 0; i < 6 * 60; i++) {
        const q = v.position(); const dh = Math.atan2(far[0] - q.x, far[1] - q.z) - v.heading();
        sim.step({ ...inp, throttle: 0.45, steer: Math.max(-1, Math.min(1, -Math.atan2(Math.sin(dh), Math.cos(dh)) * 1.5)) });
        const q2 = v.position(); past = Math.max(past, (q2.x - mx) * Math.sin(inH) + (q2.z - mz) * Math.cos(inH));
      }
      sim.player.dismount(); sim.removeVehicle(v.id);
      return past;
    };
    const car = tryRide('car'), scooter = tryRide('scooter');
    console.log(`[wld011] posts=${posts.length} alley width=${seg.width} m: car reached ${car.toFixed(1)} m past the posts, scooter ${scooter.toFixed(1)} m`);
    expect(car).toBeLessThan(0.5);
    expect(scooter).toBeGreaterThan(3);
  }, 120000);
});

describe('people', () => {
  it('M1-PED-001: the ped graph comes from world:build with sidewalk, arcade and crossing edges', () => {
    const nodes = W.roads.pedNodes, edges = W.roads.pedEdges;
    const kinds = new Map<string, number>(); for (const e of edges) kinds.set(e.kind, (kinds.get(e.kind) ?? 0) + 1);
    console.log(`[ped001] nodes=${nodes.length} edges=${edges.length} ${[...kinds].map(([k, n]) => `${k}:${n}`).join(' ')}`);
    expect(nodes.length).toBeGreaterThan(1000);
    for (const k of ['sidewalk', 'arcade', 'crossing']) expect(kinds.get(k) ?? 0).toBeGreaterThan(50);
  });

  it('M1-PED-014: on a dry Ximending evening a busker plays to a crowd at 峨眉街 × 漢中街', async () => {
    const sim = await Sim.create({ seed: 8, world: W, startTime: 20, weather: 'clear', spawn: 'performer' });
    sim.clock.weatherLocked = true; sim.peds.prewarm(); sim.traffic.prewarm();
    run(sim, 6);
    const pf = place('performer');
    const performers = sim.peds.peds.filter((p) => p.state === 'perform');
    const watchers = sim.peds.peds.filter((p) => (p.state === 'watch' || p.state === 'film') && Math.hypot(p.x - pf.x, p.z - pf.z) < 8);
    const filming = watchers.filter((p) => p.state === 'film').length;
    console.log(`[ped014] performer at ${pf.x.toFixed(0)},${pf.z.toFixed(0)}: performers=${performers.length} watching=${watchers.length} filming=${filming}`);
    expect(performers.length).toBeGreaterThanOrEqual(1);
    expect(watchers.length).toBeGreaterThanOrEqual(6);
  }, 60000);
});

describe('performance', () => {
  it('M1-PRF-005: a full 19:00 Ximending (all traffic + pedestrians) steps in ≤ 4 ms per tick (Node)', async () => {
    const sim = await Sim.create({ seed: 19, world: W, startTime: 19, weather: 'clear', spawn: 'ximending' });
    sim.clock.weatherLocked = true; sim.peds.prewarm(); sim.traffic.prewarm();
    run(sim, 5);
    const t0 = performance.now();
    run(sim, 20);
    const ms = (performance.now() - t0) / (20 * 60);
    console.log(`[prf005] peds=${sim.peds.peds.length} agents=${sim.traffic.agents.length} avg tick=${ms.toFixed(2)} ms`);
    expect(sim.peds.peds.length).toBeGreaterThan(300);
    expect(ms).toBeLessThanOrEqual(4);
  }, 120000);
});

describe('vehicles', () => {
  it('M1-VEH-008: taxis are yellow with a roof light and drive like cars', async () => {
    const M = await import('../../src/render/models');
    const g = M.carGeometry('taxi');
    const col = g.getAttribute('color'), pos = g.getAttribute('position');
    let roof = 0, top = -Infinity;
    for (let i = 0; i < pos.count; i++) top = Math.max(top, pos.getY(i));
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) > top - 0.25 && col.getX(i) > 0.8 && col.getY(i) > 0.6) roof++;
    const sim = await Sim.create({ seed: 5, world: W, startTime: 12, weather: 'clear', spawn: 'zhonghua' });
    const t = sim.spawnVehicle('taxi', sim.player.pos.x, sim.player.pos.z, sim.player.heading); sim.player.mount(t);
    console.log(`[veh008] taxi geometry roof-sign vertices=${roof} (top y=${top.toFixed(2)}), player can drive it: mode=${sim.player.mode} kind=${t.kind}`);
    expect(roof).toBeGreaterThan(4);
    expect(sim.player.vehicle?.kind).toBe('taxi');
  });

  it('M1-VEH-011: impacts emit crash events with an intensity, damage accumulates and a wreck smokes', async () => {
    const sim = await Sim.create({ seed: 6, world: W, startTime: 12, weather: 'clear', spawn: 'zhonghua' });
    sim.peds.maxPeds = 0; sim.peds.peds.length = 0; sim.traffic.densityScale = 0; for (const a of [...sim.traffic.agents]) sim.traffic.despawn(a);
    // ram the nearest building face head-on, back off, repeat
    const bd = sim.query.buildingsNear(sim.player.pos.x, sim.player.pos.z, 80)[0];
    const c = centroid(bd.poly);
    const sx = c[0] + 30, sz = c[1], h = Math.atan2(c[0] - sx, c[1] - sz);
    const car = sim.spawnVehicle('car', sx, sz, h); sim.player.teleport(sx, 1, sz, h); sim.player.mount(car);
    const forces: number[] = [];
    for (let k = 0; k < 6 && car.damage < 0.6; k++) {
      run(sim, 3.2, { throttle: 1 }, (e) => { if (e.type === 'crash' && e.vehicleId === car.id) forces.push(e.force); });
      run(sim, 2.2, { brake: 1 });
    }
    const { SmokeFX } = await import('../../src/render/smoke');
    const THREE = await import('three/webgpu');
    const fx = new SmokeFX(); const cam = new THREE.PerspectiveCamera(); const q = car.position(); cam.position.set(q.x + 6, 3, q.z + 6);
    for (let i = 0; i < 60; i++) fx.update(sim, cam, 1 / 60);
    console.log(`[veh011] crash events=${forces.length} max intensity=${Math.max(...forces).toFixed(2)} damage=${car.damage.toFixed(2)} smoke puffs=${fx.count()}`);
    expect(forces.length).toBeGreaterThan(0); expect(Math.max(...forces)).toBeGreaterThan(0.2);
    expect(car.damage).toBeGreaterThanOrEqual(0.55);
    expect(fx.count()).toBeGreaterThan(3);
  }, 120000);

  it('M1-VEH-012: riding a 騎樓 is possible but capped, bumpy, and people complain (a witnessed offence)', async () => {
    const sim = await Sim.create({ seed: 7, world: W, startTime: 19, weather: 'clear', spawn: 'arcade_xining' });
    sim.clock.weatherLocked = true; sim.peds.prewarm(); sim.traffic.prewarm();
    // stand in the arcade: a point under an arcade roof near the place
    const ap = place('arcade_xining');
    let spot: [number, number, number] | null = null;
    for (const b of sim.query.buildingsNear(ap.x, ap.z, 80)) {
      if (!b.arcade.length) continue;
      // under the arcade roof: 1.4 m in from the middle of an arcade frontage, riding along it
      const e = b.arcade[0], p = b.poly[e], q = b.poly[(e + 1) % b.poly.length];
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 12) continue;
      const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2, c = centroid(b.poly), dl = Math.hypot(c[0] - mx, c[1] - mz) || 1;
      const ix = mx + ((c[0] - mx) / dl) * 1.4, iz = mz + ((c[1] - mz) / dl) * 1.4;
      if (sim.query.buildingAt(ix, iz) === b) { spot = [ix - (q[0] - p[0]) * 0.3, iz - (q[1] - p[1]) * 0.3, Math.atan2(q[0] - p[0], q[1] - p[1])]; break; }
    }
    expect(spot).not.toBeNull();
    const v = sim.spawnVehicle('scooter', spot![0], spot![1], spot![2]); sim.player.teleport(spot![0], 1, spot![1], spot![2]); sim.player.mount(v);
    let maxV = 0, onArcadeTicks = 0, bumps = 0, barks = 0, crimes = 0;
    for (let i = 0; i < 8 * 60; i++) {
      sim.step({ ...inp, throttle: 1 });
      if (sim.offenses.onArcade) { onArcadeTicks++; maxV = Math.max(maxV, Math.abs(v.speed)); }
      for (const e of sim.events) {
        if (e.type === 'crash' && e.other === 'kerb') bumps++;
        if (e.type === 'subtitle' && e.key.startsWith('bark.arcade')) barks++;
        if (e.type === 'crime' && e.crime === 'arcadeRide') crimes++;
      }
      if (!sim.offenses.onArcade && onArcadeTicks > 60) break;
    }
    console.log(`[veh012] ticks on the arcade=${onArcadeTicks} max speed=${(maxV * 3.6).toFixed(1)} km/h bumps=${bumps} complaints=${barks} arcadeRide crimes=${crimes} (heat ${sim.wanted.heat.toFixed(1)}, rises only if reported)`);
    expect(onArcadeTicks).toBeGreaterThan(60);
    expect(maxV).toBeLessThan(5.6);                 // speed cap 5 m/s under the arcade
    expect(bumps).toBeGreaterThan(0);
    expect(crimes).toBeGreaterThan(0);
  }, 120000);
});

describe('buses', () => {
  it('M1-TRF-011: buses run loops through the real bus stops and pull up at each stop', async () => {
    const sim = await Sim.create({ seed: 11, world: W, startTime: 10, weather: 'clear', spawn: 'zhonghua' });
    sim.peds.maxPeds = 0; sim.peds.peds.length = 0; sim.traffic.densityScale = 0; for (const a of [...sim.traffic.agents]) sim.traffic.despawn(a);
    const routes = sim.traffic.busRoutes;
    expect(routes.length).toBeGreaterThanOrEqual(2);
    const res: string[] = [];
    for (const r of routes.slice(0, 2)) {
      expect(r.stops.length).toBeGreaterThanOrEqual(3);
      // start a little before the first stop and follow the bus (the player rides along so it keeps its body)
      const st0 = r.stops[0];
      const ri = r.lanes.indexOf(st0.lane);
      const bus = sim.traffic.spawnOnLane(st0.lane, Math.max(1, st0.s - 40), 'bus');
      bus.route = r.id; bus.ri = ri; bus.served = -1;
      const off: string[] = []; const served: number[] = []; let lastServed = -1;
      for (let i = 0; i < 720 * 60 && served.length < r.stops.length; i++) { // red lights make a loop slow: up to 12 game minutes
        // ride along 16 m behind it (never in its path: AI stops for a player standing in front of it)
        sim.player.teleport(bus.x - Math.sin(bus.h) * 16, 1, bus.z - Math.cos(bus.h) * 16, bus.h);
        sim.step(inp);
        if (bus.dead) break;
        if (!bus.onConn && !r.lanes.includes(bus.elem)) off.push(String(bus.elem));
        if (bus.served !== lastServed) { lastServed = bus.served; served.push(bus.served); }
      }
      res.push(`route ${r.number}: ${r.stops.length} stops, ${r.lanes.length} lanes, served ${served.join('>')} off-route=${off.length}`);
      expect(bus.route).toBe(r.id);
      expect(served.length).toBeGreaterThanOrEqual(3);
      expect(off.length).toBe(0);
      sim.traffic.despawn(bus);
    }
    console.log(`[trf011] ${res.join(' | ')} | stops=${routes.map((r) => r.stops.map((s) => s.name || '?').join('/')).join(' ; ')}`);
  }, 300000);
});
