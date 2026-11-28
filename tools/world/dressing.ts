// Zones, POIs, props, signage and ground meshes (roads, sidewalks, markings, wait boxes).
import type { OsmData } from './sources';
import { wayRing } from './sources';
import type { P2 } from '../../src/core/geom';
import { centroid, offsetPolyline, polylineLength, samplePolyline, trimPolyline, pointInPolygon, convexHull, distPointPolyline, signedArea } from '../../src/core/geom';
import type { Building, Zone, Poi, PoiKind, Prop, SignSpec, RoadNetwork, RoadSegment, Place } from '../../src/sim/world/types';
import { GroundMat } from '../../src/sim/world/types';
import { Rng } from '../../src/core/rng';
import { hashString } from '../../src/core/math';
import { shopName, upperName, phoneNumber, CONVENIENCE_BRANDS, SIGN_PALETTES, bizOf } from './names';
import { GROUND_H, type SegIndex } from './buildings';
import { ARCADE_DEPTH } from '../../src/sim/world/buildingGeom';

// ------------------------------------------------------------------ zones

export function buildZones(osm: OsmData, net: RoadNetwork, buildings: Building[]): Zone[] {
  const zones: Zone[] = [];
  const add = (kind: Zone['kind'], name: string, poly: P2[], hours?: [number, number]) => zones.push({ id: zones.length, kind, name, poly: poly.map((p) => [r2(p[0]), r2(p[1])] as P2), ...(hours ? { hours } : {}) });
  // pedestrian streets (Ximending) -> buffered strips
  for (const s of net.segments) {
    if (!s.pedOnly || s.len < 15) continue;
    const L = offsetPolyline(s.pts, -s.width / 2 - 1), R = offsetPolyline(s.pts, s.width / 2 + 1);
    add('pedestrian', s.name || '徒步區', [...L, ...R.reverse()]);
  }
  for (const w of osm.ways.values()) {
    const t = w.tags; const ring = wayRing(osm, w); if (!ring) continue;
    const name = t.name ?? '';
    if (t.amenity === 'marketplace' && /夜市/.test(name)) add('nightmarket', name, ring, [17, 25]);
    else if (t.amenity === 'marketplace') add('market', name, ring, [6, 14]);
    else if (t.amenity === 'place_of_worship' && !/christian/.test(t.religion ?? '')) add('temple', name, inflate(ring, 10));
    else if (t.leisure === 'park' || t.landuse === 'grass' || (t.landuse === 'construction' && /公園/.test(name))) add('park', name || '公園', ring);
    else if (/剝皮寮/.test(name)) add('redbrick', name, inflate(ring, 4)); // only the real 剝皮寮 block (not every historic site)
  }
  // 剝皮寮 mapped as a point only: a block around it, aligned with the nearest 廣州街 segment
  if (!zones.some((z) => z.kind === 'redbrick')) {
    const nodeHit = [...osm.nodes.values()].find((n) => /剝皮寮/.test(n.tags.name ?? ''));
    if (nodeHit) {
      const g = net.segments.filter((sg) => sg.name.startsWith('廣州街')).map((sg) => ({ sg, d: distPointPolyline(nodeHit.x, nodeHit.z, sg.pts) })).sort((a, b) => a.d.d - b.d.d)[0];
      const t = g ? samplePolyline(g.sg.pts, g.d.s) : { tx: 1, tz: 0 };
      const ux = t.tx, uz = t.tz, vx = -uz, vz = ux, hx = 45, hz = 22;
      const c = [nodeHit.x, nodeHit.z];
      add('redbrick', '紅磚寮老街', [[c[0] - ux * hx - vx * hz, c[1] - uz * hx - vz * hz], [c[0] + ux * hx - vx * hz, c[1] + uz * hx - vz * hz], [c[0] + ux * hx + vx * hz, c[1] + uz * hx + vz * hz], [c[0] - ux * hx + vx * hz, c[1] - uz * hx + vz * hz]]);
    }
  }
  // night-market streets: 華西街 / 廣州街 segments near night market polygons become nightmarket zones too
  for (const s of net.segments) {
    if (!/華西街|廣州街|梧州街|西昌街/.test(s.name)) continue;
    const mid = samplePolyline(s.pts, s.len / 2);
    const nm = zones.find((z) => z.kind === 'nightmarket' && distToPoly(mid.x, mid.z, z.poly) < 60);
    if (!nm) continue;
    const L = offsetPolyline(s.pts, -s.width / 2 - 2.5), R = offsetPolyline(s.pts, s.width / 2 + 2.5);
    add('nightmarket', nm.name, [...L, ...R.reverse()], [17, 25]);
  }
  // arcade streets
  for (const s of net.segments) {
    if (!s.arcade || s.len < 25) continue;
    const L = offsetPolyline(s.pts, -s.width / 2 - s.sidewalk - 4), R = offsetPolyline(s.pts, s.width / 2 + s.sidewalk + 4);
    add('arcadeStreet', s.name, [...L, ...R.reverse()]);
  }
  // red-brick heritage block fallback: 剝皮寮 is south of 廣州街 between 康定路 and 昆明街 (if no OSM historic polygon)
  if (!zones.some((z) => z.kind === 'redbrick')) {
    const kang = net.segments.filter((s) => s.name === '康定路');
    const guang = net.segments.filter((s) => s.name.startsWith('廣州街'));
    let best: [number, number] | null = null, bd = Infinity;
    for (const a of kang) for (const b of guang) for (const p of a.pts) for (const q of b.pts) { const d = Math.hypot(p[0] - q[0], p[1] - q[1]); if (d < bd) { bd = d; best = [p[0], p[1]]; } }
    if (best) {
      const [x, z] = best; // block lies east & south of the 康定路/廣州街 corner
      add('redbrick', '紅磚寮老街', [[x + 12, z + 12], [x + 95, z + 12], [x + 95, z + 60], [x + 12, z + 60]]);
    }
  }
  void buildings;
  return zones;
}

function inflate(ring: P2[], d: number): P2[] { const c = centroid(ring); return convexHull(ring.map(([x, z]) => { const dx = x - c[0], dz = z - c[1]; const l = Math.hypot(dx, dz) || 1; return [x + (dx / l) * d, z + (dz / l) * d] as P2; })); }
function distToPoly(x: number, z: number, poly: P2[]): number { if (pointInPolygon(x, z, poly)) return 0; return distPointPolyline(x, z, [...poly, poly[0]]).d; }
function r2(v: number): number { return Math.round(v * 100) / 100; }

// ------------------------------------------------------------------ POIs

const AMENITY_KIND: Record<string, PoiKind> = {
  restaurant: 'restaurant', cafe: 'cafe', fast_food: 'fastfood', bank: 'bank', clinic: 'clinic', doctors: 'clinic', dentist: 'clinic', hospital: 'clinic',
  pharmacy: 'pharmacy', police: 'police', cinema: 'cinema', marketplace: 'market', bicycle_rental: 'youbike', karaoke_box: 'ktv', ice_cream: 'drinks', bar: 'drinks',
};
const SHOP_KIND: Record<string, PoiKind> = {
  convenience: 'convenience', clothes: 'clothes', fashion: 'clothes', boutique: 'clothes', shoes: 'shoes', toys: 'toys', games: 'toys', anime: 'toys',
  hardware: 'hardware', doityourself: 'hardware', chemist: 'pharmacy', cosmetics: 'pharmacy', beverages: 'drinks', tea: 'drinks', bubble_tea: 'drinks',
  religion: 'religious_goods', herbalist: 'herbal', lottery: 'lottery', hairdresser: 'hair', beauty: 'hair', optician: 'eyeglasses', massage: 'massage',
  bakery: 'restaurant', deli: 'restaurant', supermarket: 'convenience',
};

export function buildPois(osm: OsmData, buildings: Building[], zones: Zone[], bounds: { minX: number; minZ: number; maxX: number; maxZ: number }): Poi[] {
  const pois: Poi[] = [];
  const inB = (x: number, z: number) => x > bounds.minX && x < bounds.maxX && z > bounds.minZ && z < bounds.maxZ;
  const ximen = zones.filter((z) => z.kind === 'pedestrian');
  const zoneOf = (x: number, z: number): 'ximen' | 'wanhua' | 'market' =>
    ximen.some((p) => distToPoly(x, z, p.poly) < 80) ? 'ximen' : zones.some((p) => (p.kind === 'nightmarket' || p.kind === 'market') && distToPoly(x, z, p.poly) < 30) ? 'market' : 'wanhua';
  const bIndex = new Map<string, Building[]>();
  for (const b of buildings) { const c = centroid(b.poly); const k = `${Math.floor(c[0] / 40)},${Math.floor(c[1] / 40)}`; (bIndex.get(k) ?? bIndex.set(k, []).get(k)!).push(b); }
  const nearestBuilding = (x: number, z: number): Building | null => {
    let best: Building | null = null, bd = 25;
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const b of bIndex.get(`${Math.floor(x / 40) + dx},${Math.floor(z / 40) + dz}`) ?? []) {
      if (pointInPolygon(x, z, b.poly)) return b;
      const d = distPointPolyline(x, z, [...b.poly, b.poly[0]]).d; if (d < bd) { bd = d; best = b; }
    }
    return best;
  };
  const push = (kind: PoiKind, x: number, z: number, seedKey: string, landmarkName?: { zh: string; en: string }) => {
    const rng = new Rng(hashString(seedKey));
    const b = nearestBuilding(x, z);
    const nm = landmarkName ?? (kind === 'mrt' || kind === 'busstop' || kind === 'youbike' || kind === 'police' ? { zh: '', en: '' } : shopName(kind, rng, zoneOf(x, z)));
    pois.push({ id: pois.length, kind, x: r2(x), z: r2(z), heading: 0, nameZh: nm.zh, nameEn: nm.en, building: b ? b.id : -1 });
  };
  for (const n of osm.nodes.values()) {
    const t = n.tags; if (!inB(n.x, n.z)) continue;
    let kind: PoiKind | undefined = (t.amenity && AMENITY_KIND[t.amenity]) || (t.shop && (SHOP_KIND[t.shop] ?? 'shop')) || undefined;
    if (t.tourism === 'hotel' || t.tourism === 'guest_house' || t.tourism === 'hostel') kind = 'hotel';
    if (t.railway === 'subway_entrance') kind = 'mrt';
    if (t.highway === 'bus_stop' || t.public_transport === 'platform' && t.bus === 'yes') kind = 'busstop';
    if (t.amenity === 'place_of_worship') kind = /christian/.test(t.religion ?? '') ? undefined : 'temple';
    if (!kind) continue;
    if (kind === 'mrt') {
      const nm = t.name ?? '';
      push('mrt', n.x, n.z, `poi:${n.id}`, /龍山寺/.test(nm) ? { zh: '龍山寺站', en: 'Longshan Temple' } : /西門/.test(nm) ? { zh: '西門站', en: 'Ximen' } : { zh: '捷運站', en: 'MRT' });
    } else push(kind, n.x, n.z, `poi:${n.id}`);
  }
  // building-level POIs (temples, markets) from ways
  for (const b of buildings) {
    if (b.style === 'temple') {
      const c = centroid(b.poly);
      if (!inB(c[0], c[1])) continue;
      if (b.landmark === 'longfu') push('temple', c[0], c[1], `temple:${b.id}`, { zh: '艋舺龍福寺', en: 'Longfu Temple' });
      else push('temple', c[0], c[1], `temple:${b.id}`);
    }
    if (b.landmark === 'octagon') { const c = centroid(b.poly); push('cinema', c[0], c[1], 'octagon', { zh: '八角紅樓', en: 'The Octagon Hall' }); }
  }
  // claw machine arcades: a few in Ximending + near night markets (activity entry points)
  const fronts = buildings.filter((b) => b.front.length && b.floors >= 2 && b.style !== 'temple');
  const pick = (pred: (x: number, z: number) => boolean, n: number, tag: string) => {
    const rng = new Rng(hashString(tag));
    const cands = fronts.filter((b) => { const c = centroid(b.poly); return pred(c[0], c[1]); });
    for (let i = 0; i < n && cands.length; i++) {
      const b = cands.splice(rng.int(0, cands.length - 1), 1)[0];
      const e = b.front[0]; const p = b.poly[e], q = b.poly[(e + 1) % b.poly.length];
      push('claw', (p[0] + q[0]) / 2, (p[1] + q[1]) / 2, `${tag}:${i}`);
    }
  };
  pick((x, z) => zoneOf(x, z) === 'ximen', 4, 'claw-ximen');
  pick((x, z) => zoneOf(x, z) === 'market', 2, 'claw-market');
  return pois;
}

// ------------------------------------------------------------------ props

export function buildProps(net: RoadNetwork, buildings: Building[], zones: Zone[], osm: OsmData, bounds: { minX: number; minZ: number; maxX: number; maxZ: number }): Prop[] {
  const props: Prop[] = [];
  const rng = new Rng(4242);
  const inB = (x: number, z: number, m = 60) => x > bounds.minX - m && x < bounds.maxX + m && z > bounds.minZ - m && z < bounds.maxZ + m;
  const nmZones = zones.filter((z) => z.kind === 'nightmarket');
  const pedZones = zones.filter((z) => z.kind === 'pedestrian');
  const templeZones = zones.filter((z) => z.kind === 'temple');
  const inZone = (x: number, z: number, zs: Zone[]) => zs.some((zz) => pointInPolygon(x, z, zz.poly));
  // halves of a dual carriageway (two one-way ways of the same street running opposite, < 30 m apart): their left edge
  // is the median, where nobody parks — a row of empty scooters there reads as a riderless queue (art M1 blocker)
  const dualHalf = new Set<number>();
  for (const s of net.segments) {
    if (!s.oneway || !s.name || s.pts.length < 2) continue;
    const m = samplePolyline(s.pts, s.len / 2);
    for (const o of net.segments) {
      if (o === s || !o.oneway || o.name !== s.name || o.pts.length < 2) continue;
      const q = samplePolyline(o.pts, o.len / 2);
      if (Math.hypot(q.x - m.x, q.z - m.z) < 45 && m.tx * q.tx + m.tz * q.tz < -0.8) { dualHalf.add(s.id); break; }
    }
  }
  for (const s of net.segments) {
    const na = net.nodes[s.a], nb = net.nodes[s.b];
    const trimmed = trimPolyline(s.pts, na.r > 0 ? na.r + 8 : 2, nb.r > 0 ? nb.r + 8 : 2);
    if (!trimmed) continue;
    const L = polylineLength(trimmed);
    // 車阻: narrow lanes (< 3 m) get a pair of posts at each mouth onto a wider street — scooters and people slip
    // through the 1 m gaps, cars cannot get in (M1-WLD-011). Posts are physical (s: 'alley').
    if (s.cls === 'alley' && s.width < 3 && !s.pedOnly && s.len > 12) {
      for (const end of [0, 1] as const) {
        const nid = end === 0 ? s.a : s.b;
        const wider = net.segments.some((o) => o !== s && (o.a === nid || o.b === nid) && o.cls !== 'alley' && o.cls !== 'service');
        if (!wider) continue;
        const nd = net.nodes[nid];
        const pts = end === 0 ? s.pts : [...s.pts].reverse();
        const dIn = Math.min(s.len - 2, (nd.r > 0 ? nd.r : 1.5) + 1.2);
        const p0 = samplePolyline(pts, dIn);
        const rx = -p0.tz, rz = p0.tx; // across the lane
        for (const off of [-0.6, 0.6]) props.push({ kind: 'bollard', x: r2(p0.x + rx * off), z: r2(p0.z + rz * off), rot: 0, s: 'alley' });
      }
    }
    if (s.pedOnly) {
      // street furniture down the middle + parked scooters at the ends
      for (let d = 6; d < L - 4; d += rng.range(10, 18)) { const p = samplePolyline(trimmed, d); props.push({ kind: rng.chance(0.5) ? 'bin' : 'bollard', x: r2(p.x), z: r2(p.z), rot: 0 }); }
      continue;
    }
    for (const side of [-1, 1]) {
      // parked scooter rows along the kerb: not on trunks, not on the median edge of a dual carriageway (side -1 = left
      // of the travel direction), and not within ~18 m of a junction (stop line + scooter box: no parking there)
      if (s.cls !== 'trunk' && !(side === -1 && dualHalf.has(s.id))) {
        const curbOff = side * (s.width / 2 - 0.9);
        const line = offsetPolyline(trimmed, curbOff);
        let d = rng.range(10, 15);
        while (d < L - 10) {
          const run = rng.int(5, 22);
          for (let i = 0; i < run && d < L - 10; i++, d += rng.range(0.68, 0.82)) {
            const p = samplePolyline(line, d);
            if (!inB(p.x, p.z) || inZone(p.x, p.z, nmZones) || inZone(p.x, p.z, templeZones)) continue;
            const h = Math.atan2(p.tx, p.tz) + side * (Math.PI / 2) + rng.range(-0.25, 0.25);
            props.push({ kind: 'scooter_parked', x: r2(p.x), z: r2(p.z), rot: r2(h), v: rng.int(0, 15) });
          }
          d += rng.range(4, 14);
        }
      }
      // lamps at the curb, trees further in and never under a lamp head
      const lampLine = offsetPolyline(trimmed, side * (s.width / 2 + 0.35));
      const treeLine = offsetPolyline(trimmed, side * (s.width / 2 + Math.max(1.2, s.sidewalk * 0.62)));
      const swLine = offsetPolyline(trimmed, side * (s.width / 2 + Math.max(0.5, s.sidewalk * 0.35)));
      const lampDs: number[] = [];
      for (let d = rng.range(5, 15); d < L; d += s.cls === 'primary' || s.cls === 'trunk' || s.cls === 'secondary' ? 28 : 34) {
        const p = samplePolyline(lampLine, d); if (!inB(p.x, p.z)) continue;
        lampDs.push(d);
        props.push({ kind: 'lamp', x: r2(p.x), z: r2(p.z), rot: r2(Math.atan2(p.tx, p.tz) - side * Math.PI / 2) });
      }
      if (s.sidewalk >= 2.5) for (let d = rng.range(4, 9); d < L; d += rng.range(9, 14)) {
        if (lampDs.some((ld) => Math.abs(ld - d) < 7.5)) continue;
        const p = samplePolyline(treeLine, d); if (inB(p.x, p.z)) props.push({ kind: 'tree', x: r2(p.x), z: r2(p.z), rot: rng.range(0, 6.28), v: rng.int(0, 3) });
      }
      if (s.sidewalk >= 1.5) for (let d = rng.range(20, 60); d < L; d += rng.range(60, 120)) {
        const p = samplePolyline(swLine, d); if (inB(p.x, p.z)) props.push({ kind: rng.chance(0.5) ? 'utility_box' : 'hydrant', x: r2(p.x), z: r2(p.z), rot: r2(Math.atan2(p.tx, p.tz)) });
      }
    }
  }
  // 騎樓 life: scooters parked along the arcade's street edge, shop spill-out (stools, A-frames, shoe racks)
  for (const b of buildings) {
    if (!b.arcade.length) continue;
    const c0 = centroid(b.poly); if (!inB(c0[0], c0[1])) continue;
    const r = new Rng(b.seed ^ 0x3c3c);
    for (const e of b.arcade) {
      const p = b.poly[e], q = b.poly[(e + 1) % b.poly.length];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const tx = (q[0] - p[0]) / len, tz = (q[1] - p[1]) / len, nx = tz, nz = -tx; // outward
      const along = Math.atan2(tx, tz);
      // scooters: nose toward the shops, rear at the arcade edge (in 2/3 of arcades)
      if (r.chance(0.68)) {
        let d = r.range(0.4, 1.2);
        while (d < len - 0.5) {
          const run = r.int(3, 9);
          for (let i = 0; i < run && d < len - 0.4; i++, d += r.range(0.68, 0.8)) {
            const x = p[0] + tx * d - nx * 1.05, z = p[1] + tz * d - nz * 1.05;
            props.push({ kind: 'scooter_parked', x: r2(x), z: r2(z), y: 0.2, rot: r2(Math.atan2(-nx, -nz) + r.range(-0.15, 0.15)), v: r.int(0, 15) });
          }
          d += r.range(1.5, 4);
        }
      }
      // shop spill-out near the shopfront
      const inner = ARCADE_DEPTH - 0.4;
      for (let d = r.range(0.8, 2.5); d < len - 0.6; d += r.range(3.0, 6.0)) {
        const kind = r.weighted(['stool', 'aframe', 'shoe_rack', 'plant_pots'], [3, 2, 1.5, 1.5]) as Prop['kind'];
        const x = p[0] + tx * d - nx * inner, z = p[1] + tz * d - nz * inner;
        props.push({ kind, x: r2(x), z: r2(z), y: 0.2, rot: r2(along + r.range(-0.3, 0.3)), v: r.int(0, 5) });
      }
    }
  }
  // signal poles, cctv and bilingual street-name signs at junctions
  for (const n of net.nodes) {
    if (!n.junction || !inB(n.x, n.z, 0)) continue;
    const inc = net.segments.filter((s) => (s.a === n.id || s.b === n.id) && !s.pedOnly);
    for (const s of inc) {
      const pts = s.a === n.id ? s.pts : s.pts.slice().reverse();
      const p = samplePolyline(pts, Math.min(n.r + 1.5, polylineLength(pts) * 0.5));
      const rx = -p.tz, rz = p.tx; // right of outward direction
      const off = s.width / 2 + Math.max(0.6, s.sidewalk * 0.5);
      const hOut = Math.atan2(p.tx, p.tz);
      if (n.signal >= 0) props.push({ kind: 'signal_pole', x: r2(p.x - rx * off), z: r2(p.z - rz * off), rot: r2(hOut + Math.PI), v: n.signal });
      if (s.name && s.cls !== 'alley' && s.cls !== 'service') props.push({ kind: 'street_sign', x: r2(p.x + rx * off), z: r2(p.z + rz * off), rot: r2(hOut), s: `${s.name}|${s.nameEn}` });
    }
    if (n.signal >= 0 && net.signals[n.signal].node === n.id) props.push({ kind: 'cctv', x: r2(n.x + 4), z: r2(n.z + 4), y: 6, rot: 0, v: n.signal });
  }
  // OSM point features
  for (const nd of osm.nodes.values()) {
    const t = nd.tags; if (!inB(nd.x, nd.z, 0)) continue;
    if (t.natural === 'tree') props.push({ kind: 'tree', x: r2(nd.x), z: r2(nd.z), rot: rng.range(0, 6.28), v: rng.int(0, 3) });
    else if (t.highway === 'bus_stop') props.push({ kind: 'bus_stop', x: r2(nd.x), z: r2(nd.z), rot: 0, s: t.name ?? '' });
    else if (t.amenity === 'bicycle_rental') props.push({ kind: 'youbike_dock', x: r2(nd.x), z: r2(nd.z), rot: 0 });
    else if (t.railway === 'subway_entrance') props.push({ kind: 'mrt_entrance', x: r2(nd.x), z: r2(nd.z), rot: 0, s: /龍山寺/.test(t.name ?? '') ? 'BL' : 'BLG' });
  }
  // night market stalls: two rows along market street centrelines (kept off the big temples' frontage)
  // the big temples and every hall / gate pavilion of a landmark temple's compound
  const landmarkT = buildings.filter((b) => b.style === 'temple' && !!b.landmark).map((b) => centroid(b.poly));
  const bigTemples = buildings.filter((b) => b.style === 'temple' && (Math.abs(signedArea(b.poly)) > 300 || landmarkT.some((c) => { const cc = centroid(b.poly); return Math.hypot(cc[0] - c[0], cc[1] - c[1]) < 80; })));
  for (const z of nmZones) {
    const segs = net.segments.filter((s) => { const m = samplePolyline(s.pts, s.len / 2); return pointInPolygon(m.x, m.z, z.poly); });
    for (const s of segs) for (const side of [-1, 1]) {
      const line = offsetPolyline(s.pts, side * Math.max(1.6, s.width / 2 - 1.6));
      const L = polylineLength(line);
      for (let d = 3; d < L - 3; d += rng.range(2.6, 3.4)) {
        const p = samplePolyline(line, d);
        // the temple forecourt (廟埕) and the street in front of the gate stay open: no stalls within 25 m of the grounds
        if (templeZones.some((tz) => pointInPolygon(p.x, p.z, tz.poly) || distPointPolyline(p.x, p.z, [...tz.poly, tz.poly[0]]).d < 25)) continue;
        if (bigTemples.some((tb) => distPointPolyline(p.x, p.z, [...tb.poly, tb.poly[0]]).d < 36)) continue;
        props.push({ kind: 'stall', x: r2(p.x), z: r2(p.z), rot: r2(Math.atan2(p.tx, p.tz) - side * Math.PI / 2), v: rng.int(0, 11) });
      }
    }
  }
  // temples: incense burner in the forecourt + lantern strings
  for (const b of buildings) {
    if (b.style !== 'temple') continue;
    const c = centroid(b.poly); if (!inB(c[0], c[1], 0)) continue;
    const e = b.front[0] ?? 0; const p = b.poly[e], q = b.poly[(e + 1) % b.poly.length];
    const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2; const el = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const nx = (q[1] - p[1]) / el, nz = -(q[0] - p[0]) / el;
    const facing = Math.atan2(nx, nz);
    props.push({ kind: 'incense_burner', x: r2(mx + nx * 6), z: r2(mz + nz * 6), rot: r2(facing) });
    props.push({ kind: 'lantern_string', x: r2(mx + nx * 0.6), z: r2(mz + nz * 0.6), y: Math.min(b.h - 1, 5), rot: r2(facing), v: Math.round(el) });
  }
  // water tanks on roofs
  for (const b of buildings) {
    if (!(b.style === 'apartment70' || b.style === 'apartment90' || b.style === 'tower' || b.style === 'shophouse')) continue;
    const r = new Rng(b.seed ^ 0x5151);
    const c = centroid(b.poly);
    const n = b.style === 'tower' ? r.int(2, 4) : r.int(1, 2);
    for (let i = 0; i < n; i++) {
      const v = b.poly[r.int(0, b.poly.length - 1)];
      const t = r.range(0.25, 0.6);
      props.push({ kind: 'water_tank', x: r2(c[0] + (v[0] - c[0]) * t), z: r2(c[1] + (v[1] - c[1]) * t), y: r2(b.h + (b.roof === 'addon' ? 2.6 : 0.2)), rot: r.range(0, 3.14), v: r.int(0, 2) });
    }
  }
  void pedZones;
  // street lamps light the road, not the inside of a crown: drop trees whose canopy would swallow a lamp head
  // (OSM trees and median rows ignore the kerb-line spacing above; art M1 REN-005)
  const heads = props.filter((p) => p.kind === 'lamp').map((p) => [p.x + Math.sin(p.rot) * 1.5, p.z + Math.cos(p.rot) * 1.5] as const);
  const hg = new Map<string, (readonly [number, number])[]>();
  for (const hd of heads) { const k = `${Math.floor(hd[0] / 10)},${Math.floor(hd[1] / 10)}`; const l = hg.get(k); if (l) l.push(hd); else hg.set(k, [hd]); }
  const nearHead = (x: number, z: number, r: number) => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const hd of hg.get(`${Math.floor(x / 10) + i},${Math.floor(z / 10) + j}`) ?? []) if (Math.hypot(hd[0] - x, hd[1] - z) < r) return true;
    return false;
  };
  return props.filter((p) => p.kind !== 'tree' || !nearHead(p.x, p.z, 3.6));
}

// ------------------------------------------------------------------ signs

export function buildSigns(buildings: Building[], pois: Poi[], zones: Zone[], segIndex: SegIndex, pedStreets?: RoadSegment[]): SignSpec[] {
  const signs: SignSpec[] = [];
  // spatial de-duplication: the same shop name must not repeat within ~200 m (verticals: 70 m)
  const used = new Map<string, P2[]>();
  const usedNear = (name: string, x: number, z: number, r: number) => (used.get(name) ?? []).some((p) => Math.hypot(p[0] - x, p[1] - z) < r);
  const markUsed = (name: string, x: number, z: number) => { const l = used.get(name); if (l) l.push([x, z]); else used.set(name, [[x, z]]); };
  const uniqueName = (kind: PoiKind | 'any', rng: Rng, zone: 'ximen' | 'wanhua' | 'market', x: number, z: number, r: number) => {
    let best = shopName(kind, rng, zone);
    for (let i = 0; i < 60 && usedNear(best.zh, x, z, r); i++) best = shopName(kind, rng, zone);
    return best;
  };
  const ximen = zones.filter((z) => z.kind === 'pedestrian');
  const market = zones.filter((z) => z.kind === 'nightmarket' || z.kind === 'market');
  const poiByBuilding = new Map<number, Poi[]>();
  const poiUsed = new Set<number>();
  for (const p of pois) if (p.building >= 0) (poiByBuilding.get(p.building) ?? poiByBuilding.set(p.building, []).get(p.building)!).push(p);
  for (const b of buildings) {
    if (!b.front.length || b.style === 'temple' || b.style === 'school' || b.style === 'octagon') continue;
    const rng = new Rng(b.seed ^ 0xabcdef);
    const c = centroid(b.poly);
    const zone: 'ximen' | 'wanhua' | 'market' = ximen.some((z) => distToPoly(c[0], c[1], z.poly) < 70) ? 'ximen' : market.some((z) => distToPoly(c[0], c[1], z.poly) < 25) ? 'market' : 'wanhua';
    const bp = poiByBuilding.get(b.id) ?? [];
    const neonBias = zone === 'ximen' ? 0.26 : 0.1;
    for (const e of b.front) {
      const p = b.poly[e], q = b.poly[(e + 1) % b.poly.length];
      const el = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const tx = (q[0] - p[0]) / el, tz = (q[1] - p[1]) / el;
      const nx = tz, nz = -tx; // outward
      const facing = Math.atan2(nx, nz);
      const arcade = b.arcade.includes(e);
      // horizontal shop sign (one per frontage), above arcade / shopfront. A building's POI name goes on ONE frontage
      // (the one nearest the POI); every other frontage is a different shop (no 12× 「…大飯店」 on one block).
      const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
      let poi: Poi | null = null;
      for (const cand of bp) if (!poiUsed.has(cand.id) && Math.hypot(cand.x - mx, cand.z - mz) < Math.max(12, el)) { poi = cand; break; }
      if (poi) poiUsed.add(poi.id);
      const nm = poi && poi.nameZh ? { zh: poi.nameZh, en: poi.nameEn } : uniqueName('any', rng, zone, mx, mz, 140);
      markUsed(nm.zh, mx, mz);
      if (b.biz === undefined) b.biz = bizOf(nm.zh) + (zone === 'ximen' ? 16 : 0);
      const conv = poi?.kind === 'convenience' ? CONVENIENCE_BRANDS.find((x) => x.zh === poi.nameZh) : undefined;
      if (b.floors >= 2 && el >= 3) {
        const hw = Math.min(el - 0.6, rng.range(3.2, 7.5));
        const y = GROUND_H - 0.55;
        const out = arcade ? 0.05 : 0.18;
        const old = b.style === 'redbrick' && !conv;   // 木匾 / 白底黑字 old shop boards, not lightboxes
        signs.push({ kind: conv ? 'storefront' : 'horizontal', x: r2((p[0] + q[0]) / 2 + nx * out), y: r2(y), z: r2((p[1] + q[1]) / 2 + nz * out), rot: r2(facing), w: r2(old ? Math.min(hw, 3.4) : hw), h: 0.95, d: 0.25, text: nm.zh, sub: conv ? conv.en : !old && rng.chance(0.35) ? phoneNumber(rng) : undefined, palette: conv ? conv.palette : old ? (rng.chance(0.5) ? 9 : 10) : rng.int(0, 11), lit: old ? 0.12 : zone === 'ximen' ? 1 : rng.range(0.5, 1), building: b.id });
      }
      // vertical signs protruding over the street
      let pairedV = false;
      if (b.floors >= 3 && b.style !== 'redbrick') {   // the 剝皮寮 old street keeps to plaques: no neon, no upstairs 網咖 / KTV
        // 西門町 facades are dense with protruding signs; elsewhere sparser
        const n = Math.max(1, Math.floor(el / (zone === 'ximen' ? rng.range(2.4, 3.6) : rng.range(3.5, 6))));
        for (let i = 0; i < n; i++) {
          if (rng.chance(zone === 'ximen' ? 0.08 : 0.18)) continue;
          const t = (i + 0.5 + rng.range(-0.15, 0.15)) / n;
          const top = Math.min(b.h - 0.8, GROUND_H + 1.2 + rng.range(4, Math.min(16, Math.max(5, b.h - GROUND_H - 2))));
          const bottom = GROUND_H + 0.6 + rng.range(0, 1.5);
          const h = Math.max(2.2, top - bottom);
          // at most one vertical per frontage repeats the shop below; the rest advertise upstairs businesses
          const sx = p[0] + tx * el * t, sz = p[1] + tz * el * t;
          let vn = nm;
          if (pairedV || rng.chance(0.45)) { vn = upperName(rng); for (let k = 0; k < 40 && usedNear(vn.zh, sx, sz, 120); k++) vn = upperName(rng); }
          else pairedV = true;
          markUsed(vn.zh, sx, sz);
          const text = vn.zh.length > 7 ? vn.zh.slice(0, 7) : vn.zh;
          const neon = rng.chance(neonBias);
          const w = rng.range(0.85, 1.25);
          const off = 0.55 + w / 2;
          signs.push({ kind: neon ? 'neon' : 'vertical', x: r2(p[0] + tx * el * t + nx * off), y: r2(bottom + h / 2), z: r2(p[1] + tz * el * t + nz * off), rot: r2(facing + Math.PI / 2), w: r2(w), h: r2(h), d: 0.3, text, palette: neon ? rng.int(14, 15) : rng.int(0, 11), lit: neon ? 1 : rng.range(0.4, 1), building: b.id });
        }
      }
    }
  }
  // big billboards / LED screens above the Ximending pedestrian streets (原創廣告: 演唱會, 手搖飲, 芭樂機, 電影…)
  const pedZones = zones.filter((z) => z.kind === 'pedestrian');
  const pedSegs = pedStreets ?? [];
  const boards: P2[] = [];
  let design = 0;
  const cands: { b: Building; e: number; score: number; vista: boolean }[] = [];
  // street ends: a facade across the junction that looks straight back down a pedestrian street is seen from the
  // whole street (Ximending's big LED walls sit on those "terminal vista" walls, not edge-on along the street)
  const ends: { x: number; z: number; dx: number; dz: number }[] = [];
  for (const sg of pedSegs) {
    if (sg.pts.length < 2 || sg.len < 25) continue;
    for (const [a, b2] of [[sg.pts[0], sg.pts[1]], [sg.pts[sg.pts.length - 1], sg.pts[sg.pts.length - 2]]]) {
      const L = Math.hypot(a[0] - b2[0], a[1] - b2[1]) || 1;
      ends.push({ x: a[0], z: a[1], dx: (a[0] - b2[0]) / L, dz: (a[1] - b2[1]) / L });
    }
  }
  for (const b of buildings) {
    if (b.floors < 4 || !b.front.length || b.style === 'temple') continue;
    const c = centroid(b.poly);
    if (!pedZones.some((z) => distToPoly(c[0], c[1], z.poly) < 60)) continue;
    for (const e of b.front) {
      const p = b.poly[e], q = b.poly[(e + 1) % b.poly.length];
      const el = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (el < 6.5) continue;
      const tx = (q[0] - p[0]) / el, tz = (q[1] - p[1]) / el, nx = tz, nz = -tx;
      const mx0 = (p[0] + q[0]) / 2, mz0 = (p[1] + q[1]) / 2;
      const fx = mx0 + nx * 3, fz = mz0 + nz * 3;
      const vista = ends.some((en) => {
        const vx = mx0 - en.x, vz = mz0 - en.z, along = vx * en.dx + vz * en.dz, lat = Math.abs(vx * en.dz - vz * en.dx);
        return along > 4 && along < 34 && lat < 7 && nx * en.dx + nz * en.dz < -0.75;
      });
      // must face a pedestrian street: 3 m in front of the facade is on a 徒步區 street (or inside a pedestrian zone)
      const onPedStreet = pedSegs.some((sg) => distPointPolyline(fx, fz, sg.pts).d < sg.width / 2 + 2.5);
      if (!vista && !onPedStreet && !pedZones.some((z) => pointInPolygon(fx, fz, z.poly))) continue;
      cands.push({ b, e, vista, score: el + b.floors * 0.5 + (vista ? 40 : 0) + (new Rng(b.seed ^ 0x1b1b).next()) * 6 });
    }
  }
  cands.sort((x, y) => y.score - x.score);
  const usedB = new Set<number>();
  for (const { b, e, vista } of cands) {
    if (usedB.has(b.id)) continue;
    const p = b.poly[e], q = b.poly[(e + 1) % b.poly.length];
    const el = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const tx = (q[0] - p[0]) / el, tz = (q[1] - p[1]) / el, nx = tz, nz = -tx;
    const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
    if (boards.some((o) => Math.hypot(o[0] - mx, o[1] - mz) < 28)) continue;
    const rng = new Rng(b.seed ^ 0x77aa);
    // street-end walls get the big screens, hung higher so they read over the crowd from the far end of the street
    const w = Math.min(el - 1.2, vista ? rng.range(9, 13) : rng.range(6.5, 10)), h = Math.min(w * 0.62, vista ? rng.range(5.5, 7.5) : rng.range(4.2, 6.2));
    const y = Math.min(b.h - h / 2 - 0.8, GROUND_H + (vista ? 5.5 : 3.2) + h / 2 + rng.range(0, 2.5));
    if (y - h / 2 < GROUND_H + 2) continue;
    usedB.add(b.id); boards.push([mx, mz]);
    const led = vista ? boards.length % 2 === 1 : boards.length % 3 === 1;
    signs.push({ kind: 'billboard', x: r2(mx + nx * 0.32), y: r2(y), z: r2(mz + nz * 0.32), rot: r2(Math.atan2(nx, nz)), w: r2(w), h: r2(h), d: 0.35, text: '', sub: led ? 'led' : undefined, palette: design++ % 8, lit: 1, building: b.id });
    if (boards.length >= 20) break;
  }
  // dedupe overlapping signs (duplicate frontages produce z-fighting)
  const out: SignSpec[] = [];
  const seen = new Map<string, SignSpec[]>();
  // billboards win: other signs that would poke through a billboard are dropped
  const bbs = signs.filter((sg) => sg.kind === 'billboard');
  const hitsBoard = (sg: SignSpec) => bbs.some((bb) => {
    const fx = Math.sin(bb.rot), fz = Math.cos(bb.rot), dx = sg.x - bb.x, dz = sg.z - bb.z;
    const along = Math.abs(dx * fz - dz * fx), out = dx * fx + dz * fz;
    return out > -0.5 && out < 2.6 && along < bb.w / 2 + sg.w / 2 + 0.3 && Math.abs(sg.y - bb.y) < bb.h / 2 + sg.h / 2 + 0.2;
  });
  for (const sg of [...bbs, ...signs.filter((x) => x.kind !== 'billboard')]) {
    if (sg.kind !== 'billboard' && hitsBoard(sg)) continue;
    const gx = Math.floor(sg.x / 4), gz = Math.floor(sg.z / 4);
    let clash = false;
    for (let dx = -1; dx <= 1 && !clash; dx++) for (let dz = -1; dz <= 1 && !clash; dz++) {
      for (const o of seen.get(`${gx + dx},${gz + dz}`) ?? []) {
        if ((o.kind === 'billboard') !== (sg.kind === 'billboard')) continue;
        const close = Math.hypot(o.x - sg.x, o.z - sg.z) < Math.max(0.9, (Math.max(o.w, sg.w)) * 0.6);
        const overlapY = Math.abs(o.y - sg.y) < (o.h + sg.h) * 0.5 + 0.1;
        if (close && overlapY) { clash = true; break; }
      }
    }
    if (clash) continue;
    const k = `${gx},${gz}`;
    seen.set(k, [...(seen.get(k) ?? []), sg]); out.push(sg);
  }
  void segIndex; void SIGN_PALETTES;
  return out;
}

// ------------------------------------------------------------------ ground

export class GroundBuilder {
  pos: number[] = []; mat: number[] = []; uv: number[] = [];
  tri(a: [number, number, number], b: [number, number, number], c: [number, number, number], m: number, uvs?: [number, number][]): void {
    // ensure upward-facing (CCW seen from +y): cross((b-a),(c-a)).y > 0 ; y-up normal sign for x/z: (bz-az)*(cx-ax) - (bx-ax)*(cz-az)
    const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    const pts = ny >= 0 ? [a, b, c] : [a, c, b];
    const u = uvs ? (ny >= 0 ? uvs : [uvs[0], uvs[2], uvs[1]]) : pts.map((p) => [p[0], p[2]] as [number, number]);
    for (let i = 0; i < 3; i++) { this.pos.push(r2(pts[i][0]), Math.round(pts[i][1] * 1000) / 1000, r2(pts[i][2])); this.mat.push(m); this.uv.push(r2(u[i][0]), r2(u[i][1])); }
  }
  quad(a: [number, number, number], b: [number, number, number], c: [number, number, number], d: [number, number, number], m: number, uvs?: [number, number][]): void {
    this.tri(a, b, c, m, uvs ? [uvs[0], uvs[1], uvs[2]] : undefined);
    this.tri(a, c, d, m, uvs ? [uvs[0], uvs[2], uvs[3]] : undefined);
  }
  vquad(a: [number, number, number], b: [number, number, number], c: [number, number, number], d: [number, number, number], m: number): void {
    // vertical quads (curb faces): no up-facing fix
    for (const p of [a, b, c, a, c, d]) { this.pos.push(r2(p[0]), Math.round(p[1] * 1000) / 1000, r2(p[2])); this.mat.push(m); this.uv.push(r2(p[0] + p[2]), r2(p[1])); }
  }
}

export interface GroundOut {
  builders: Map<string, GroundBuilder>;
  decals: Map<string, { text: string; x: number; z: number; rot: number; w: number; h: number; color: number }[]>;
  curbs: Map<string, { x: number; z: number; rot: number; len: number; w: number; h: number }[]>;
}

export function buildGround(net: RoadNetwork, chunkOf: (x: number, z: number) => string): GroundOut {
  const builders = new Map<string, GroundBuilder>();
  const decals: GroundOut['decals'] = new Map();
  const curbs: GroundOut['curbs'] = new Map();
  const gb = (x: number, z: number) => { const k = chunkOf(x, z); let b = builders.get(k); if (!b) { b = new GroundBuilder(); builders.set(k, b); } return b; };
  const strip = (line: P2[], w0: number, w1: number, y: number, m: number, uvScale = 1) => {
    const L0 = offsetPolyline(line, w0), L1 = offsetPolyline(line, w1);
    let acc = 0;
    for (let i = 0; i < line.length - 1; i++) {
      const seg = Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1]);
      const cx = (line[i][0] + line[i + 1][0]) / 2, cz = (line[i][1] + line[i + 1][1]) / 2;
      gb(cx, cz).quad([L0[i][0], y, L0[i][1]], [L1[i][0], y, L1[i][1]], [L1[i + 1][0], y, L1[i + 1][1]], [L0[i + 1][0], y, L0[i + 1][1]], m,
        uvScale === 1 ? undefined : [[0, acc * uvScale], [1, acc * uvScale], [1, (acc + seg) * uvScale], [0, (acc + seg) * uvScale]]);
      acc += seg;
    }
  };
  const dashes = (line: P2[], off: number, w: number, dash: number, gap: number, y: number, m: number) => {
    const L = offsetPolyline(line, off); const len = polylineLength(L);
    for (let d = gap / 2; d + dash < len; d += dash + gap) {
      const a = samplePolyline(L, d), b = samplePolyline(L, d + dash);
      const nx = -a.tz * w / 2, nz = a.tx * w / 2;
      gb((a.x + b.x) / 2, (a.z + b.z) / 2).quad([a.x - nx, y, a.z - nz], [a.x + nx, y, a.z + nz], [b.x + nx, y, b.z + nz], [b.x - nx, y, b.z - nz], m);
    }
  };
  const box = (x: number, z: number, h: number, w: number, d: number, y: number, m: number, lw = 0.15) => {
    // outline rectangle centred at x,z; d along heading, w across
    const fx = Math.sin(h), fz = Math.cos(h), rx = -fz, rz = fx;
    const corner = (a: number, b: number): [number, number, number] => [x + fx * a + rx * b, y, z + fz * a + rz * b];
    const bar = (a0: number, b0: number, a1: number, b1: number) => {
      // thin rectangle between two points
      const p0 = corner(a0, b0), p1 = corner(a1, b1);
      const dx = p1[0] - p0[0], dz = p1[2] - p0[2], l = Math.hypot(dx, dz) || 1;
      const ox = (-dz / l) * lw / 2, oz = (dx / l) * lw / 2;
      gb(x, z).quad([p0[0] - ox, y, p0[2] - oz], [p0[0] + ox, y, p0[2] + oz], [p1[0] + ox, y, p1[2] + oz], [p1[0] - ox, y, p1[2] - oz], m);
    };
    bar(-d / 2, -w / 2, -d / 2, w / 2); bar(d / 2, -w / 2, d / 2, w / 2); bar(-d / 2, -w / 2, d / 2, -w / 2); bar(-d / 2, w / 2, d / 2, w / 2);
  };
  const decal = (text: string, x: number, z: number, rot: number, w: number, h: number, color = 0xffffff) => { const k = chunkOf(x, z); (decals.get(k) ?? decals.set(k, []).get(k)!).push({ text, x: r2(x), z: r2(z), rot: r2(rot), w, h, color }); };

  for (const s of net.segments) {
    const na = net.nodes[s.a], nb = net.nodes[s.b];
    const hw = s.width / 2;
    // carriageway
    strip(s.pts, -hw, hw, 0, s.pedOnly ? GroundMat.brickPaving : s.cls === 'alley' || s.cls === 'service' ? GroundMat.alley : GroundMat.asphalt);
    if (s.pedOnly) continue;
    const tr = trimPolyline(s.pts, na.junction ? na.r + 0.2 : 0, nb.junction ? nb.r + 0.2 : 0);
    if (!tr) continue;
    // sidewalks + curbs
    if (s.sidewalk > 0) for (const side of [-1, 1]) {
      const a = side * hw, b = side * (hw + s.sidewalk);
      strip(tr, Math.min(a, b), Math.max(a, b), 0.15, GroundMat.sidewalk);
      const edge = offsetPolyline(tr, a);
      for (let i = 0; i < edge.length - 1; i++) {
        const p = edge[i], q = edge[i + 1];
        gb((p[0] + q[0]) / 2, (p[1] + q[1]) / 2).vquad([p[0], 0, p[1]], [q[0], 0, q[1]], [q[0], 0.15, q[1]], [p[0], 0.15, p[1]], GroundMat.curb);
        const cl = offsetPolyline([p, q], side * (hw + s.sidewalk / 2));
        const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
        const cx = (cl[0][0] + cl[1][0]) / 2, cz = (cl[0][1] + cl[1][1]) / 2;
        (curbs.get(chunkOf(cx, cz)) ?? curbs.set(chunkOf(cx, cz), []).get(chunkOf(cx, cz))!).push({ x: r2(cx), z: r2(cz), rot: r2(Math.atan2(q[0] - p[0], q[1] - p[1])), len: r2(len), w: r2(s.sidewalk), h: 0.15 });
      }
    }
    // markings (skip alleys / service)
    if (s.cls === 'alley' || s.cls === 'service') continue;
    const y = 0.02;
    const lanesTot = s.lanesF + s.lanesB;
    const lw = s.width / Math.max(1, lanesTot);
    if (!s.oneway) {
      if (s.lanesF >= 2 || s.cls === 'primary' || s.cls === 'trunk') { strip(tr, -0.25, -0.1, y, GroundMat.markYellow); strip(tr, 0.1, 0.25, y, GroundMat.markYellow); }
      else if (s.cls === 'tertiary' || s.cls === 'secondary') dashes(tr, 0, 0.15, 4, 6, y, GroundMat.markYellow);
    }
    // lane dividers
    const sideLanes = (n: number, dirSign: number) => {
      for (let i = 1; i < n; i++) {
        const off = s.oneway ? -(n * lw) / 2 + i * lw : dirSign * (i * lw + (s.cls === 'primary' ? 0.3 : 0));
        if (i === n - 1 && n >= 2) strip(tr, off - 0.07, off + 0.07, y, GroundMat.markWhite); // solid line before scooter lane
        else dashes(tr, off, 0.14, 4, 6, y, GroundMat.markWhiteDash);
      }
    };
    sideLanes(s.lanesF, 1);
    if (!s.oneway) sideLanes(s.lanesB, -1);
    // edge lines: red near junctions, yellow elsewhere on bigger roads
    if (s.cls !== 'residential') { strip(tr, -hw + 0.15, -hw + 0.3, y, GroundMat.markWhite); strip(tr, hw - 0.3, hw - 0.15, y, GroundMat.markWhite); }
    else { strip(tr, -hw + 0.1, -hw + 0.22, y, GroundMat.markYellow); strip(tr, hw - 0.22, hw - 0.1, y, GroundMat.markYellow); }
    // crosswalks, stop lines, scooter boxes at junction approaches
    for (const [nid, atEnd] of [[s.a, false], [s.b, true]] as [number, boolean][]) {
      const n = net.nodes[nid];
      if (!n.junction) continue;
      const pts = atEnd ? s.pts.slice().reverse() : s.pts; // outward from node
      const majorish = n.signal >= 0 || (s.cls !== 'residential');
      const p0 = samplePolyline(pts, n.r + 0.5), p1 = samplePolyline(pts, n.r + 4.5);
      if (majorish) {
        // zebra bars: long in travel direction, spaced across
        const rx = -p0.tz, rz = p0.tx;
        for (let o = -hw + 0.6; o <= hw - 0.4; o += 1.0) {
          const a: [number, number, number] = [p0.x + rx * o, y, p0.z + rz * o], b: [number, number, number] = [p0.x + rx * (o + 0.5), y, p0.z + rz * (o + 0.5)];
          const c: [number, number, number] = [p1.x + rx * (o + 0.5), y, p1.z + rz * (o + 0.5)], d: [number, number, number] = [p1.x + rx * o, y, p1.z + rz * o];
          gb(p0.x, p0.z).quad(a, b, c, d, GroundMat.zebra);
        }
      }
      // inbound side stop line (right side of inbound = left side when looking outward)
      const inbound = atEnd ? s.lanesF : s.lanesB;
      if (inbound > 0 && (n.signal >= 0 || majorish)) {
        const sbox = s.scooterBox && n.signal >= 0;
        const stopD = n.r + 4.8 + (sbox ? 4 : 0);
        const ps = samplePolyline(pts, stopD);
        const rx = -ps.tz, rz = ps.tx;
        const o0 = s.oneway ? -hw + 0.2 : -(hw - 0.2), o1 = s.oneway ? hw - 0.2 : -0.3;
        gb(ps.x, ps.z).quad([ps.x + rx * o0, y, ps.z + rz * o0], [ps.x + rx * o1, y, ps.z + rz * o1], [ps.x + rx * o1 + ps.tx * 0.4, y, ps.z + rz * o1 + ps.tz * 0.4], [ps.x + rx * o0 + ps.tx * 0.4, y, ps.z + rz * o0 + ps.tz * 0.4], GroundMat.markWhite);
        if (sbox) {
          const pb = samplePolyline(pts, n.r + 4.8 + 2);
          const cx = pb.x + (-pb.tz) * (o0 + o1) / 2, cz = pb.z + pb.tx * (o0 + o1) / 2;
          const inH = Math.atan2(-pb.tx, -pb.tz); // travel heading into node
          box(cx, cz, inH, Math.abs(o1 - o0) - 0.2, 3.6, y + 0.002, GroundMat.boxScooter);
          decal('機車停等區', cx, cz, inH, Math.min(Math.abs(o1 - o0) - 1, 4.5), 1.4);
        }
      }
      if (!majorish && inbound > 0 && s.cls === 'residential' && s.len > 30) {
        const pm = samplePolyline(pts, n.r + 9);
        const rx = -pm.tz, rz = pm.tx; const o = s.oneway ? 0 : -hw / 2;
        decal('慢', pm.x + rx * o, pm.z + rz * o, Math.atan2(-pm.tx, -pm.tz), 1.4, 2.4);
      }
    }
  }
  // junction fills
  for (const n of net.nodes) {
    if (!n.junction) continue;
    const inc = net.segments.filter((s) => (s.a === n.id || s.b === n.id));
    const corners: P2[] = [[n.x, n.z]];
    let ped = true;
    for (const s of inc) {
      if (!s.pedOnly) ped = false;
      const pts = s.a === n.id ? s.pts : s.pts.slice().reverse();
      const p = samplePolyline(pts, Math.min(n.r + 0.3, polylineLength(pts)));
      const rx = -p.tz, rz = p.tx;
      corners.push([p.x + rx * s.width / 2, p.z + rz * s.width / 2], [p.x - rx * s.width / 2, p.z - rz * s.width / 2]);
    }
    const hull = convexHull(corners);
    if (hull.length < 3) continue;
    const b = gb(n.x, n.z);
    for (let i = 1; i < hull.length - 1; i++) b.tri([hull[0][0], 0.004, hull[0][1]], [hull[i][0], 0.004, hull[i][1]], [hull[i + 1][0], 0.004, hull[i + 1][1]], ped ? GroundMat.brickPaving : GroundMat.asphalt);
  }
  // two-stage boxes
  for (const w of net.waitBoxes) {
    if (w.kind !== 'twoStage') continue;
    box(w.x, w.z, w.heading, w.w, w.d, 0.022, GroundMat.boxTwoStage);
    decal('待轉', w.x, w.z, w.heading, 1.6, 1.0);
  }
  return { builders, decals, curbs };
}

export function buildPlaces(net: RoadNetwork, buildings: Building[], zones: Zone[], pois: Poi[]): Place[] {
  const places: Place[] = [];
  const add = (id: string, x: number, z: number, heading: number, zh: string, en: string) => places.push({ id, x: r2(x), z: r2(z), heading: r2(heading), labelZh: zh, labelEn: en });
  const segByName = (re: RegExp) => net.segments.filter((s) => re.test(s.name)).sort((a, b) => b.len - a.len)[0];
  const mid = (s: RoadSegment | undefined) => (s ? samplePolyline(s.pts, s.len / 2) : null);
  const emei = mid(segByName(/^峨眉街$/)); if (emei) add('ximending', emei.x, emei.z, Math.atan2(emei.tx, emei.tz), '西門町徒步區', 'Ximending Pedestrian Zone');
  const wu = mid(segByName(/^武昌街二段$/)); if (wu) add('wuchang', wu.x, wu.z, Math.atan2(wu.tx, wu.tz), '武昌街二段', 'Wuchang St Sec 2');
  const oct = buildings.find((b) => b.landmark === 'octagon'); if (oct) { const c = centroid(oct.poly); add('octagon', c[0] + 18, c[1] + 10, -2.4, '八角紅樓', 'The Octagon Hall'); }
  const lf = buildings.find((b) => b.landmark === 'longfu');
  if (lf) {
    const c = centroid(lf.poly);
    // southern-most extent of the whole temple cluster (front hall, gate), then stand in the plaza across the street
    let bb = -Infinity;
    for (const b of buildings) if (b.style === 'temple') { const cc = centroid(b.poly); if (Math.hypot(cc[0] - c[0], cc[1] - c[1]) < 70) for (const p of b.poly) bb = Math.max(bb, p[1]); }
    add('longfu', c[0], bb + 30, Math.PI, '艋舺龍福寺', 'Longfu Temple');
  }
  // street performer circle: Ximending's buskers gather where 峨眉街 meets 漢中街 (the open crossing by the 徒步區
  // sign); otherwise the widest pedestrian-street crossing (most 徒步區 segments meeting)
  const emeiIds = new Set(net.segments.filter((sg) => /^峨眉街$/.test(sg.name)).flatMap((sg) => [sg.a, sg.b]));
  const plaza = net.nodes.find((n) => emeiIds.has(n.id) && net.segments.some((sg) => /^漢中街/.test(sg.name) && (sg.a === n.id || sg.b === n.id)));
  if (plaza) add('performer', plaza.x, plaza.z, 0, '西門町街頭藝人', 'Street performer');
  else {
    let best: { x: number; z: number; n: number } | null = null;
    for (const n of net.nodes) {
      const k = net.segments.filter((sg) => sg.pedOnly && (sg.a === n.id || sg.b === n.id)).length;
      if (k >= 2 && (!best || k > best.n)) best = { x: n.x, z: n.z, n: k };
    }
    const xm = places.find((p) => p.id === 'ximending');
    if (best) add('performer', best.x, best.z, 0, '西門町街頭藝人', 'Street performer');
    else if (xm) add('performer', xm.x, xm.z, 0, '西門町街頭藝人', 'Street performer');
  }
  const nm = zones.find((z) => z.kind === 'nightmarket' && /華西/.test(z.name)) ?? zones.find((z) => z.kind === 'nightmarket');
  if (nm) { const c = centroid(nm.poly); add('nightmarket', c[0], c[1], 0, '廣華夜市', 'Guanghua Night Market'); }
  const rb = zones.find((z) => z.kind === 'redbrick'); if (rb) { const c = centroid(rb.poly); add('redbrick', c[0], c[1], 0, '紅磚寮老街', 'Red Brick Row'); }
  for (const [id, re, zh, en] of [['arcade_kangding', /^康定路$/, '康定路騎樓', 'Kangding Rd arcades'], ['arcade_xining', /^西寧南路$/, '西寧南路騎樓', 'Xining S Rd arcades'], ['zhonghua', /^中華路一段$/, '中華路一段', 'Zhonghua Rd Sec 1'], ['kunming', /^昆明街$/, '昆明街', 'Kunming St']] as [string, RegExp, string, string][]) {
    const m = mid(segByName(re)); if (m) add(id, m.x, m.z, Math.atan2(m.tx, m.tz), zh, en);
  }
  for (const p of pois) {
    if (p.kind === 'mrt' && (p.nameZh === '西門站' || p.nameZh === '龍山寺站')) { const id = p.nameZh === '西門站' ? 'mrt_ximen' : 'mrt_longshan'; if (!places.some((q) => q.id === id)) add(id, p.x, p.z, 0, p.nameZh, p.nameEn); }
    if (p.kind === 'police' && !places.some((q) => q.id === 'police')) add('police', p.x, p.z, 0, '派出所', 'Police Station');
    if (p.kind === 'claw' && !places.some((q) => q.id === 'claw')) add('claw', p.x, p.z, 0, p.nameZh, 'Claw Arcade');
    if (p.kind === 'clinic' && !places.some((q) => q.id === 'clinic')) add('clinic', p.x, p.z, 0, '診所', 'Clinic');
    if (p.kind === 'convenience' && !places.some((q) => q.id === 'store')) add('store', p.x, p.z, 0, p.nameZh, p.nameEn);
  }
  return places;
}
