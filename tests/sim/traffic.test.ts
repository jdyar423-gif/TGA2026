// Traffic & signals (M1-TRF-*). Real world data, fixed seeds, no GPU.
import { describe, it, expect, beforeAll } from 'vitest';
import { join, resolve } from 'node:path';
import { loadWorld, nodeLoader } from '../../src/sim/world/load';
import type { WorldData } from '../../src/sim/world/types';
import { Sim } from '../../src/sim/Sim';
import { neutralInput } from '../../src/sim/input';
import { SignalSystem, GREEN, YELLOW } from '../../src/sim/traffic/Signals';

const ROOT = resolve(import.meta.dirname, '../..');
let W: WorldData;
beforeAll(async () => { W = await loadWorld(nodeLoader(join(ROOT, 'public'))); }, 120000);
const inp = neutralInput();

async function makeSim(hours: number, spawn = 'zhonghua', seed = 3): Promise<Sim> {
  const sim = await Sim.create({ seed, world: W, startTime: hours, weather: 'clear', spawn });
  sim.clock.weatherLocked = true;
  sim.traffic.prewarm();
  return sim;
}

describe('lane_graph', () => {
  it('builds directional lanes with straight/left/right connections at junctions', () => {
    const net = W.roads;
    expect(net.lanes.length).toBeGreaterThan(1000);
    const turns = new Set(net.connections.map((c) => c.turn));
    for (const t of ['S', 'L', 'R']) expect(turns.has(t as 'S')).toBe(true);
    const twoWay = net.segments.filter((s) => !s.oneway && !s.pedOnly);
    expect(twoWay.every((s) => s.lanesF >= 1 && s.lanesB >= 1)).toBe(true);
  });
  it('largest strongly connected component covers ≥ 90% of lanes inside the playable slice', () => {
    const net = W.roads;
    const n = net.lanes.length;
    const b = W.manifest.bounds;
    const inside = net.lanes.map((l) => { const m = l.pts[Math.floor(l.pts.length / 2)]; return m[0] >= b.minX && m[0] <= b.maxX && m[1] >= b.minZ && m[1] <= b.maxZ; });
    const adj: number[][] = net.lanes.map((l) => l.out.map((c) => net.connections[c].to));
    const radj: number[][] = Array.from({ length: n }, () => []);
    adj.forEach((outs, i) => outs.forEach((j) => radj[j].push(i)));
    // Kosaraju (iterative)
    const order: number[] = []; const seen = new Uint8Array(n);
    for (let s = 0; s < n; s++) {
      if (seen[s]) continue;
      const stack: [number, number][] = [[s, 0]]; seen[s] = 1;
      while (stack.length) { const top = stack[stack.length - 1]; const [v, i] = top; if (i < adj[v].length) { top[1]++; const w = adj[v][i]; if (!seen[w]) { seen[w] = 1; stack.push([w, 0]); } } else { order.push(v); stack.pop(); } }
    }
    const comp = new Int32Array(n).fill(-1); let best = 0;
    for (let k = order.length - 1; k >= 0; k--) {
      const s = order[k]; if (comp[s] >= 0) continue;
      let size = 0; const st = [s]; comp[s] = s;
      while (st.length) { const v = st.pop()!; if (inside[v]) size++; for (const w of radj[v]) if (comp[w] < 0) { comp[w] = s; st.push(w); } }
      best = Math.max(best, size);
    }
    const nIn = inside.filter(Boolean).length;
    console.log('[lane_graph] largest SCC (playable lanes)', best, '/', nIn, 'all lanes', n);
    expect(best / nIn).toBeGreaterThanOrEqual(0.9);
  });
});

describe('signals', () => {
  it('never shows green to both groups; every phase has yellow and all-red; cycles 60–150 s', () => {
    for (const sp of W.roads.signals) {
      expect(sp.cycle).toBeGreaterThanOrEqual(60); expect(sp.cycle).toBeLessThanOrEqual(150);
      for (const ph of sp.phases) { expect(ph.yellow).toBeGreaterThan(0); expect(ph.allRed).toBeGreaterThan(0); }
      for (let t = 0; t < sp.cycle; t += 0.5) {
        const a = SignalSystem.stateAt(sp, 0, t).state, b = SignalSystem.stateAt(sp, 1, t).state;
        expect(a !== RED_SENTINEL && (a === GREEN || a === YELLOW) && (b === GREEN || b === YELLOW)).toBe(false);
      }
    }
  });
  it('coordinates a green wave along 中華路 (offsets track position)', () => {
    const zh = W.roads.segments.filter((s) => s.name.startsWith('中華路')).flatMap((s) => [s.a, s.b]);
    const sigs = W.roads.signals.filter((sp) => zh.includes(sp.node));
    expect(sigs.length).toBeGreaterThanOrEqual(3);
    // offset = -z / 11 (mod cycle): consecutive signals along the N-S axis differ by travel time at ~40 km/h
    for (const sp of sigs) {
      const z = W.roads.nodes[sp.node].z;
      const expected = (((-z / 11) % sp.cycle) + sp.cycle) % sp.cycle;
      expect(Math.abs(expected - sp.offset)).toBeLessThan(20);
    }
  });
});
const RED_SENTINEL = -1;

describe('traffic_flow', () => {
  it('10 game minutes off-peak: agents follow lanes without overlapping, average > 15 km/h', async () => {
    const sim = await makeSim(14);
    let overlaps = 0, vSum = 0, vN = 0;
    for (let t = 0; t < 600; t++) {
      sim.step(inp);
      const ag = sim.traffic.agents;
      if (t % 10 === 0) {
        for (let i = 0; i < ag.length; i++) for (let j = i + 1; j < ag.length; j++) {
          const a = ag[i], b = ag[j];
          if (a.state === 'hit' || b.state === 'hit' || a.two || b.two) continue;
          const d = Math.hypot(a.x - b.x, a.z - b.z);
          if (d < Math.min(a.spec.halfW + b.spec.halfW, (a.spec.len + b.spec.len) / 2) * 0.6) { overlaps++; console.log('[traffic_flow] overlap', a.kind, a.onConn, a.elem, a.s.toFixed(1), a.lat.toFixed(2), a.lastConn, '|', b.kind, b.onConn, b.elem, b.s.toFixed(1), b.lat.toFixed(2), b.lastConn); }
        }
        for (const a of ag) { vSum += a.v; vN++; }
      }
    }
    const avg = (vSum / Math.max(1, vN)) * 3.6;
    console.log('[traffic_flow]', JSON.stringify({ agents: sim.traffic.agents.length, overlaps, avgKmh: avg.toFixed(1) }));
    expect(sim.traffic.agents.length).toBeGreaterThan(80);
    expect(overlaps).toBe(0);
    expect(avg).toBeGreaterThan(15);
  }, 120000);
});

describe('traffic_red', () => {
  it('AI never enters on red over 30 game minutes at rush hour', async () => {
    const sim = await makeSim(8.2);
    for (let t = 0; t < 1800; t++) sim.step(inp);
    console.log('[traffic_red]', JSON.stringify({ redRuns: sim.traffic.stats.redRuns, agents: sim.traffic.agents.length }));
    expect(sim.traffic.stats.redRuns).toBe(0);
  }, 120000);
});

describe('scooter_swarm', () => {
  it('scooters filter to the 停等區 on red and launch first on green', async () => {
    const sim = await makeSim(8.2, 'zhonghua', 5);
    const tr = sim.traffic;
    let sumScoot = 0, sumCar = 0, inBox = 0, waitingScoot = 0;
    const launch: { scooter: number[]; car: number[] } = { scooter: [], car: [] };
    const prevLight = new Map<number, number>();
    const greenAt = new Map<number, number>();
    const waitingAtGreen = new Map<number, Set<number>>();
    for (let t = 0; t < 3600; t++) {
      sim.step(inp);
      const now = t / 60;
      for (const a of tr.agents) {
        if (a.onConn || a.two || a.nextConn < 0) continue;
        const lane = sim.world.roads.lanes[a.elem];
        const node = sim.world.roads.nodes[lane.to];
        if (node.signal < 0 || tr.boxLine(a.elem) < 0) continue;
        const g = sim.world.roads.connections[a.nextConn].group;
        const light = sim.signals.get(node.signal, g);
        const key = a.elem;
        if (prevLight.get(key) !== GREEN && light === GREEN) { greenAt.set(key, now); waitingAtGreen.set(key, new Set()); }
        prevLight.set(key, light);
        const scoot = a.kind === 'scooter';
        const line = scoot ? tr.boxLine(a.elem) : tr.stopLine(a.elem);
        const d = line - a.s;
        if (light !== GREEN && sim.signals.remaining(node.signal, g) < 60 && d > -1 && d < 15 && t % 30 === 0) { if (scoot) sumScoot++; else sumCar++; }
        if (light !== GREEN && scoot && a.v < 0.3 && d > -1 && d < 25 && t % 30 === 0) { waitingScoot++; if (d < 4.5) inBox++; }
        // at green onset, remember who is stopped in the 停等區 (scooters) / at the stop line (first cars)
        const ga = greenAt.get(key);
        if (ga !== undefined && ga === now && a.v < 0.3) {
          const set = waitingAtGreen.get(key)!;
          if ((scoot && d > -1 && d < 4.6) || (!scoot && d > -1 && d < 6)) set.add(a.id);
        }
        if (ga !== undefined && light === GREEN && now - ga < 8 && a.v > 1.0) {
          const set = waitingAtGreen.get(key)!;
          if (set.has(a.id)) { set.delete(a.id); (scoot ? launch.scooter : launch.car).push(now - ga); }
        }
      }
    }
    const avg = (xs: number[]) => xs.reduce((p, q) => p + q, 0) / Math.max(1, xs.length);
    let notLaunched = 0; for (const set of waitingAtGreen.values()) for (const id of set) { const ag = tr.agents.find((x) => x.id === id); if (ag && ag.kind === 'scooter') notLaunched++; }
    const within3 = launch.scooter.filter((x) => x <= 3).length / Math.max(1, launch.scooter.length + notLaunched);
    console.log('[scooter_swarm]', JSON.stringify({ sumScoot, sumCar, inBox, waitingScoot, scooterLaunch: avg(launch.scooter).toFixed(2), carLaunch: avg(launch.car).toFixed(2), within3: within3.toFixed(2), nS: launch.scooter.length, nC: launch.car.length }));
    expect(sumScoot).toBeGreaterThanOrEqual(sumCar);
    expect(inBox / Math.max(1, waitingScoot)).toBeGreaterThan(0.3);
    expect(launch.scooter.length).toBeGreaterThan(5);
    expect(within3).toBeGreaterThanOrEqual(0.8);
    expect(avg(launch.scooter)).toBeLessThan(avg(launch.car));
  }, 180000);
});

describe('two_stage_left', () => {
  it('scooters turning left at 兩段式左轉 approaches wait in the 待轉區 and cross on the cross green', async () => {
    const sim = await makeSim(8.2, 'zhonghua', 9);
    const tr = sim.traffic;
    const twoApproach = new Set(W.roads.waitBoxes.filter((w) => w.kind === 'twoStage').map((w) => `${w.seg}:${w.node}`));
    let completed = 0, waitedOnRedOnly = true, directLeft = 0;
    const was = new Map<number, string>();
    for (let t = 0; t < 4800; t++) {
      sim.step(inp);
      for (const a of tr.agents) {
        const ph = a.two ? a.two.phase : 'none';
        const prev = was.get(a.id) ?? 'none';
        if (prev !== 'none' && ph === 'none') completed++;
        if (prev === 'wait' && ph === 'go') { const box = a.two!.box; const node = W.roads.nodes[box.node]; if (sim.signals.get(node.signal, box.group) !== GREEN) waitedOnRedOnly = false; }
        was.set(a.id, ph);
        if (a.kind === 'scooter' && a.onConn) {
          const c = W.roads.connections[a.elem];
          if (c.turn === 'L' && twoApproach.has(`${W.roads.lanes[c.from].seg}:${c.node}`) && a.s < 0.2) directLeft++;
        }
      }
    }
    console.log('[two_stage_left]', JSON.stringify({ completed, directLeft, waitedOnRedOnly }));
    expect(completed).toBeGreaterThan(0);
    expect(directLeft).toBe(0);
    expect(waitedOnRedOnly).toBe(true);
  }, 180000);
});

describe('traffic_density', () => {
  it('peaks at 08:00 and 18:00 and drops ≥ 70% at 03:00', async () => {
    const counts: Record<string, number> = {};
    for (const h of [3, 8, 18]) {
      const sim = await makeSim(h, 'zhonghua', 11);
      for (let t = 0; t < 300; t++) sim.step(inp);
      counts[h] = sim.traffic.agents.length;
    }
    console.log('[traffic_density]', JSON.stringify(counts));
    expect(counts[3]).toBeLessThanOrEqual(counts[8] * 0.3);
    expect(counts[3]).toBeLessThanOrEqual(counts[18] * 0.3);
  }, 120000);
});

describe('traffic_perf', () => {
  it('steps 300 agents in < 2 ms per tick', async () => {
    const sim = await makeSim(8.2, 'zhonghua', 13);
    // fill to exactly the acceptance load: 300 AI vehicles around the player
    sim.traffic.cap = 300; sim.traffic.densityScale = 3; sim.traffic.prewarm();
    for (let k = 0; k < 40 && sim.traffic.agents.length < 300; k++) { for (let t = 0; t < 15; t++) sim.step(inp); sim.traffic.prewarm(); }
    for (let t = 0; t < 120; t++) sim.step(inp);
    let total = 0;
    const N = 300;
    for (let t = 0; t < N; t++) { const t0 = performance.now(); sim.traffic.step(sim, inp); total += performance.now() - t0; sim.phys.step(); }
    const ms = total / N;
    console.log('[traffic_perf]', JSON.stringify({ agents: sim.traffic.agents.length, msPerTick: ms.toFixed(3) }));
    expect(sim.traffic.agents.length).toBeGreaterThanOrEqual(300);
    expect(ms).toBeLessThan(2);
  }, 120000);
});
