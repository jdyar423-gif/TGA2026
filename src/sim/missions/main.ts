// The three main missions (M1-MIS-002..004). Warm, funny, bittersweet; Teen rating; temples shown respectfully.
import type { MissionDef, MissionCtx } from './Missions';
import type { PedType } from '../peds/PedSystem';
import type { PoiKind } from '../world/types';
import { Gps } from '../nav/Gps';

const MAIN = new Set(['trunk', 'primary', 'secondary', 'tertiary']);
/** Lanes markers may sit on: through streets (no alleys, stubs or service roads), so every marker is reachable. */
function mainLane(c: MissionCtx, l: { seg: number; len: number }): boolean { const sg = c.sim.world.roads.segments[l.seg]; return MAIN.has(sg.cls) && !sg.pedOnly && l.len > 25; }
/** A POI of the given kinds between rMin and rMax from (x,z) that fronts a through street, nearest to the middle of the band. */
function poiNear(c: MissionCtx, kinds: PoiKind[], x: number, z: number, rMin: number, rMax: number): { x: number; z: number; name: string } {
  let best: { x: number; z: number; name: string; d: number } | null = null;
  const mid = (rMin + rMax) / 2;
  for (const ch of c.sim.world.chunks.values()) for (const p of ch.pois) {
    if (!kinds.includes(p.kind)) continue;
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < rMin || d > rMax) continue;
    if (!c.sim.query.nearestLane(p.x, p.z, 25, (l) => mainLane(c, l))) continue;
    const score = Math.abs(d - mid);
    if (!best || score < best.d) best = { x: p.x, z: p.z, name: p.nameZh, d: score };
  }
  return best ?? { x: x + rMin, z, name: '' };
}
/** Snap a point to the nearest through-street lane (markers sit on the road, reachable by scooter or car). */
function onRoad(c: MissionCtx, x: number, z: number): [number, number] {
  const nl = c.sim.query.nearestLane(x, z, 120, (l) => mainLane(c, l)) ?? c.sim.query.nearestLane(x, z, 60, (l) => !c.sim.world.roads.segments[l.seg].pedOnly);
  if (!nl) return [x, z];
  const o = { x: 0, z: 0, h: 0 };
  c.sim.traffic.paths.lane[nl.lane.id].sample(Math.max(0.5, Math.min(nl.lane.len - 0.5, nl.s)), o);
  return [o.x, o.z];
}
const pt = (c: MissionCtx, key: string): [number, number] => {
  const v = c.run.data[key] as number[] | undefined;
  return v ? [v[0], v[1]] : [0, 0];
};
const crashedHard = (c: MissionCtx) => c.crashForce() > 0.15;
const streetAt = (c: MissionCtx, x: number, z: number) => {
  const nl = c.sim.query.nearestLane(x, z, 60, (l) => !!c.sim.world.roads.segments[l.seg].name);
  return nl ? c.sim.world.roads.segments[nl.lane.seg].name : '';
};

/** The shop's door on the street side: from the shop point toward the road until clear of the building. */
function doorFront(c: MissionCtx, shop: [number, number], road: [number, number]): { x: number; z: number; ux: number; uz: number } {
  let ux = road[0] - shop[0], uz = road[1] - shop[1]; const L = Math.hypot(ux, uz) || 1; ux /= L; uz /= L;
  let x = shop[0], z = shop[1];
  for (let k = 0; k < 40 && c.sim.query.buildingAt(x, z); k++) { x += ux * 0.5; z += uz * 0.5; }
  return { x: x + ux * 0.6, z: z + uz * 0.6, ux, uz };
}

/** A story shot whose camera keeps out of buildings (tries the other side of the subject first). */
function shot(c: MissionCtx, cx: number, cz: number, alt: [number, number], y: number, target: [number, number, number], fov: number, duration: number): void {
  const [x, z] = c.sim.query.buildingAt(cx, cz) && !c.sim.query.buildingAt(alt[0], alt[1]) ? alt : [cx, cz];
  c.sim.emit({ type: 'cutscene', pos: [x, y, z], target, fov, duration });
}

/** 「等老闆打包」: the shopkeeper at the door and a look at the shopfront over the rider's shoulder (playtest M1 r2 N-6). */
function framePickup(c: MissionCtx): void {
  const shop = c.run.data.pickShop as [number, number] | undefined; if (!shop) return;
  const d = doorFront(c, shop, pt(c, 'pickup')); const pp = c.sim.player.pos;
  const k = c.sim.peds.spawnNear(d.x, d.z);
  if (k) { c.sim.peds.displace(k, d.x - k.x, d.z - k.z); k.px = k.x; k.pz = k.z; k.type = 'vendor'; k.state = 'idle'; k.timer = 8; k.umbrella = false; k.heading = Math.atan2(pp.x - k.x, pp.z - k.z); }
  const rx = -d.uz, rz = d.ux;
  shot(c, pp.x + d.ux * 3.2 + rx * 1.8, pp.z + d.uz * 3.2 + rz * 1.8, [pp.x + d.ux * 3.2 - rx * 1.8, pp.z + d.uz * 3.2 - rz * 1.8], 2.3, [d.x, 2.4, d.z], 58, 3.4);
}

/** 〈最後一單〉 hand-over: off the bike in front of the shop, the customer comes out to the door to take the bag, a
 *  side-on two-shot with the shopfront behind (playtest M1 r2 m-3 / N-5: nobody came out; the rider stood in the
 *  row of parked scooters at the kerb). */
function stageHandover(c: MissionCtx): void {
  const sim = c.sim, p = sim.player;
  const road = pt(c, 'dropoff');
  const shop = (c.run.data.dropShop as [number, number] | undefined) ?? road;
  if (p.mode === 'vehicle') p.dismount();
  const d = doorFront(c, shop, road);
  const px = d.x + d.ux * 1.6, pz = d.z + d.uz * 1.6;
  p.teleport(px, 1, pz, Math.atan2(-d.ux, -d.uz));
  const who = sim.peds.spawnNear(d.x, d.z);
  if (who) { sim.peds.displace(who, d.x - who.x, d.z - who.z); who.px = who.x; who.pz = who.z; who.state = 'idle'; who.timer = 16; who.umbrella = false; who.heading = Math.atan2(px - who.x, pz - who.z); }
  const rx = -d.uz, rz = d.ux, mx = (px + d.x) / 2, mz = (pz + d.z) / 2;
  shot(c, mx + rx * 3.6 + d.ux * 1.4, mz + rz * 3.6 + d.uz * 1.4, [mx - rx * 3.6 + d.ux * 1.4, mz - rz * 3.6 + d.uz * 1.4], 1.75, [mx - d.ux * 0.3, 1.3, mz - d.uz * 0.3], 50, 13.6);
}

/** 〈龍福寺前〉 finale: on foot in the 廟埕 facing the 三川門, with 彪哥, 小芸's mother and 阿凱 in frame and a fixed
 *  camera that keeps the temple behind them (playtest M1 r2 N-2: it played out on the bike at an empty junction,
 *  facing away, with 「按住 F 下車」 over the dialogue). An evening scene: outside 17:30–23:30 the clock cuts to 19:36. */
function stageTempleFinale(c: MissionCtx): void {
  const sim = c.sim, p = sim.player;
  const lf = c.place('longfu'), hT = lf.heading;
  const fx = Math.sin(hT), fz = Math.cos(hT), rx = -Math.cos(hT), rz = Math.sin(hT);
  // the courtyard ~28 m in from the place point (toward the gate), stepping back out of any hall or stall
  let sx = lf.x + fx * 28, sz = lf.z + fz * 28;
  for (let k = 0; k < 12 && sim.query.buildingAt(sx, sz); k++) { sx -= fx * 2; sz -= fz * 2; }
  const hr = sim.clock.state.hours;
  if (hr < 17.5 || hr > 23.5) sim.clock.setTime(19.6);
  if (p.mode === 'vehicle') p.dismount();
  p.teleport(sx, 1, sz, hT);
  const npc = (dx: number, dz: number, type: PedType, fxz: [number, number]): void => {
    const q = sim.peds.spawnNear(sx + dx, sz + dz); if (!q) return;
    sim.peds.displace(q, sx + dx - q.x, sz + dz - q.z);
    q.px = q.x; q.pz = q.z;
    q.type = type; q.state = 'idle'; q.timer = 32; q.umbrella = false; q.heading = Math.atan2(fxz[0] - q.x, fxz[1] - q.z);
  };
  npc(fx * 2.3 + rx * 0.9, fz * 2.3 + rz * 0.9, 'office', [sx, sz]);          // 彪哥, turned to them
  npc(fx * 1.8 - rx * 1.3, fz * 1.8 - rz * 1.3, 'vendor', [sx, sz]);          // 小芸's mother
  npc(rx * 1.5, rz * 1.5, 'student', [sx + fx * 10, sz + fz * 10]);           // 阿凱 beside her, facing the gate (incense)
  shot(c, sx - fx * 4.6 - rx * 2.4, sz - fz * 4.6 - rz * 2.4, [sx - fx * 4.6 + rx * 2.4, sz - fz * 4.6 + rz * 2.4], 1.85, [sx + fx * 7, 2.6, sz + fz * 7], 54, 21.5);
}

export const MAIN_MISSIONS: MissionDef[] = [
  // ------------------------------------------------------------------ 1 〈最後一單〉 (阿凱)
  {
    id: 'lastOrder', titleKey: 'mis.lastorder.title', character: 'kai', reward: 1200,
    start: { place: 'ximending', radius: 7 },
    steps: [
      {
        id: 'ride', objKey: 'mis.lastorder.obj.ride', checkpoint: true,
        enter: (c) => {
          const p = c.sim.player.pos;
          if (c.sim.player.mode !== 'vehicle') { const id = c.spawnVehicleNear('scooter', p.x + 4, p.z, c.sim.player.heading); c.run.data.bike = id; }
          // the job is picked from the marker, not from where inside it the player triggered it (same order every time)
          const [mx, mz] = c.sim.missions.startPos(c.run.def);
          const pick = poiNear(c, ['fastfood', 'restaurant', 'stall'], mx, mz, 160, 420);
          c.run.data.pickup = onRoad(c, pick.x, pick.z); c.run.data.shop = pick.name || '阿龍雞排'; c.run.data.pickShop = [pick.x, pick.z];
          // 彪哥's back office: a shop on the Wanhua side of Kangding Rd, ~600 m away
          const kd = c.place('arcade_kangding');
          const drop = poiNear(c, ['shop', 'hardware', 'pharmacy', 'religious_goods', 'herbal', 'lottery'], kd.x, kd.z, 20, 160);
          c.run.data.dropoff = onRoad(c, drop.x, drop.z); c.run.data.dropShop = [drop.x, drop.z];
          c.say('char.biao', 'mis.lastorder.sub.call1', 4.5);
          c.message('biao', 'char.biao', 'mis.lastorder.msg.biao1');
        },
        target: (c) => { const v = c.sim.vehicles.get(c.run.data.bike as number); if (!v) return null; const q = v.position(); return [q.x, q.z]; },
        check: (c) => c.sim.player.mode === 'vehicle',
      },
      {
        id: 'pickup', objKey: 'mis.lastorder.obj.pickup', vars: (c) => ({ shop: c.run.data.shop as string }),
        target: (c) => pt(c, 'pickup'),
        enter: (c) => c.say('char.kai', 'mis.lastorder.sub.kai1', 3.5),
        check: (c) => { const [x, z] = pt(c, 'pickup'); return c.near(x, z, 7) && c.speed() < 3; },
      },
      {
        id: 'wait', objKey: 'mis.lastorder.obj.wait', target: (c) => pt(c, 'pickup'),
        enter: (c) => { c.say('npc.shopkeeper', 'mis.lastorder.sub.shop1', 3.2); c.run.data.food = 1; framePickup(c); },
        check: (c) => c.run.stepT > 3.4,
      },
      {
        id: 'deliver', objKey: 'mis.lastorder.obj.deliver', checkpoint: true,
        vars: (c) => { const [x, z] = pt(c, 'dropoff'); return { street: streetAt(c, x, z), food: Math.round(((c.run.data.food as number | undefined) ?? 1) * 100) }; },
        target: (c) => pt(c, 'dropoff'),
        // deadline from the real GPS route (one-way streets): an average of ~4.5 m/s incl. red lights, + 30 s
        timeLimit: (c) => {
          const [x, z] = pt(c, 'dropoff'); const p = c.sim.player.pos;
          const h = c.sim.player.vehicle ? c.sim.player.vehicle.heading() : c.sim.player.heading;
          const r = new Gps(c.sim.world.roads, c.sim.query).route(p.x, p.z, h, x, z);
          return Math.round((r ? r.length : Math.hypot(x - p.x, z - p.z) * 1.6) / 4.5 + 30);
        },
        enter: (c) => { c.run.data.food = 1; c.run.data.called = false; },
        fail: (c) => {
          // a knock spills the food (scaled by how hard; one contact lasts several ticks, count it once)
          if (crashedHard(c) && c.run.stepT - ((c.run.data.hitT as number | undefined) ?? -9) > 0.8) {
            c.run.data.food = Math.max(0, (c.run.data.food as number) - Math.min(0.3, Math.max(0.06, c.crashForce() * 0.45)));
            c.run.data.hitT = c.run.stepT;
          }
          if (!c.run.data.called && c.run.stepT > 18) { c.run.data.called = true; c.say('char.biao', 'mis.lastorder.sub.call2', 4.5); }
          return (c.run.data.food as number) < 0.15 ? 'mis.fail.food' : null;
        },
        check: (c) => { const [x, z] = pt(c, 'dropoff'); return c.near(x, z, 8) && c.speed() < 3; },
      },
      {
        id: 'handover', objKey: 'mis.lastorder.obj.handover', target: (c) => pt(c, 'dropoff'),
        timeLimit: () => NaN,   // delivered: the clock stops for the hand-over (it used to run out mid-dialogue)
        enter: (c) => { c.run.data.line = 0; stageHandover(c); },
        check: (c) => {
          const lines: [string, string][] = [['npc.customer', 'mis.lastorder.sub.end1'], ['char.kai', 'mis.lastorder.sub.end2'], ['char.biao', 'mis.lastorder.sub.end3'], ['char.kai', 'mis.lastorder.sub.end4']];
          const i = Math.floor(c.run.stepT / 3.2);
          if (i > (c.run.data.line as number) - 1 && i < lines.length && c.run.data.line === i) { c.say(lines[i][0], lines[i][1], 3.1); c.run.data.line = i + 1; }
          return c.run.stepT > lines.length * 3.2 + 0.5;
        },
      },
    ],
    complete: (c) => c.message('biao', 'char.biao', 'mis.lastorder.msg.biao2', { shop: (c.run.data.shop as string) || '阿龍雞排' }),
  },
  // ------------------------------------------------------------------ 2 〈夜市逃亡〉 (小芸)
  {
    id: 'nightRun', titleKey: 'mis.nightrun.title', character: 'yun', reward: 2500, requires: 'lastOrder',
    start: { place: 'nightmarket', radius: 8 },
    steps: [
      {
        id: 'car', objKey: 'mis.nightrun.obj.car', checkpoint: true,
        enter: (c) => {
          const p = c.sim.player.pos;
          // the family's old scooter: the passenger rides pillion (載客), small enough to slip through alleys
          if (!(c.sim.player.mode === 'vehicle' && c.sim.player.vehicle)) c.run.data.car = c.spawnVehicleNear('scooter', p.x + 4, p.z, 0);
          else c.run.data.car = c.sim.player.vehicle.id;
          // the passenger waits a block away
          const k = c.place('kunming');
          // the passenger waits on a main road a few blocks from the crowded market streets
          const mains = c.sim.world.roads.segments.filter((sg) => (sg.cls === 'primary' || sg.cls === 'secondary') && !sg.pedOnly);
          let best: [number, number] | null = null, bd = Infinity;
          for (const sg of mains) { const m = sg.pts[Math.floor(sg.pts.length / 2)]; const d = Math.hypot(m[0] - p.x, m[1] - p.z); if (d > 140 && d < 320 && Math.abs(d - 220) < bd) { bd = Math.abs(d - 220); best = [m[0], m[1]]; } }
          c.run.data.pass = best ? onRoad(c, best[0], best[1]) : onRoad(c, k.x, k.z);
          c.run.data.safe = onRoad(c, c.place('redbrick').x, c.place('redbrick').z);
          c.say('char.yun', 'mis.nightrun.sub.yun1', 3.6);
        },
        target: (c) => { const v = c.sim.vehicles.get(c.run.data.car as number); if (!v) return null; const q = v.position(); return [q.x, q.z]; },
        check: (c) => c.sim.player.mode === 'vehicle',
      },
      {
        id: 'pickup', objKey: 'mis.nightrun.obj.pickup', target: (c) => pt(c, 'pass'),
        check: (c) => { const [x, z] = pt(c, 'pass'); return c.near(x, z, 8) && c.speed() < 2.5 && c.sim.player.mode === 'vehicle'; },
      },
      {
        id: 'heat', objKey: 'mis.nightrun.obj.lose', checkpoint: true,
        enter: (c) => {
          c.say('npc.passenger', 'mis.nightrun.sub.pass1', 3.6);
          c.run.data.line = 0;
          c.sim.wanted.setLevel(2);
        },
        vars: (c) => ({ level: c.sim.wanted.level }),
        fail: (c) => {
          const v = c.sim.player.vehicle;
          if (c.sim.player.mode !== 'vehicle') return 'mis.fail.passenger';
          if (c.run.data.line === 0 && c.run.stepT > 4) { c.say('char.yun', 'mis.nightrun.sub.yun2', 3.4); c.run.data.line = 1; }
          if (c.run.data.line === 1 && c.run.stepT > 9) { c.say('npc.passenger', 'mis.nightrun.sub.pass2', 3.8); c.run.data.line = 2; }
          return v && v.damage >= 1 ? 'mis.fail.wrecked' : null;
        },
        check: (c) => c.sim.wanted.level === 0 && c.run.stepT > 5,
      },
      {
        id: 'drop', objKey: 'mis.nightrun.obj.drop', target: (c) => pt(c, 'safe'),
        fail: (c) => { const v = c.sim.player.vehicle; return v && v.damage >= 1 ? 'mis.fail.wrecked' : null; },
        check: (c) => { const [x, z] = pt(c, 'safe'); return c.near(x, z, 10) && c.speed() < 2.5 && c.sim.wanted.level === 0; },
      },
      {
        id: 'end', objKey: 'mis.nightrun.obj.end', target: (c) => pt(c, 'safe'),
        enter: (c) => { c.run.data.line = 0; },
        check: (c) => {
          const lines: [string, string][] = [['npc.passenger', 'mis.nightrun.sub.end1'], ['char.yun', 'mis.nightrun.sub.end2'], ['npc.passenger', 'mis.nightrun.sub.end3']];
          const i = Math.floor(c.run.stepT / 3.2);
          if (i < lines.length && c.run.data.line === i) { c.say(lines[i][0], lines[i][1], 3.1); c.run.data.line = i + 1; }
          return c.run.stepT > lines.length * 3.2 + 0.5;
        },
      },
    ],
    complete: (c) => c.message('yun', 'char.yun', 'mis.nightrun.msg.yun'),
  },
  // ------------------------------------------------------------------ 3 〈龍福寺前〉 (both)
  {
    id: 'temple', titleKey: 'mis.temple.title', character: 'kai', reward: 600, debtPaid: 200000, requires: 'nightRun',
    start: { place: 'kunming', radius: 8 },
    steps: [
      {
        id: 'arrive', objKey: 'mis.temple.obj.arrive', checkpoint: true,
        enter: (c) => {
          c.message('biao', 'char.biao', 'mis.temple.msg.biao1'); c.say('char.kai', 'mis.temple.sub.kai0', 3.4);
          c.run.data.plaza = onRoad(c, c.place('longfu').x, c.place('longfu').z);
          const p = c.sim.player.pos;
          if (c.sim.player.mode !== 'vehicle') c.run.data.bike = c.spawnVehicleNear('scooter', p.x + 3, p.z, c.sim.player.heading);
        },
        target: (c) => pt(c, 'plaza'),
        check: (c) => { const [x, z] = pt(c, 'plaza'); return c.near(x, z, 12) && c.speed() < 2.5; },
      },
      {
        id: 'switch', objKey: 'mis.temple.obj.switch',
        enter: (c) => {
          c.say('char.biao', 'mis.temple.sub.biao1', 4);
          // tonight 小芸 is at the family stall in the night market, on her scooter at the market's edge: switching
          // to her puts the player there (not wherever she was left hours ago, possibly across town)
          if (c.sim.player.active !== 'yun') {
            const nm = c.place('nightmarket'); const env = onRoad(c, nm.x, nm.z); c.run.data.env = env;
            const id = c.spawnVehicleNear('scooter', env[0], env[1], 0); c.run.data.bike2 = id;
            const v = c.sim.vehicles.get(id)!, q = v.position(), y = c.sim.player.chars.yun;
            y.x = q.x; y.y = q.y + 0.6; y.z = q.z; y.heading = v.heading(); y.vehicleId = id;
          }
        },
        check: (c) => c.sim.player.active === 'yun',
      },
      {
        id: 'envelope', objKey: 'mis.temple.obj.envelope', checkpoint: true,
        enter: (c) => {
          c.say('char.yun', 'mis.temple.sub.yun1', 3.6);
          if (!c.run.data.env) { const nm = c.place('nightmarket'); c.run.data.env = onRoad(c, nm.x, nm.z); }
          const p = c.sim.player.pos;
          if (c.sim.player.mode !== 'vehicle') c.run.data.bike2 = c.spawnVehicleNear('scooter', p.x + 3, p.z, c.sim.player.heading);
        },
        target: (c) => pt(c, 'env'),
        check: (c) => { const [x, z] = pt(c, 'env'); return c.near(x, z, 9) && c.speed() < 2.5; },
      },
      {
        id: 'bring', objKey: 'mis.temple.obj.bring', target: (c) => pt(c, 'plaza'),
        enter: (c) => c.say('npc.mom', 'mis.temple.sub.mom1', 4),
        timeLimit: () => 300,
        check: (c) => { const [x, z] = pt(c, 'plaza'); return c.near(x, z, 12) && c.speed() < 2.5; },
      },
      {
        id: 'finale', objKey: 'mis.temple.obj.finale', target: (c) => pt(c, 'plaza'),
        enter: (c) => { c.run.data.line = 0; stageTempleFinale(c); },
        check: (c) => {
          const lines: [string, string][] = [
            ['char.yun', 'mis.temple.sub.end1'], ['char.biao', 'mis.temple.sub.end2'], ['char.kai', 'mis.temple.sub.end3'],
            ['char.biao', 'mis.temple.sub.end4'], ['char.yun', 'mis.temple.sub.end5'], ['char.kai', 'mis.temple.sub.end6'],
          ];
          const i = Math.floor(c.run.stepT / 3.4);
          if (i < lines.length && c.run.data.line === i) { c.say(lines[i][0], lines[i][1], 3.3); c.run.data.line = i + 1; }
          return c.run.stepT > lines.length * 3.4 + 0.5;
        },
      },
    ],
    complete: (c) => { c.message('biao', 'char.biao', 'mis.temple.msg.biao2'); c.message('yun', 'char.yun', 'mis.temple.msg.yun'); },
  },
];
