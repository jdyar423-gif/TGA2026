// TAIPEI RUSH UI mockup — map asset generator (offline, Node >= 22, no dependencies).
//
// Reads the raw OSM cache (data/raw/osm/*.osm.gz, ODbL — © OpenStreetMap contributors),
// projects it to the game's local metres (x = east, z = south, origin = slice centre, see
// docs/ARCHITECTURE.md §2) and writes the two base-map images used by the mockups:
//   ui-mockup/assets/map-minimap.svg  dark HUD minimap (no text: labels are HTML overlays)
//   ui-mockup/assets/map-phone.svg    light phone map  (no text)
// It also prints overlay coordinates (GPS route, markers, label anchors) as JSON so the
// HTML overlays line up with the images. Text is never baked into the SVGs because an
// SVG loaded through <img> cannot use the page's web font.
//
// usage (from repo root): node ui-mockup/tools/gen-map.mjs > /tmp/overlay.json
import fs from 'node:fs';
import zlib from 'node:zlib';

const ROOT = new URL('../../', import.meta.url);
const OSM_DIR = new URL('data/raw/osm/', ROOT);
const OUT_DIR = new URL('ui-mockup/assets/', ROOT);

// ---------- 1. parse + project ----------
const LAT0 = 25.0395, LON0 = 121.504; // slice centre (ARCHITECTURE §2)
const M_LAT = 110773.6, M_LON = 100919.8; // metres per degree at 25.04° N
const proj = (lat, lon) => [(lon - LON0) * M_LON, -(lat - LAT0) * M_LAT];
const SLICE = { minX: -706, maxX: 706, minZ: -720, maxZ: 720 }; // bbox 25.033–25.046 N, 121.497–121.511 E

const nodes = new Map(); const ways = new Map(); const rels = new Map();
const unesc = (s) => s.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const tagsOf = (body) => { const t = {}; for (const m of body.matchAll(/<tag k="([^"]*)" v="([^"]*)"\s*\/>/g)) t[m[1]] = unesc(m[2]); return t; };
for (const f of fs.readdirSync(OSM_DIR).filter((f) => f.endsWith('.osm.gz')).sort()) {
  const xml = zlib.gunzipSync(fs.readFileSync(new URL(f, OSM_DIR))).toString('utf8');
  for (const m of xml.matchAll(/<node\b[^>]*?\bid="(\d+)"[^>]*?\blat="([-\d.]+)" lon="([-\d.]+)"/g)) if (!nodes.has(m[1])) nodes.set(m[1], proj(+m[2], +m[3]));
  for (const m of xml.matchAll(/<way\b[^>]*?\bid="(\d+)"[^>]*>([\s\S]*?)<\/way>/g)) if (!ways.has(m[1])) ways.set(m[1], { id: m[1], nds: [...m[2].matchAll(/<nd ref="(\d+)"/g)].map((x) => x[1]), t: tagsOf(m[2]) });
  for (const m of xml.matchAll(/<relation\b[^>]*?\bid="(\d+)"[^>]*>([\s\S]*?)<\/relation>/g)) if (!rels.has(m[1])) rels.set(m[1], { members: [...m[2].matchAll(/<member type="way" ref="(\d+)" role="([^"]*)"/g)].map((x) => ({ ref: x[1], role: x[2] })), t: tagsOf(m[2]) });
}
const ptsOf = (w) => w.nds.map((n) => nodes.get(n)).filter(Boolean);

const ROAD_W = { trunk: 16, trunk_link: 7, primary: 20, primary_link: 7, secondary: 14, secondary_link: 7, tertiary: 12, tertiary_link: 6, unclassified: 8, residential: 7, living_street: 6, pedestrian: 7, service: 3.5 };
const roads = []; const buildings = []; const parks = []; const waterRings = [];
for (const w of ways.values()) {
  const t = w.t;
  if (t.highway && ROAD_W[t.highway] && t.area !== 'yes') {
    if (t.highway === 'service' && /parking_aisle|drive-through/.test(t.service || '')) continue;
    roads.push({ w, cls: t.highway, name: t.name, elevated: +(t.layer || 0) > 0 && /trunk/.test(t.highway), pts: ptsOf(w) });
  } else if (t.building && t.building !== 'no') { const p = ptsOf(w); if (p.length > 2) buildings.push(p); }
  else if (t.leisure === 'park' || t.leisure === 'garden' || t.landuse === 'grass') { const p = ptsOf(w); if (p.length > 2) parks.push(p); }
  else if ((t.natural === 'water' || t.water) && w.nds[0] === w.nds[w.nds.length - 1]) waterRings.push(ptsOf(w));
}
// River (Tamsui): the riverbank multipolygon is incomplete in the bbox cache, so we take the
// longest outer member that exists and close it against the north-west map corner.
let riverEdge = null;
for (const r of rels.values()) {
  if (r.t.type !== 'multipolygon' || !(r.t.water === 'river' || r.t.waterway === 'riverbank')) continue;
  for (const m of r.members) { const w = ways.get(m.ref); if (w && m.role !== 'inner') { const p = ptsOf(w); if (p.length > 10 && (!riverEdge || p.length > riverEdge.length)) riverEdge = p; } }
}

// ---------- 2. routing (scooter: no expressway, no pedestrian streets, no alleys) ----------
const graph = new Map(); const edgeName = new Map();
const ROUTE_COST = { primary: 0.8, secondary: 0.85, tertiary: 0.9, unclassified: 1, residential: 1, living_street: 1.2 };
for (const r of roads) {
  const k = ROUTE_COST[r.cls]; if (!k || r.elevated) continue;
  for (let i = 1; i < r.w.nds.length; i++) {
    const a = r.w.nds[i - 1], b = r.w.nds[i], pa = nodes.get(a), pb = nodes.get(b); if (!pa || !pb) continue;
    const c = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) * k;
    for (const [u, v] of [[a, b], [b, a]]) { if (!graph.has(u)) graph.set(u, []); graph.get(u).push([v, c]); edgeName.set(`${u}|${v}`, r.name || r.cls); }
  }
}
const nearestOn = (name, x, z) => { let best = null, bd = 1e18; for (const r of roads) if (r.name === name) for (const n of r.w.nds) { const p = nodes.get(n); if (!p || !graph.has(n)) continue; const d = (p[0] - x) ** 2 + (p[1] - z) ** 2; if (d < bd) { bd = d; best = n; } } return best; };
function dijkstra(src, dst) {
  const dist = new Map([[src, 0]]), prev = new Map(), done = new Set(); const q = [[0, src]];
  while (q.length) {
    q.sort((a, b) => a[0] - b[0]); const [d, u] = q.shift(); if (done.has(u)) continue; done.add(u); if (u === dst) break;
    for (const [v, c] of graph.get(u) || []) { const nd = d + c; if (nd < (dist.get(v) ?? 1e18)) { dist.set(v, nd); prev.set(v, u); q.push([nd, v]); } }
  }
  const ids = []; for (let u = dst; u; u = prev.get(u)) { ids.unshift(u); if (u === src) break; }
  return ids;
}

// Scenario shared by every mockup (keep in sync with README「情境」):
// BURP order picked up on 峨眉街 (west, residential end), dropped off on 西園路一段 near 龍福寺站.
const PICKUP = nearestOn('峨眉街', -40, -470);
const DROPOFF = nearestOn('西園路一段', -470, 400);
const routeIds = dijkstra(PICKUP, DROPOFF);
const route = routeIds.map((n) => nodes.get(n));
const routeLen = (p) => p.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - p[i][0], q[1] - p[i][1]), 0);
const total = routeLen(route);
// player sits 42 % along the route (riding south on 康定路)
function splitAt(p, frac) {
  let target = routeLen(p) * frac;
  for (let i = 1; i < p.length; i++) {
    const seg = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    if (target <= seg) { const t = target / seg; const at = [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * t, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * t]; return { behind: [...p.slice(0, i), at], ahead: [at, ...p.slice(i)], at, dir: [p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]] }; }
    target -= seg;
  }
}
const split = splitAt(route, 0.42);

// ---------- 3. rendering helpers ----------
function rdp(pts, eps) {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]]; let idx = 0, dmax = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i]; const dx = b[0] - a[0], dy = b[1] - a[1]; const L = Math.hypot(dx, dy) || 1;
    const d = Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / L; if (d > dmax) { dmax = d; idx = i; }
  }
  return dmax > eps ? [...rdp(pts.slice(0, idx + 1), eps).slice(0, -1), ...rdp(pts.slice(idx), eps)] : [a, b];
}
const f1 = (v) => (Math.round(v * 10) / 10).toString();
function makeView(v) {
  const s = v.scale; const toPx = ([x, z]) => [(x - v.x0) * s, (z - v.z0) * s];
  const inView = (pts, m = 60) => pts.some(([x, z]) => x > v.x0 - m && x < v.x0 + v.w / s + m && z > v.z0 - m && z < v.z0 + v.h / s + m);
  const d = (pts, close) => {
    let p = pts.map(toPx);
    if (close) { // simplify a ring as two open halves (RDP on a closed ring would collapse it)
      if (p.length > 3 && p[0][0] === p[p.length - 1][0] && p[0][1] === p[p.length - 1][1]) p = p.slice(0, -1);
      let far = 0, fd = -1; for (let i = 1; i < p.length; i++) { const dd = (p[i][0] - p[0][0]) ** 2 + (p[i][1] - p[0][1]) ** 2; if (dd > fd) { fd = dd; far = i; } }
      p = [...rdp(p.slice(0, far + 1), v.eps).slice(0, -1), ...rdp([...p.slice(far), p[0]], v.eps).slice(0, -1)];
    } else p = rdp(p, v.eps);
    return 'M' + p.map(([x, y]) => `${f1(x)} ${f1(y)}`).join('L') + (close ? 'Z' : '');
  };
  return { ...v, toPx, inView, d, px: (p) => toPx(p).map((n) => Math.round(n * 10) / 10) };
}

function renderMap(v, theme) {
  const T = theme; const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${v.w}" height="${v.h}" viewBox="0 0 ${v.w} ${v.h}">`);
  parts.push(`<!-- generated by ui-mockup/tools/gen-map.mjs from OpenStreetMap data, © OpenStreetMap contributors (ODbL 1.0) -->`);
  parts.push(`<defs><pattern id="h" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="10" height="10" fill="${T.outside}"/><rect width="3" height="10" fill="${T.hatch}"/></pattern></defs>`);
  parts.push(`<rect width="100%" height="100%" fill="${T.land}"/>`);
  if (riverEdge) {
    // close the river edge through the far north-west so the water sits west/north of the bank
    const far = [[v.x0 - 3000, v.z0 - 3000]]; const edge = riverEdge.slice();
    const ring = [...edge, [edge[edge.length - 1][0] - 2500, edge[edge.length - 1][1] - 2500], ...far, [edge[0][0] - 2500, edge[0][1] - 2500]];
    parts.push(`<path d="${v.d(ring, true)}" fill="${T.water}"/>`);
  }
  parts.push(`<path d="${parks.filter((p) => v.inView(p)).map((p) => v.d(p, true)).join('')}" fill="${T.park}"/>`);
  parts.push(`<path d="${waterRings.filter((p) => v.inView(p)).map((p) => v.d(p, true)).join('')}" fill="${T.water}"/>`);
  parts.push(`<path d="${buildings.filter((p) => v.inView(p)).map((p) => v.d(p, true)).join('')}" fill="${T.bldg}"/>`);
  const groups = [
    ['service', (r) => r.cls === 'service' || r.cls === 'living_street', T.minor],
    ['local', (r) => ['residential', 'unclassified'].includes(r.cls), T.local],
    ['ped', (r) => r.cls === 'pedestrian', T.ped],
    ['link', (r) => /_link$/.test(r.cls) || (r.cls === 'trunk' && r.elevated), T.elev],
    ['mid', (r) => ['tertiary', 'secondary'].includes(r.cls), T.mid],
    ['major', (r) => r.cls === 'primary' || (r.cls === 'trunk' && !r.elevated), T.major],
  ];
  const ex = v.exaggerate;
  for (const pass of ['casing', 'fill']) {
    for (const [, pred, st] of groups) {
      const sel = roads.filter((r) => pred(r) && v.inView(r.pts)); if (!sel.length) continue;
      const byW = new Map(); for (const r of sel) { const w = Math.max(st.min, ROAD_W[r.cls] * v.scale * ex); const k = f1(w); if (!byW.has(k)) byW.set(k, []); byW.get(k).push(r); }
      for (const [w, rs] of byW) {
        const dd = rs.map((r) => v.d(r.pts, false)).join('');
        if (pass === 'casing' && st.casing) parts.push(`<path d="${dd}" fill="none" stroke="${st.casing}" stroke-width="${f1(+w + st.casingW * 2)}" stroke-linecap="round" stroke-linejoin="round"/>`);
        if (pass === 'fill') parts.push(`<path d="${dd}" fill="none" stroke="${st.color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${st.dash ? ` stroke-dasharray="${st.dash}"` : ''}/>`);
      }
    }
  }
  // outside the playable slice: hatched, like a line still "under construction" on a metro map
  const [ax, ay] = v.toPx([SLICE.minX, SLICE.minZ]), [bx, by] = v.toPx([SLICE.maxX, SLICE.maxZ]);
  parts.push(`<path fill-rule="evenodd" d="M-5 -5H${v.w + 5}V${v.h + 5}H-5Z M${f1(ax)} ${f1(ay)}H${f1(bx)}V${f1(by)}H${f1(ax)}Z" fill="url(#h)" opacity="${T.outsideOpacity}"/>`);
  parts.push(`<rect x="${f1(ax)}" y="${f1(ay)}" width="${f1(bx - ax)}" height="${f1(by - ay)}" fill="none" stroke="${T.sliceEdge}" stroke-width="2" stroke-dasharray="8 6"/>`);
  parts.push('</svg>');
  return parts.join('\n');
}

const DARK = {
  land: '#202329', bldg: '#2b2f37', park: '#1d3a2f', water: '#0f3552', outside: '#1a1c21', hatch: '#24272d', outsideOpacity: 0.88, sliceEdge: '#4b515b',
  minor: { color: '#383d46', min: 1.2 }, local: { color: '#5a616c', min: 2.2 }, ped: { color: '#8a6a3a', min: 2.6, dash: '' },
  elev: { color: '#3f4550', min: 2 }, mid: { color: '#7f8691', min: 3.6, casing: '#202329', casingW: 1 }, major: { color: '#aab0b8', min: 5, casing: '#202329', casingW: 1.2 },
};
const LIGHT = {
  land: '#efebe3', bldg: '#ddd6ca', park: '#cfe5d5', water: '#b9d7ee', outside: '#e6e1d8', hatch: '#d9d2c6', outsideOpacity: 0.92, sliceEdge: '#9b9384',
  minor: { color: '#faf8f4', min: 1, casing: '#d7d0c4', casingW: 0.5 }, local: { color: '#ffffff', min: 2.2, casing: '#c9c1b3', casingW: 0.8 }, ped: { color: '#fbe3a2', min: 2.6, casing: '#d8b765', casingW: 0.8 },
  elev: { color: '#e9e4dc', min: 2, casing: '#bdb5a7', casingW: 0.6 }, mid: { color: '#ffffff', min: 3.4, casing: '#a9a092', casingW: 1 }, major: { color: '#ffffff', min: 4.6, casing: '#857d70', casingW: 1.2 },
};

// minimap: north-up, riding zoom 0.32 px/m (README documents walk/ride zooms). The view centre
// leads the player by 80 m in the direction of travel so more of the road ahead is visible.
const MS = 0.32, LEAD = 80; const hl = Math.hypot(...split.dir) || 1;
const lead = [split.at[0] + (split.dir[0] / hl) * LEAD, split.at[1] + (split.dir[1] / hl) * LEAD];
const MINI = makeView({ w: 456, h: 420, scale: MS, eps: 0.45, exaggerate: 1.15, x0: lead[0] - 456 / 2 / MS, z0: lead[1] - 420 / 2 / MS });
// phone map: whole slice (1412 × 1440 m) with a thin hatched margin, 384 × 420 px
const PS = 0.262;
const PHONE = makeView({ w: 384, h: 420, scale: PS, eps: 0.4, exaggerate: 1.45, x0: -384 / 2 / PS, z0: -420 / 2 / PS + 20 });

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(new URL('map-minimap.svg', OUT_DIR), renderMap(MINI, DARK));
fs.writeFileSync(new URL('map-phone.svg', OUT_DIR), renderMap(PHONE, LIGHT));

// ---------- 4. overlay coordinates ----------
function turns(p, minDeg = 35) {
  const out = []; const q = rdp(p, 8);
  for (let i = 1; i < q.length - 1; i++) {
    const a = Math.atan2(q[i][1] - q[i - 1][1], q[i][0] - q[i - 1][0]), b = Math.atan2(q[i + 1][1] - q[i][1], q[i + 1][0] - q[i][0]);
    let dA = Math.abs(((b - a) * 180 / Math.PI + 540) % 360 - 180); if (dA >= minDeg) out.push({ at: q[i], deg: Math.round(dA) });
  }
  return out;
}
function labelAnchors(v, names) {
  const res = {};
  for (const name of names) {
    let best = null;
    for (const r of roads) {
      if (r.name !== name) continue;
      const p = r.pts.map(v.toPx);
      for (let i = 1; i < p.length; i++) {
        const [x1, y1] = p[i - 1], [x2, y2] = p[i]; const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
        if (mx < 30 || my < 30 || mx > v.w - 30 || my > v.h - 30) continue;
        const L = Math.hypot(x2 - x1, y2 - y1); if (!best || L > best.L) best = { L: Math.round(L), x: Math.round(mx), y: Math.round(my), deg: Math.round(Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI) };
      }
    }
    res[name] = best;
  }
  return res;
}
const STREETS = ['中華路一段', '成都路', '康定路', '西寧南路', '漢中街', '峨眉街', '武昌街二段', '昆明街', '廣州街', '和平西路三段', '西園路一段', '環河南路一段', '環河南路二段', '桂林路', '貴陽街二段', '長沙街二段', '內江街', '漢口街二段', '華西街'];
// police units for the wanted-level-2 scenario: one tailing the player, one waiting ahead, one patrolling
const pointBack = (p, metres) => { const r = p.slice().reverse(); let left = metres; for (let i = 1; i < r.length; i++) { const L = Math.hypot(r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1]); if (left <= L) { const t = left / L; return [r[i - 1][0] + (r[i][0] - r[i - 1][0]) * t, r[i - 1][1] + (r[i][1] - r[i - 1][1]) * t]; } left -= L; } return r[r.length - 1]; };
const turnWorld = rdp(split.ahead, 8)[1];
const POLICE = [pointBack(split.behind, 120), nodes.get(nearestOn('桂林路', turnWorld[0] + 130, turnWorld[1])), nodes.get(nearestOn('成都路', 140, -390))];
const POI = { '西門站': [465, -355.9], '龍福寺站(龍山寺)': [-445.9, 467], '八角紅樓(西門紅樓)': [262, -318], '艋舺龍福寺(龍山寺)': [-418, 262], '廣華夜市(華西街)': [-560, 120], '紅磚寮老街(剝皮寮)': [-105, 300] };
const overlay = {};
for (const [key, v] of [['minimap', MINI], ['phone', PHONE]]) {
  const pathD = (p) => v.d(p, false);
  overlay[key] = {
    size: [v.w, v.h], scale: v.scale, origin: [Math.round(v.x0), Math.round(v.z0)],
    routeAhead: pathD(split.ahead), routeBehind: pathD(split.behind),
    turns: turns(split.ahead).map((t) => ({ ...t, at: v.px(t.at) })),
    player: v.px(split.at), heading: Math.round(Math.atan2(split.dir[1], split.dir[0]) * 180 / Math.PI),
    pickup: v.px(route[0]), dropoff: v.px(route[route.length - 1]),
    poi: Object.fromEntries(Object.entries(POI).map(([k, p]) => [k, v.px(p)])),
    police: POLICE.map((p) => v.px(p)), px100m: Math.round(100 * v.scale * 10) / 10,
    labels: labelAnchors(v, STREETS),
  };
}
// street sequence along the route (for turn-by-turn copy)
const seq = [];
for (let i = 1; i < routeIds.length; i++) { const n = edgeName.get(`${routeIds[i - 1]}|${routeIds[i]}`) || '?'; const L = Math.hypot(route[i][0] - route[i - 1][0], route[i][1] - route[i - 1][1]); if (seq.length && seq[seq.length - 1][0] === n) seq[seq.length - 1][1] += L; else seq.push([n, L]); }
overlay.meta = { routeMetres: Math.round(total), aheadMetres: Math.round(routeLen(split.ahead)), playerWorld: split.at.map(Math.round), streets: seq.map(([n, L]) => `${n} ${Math.round(L)}m`) };
console.log(JSON.stringify(overlay, null, 1));
