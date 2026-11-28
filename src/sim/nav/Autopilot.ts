// Driving/walking autopilot that produces ordinary InputFrames (bots, scripted mission runs, playtest automation).
// Follows a GPS route with pure pursuit, slows for corners, traffic, pedestrians and red lights; can flee police.
import type { Sim } from '../Sim';
import { neutralInput, type InputFrame } from '../input';
import { Gps, type GpsRoute } from './Gps';
import { RED, YELLOW } from '../traffic/Signals';
import { wrapAngle, clamp } from '../../core/math';

export interface AutopilotOpts { obeySignals?: boolean; maxSpeed?: number; arriveR?: number;
  /** being chased: filter past slow traffic at once instead of queueing behind it */
  urgent?: boolean }

export class Autopilot {
  readonly gps: Gps;
  route: GpsRoute | null = null;
  private idx = 0;
  private goal: [number, number] | null = null;
  private replanT = 0;
  private stuckT = 0;
  private reverseT = 0;
  private redWait = 0;
  private blockedT = 0;
  private overtakeT = 0;
  opts: Required<AutopilotOpts> = { obeySignals: true, maxSpeed: 16, arriveR: 5, urgent: false };
  /** debug: what limited the target speed this tick */
  limit = '';
  private noRouteT = 0;
  private hornT = 0;
  /** current sideways shift of the pursuit point to pass a pedestrian (+ = left) */
  private passOff = 0;
  /** side of the current overtake (+1 = left, -1 = right) */
  private overtakeSide = -1;

  constructor(private sim: Sim) { this.gps = new Gps(sim.world.roads, sim.query); }

  goTo(x: number, z: number, opts: AutopilotOpts = {}): void {
    this.goal = [x, z]; this.route = null; this.idx = 0; this.replanT = 0;
    this.opts = { obeySignals: opts.obeySignals ?? true, maxSpeed: opts.maxSpeed ?? 16, arriveR: opts.arriveR ?? 5, urgent: opts.urgent ?? false };
  }

  distToGoal(): number { if (!this.goal) return Infinity; const p = this.sim.player.pos; return Math.hypot(p.x - this.goal[0], p.z - this.goal[1]); }

  /** Walk toward a point (short distances: to a vehicle, a marker on the pavement), feeling round walls and building
   *  corners: when the straight line is blocked, take the nearest clear heading, keeping to the side picked last time
   *  so it does not dither at a corner. */
  walk(x: number, z: number, sprint = true): InputFrame {
    const p = this.sim.player.pos; const inp = neutralInput();
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < 0.8) return inp;
    // no straight line (a building in between): follow the pedestrian graph — sidewalks, 騎樓, crossings
    let gx = x, gz = z;
    if (d > 6 && !this.sim.phys.lineOfSight(p.x, 1.0, p.z, x, 1.0, z)) {
      let r = this.wr;
      if (!r || Math.hypot(r.tx - x, r.tz - z) > 2 || r.t <= 0) {
        const a = this.pedNodeNear(p.x, p.z), b = this.pedNodeNear(x, z);
        const path = a >= 0 && b >= 0 ? this.sim.peds.router.route(a, b, { maxExpand: 20000 }) : null;
        const nodes = this.sim.world.roads.pedNodes;
        r = this.wr = { tx: x, tz: z, pts: path ? path.map((i) => [nodes[i].x, nodes[i].z] as [number, number]) : [], i: 0, t: 6 };
      }
      r.t -= 1 / 60;
      // the furthest route point still in sight (cuts corners the graph draws square)
      for (let k = Math.min(r.pts.length - 1, r.i + 6); k > r.i; k--) if (this.sim.phys.lineOfSight(p.x, 1.0, p.z, r.pts[k][0], 1.0, r.pts[k][1])) { r.i = k; break; }
      while (r.i < r.pts.length && Math.hypot(r.pts[r.i][0] - p.x, r.pts[r.i][1] - p.z) < 1.2) r.i++;
      if (r.i < r.pts.length) { gx = r.pts[r.i][0]; gz = r.pts[r.i][1]; }
    } else this.wr = null;
    let yaw = Math.atan2(gx - p.x, gz - p.z);
    const look = Math.min(2, d);
    const clear = (a: number) => this.sim.phys.rayStatic(p.x, p.y, p.z, Math.sin(a), 0, Math.cos(a), look) >= look - 0.05;
    // (only on the way: right at a marker or a vehicle, bumping into something is how a walker knows to stop)
    if (d > 4 && !clear(yaw)) {
      const order = this.walkSide >= 0 ? [1, -1] : [-1, 1];
      search: for (const step of [0.35, 0.7, 1.05, 1.4, 1.75, 2.1]) for (const sgn of order) if (clear(yaw + sgn * step)) { yaw += sgn * step; this.walkSide = sgn; break search; }
    }
    inp.lookYaw = yaw; inp.moveY = 1; inp.sprint = sprint;
    return inp;
  }
  private walkSide = 1;
  private wr: { tx: number; tz: number; pts: [number, number][]; i: number; t: number } | null = null;

  /** The nearest pedestrian-graph node we can walk to in a straight line (not one behind a wall). */
  private pedNodeNear(x: number, z: number): number {
    const nodes = this.sim.world.roads.pedNodes; const cand: [number, number][] = [];
    for (let i = 0; i < nodes.length; i++) { const dx = nodes[i].x - x, dz = nodes[i].z - z; if (Math.abs(dx) < 40 && Math.abs(dz) < 40) cand.push([Math.hypot(dx, dz), i]); }
    cand.sort((a, b) => a[0] - b[0]);
    for (const [, i] of cand.slice(0, 24)) if (this.sim.phys.lineOfSight(x, 1.0, z, nodes[i].x, 1.0, nodes[i].z)) return i;
    return cand.length ? cand[0][1] : -1;
  }

  /** Sideways shift (+ = left, metres) that passes the nearest pedestrian walking/standing in our lane with
   *  ~0.85 m between them and the vehicle's side, limited by the wall / kerb on that side; 0 = nobody to pass. */
  private passOffset(x: number, y: number, z: number, h: number, halfW: number): number {
    const sim = this.sim, fx = Math.sin(h), fz = Math.cos(h);
    let near = Infinity, pLat = 0;
    for (const p of sim.peds.peds) {
      if (p.state === 'fall' || p.state === 'flee') continue;
      const dx = p.x - x, dz = p.z - z;
      if (Math.abs(dx) > 13 || Math.abs(dz) > 13) continue;
      const ahead = dx * fx + dz * fz, lat = dx * fz - dz * fx;
      if (ahead < -1 || ahead > 12 || Math.abs(lat) > halfW + 1.3) continue;
      if (ahead < near) { near = ahead; pLat = lat; }
    }
    if (near === Infinity) return 0;
    const need = halfW + 0.85;                          // vehicle half width + clearance
    const side = pLat >= 0 ? -1 : 1;                    // pass on the side away from them
    const shift = Math.max(0, need - Math.abs(pLat));
    if (shift < 0.05) return 0;
    // room on that side: static geometry (walls, kerbs, parked props) sideways from the vehicle
    const lx = Math.cos(h) * side, lz = -Math.sin(h) * side;
    const room = sim.phys.rayStatic(x, y + 0.3, z, lx, 0, lz, 4) - halfW - 0.35;
    return side * Math.max(0, Math.min(shift, 1.8, room));
  }

  /** One tick of driving input toward the goal. */
  drive(): InputFrame {
    const sim = this.sim, inp = neutralInput();
    const v = sim.player.vehicle;
    if (!v || !this.goal) return inp;
    const pos = v.position(), h = v.heading(), sp = v.speed;
    const dGoal = Math.hypot(this.goal[0] - pos.x, this.goal[1] - pos.z);
    if (dGoal < this.opts.arriveR) { inp.brake = 1; return inp; }
    this.replanT -= 1 / 60;
    const hold = (): InputFrame => { this.limit = 'noroute'; inp.brake = Math.abs(sp) > 0.5 ? 1 : 0; inp.handbrake = Math.abs(sp) <= 0.5; return inp; };
    if (!this.route && this.noRouteT > 0) { this.noRouteT -= 1 / 60; return hold(); }
    if (!this.route || this.replanT <= 0) {
      this.route = this.gps.route(pos.x, pos.z, h, this.goal[0], this.goal[1], !v.def.twoWheel);
      this.idx = 0; this.replanT = 6;
      if (!this.route) {
        // no lane route: only go straight for the last few metres with a clear line; otherwise hold and re-ask soon
        const gx = this.goal[0] - pos.x, gz = this.goal[1] - pos.z;
        const clear = sim.phys.rayStatic(pos.x, pos.y + 0.3, pos.z, gx / (dGoal || 1), 0, gz / (dGoal || 1), dGoal) >= dGoal;
        if (dGoal > 30 || !clear) { this.noRouteT = 1; return hold(); }
        this.route = { pts: [[pos.x, pos.z], this.goal], lanes: [], length: dGoal };
      }
    }
    const pts = this.route.pts;
    // advance along the route
    // (also skip a point we have already passed — otherwise pure pursuit can orbit a point inside its turning circle)
    while (this.idx < pts.length - 1) {
      const a = pts[this.idx], b = pts[this.idx + 1];
      const da = Math.hypot(a[0] - pos.x, a[1] - pos.z);
      const behind = (a[0] - pos.x) * Math.sin(h) + (a[1] - pos.z) * Math.cos(h) < 0;
      const passed = da < 12 && behind && (pos.x - a[0]) * (b[0] - a[0]) + (pos.z - a[1]) * (b[1] - a[1]) > 0;
      if (da < 3 + Math.abs(sp) * 0.3 || passed) this.idx++; else break;
    }
    // off-route: replan soon
    if (Math.hypot(pts[this.idx][0] - pos.x, pts[this.idx][1] - pos.z) > 25) this.replanT = Math.min(this.replanT, 0.5);
    // pure pursuit look-ahead
    const look = 3.5 + Math.abs(sp) * 0.55;
    let ax = pts[this.idx][0], az = pts[this.idx][1], acc = Math.hypot(ax - pos.x, az - pos.z), j = this.idx;
    while (acc < look && j < pts.length - 1) { acc += Math.hypot(pts[j + 1][0] - pts[j][0], pts[j + 1][1] - pts[j][1]); j++; ax = pts[j][0]; az = pts[j][1]; }
    // stuck behind a stalled car/scooter for a while: swing out ~2 m to the left and pass
    if (this.overtakeT > 0) { this.overtakeT -= 1 / 60; const sd = this.overtakeSide; ax += Math.cos(h) * sd * 2.2; az -= Math.sin(h) * sd * 2.2; }
    // someone walking in our lane (no pavement in the lanes): swing wide and pass with a metre to spare, like a rider
    // would, instead of trailing them at walking pace — as far as the wall / kerb on that side allows
    {
      const want0 = this.passOffset(pos.x, pos.y, pos.z, h, v.def.half[0]);
      this.passOff += clamp(want0 - this.passOff, -2.5 / 60, 2.5 / 60);
      if (Math.abs(this.passOff) > 0.02) { ax += Math.cos(h) * this.passOff; az -= Math.sin(h) * this.passOff; }
    }
    const want = Math.atan2(ax - pos.x, az - pos.z);
    const dh = wrapAngle(want - h);
    // + steer = right turn = decreasing heading
    inp.steer = clamp(-dh * (v.def.twoWheel ? 2.2 : 1.8), -1, 1);
    // target speed: corners ahead, arrival, traffic, pedestrians, signals
    let vt = this.opts.maxSpeed;
    // corner ahead: compare chord directions over 0–10, 10–20, 20–32 m (robust to small polyline zigzags)
    const at = (dAhead: number): [number, number] => {
      let acc2 = 0, k = this.idx, px = pos.x, pz = pos.z;
      while (k < pts.length) { const L = Math.hypot(pts[k][0] - px, pts[k][1] - pz); if (acc2 + L >= dAhead) { const t = (dAhead - acc2) / (L || 1); return [px + (pts[k][0] - px) * t, pz + (pts[k][1] - pz) * t]; } acc2 += L; px = pts[k][0]; pz = pts[k][1]; k++; }
      return [px, pz];
    };
    const c0 = at(0), c1 = at(10), c2 = at(20), c3 = at(32);
    const ang = (p: [number, number], q: [number, number]) => Math.atan2(q[0] - p[0], q[1] - p[1]);
    const t1 = Math.abs(wrapAngle(ang(c1, c2) - ang(c0, c1))), t2 = Math.abs(wrapAngle(ang(c2, c3) - ang(c1, c2))) * 0.7;
    const turnAhead = Math.max(t1, t2);
    const lim = (val: number, why: string) => { if (val < vt) { vt = val; this.limit = why; } };
    this.limit = 'max';
    lim(turnAhead > 1.1 ? 5.5 : turnAhead > 0.7 ? 8 : turnAhead > 0.4 ? 11 : vt, 'corner');
    if (Math.abs(dh) > 0.6) lim(5, 'heading');
    lim(Math.sqrt(2 * 3.5 * Math.max(0, dGoal - this.opts.arriveR * 0.5)) + 1, 'arrive');
    const fx = Math.sin(h), fz = Math.cos(h);
    const halfW = v.def.half[0] + 0.5;
    // static obstacles along the steering direction (corner clipping into an alley, dead ends)
    const wallD = sim.phys.rayStatic(pos.x, pos.y + 0.2, pos.z, Math.sin(want), 0, Math.cos(want), 14);
    if (wallD < 14) lim(Math.max(0.8, (wallD - 1.2) * 0.9), 'wall');
    // traffic in our corridor — along the current heading and, while turning, along where we are steering to
    const dirs: [number, number][] = [[fx, fz]];
    if (Math.abs(dh) > 0.3) dirs.push([Math.sin(want), Math.cos(want)]);
    for (const a of sim.traffic.agents) {
      if (a.dead) continue;
      const dx = a.x - pos.x, dz = a.z - pos.z;
      if (Math.abs(dx) > 30 || Math.abs(dz) > 30) continue;
      // overtaking a stalled vehicle: ignore it while we swing past on the left — but never a police unit (it is there
      // to stop us) and never one we are about to touch
      if (this.overtakeT > 0 && a.v < 1 && !a.scripted && Math.hypot(dx, dz) > a.spec.len / 2 + 2.5) continue;
      // right behind it and pulling out: judge it only along where we are steering (we creep out beside it)
      const pullOut = this.overtakeT > 0 && a.v < 1 && !a.scripted && dirs.length > 1;
      for (const [ux, uz] of pullOut ? dirs.slice(1) : dirs) {
        const ahead = dx * ux + dz * uz, lat = Math.abs(dx * uz - dz * ux);
        const gap = ahead - a.spec.len / 2 - v.def.half[2];
        // keep a gap we can stop in if the one ahead stops dead (5 m/s²), never closer than ~3.5 m; use its speed along
        // our heading (an oncoming car closes the gap, it does not open it)
        const va = a.v * Math.cos(a.h - h);
        if (ahead > 0 && gap < 28 && lat < halfW + a.spec.halfW) lim(Math.max(0, Math.min(va * 0.9 + (gap - 3.5) * 0.55, Math.max(0, va) + Math.sqrt(2 * 5 * Math.max(0, gap - 3)) + Math.min(0, va))), 'traffic:' + a.kind + (a.scripted ? '*' : ''));
      }
    }
    // night markets and pedestrian streets: walking pace territory
    if (sim.query.inZone(pos.x, pos.z, 'nightmarket') || sim.query.inZone(pos.x, pos.z, 'pedestrian')) lim(4, 'zone');   // under the crowd-riding threshold (4.5 m/s)
    const pedLook = 10 + Math.abs(sp) * 1.3;
    for (const p of sim.peds.peds) {
      if (p.state === 'fall') continue;
      // where will this pedestrian be in ~0.8 / 1.6 s? (fleeing people dart across the street)
      const pv = p.state === 'walk' || p.state === 'flee' ? p.speed : 0;
      const pts2: [number, number][] = [[p.x, p.z]];
      for (const tt of [0.8, 1.6]) pts2.push([p.x + Math.sin(p.heading) * pv * tt, p.z + Math.cos(p.heading) * pv * tt]);
      for (const [x, z] of pts2) {
        const dx = x - pos.x, dz = z - pos.z;
        if (Math.abs(dx) > pedLook || Math.abs(dz) > pedLook) continue;
        const ahead = dx * fx + dz * fz, lat = Math.abs(dx * fz - dz * fx);
        // never faster than we can stop short of them (4.5 m/s²); creep (≤ 2 m/s) through crowds — pedestrians step aside
        // for slow scooters; stop only when someone is right there
        if (ahead > 0 && ahead < pedLook && lat < halfW + 0.8) {
          // in our path (or about to be): creep, stop only when they are right there; beside it with ~1 m to spare:
          // pass at a careful ~10 km/h (under 3 m/s anyone brushed still hops aside)
          if (lat < v.def.half[0] + 0.5) lim(ahead < 1.6 ? 0 : Math.max(Math.min(2.0, ahead * 0.6), Math.sqrt(2 * 4.5 * Math.max(0, ahead - 3))), 'ped:' + p.state);
          else lim(Math.max(2.9, Math.sqrt(2 * 4.5 * Math.max(0, ahead - 3))), 'ped:pass');
        }
      }
    }
    if (this.opts.obeySignals) {
      const nl = sim.query.nearestLane(pos.x, pos.z, 2.5);
      if (nl) {
        const stop = sim.traffic.stopLine(nl.lane.id);
        const node = sim.world.roads.nodes[nl.lane.to];
        if (stop >= 0 && node.signal >= 0 && nl.lane.out.length) {
          // the signal group of the connection we will actually take (from the route), else the straight one
          const net = sim.world.roads;
          const li = this.route?.lanes.indexOf(nl.lane.id) ?? -1;
          const nextLane = li >= 0 ? this.route!.lanes[li + 1] : -1;
          const conn = nl.lane.out.map((ci) => net.connections[ci]).find((c) => c.to === nextLane) ?? nl.lane.out.map((ci) => net.connections[ci]).find((c) => c.turn === 'S') ?? net.connections[nl.lane.out[0]];
          const g = conn.group;
          const st = sim.signals.get(node.signal, g);
          const toStop = stop - nl.s;
          if (toStop > -0.5 && toStop < 35 && (st === RED || (st === YELLOW && toStop > sp * 1.2)) && this.redWait < 75) { lim(Math.max(0, (toStop - 1.5) * 0.7), 'signal'); if (Math.abs(sp) < 0.5) this.redWait += 1 / 60; }
          else if (st !== RED) this.redWait = 0;
        }
      }
    }
    // queued behind a stalled vehicle (or, under pursuit, any slow one that isn't police): swing out and pass — on the
    // right between it and the kerb like Taipei scooters do, on the left (oncoming side) only when the right is walled
    const urgent = this.opts.urgent && this.limit.startsWith('traffic') && !this.limit.startsWith('traffic:police') && vt < Math.min(7, this.opts.maxSpeed * 0.6);
    if ((Math.abs(sp) < 0.5 && this.limit.startsWith('traffic')) || urgent) this.blockedT += 1 / 60; else this.blockedT = Math.max(0, this.blockedT - 1 / 30);
    if (this.blockedT > (urgent ? 0.4 : 3) && this.overtakeT <= 0) {
      this.overtakeT = 3.5; this.blockedT = 0;
      const lx = Math.cos(h), lz = -Math.sin(h);
      const roomL = sim.phys.rayStatic(pos.x, pos.y + 0.3, pos.z, lx, 0, lz, 5), roomR = sim.phys.rayStatic(pos.x, pos.y + 0.3, pos.z, -lx, 0, -lz, 5);
      this.overtakeSide = roomR >= 2.2 || roomR >= roomL ? -1 : 1;
    }
    // stuck (wedged on a kerb, a wall corner or a parked car): back up a little and replan
    const wall = sim.phys.rayStatic(pos.x, pos.y + 0.1, pos.z, fx, 0, fz, 3);
    if (Math.abs(sp) < 0.4 && (vt > 2 || wall < 1.6)) this.stuckT += 1 / 60; else this.stuckT = Math.max(0, this.stuckT - 1 / 30);
    if (this.stuckT > 2.5) { this.reverseT = 1.2; this.stuckT = 0; this.replanT = 0.3; }
    if (this.reverseT > 0) { this.reverseT -= 1 / 60; inp.brake = 1; inp.throttle = 0; inp.steer = -inp.steer; return inp; }
    if (sp < vt - 0.3) inp.throttle = clamp((vt - sp) * 0.45 + 0.25, 0, 1);
    else if (sp > vt + 0.4) inp.brake = clamp((sp - vt) * 0.35, 0, 1);
    // people in the way at walking pace: a short toot, like any Taipei rider (they step aside)
    if (this.limit.startsWith('ped:') && Math.abs(sp) < 4) { this.hornT += 1 / 60; inp.horn = (this.hornT % 1.2) < 0.15; } else this.hornT = 0;
    return inp;
  }
}
