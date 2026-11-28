// City bus routes (M1-TRF-011): loops through the real bus stops (OSM highway=bus_stop) on the main roads of the
// slice. Each route is a cyclic list of lanes (car-routable, from the GPS) and the stops along it; buses on a route
// follow it and dwell at each stop. Route numbers are real Taipei routes that serve the Ximending / Wanhua area.
import type { Sim } from '../Sim';
import { Gps } from '../nav/Gps';

export interface BusStop { lane: number; s: number; x: number; z: number; name: string }
export interface BusRoute { id: number; number: string; lanes: number[]; stops: BusStop[] }

const NUMBERS = ['235', '262', '307'];
const MAIN = new Set(['trunk', 'primary', 'secondary', 'tertiary']);

export function buildBusRoutes(sim: Sim): BusRoute[] {
  const net = sim.world.roads;
  // stops: each bus_stop prop snapped to the nearest main-road lane (the kerb lane on its side of the street)
  const stops: BusStop[] = [];
  for (const c of sim.world.chunks.values()) for (const p of c.props) {
    if (p.kind !== 'bus_stop') continue;
    const nl = sim.query.nearestLane(p.x, p.z, 14, (l) => { const sg = net.segments[l.seg]; return MAIN.has(sg.cls) && !sg.pedOnly && l.len > 30; });
    if (!nl || nl.s < 12 || nl.s > nl.lane.len - 15) continue;
    if (stops.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 60)) continue;
    stops.push({ lane: nl.lane.id, s: nl.s, x: p.x, z: p.z, name: p.s ?? '' });
  }
  if (stops.length < 3) return [];
  const gps = new Gps(net, sim.query);
  const b = sim.world.manifest.bounds, cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  const used = new Set<number>();
  const routes: BusRoute[] = [];
  const order = stops.map((s, i) => ({ i, d: Math.hypot(s.x - cx, s.z - cz) })).sort((a, b2) => a.d - b2.d).map((o) => o.i);
  for (const seed of order) {
    if (routes.length >= NUMBERS.length) break;
    if (used.has(seed)) continue;
    const chain = [seed];
    const legs: number[][] = [];
    let cur = seed;
    while (chain.length < 4) {
      let best = -1, bestLanes: number[] | null = null, bestScore = Infinity;
      for (let j = 0; j < stops.length; j++) {
        if (chain.includes(j) || used.has(j)) continue;
        const d = Math.hypot(stops[j].x - stops[cur].x, stops[j].z - stops[cur].z);
        if (d < 220 || d > 650) continue;
        const r = routeBetween(gps, net, stops[cur], stops[j]);
        if (!r) continue;
        const score = Math.abs(d - 400) + r.length * 0.1;
        if (score < bestScore) { bestScore = score; best = j; bestLanes = r.lanes; }
      }
      if (best < 0 || !bestLanes) break;
      legs.push(bestLanes); chain.push(best); cur = best;
    }
    if (chain.length < 3) continue;
    const back = routeBetween(gps, net, stops[cur], stops[seed]);
    if (!back) continue;
    legs.push(back.lanes);
    // concatenate legs; each leg starts on the previous leg's last (stop) lane
    const lanes: number[] = [];
    for (const leg of legs) for (const l of leg) if (lanes[lanes.length - 1] !== l) lanes.push(l);
    if (lanes.length > 1 && lanes[lanes.length - 1] === lanes[0]) lanes.pop();
    if (!cyclicOk(net, lanes)) continue;
    for (const k of chain) used.add(k);
    routes.push({ id: routes.length, number: NUMBERS[routes.length], lanes, stops: chain.map((k) => stops[k]) });
  }
  return routes;
}

function routeBetween(gps: Gps, net: Sim['world']['roads'], a: BusStop, b: BusStop): { lanes: number[]; length: number } | null {
  void net;
  // from this stop's kerb lane to the next stop's kerb lane (so the bus passes both stops)
  const r = gps.laneRoute(a.lane, a.s, b.lane, b.s);
  if (!r || !r.lanes.length || r.lanes[0] !== a.lane || r.lanes[r.lanes.length - 1] !== b.lane) return null;
  return { lanes: r.lanes, length: r.length };
}

/** every consecutive pair (and last → first) is joined by a lane connection */
function cyclicOk(net: Sim['world']['roads'], lanes: number[]): boolean {
  for (let i = 0; i < lanes.length; i++) {
    const from = net.lanes[lanes[i]], to = lanes[(i + 1) % lanes.length];
    if (!from.out.some((c) => net.connections[c].to === to)) return false;
  }
  return true;
}
