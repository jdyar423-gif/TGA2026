// Road network: OSM highways -> segments, lanes, junction connections, signal controllers,
// scooter wait boxes (機車停等區 / 兩段式左轉待轉區) and the pedestrian graph.
import type { OsmData, OsmWay } from './sources';
import type { P2 } from '../../src/core/geom';
import { offsetPolyline, polylineLength, samplePolyline, distPointPolyline, trimPolyline, segmentsIntersect } from '../../src/core/geom';
import type { RoadNetwork, RoadSegment, RoadClass, Lane, LaneConnection, SignalSpec, WaitBox, PedNode, PedEdge, RoadNode } from '../../src/sim/world/types';
import { wrapAngle } from '../../src/core/math';

const CLASS_MAP: Record<string, RoadClass> = {
  trunk: 'trunk', trunk_link: 'trunk', primary: 'primary', primary_link: 'primary', secondary: 'secondary', secondary_link: 'secondary',
  tertiary: 'tertiary', tertiary_link: 'tertiary', residential: 'residential', unclassified: 'residential', living_street: 'residential',
  service: 'service', pedestrian: 'pedestrian',
};
const SPEED: Record<RoadClass, number> = { trunk: 60, primary: 50, secondary: 50, tertiary: 40, residential: 30, service: 20, alley: 15, pedestrian: 8 };
const DEFAULT_LANES: Record<RoadClass, number> = { trunk: 3, primary: 2, secondary: 2, tertiary: 1, residential: 1, service: 1, alley: 1, pedestrian: 1 };
const LANE_W: Record<RoadClass, number> = { trunk: 3.3, primary: 3.2, secondary: 3.1, tertiary: 3.0, residential: 2.9, service: 2.8, alley: 2.6, pedestrian: 3 };
const SIDEWALK: Record<RoadClass, number> = { trunk: 3.5, primary: 3.0, secondary: 2.5, tertiary: 1.6, residential: 0.9, service: 0, alley: 0, pedestrian: 0 };

export interface RoadBuildResult { net: RoadNetwork; wayClass: Map<number, RoadClass>; report: Record<string, number> }

function excluded(t: Record<string, string>): boolean {
  if (t.area === 'yes') return true;
  const layer = Number(t.layer ?? 0);
  if (layer !== 0 && (t.bridge || t.tunnel || t.covered === 'yes' && layer < 0)) return true;
  if (t.tunnel === 'yes' || t.tunnel === 'building_passage' && layer < 0) return true;
  const n = t.name ?? '';
  if (/快速道路|匝道|引道|中興橋|華中橋|堤外/.test(n)) return true;
  if (t.service === 'parking_aisle' || t.service === 'drive-through') return true;
  if (t.access === 'private' || t.access === 'no' && t.highway !== 'pedestrian') return true;
  return false;
}

function parseLanes(t: Record<string, string>, cls: RoadClass, oneway: boolean): { f: number; b: number } {
  const total = Number(t.lanes);
  const lf = Number(t['lanes:forward']), lb = Number(t['lanes:backward']);
  if (lf > 0 || lb > 0) return { f: Math.max(oneway ? 1 : 1, lf || 0), b: oneway ? 0 : Math.max(1, lb || 1) };
  if (total > 0) {
    if (oneway) return { f: Math.min(total, 5), b: 0 };
    const half = Math.max(1, Math.floor(total / 2));
    return { f: Math.min(half, 4), b: Math.min(Math.max(1, total - half), 4) };
  }
  const d = DEFAULT_LANES[cls];
  return oneway ? { f: Math.max(1, d), b: 0 } : { f: d, b: d };
}

export function buildRoads(osm: OsmData, bounds: { minX: number; minZ: number; maxX: number; maxZ: number }, signalNodeIds: Set<number>): RoadBuildResult {
  const report: Record<string, number> = {};
  const wayClass = new Map<number, RoadClass>();
  const inside = (x: number, z: number, m: number) => x >= bounds.minX - m && x <= bounds.maxX + m && z >= bounds.minZ - m && z <= bounds.maxZ + m;

  // 1. select ways and clip node runs to bounds + margin
  interface W { way: OsmWay; cls: RoadClass; nds: number[] }
  const ways: W[] = [];
  for (const w of osm.ways.values()) {
    const t = w.tags; const hw = t.highway;
    if (!hw) continue;
    let cls = CLASS_MAP[hw];
    if (!cls || excluded(t)) continue;
    if (cls === 'service' || cls === 'residential') {
      const wd = Number(t.width);
      if ((cls === 'service' && !t.name) || (wd > 0 && wd < 3.2)) cls = 'alley';
      if (cls === 'residential' && /巷|弄/.test(t.name ?? '') && !(wd >= 6)) cls = 'alley';
    }
    // keep longest contiguous run inside bounds+120
    let best: number[] = [], cur: number[] = [];
    for (const id of w.nds) {
      const n = osm.nodes.get(id);
      if (n && inside(n.x, n.z, 120)) cur.push(id); else { if (cur.length > best.length) best = cur; cur = []; }
    }
    if (cur.length > best.length) best = cur;
    if (best.length < 2) continue;
    if (!best.some((id) => { const n = osm.nodes.get(id)!; return inside(n.x, n.z, 20); })) continue;
    ways.push({ way: w, cls, nds: best });
    wayClass.set(w.id, cls);
  }
  report.roadWays = ways.length;

  // 2. node usage -> split points
  const use = new Map<number, number>();
  for (const w of ways) for (let i = 0; i < w.nds.length; i++) {
    const id = w.nds[i];
    use.set(id, (use.get(id) ?? 0) + (i === 0 || i === w.nds.length - 1 ? 1 : 2));
  }
  const isSplit = (id: number) => (use.get(id) ?? 0) !== 2;

  // 3. segments
  const nodeIndex = new Map<number, number>();
  const nodes: RoadNode[] = [];
  const getNode = (osmId: number): number => {
    let i = nodeIndex.get(osmId);
    if (i === undefined) {
      const n = osm.nodes.get(osmId)!;
      i = nodes.length; nodeIndex.set(osmId, i);
      nodes.push({ id: i, x: round(n.x), z: round(n.z), degree: 0, signal: -1, junction: false, r: 0 });
    }
    return i;
  };
  const segments: RoadSegment[] = [];
  for (const w of ways) {
    const t = w.way.tags;
    const oneway = t.oneway === 'yes' || t.oneway === '1' || t.oneway === '-1' || t.junction === 'roundabout' || (w.cls === 'trunk' && t.oneway !== 'no' && /_link$/.test(t.highway));
    let nds = w.nds;
    if (t.oneway === '-1') nds = nds.slice().reverse();
    let start = 0;
    for (let i = 1; i < nds.length; i++) {
      if (!isSplit(nds[i]) && i < nds.length - 1) continue;
      const run = nds.slice(start, i + 1);
      start = i;
      const pts: P2[] = run.map((id) => { const n = osm.nodes.get(id)!; return [round(n.x), round(n.z)] as P2; });
      const len = polylineLength(pts);
      if (len < 0.5) continue;
      const pedOnly = w.cls === 'pedestrian';
      const lanes = pedOnly ? { f: 1, b: 1 } : parseLanes(t, w.cls, oneway);
      const lw = LANE_W[w.cls];
      let width = Number(t.width) > 0 ? Number(t.width) : (lanes.f + lanes.b) * lw + (w.cls === 'primary' || w.cls === 'trunk' ? 1.2 : 0);
      if (pedOnly) width = Number(t.width) > 0 ? Number(t.width) : 8;
      if (w.cls === 'alley') width = Math.min(width, 4.5);
      const name = t.name ?? t['name:zh'] ?? '';
      const nameEn = t['name:en'] ?? '';
      const sidewalk = pedOnly ? 0 : (t.sidewalk === 'no' || t.sidewalk === 'none') ? 0 : SIDEWALK[w.cls];
      const arcade = !pedOnly && (w.cls === 'primary' || w.cls === 'secondary' || w.cls === 'tertiary' || (w.cls === 'residential' && width >= 7)) ;
      segments.push({
        id: segments.length, a: getNode(run[0]), b: getNode(run[run.length - 1]), pts, cls: w.cls,
        width: round(width), lanesF: lanes.f, lanesB: lanes.b, oneway, name, nameEn, sidewalk, arcade,
        scooterBox: false, twoStageLeft: false, pedOnly, len: round(len),
      });
    }
  }
  for (const s of segments) { nodes[s.a].degree++; nodes[s.b].degree++; }
  for (const n of nodes) n.junction = n.degree >= 3;
  report.segments = segments.length;
  report.nodes = nodes.length;

  // junction radius: half of widest incident road + sidewalk
  const incident = new Map<number, RoadSegment[]>();
  for (const s of segments) { for (const nid of [s.a, s.b]) { const l = incident.get(nid) ?? []; l.push(s); incident.set(nid, l); } }
  for (const n of nodes) {
    const inc = incident.get(n.id) ?? [];
    let r = 0;
    for (const s of inc) if (!s.pedOnly) r = Math.max(r, s.width / 2 + 1);
    n.r = n.junction ? round(Math.max(3, r)) : 0;
  }

  // 4. signals: junction nodes with a traffic_signals node within 28 m (OSM puts them on approaches)
  const signalPts = [...signalNodeIds].map((id) => osm.nodes.get(id)).filter(Boolean).map((n) => [n!.x, n!.z] as P2);
  const signalized: number[] = [];
  for (const n of nodes) {
    if (!n.junction) continue;
    const inc = incident.get(n.id)!;
    if (inc.every((s) => s.pedOnly || s.cls === 'alley' || s.cls === 'service')) continue;
    if (signalPts.some(([x, z]) => Math.hypot(x - n.x, z - n.z) < 28)) signalized.push(n.id);
  }
  // cluster signalized junctions within 45 m into controllers
  const ctrlOf = new Map<number, number>();
  const controllers: number[][] = [];
  for (const id of signalized) {
    if (ctrlOf.has(id)) continue;
    const c = controllers.length; const members = [id]; ctrlOf.set(id, c);
    for (let k = 0; k < members.length; k++) {
      const a = nodes[members[k]];
      for (const j of signalized) if (!ctrlOf.has(j) && Math.hypot(nodes[j].x - a.x, nodes[j].z - a.z) < 45) { ctrlOf.set(j, c); members.push(j); }
    }
    controllers.push(members);
  }

  // approach heading at node for a segment (direction of travel INTO the node)
  const approachHeading = (s: RoadSegment, nid: number): number => {
    const pts = s.pts;
    if (s.b === nid) { const p = pts[pts.length - 1], q = sampleBack(pts, 8); return Math.atan2(p[0] - q[0], p[1] - q[1]); }
    const p = pts[0], q = sampleFwd(pts, 8); return Math.atan2(p[0] - q[0], p[1] - q[1]);
  };

  const signals: SignalSpec[] = [];
  const axisOf = new Map<string, number>(); // `${seg}:${node}` -> group
  for (const members of controllers) {
    // reference axis = heading of the widest approach among members
    let refH = 0, bestW = -1;
    for (const nid of members) for (const s of incident.get(nid)!) if (s.width > bestW && !s.pedOnly) { bestW = s.width; refH = approachHeading(s, nid); }
    const approaches: SignalSpec['approaches'] = [];
    let majorW = 0, minorW = 0;
    for (const nid of members) {
      for (const s of incident.get(nid)!) {
        if (s.pedOnly) continue;
        const h = approachHeading(s, nid);
        const d = Math.abs(wrapAngle(h - refH));
        const g = d < Math.PI / 4 || d > (3 * Math.PI) / 4 ? 0 : 1;
        axisOf.set(`${s.id}:${nid}`, g);
        approaches.push({ seg: s.id, group: g, heading: round(h) });
        if (g === 0) majorW = Math.max(majorW, s.width); else minorW = Math.max(minorW, s.width);
      }
    }
    const big = majorW >= 14 || minorW >= 14;
    const gA = big ? 42 : 30, gB = big ? (minorW >= 14 ? 38 : 26) : 22;
    const phases = [{ groups: [0], green: gA, yellow: 3, allRed: 2 }, { groups: [1], green: gB, yellow: 3, allRed: 2 }];
    const cycle = phases.reduce((a, p) => a + p.green + p.yellow + p.allRed, 0);
    // green wave: offset from projection onto the 中華路 axis (~N-S); progression 11 m/s
    const cz = members.reduce((a, id) => a + nodes[id].z, 0) / members.length;
    const offset = round((((-cz / 11) % cycle) + cycle) % cycle);
    const sid = signals.length;
    signals.push({ id: sid, node: members[0], cycle, offset, phases, approaches });
    for (const nid of members) nodes[nid].signal = sid;
  }
  report.signals = signals.length;
  report.signalizedJunctions = signalized.length;

  // scooter boxes + two-stage left on big signalized approaches
  for (const s of segments) {
    for (const nid of [s.a, s.b]) {
      if (nodes[nid].signal < 0 || s.pedOnly) continue;
      const inLanes = s.b === nid ? s.lanesF : s.lanesB;
      if (inLanes >= 2) s.scooterBox = true;
      if (inLanes >= 2 && (s.cls === 'primary' || s.cls === 'trunk' || s.cls === 'secondary')) s.twoStageLeft = true;
    }
  }

  // 5. lanes
  const lanes: Lane[] = [];
  const lanesInto = new Map<number, Lane[]>(), lanesOutOf = new Map<number, Lane[]>();
  for (const s of segments) {
    if (s.pedOnly) continue;
    const lw = Math.min(LANE_W[s.cls], s.width / Math.max(1, s.lanesF + s.lanesB));
    const median = s.oneway ? 0 : (s.cls === 'primary' || s.cls === 'trunk') ? 0.6 : 0;
    const mk = (dir: 1 | -1, count: number) => {
      const base = dir === 1 ? s.pts : s.pts.slice().reverse();
      for (let i = 0; i < count; i++) {
        const off = s.oneway ? -((count * lw) / 2) + (i + 0.5) * lw : median / 2 + (i + 0.5) * lw;
        const pts = offsetPolyline(base, off).map((p) => [round(p[0]), round(p[1])] as P2);
        const from = dir === 1 ? s.a : s.b, to = dir === 1 ? s.b : s.a;
        const kind: Lane['kind'] = count === 1 ? 'mixed' : i === count - 1 ? 'scooter' : 'car';
        const lane: Lane = { id: lanes.length, seg: s.id, dir, index: i, pts, width: round(lw), speed: round(SPEED[s.cls] / 3.6), from, to, kind, len: round(polylineLength(pts)), out: [] };
        lanes.push(lane);
        (lanesInto.get(to) ?? lanesInto.set(to, []).get(to)!).push(lane);
        (lanesOutOf.get(from) ?? lanesOutOf.set(from, []).get(from)!).push(lane);
      }
    };
    mk(1, s.lanesF);
    if (!s.oneway) mk(-1, s.lanesB);
  }
  report.lanes = lanes.length;

  // 6. connections at nodes
  const connections: LaneConnection[] = [];
  const laneHeadEnd = (l: Lane) => { const p = l.pts[l.pts.length - 1], q = sampleBack(l.pts, 4); return Math.atan2(p[0] - q[0], p[1] - q[1]); };
  const laneHeadStart = (l: Lane) => { const p = l.pts[0], q = sampleFwd(l.pts, 4); return Math.atan2(q[0] - p[0], q[1] - p[1]); };
  for (const n of nodes) {
    const ins = lanesInto.get(n.id) ?? [], outs = lanesOutOf.get(n.id) ?? [];
    if (!ins.length || !outs.length) continue;
    // group by segment
    const inSegs = new Map<number, Lane[]>(), outSegs = new Map<number, Lane[]>();
    for (const l of ins) (inSegs.get(l.seg) ?? inSegs.set(l.seg, []).get(l.seg)!).push(l);
    for (const l of outs) (outSegs.get(l.seg) ?? outSegs.set(l.seg, []).get(l.seg)!).push(l);
    for (const [sIn, inL] of inSegs) {
      inL.sort((a, b) => a.index - b.index); // index 0 = innermost
      const hIn = laneHeadEnd(inL[0]);
      const group = axisOf.get(`${sIn}:${n.id}`) ?? 0;
      for (const [sOut, outL] of outSegs) {
        outL.sort((a, b) => a.index - b.index);
        const uTurn = sOut === sIn;
        if (uTurn && n.degree > 1) continue;
        const d = wrapAngle(laneHeadStart(outL[0]) - hIn);
        const turn: LaneConnection['turn'] = uTurn ? 'U' : Math.abs(d) < 0.6 ? 'S' : d < 0 ? 'R' : 'L';
        if (Math.abs(d) > 2.8 && !uTurn) continue;
        const pairs: [Lane, Lane][] = [];
        const nI = inL.length, nO = outL.length;
        if (turn === 'S') {
          // one-to-one from the curb side; surplus inner lanes don't continue straight (lane drop) unless they'd dead-end
          for (let k = 0; k < nI; k++) {
            const fromCurb = nI - 1 - k;
            if (fromCurb < nO) pairs.push([inL[k], outL[nO - 1 - fromCurb]]);
            else if (inSegs.size <= 2) pairs.push([inL[k], outL[0]]);
          }
        } else if (turn === 'R') pairs.push([inL[nI - 1], outL[nO - 1]]);
        else pairs.push([inL[0], outL[0]]);
        for (const [a, b] of pairs) {
          const pts = connectorCurve(a.pts[a.pts.length - 1], laneHeadEnd(a), b.pts[0], laneHeadStart(b));
          const c: LaneConnection = { id: connections.length, from: a.id, to: b.id, node: n.id, turn, pts, group, len: round(polylineLength(pts)) };
          connections.push(c); a.out.push(c.id);
        }
      }
    }
  }
  // lanes left without any exit (lane drops at T-junctions) merge into the straightest available exit lane
  for (const n of nodes) {
    const ins = lanesInto.get(n.id) ?? [], outs = lanesOutOf.get(n.id) ?? [];
    if (!outs.length) continue;
    for (const a of ins) {
      if (a.out.length) continue;
      const hA = laneHeadEnd(a);
      let best: Lane | null = null, bd = Infinity;
      for (const b of outs) {
        if (b.seg === a.seg && n.degree > 1) continue;
        const d = Math.abs(wrapAngle(laneHeadStart(b) - hA)) * 10 + Math.hypot(b.pts[0][0] - a.pts[a.pts.length - 1][0], b.pts[0][1] - a.pts[a.pts.length - 1][1]);
        if (d < bd) { bd = d; best = b; }
      }
      if (!best) continue;
      const dh = wrapAngle(laneHeadStart(best) - hA);
      const turn: LaneConnection['turn'] = best.seg === a.seg ? 'U' : Math.abs(dh) < 0.6 ? 'S' : dh < 0 ? 'R' : 'L';
      const pts = connectorCurve(a.pts[a.pts.length - 1], hA, best.pts[0], laneHeadStart(best));
      const c: LaneConnection = { id: connections.length, from: a.id, to: best.id, node: n.id, turn, pts, group: axisOf.get(`${a.seg}:${n.id}`) ?? 0, len: round(polylineLength(pts)) };
      connections.push(c); a.out.push(c.id);
    }
  }
  report.connections = connections.length;

  // 7. wait boxes
  const waitBoxes: WaitBox[] = [];
  for (const s of segments) {
    if (s.pedOnly) continue;
    for (const nid of [s.a, s.b]) {
      const n = nodes[nid];
      if (n.signal < 0) continue;
      const inbound = s.b === nid ? 1 : -1;
      const inLanes = inbound === 1 ? s.lanesF : s.lanesB;
      if (!inLanes) continue;
      const h = approachHeading(s, nid);
      const fx = Math.sin(h), fz = Math.cos(h); // travel dir into node
      const rx = -fz, rz = fx;                   // right of travel
      const group = axisOf.get(`${s.id}:${nid}`) ?? 0;
      if (s.scooterBox) {
        const back = n.r + 4 + 2; // behind crosswalk
        const lw = s.width / Math.max(1, s.lanesF + s.lanesB);
        const across = (s.oneway ? 0 : (inLanes * lw) / 2) ;
        waitBoxes.push({ node: nid, seg: s.id, kind: 'scooterStop', x: round(n.x - fx * back + rx * across), z: round(n.z - fz * back + rz * across), heading: round(h), w: round(inLanes * lw), d: 3.5, group });
      }
      if (s.twoStageLeft) {
        // box sits in the arm to the RIGHT of this approach, facing that arm's inbound direction
        let bestArm: RoadSegment | null = null, bestD = 9;
        for (const o of incident.get(nid)!) {
          if (o.id === s.id || o.pedOnly) continue;
          const hOut = -approachHeading(o, nid); // not used directly
          void hOut;
          const ho = approachHeading(o, nid);
          const outward = wrapAngle(ho + Math.PI); // direction from node along arm
          const rel = wrapAngle(outward - h);
          const dd = Math.abs(rel + Math.PI / 2); // right = -90deg
          if (dd < bestD && dd < 0.8) { bestD = dd; bestArm = o; }
        }
        if (bestArm) {
          const ho = approachHeading(bestArm, nid);
          const ax = -Math.sin(ho), az = -Math.cos(ho); // from node outward along arm
          const irx = -Math.cos(ho), irz = Math.sin(ho); // right of inbound travel on arm
          const along = n.r - 1.5;
          const side = bestArm.width / 2 - 2.2;
          waitBoxes.push({ node: nid, seg: s.id, kind: 'twoStage', x: round(n.x + ax * along + irx * side), z: round(n.z + az * along + irz * side), heading: round(ho), w: 3, d: 2.2, group: axisOf.get(`${bestArm.id}:${nid}`) ?? 1 });
        }
      }
    }
  }
  report.waitBoxes = waitBoxes.length;

  // 8. pedestrian graph
  const { pedNodes, pedEdges } = buildPedGraph(osm, segments, nodes, incident, axisOf, bounds);
  report.pedNodes = pedNodes.length; report.pedEdges = pedEdges.length;

  return { net: { nodes, segments, lanes, connections, signals, waitBoxes, pedNodes, pedEdges }, wayClass, report };
}

function sampleBack(pts: P2[], d: number): P2 { const L = polylineLength(pts); const s = samplePolyline(pts, Math.max(0, L - d)); return [s.x, s.z]; }
function sampleFwd(pts: P2[], d: number): P2 { const L = polylineLength(pts); const s = samplePolyline(pts, Math.min(L, d)); return [s.x, s.z]; }
function round(v: number): number { return Math.round(v * 100) / 100; }

function connectorCurve(a: P2, ha: number, b: P2, hb: number): P2[] {
  const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const k = dist * 0.45;
  const c1: P2 = [a[0] + Math.sin(ha) * k, a[1] + Math.cos(ha) * k];
  const c2: P2 = [b[0] - Math.sin(hb) * k, b[1] - Math.cos(hb) * k];
  const out: P2[] = [];
  const n = Math.max(2, Math.min(10, Math.ceil(dist / 2)));
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([round(u * u * u * a[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * b[0]), round(u * u * u * a[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * b[1])]);
  }
  return out;
}

// ---------------------------------------------------------------- pedestrian graph

function buildPedGraph(
  osm: OsmData, segments: RoadSegment[], nodes: RoadNode[], incident: Map<number, RoadSegment[]>,
  axisOf: Map<string, number>, bounds: { minX: number; minZ: number; maxX: number; maxZ: number },
): { pedNodes: PedNode[]; pedEdges: PedEdge[] } {
  const pedNodes: PedNode[] = [];
  const pedEdges: PedEdge[] = [];
  const grid = new Map<string, number[]>();
  const key = (x: number, z: number) => `${Math.floor(x / 4)},${Math.floor(z / 4)}`;
  const addNode = (x: number, z: number, merge = 1.2): number => {
    const gx = Math.floor(x / 4), gz = Math.floor(z / 4);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      for (const id of grid.get(`${gx + dx},${gz + dz}`) ?? []) { const p = pedNodes[id]; if (Math.hypot(p.x - x, p.z - z) < merge) return id; }
    }
    const id = pedNodes.length; pedNodes.push({ id, x: round(x), z: round(z) });
    const k = key(x, z); (grid.get(k) ?? grid.set(k, []).get(k)!).push(id);
    return id;
  };
  const edgeSet = new Set<string>();
  const addEdge = (a: number, b: number, kind: PedEdge['kind'], signal = -1, group = -1) => {
    if (a === b) return;
    const k = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (edgeSet.has(k)) return; edgeSet.add(k);
    const pa = pedNodes[a], pb = pedNodes[b];
    pedEdges.push({ a, b, kind, signal, group, len: round(Math.hypot(pa.x - pb.x, pa.z - pb.z)) });
  };
  // sidewalk ends per (segment,node,side) for corner + crossing wiring
  const ends = new Map<string, number>();
  for (const s of segments) {
    if (s.cls === 'service') continue;
    const ra = nodes[s.a].r, rb = nodes[s.b].r;
    if (s.pedOnly) {
      // whole street walkable: centre line + both sides
      // walking lines at the centre and quarter widths keep the crowd in the street, off the shutters
      for (const off of [0, -s.width / 4, s.width / 4]) {
        const line = offsetPolyline(s.pts, off);
        const pts = resampleLine(line, 12);
        let prev = -1;
        for (const p of pts) { const id = addNode(p[0], p[1], 2); if (prev >= 0) addEdge(prev, id, 'footway'); prev = id; }
      }
      continue;
    }
    const sideOff = s.arcade ? s.width / 2 + s.sidewalk + 1.9 : s.width / 2 + Math.max(0.8, s.sidewalk / 2);
    for (const side of [-1, 1]) {
      const trimmed = trimPolyline(s.pts, ra > 0 ? ra + 2 : 0, rb > 0 ? rb + 2 : 0);
      if (!trimmed) continue;
      const line = offsetPolyline(trimmed, side * sideOff);
      const pts = resampleLine(line, 14);
      let prev = -1;
      const kind: PedEdge['kind'] = s.arcade ? 'arcade' : 'sidewalk';
      for (let i = 0; i < pts.length; i++) {
        const id = addNode(pts[i][0], pts[i][1]);
        if (prev >= 0) addEdge(prev, id, kind);
        prev = id;
        if (i === 0) ends.set(`${s.id}:${s.a}:${side}`, id);
        if (i === pts.length - 1) ends.set(`${s.id}:${s.b}:${side}`, id);
      }
    }
  }
  // junction wiring: corners between angularly adjacent arms + crossings across each arm
  for (const n of nodes) {
    const inc = (incident.get(n.id) ?? []).filter((s) => !s.pedOnly && s.cls !== 'service');
    if (!inc.length) continue;
    const arms = inc.map((s) => {
      const towards = s.a === n.id ? s.pts[Math.min(1, s.pts.length - 1)] : s.pts[Math.max(0, s.pts.length - 2)];
      const ang = Math.atan2(towards[0] - n.x, towards[1] - n.z);
      // side naming: looking outward from node along arm, right side
      const outIsForward = s.a === n.id;
      const rightSide = outIsForward ? 1 : -1; // offset sign (+ = right of a->b)
      return { s, ang, right: ends.get(`${s.id}:${n.id}:${rightSide}`), left: ends.get(`${s.id}:${n.id}:${-rightSide}`) };
    }).sort((a, b) => a.ang - b.ang);
    // crossings
    for (const arm of arms) {
      if (arm.left !== undefined && arm.right !== undefined && n.degree >= 2) {
        const g = axisOf.get(`${arm.s.id}:${n.id}`);
        const sig = n.signal;
        addEdge(arm.left, arm.right, 'crossing', sig, sig >= 0 && g !== undefined ? (g + 1) % 2 : -1);
      }
    }
    // corners: arm i (angle a_i) and next arm (a_{i+1}) — connect i's left to next's right if geometrically adjacent
    for (let i = 0; i < arms.length; i++) {
      const a = arms[i], b = arms[(i + 1) % arms.length];
      if (a === b) continue;
      const cand: [number | undefined, number | undefined][] = [[a.left, b.right], [a.right, b.left], [a.left, b.left], [a.right, b.right]];
      let best: [number, number] | null = null, bd = 30;
      for (const [p, q] of cand) {
        if (p === undefined || q === undefined) continue;
        const d = Math.hypot(pedNodes[p].x - pedNodes[q].x, pedNodes[p].z - pedNodes[q].z);
        if (d < bd) { bd = d; best = [p, q]; }
      }
      if (best) addEdge(best[0], best[1], 'sidewalk');
    }
  }
  // OSM footways / paths / steps / plazas
  for (const w of osm.ways.values()) {
    const hw = w.tags.highway;
    if (!hw || !['footway', 'path', 'steps', 'pedestrian', 'corridor'].includes(hw)) continue;
    if (hw === 'pedestrian' && w.tags.area !== 'yes') continue; // linear ped streets handled as segments
    const layer = Number(w.tags.layer ?? 0);
    if (layer !== 0) continue;
    const pts = w.nds.map((id) => osm.nodes.get(id)).filter(Boolean).map((n) => [n!.x, n!.z] as P2);
    if (pts.length < 2) continue;
    if (!pts.some(([x, z]) => x > bounds.minX - 50 && x < bounds.maxX + 50 && z > bounds.minZ - 50 && z < bounds.maxZ + 50)) continue;
    const res = resampleLine(pts, 12);
    let prev = -1;
    for (const p of res) { const id = addNode(p[0], p[1], 2.5); if (prev >= 0) addEdge(prev, id, w.tags.area === 'yes' ? 'plaza' : 'footway'); prev = id; }
  }
  // connect dangling components to the nearest node of the largest component (≤ 25 m)
  linkComponents(pedNodes, pedEdges, addEdge);
  // footways that cut across a carriageway (OSM footway=crossing ways, component links) are crossings, with the
  // junction's walk signal when they sit at a signalised junction (people wait for the green man there too)
  classifyCrossings(pedNodes, pedEdges, segments, nodes, axisOf);
  // islands nobody can walk to or from (cut-off courtyards, footway stubs) are dropped
  return pruneIslands(pedNodes, pedEdges);
}

function classifyCrossings(pedNodes: PedNode[], pedEdges: PedEdge[], segments: RoadSegment[], nodes: RoadNode[], axisOf: Map<string, number>): void {
  const car = segments.filter((s) => !s.pedOnly && s.cls !== 'service' && s.cls !== 'alley');
  const C = 20;
  const grid = new Map<string, [number, number][]>();
  car.forEach((s, si) => {
    for (let k = 0; k < s.pts.length - 1; k++) {
      const a = s.pts[k], b = s.pts[k + 1];
      for (let gx = Math.floor(Math.min(a[0], b[0]) / C); gx <= Math.floor(Math.max(a[0], b[0]) / C); gx++) for (let gz = Math.floor(Math.min(a[1], b[1]) / C); gz <= Math.floor(Math.max(a[1], b[1]) / C); gz++) {
        const key = `${gx},${gz}`; (grid.get(key) ?? grid.set(key, []).get(key)!).push([si, k]);
      }
    }
  });
  for (const e of pedEdges) {
    if (e.kind === 'crossing') continue;
    const A = pedNodes[e.a], B = pedNodes[e.b];
    const pa: P2 = [A.x, A.z], pb: P2 = [B.x, B.z];
    let hit: { s: RoadSegment; x: number; z: number } | null = null;
    for (let gx = Math.floor(Math.min(A.x, B.x) / C); gx <= Math.floor(Math.max(A.x, B.x) / C) && !hit; gx++) for (let gz = Math.floor(Math.min(A.z, B.z) / C); gz <= Math.floor(Math.max(A.z, B.z) / C) && !hit; gz++) {
      for (const [si, k] of grid.get(`${gx},${gz}`) ?? []) {
        const s = car[si];
        if (!segmentsIntersect(pa, pb, s.pts[k], s.pts[k + 1])) continue;
        hit = { s, x: (A.x + B.x) / 2, z: (A.z + B.z) / 2 };
        break;
      }
    }
    if (!hit) continue;
    e.kind = 'crossing';
    let best: RoadNode | null = null, bd = Infinity;
    for (const nid of [hit.s.a, hit.s.b]) {
      const n = nodes[nid]; const d = Math.hypot(n.x - hit.x, n.z - hit.z);
      if (n.junction && d < n.r + 14 && d < bd) { bd = d; best = n; }
    }
    if (best && best.signal >= 0) {
      const g = axisOf.get(`${hit.s.id}:${best.id}`);
      if (g !== undefined) { e.signal = best.signal; e.group = (g + 1) % 2; }
    }
  }
}

function pruneIslands(pedNodes: PedNode[], pedEdges: PedEdge[]): { pedNodes: PedNode[]; pedEdges: PedEdge[] } {
  const parent = pedNodes.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  for (const e of pedEdges) { const a = find(e.a), b = find(e.b); if (a !== b) parent[a] = b; }
  const size = new Map<number, number>();
  for (let i = 0; i < pedNodes.length; i++) { const r = find(i); size.set(r, (size.get(r) ?? 0) + 1); }
  let main = -1, best = -1; for (const [r, n] of size) if (n > best) { best = n; main = r; }
  const remap = new Int32Array(pedNodes.length).fill(-1);
  const nodesOut: PedNode[] = [];
  for (let i = 0; i < pedNodes.length; i++) if (find(i) === main) { remap[i] = nodesOut.length; nodesOut.push({ id: nodesOut.length, x: pedNodes[i].x, z: pedNodes[i].z }); }
  const edgesOut: PedEdge[] = [];
  for (const e of pedEdges) if (remap[e.a] >= 0 && remap[e.b] >= 0) edgesOut.push({ ...e, a: remap[e.a], b: remap[e.b] });
  return { pedNodes: nodesOut, pedEdges: edgesOut };
}

function resampleLine(pts: P2[], step: number): P2[] {
  const L = polylineLength(pts);
  const n = Math.max(1, Math.round(L / step));
  const out: P2[] = [];
  for (let i = 0; i <= n; i++) { const s = samplePolyline(pts, (L * i) / n); out.push([s.x, s.z]); }
  return out;
}

function linkComponents(pedNodes: PedNode[], pedEdges: PedEdge[], addEdge: (a: number, b: number, k: PedEdge['kind']) => void): void {
  for (let pass = 0; pass < 3; pass++) {
    const parent = pedNodes.map((_, i) => i);
    const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    for (const e of pedEdges) { const a = find(e.a), b = find(e.b); if (a !== b) parent[a] = b; }
    const comp = new Map<number, number[]>();
    pedNodes.forEach((_, i) => { const r = find(i); (comp.get(r) ?? comp.set(r, []).get(r)!).push(i); });
    const sorted = [...comp.values()].sort((a, b) => b.length - a.length);
    if (sorted.length <= 1) return;
    const main = new Set(sorted[0]);
    const mainArr = sorted[0];
    for (const c of sorted.slice(1)) {
      let best: [number, number] | null = null, bd = 25;
      for (const i of c) {
        const p = pedNodes[i];
        for (const j of mainArr) { const q = pedNodes[j]; const d = Math.abs(p.x - q.x) + Math.abs(p.z - q.z); if (d < bd) { bd = d; best = [i, j]; } }
      }
      if (best) addEdge(best[0], best[1], 'footway');
      void main;
    }
  }
}

export function nearestSegment(segments: RoadSegment[], x: number, z: number): { seg: RoadSegment; d: number } | null {
  let best: { seg: RoadSegment; d: number } | null = null;
  for (const s of segments) {
    const r = distPointPolyline(x, z, s.pts);
    if (!best || r.d < best.d) best = { seg: s, d: r.d };
  }
  return best;
}
