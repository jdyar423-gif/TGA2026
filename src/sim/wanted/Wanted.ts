// Witness-based wanted system (pillar 3): crimes only add heat when a witness reports them, a CCTV camera sees
// them, or a police officer sees them. Heat -> level 1–3, police dispatch and pursuit, hiding decay, memory, arrest.
import type { Sim, SimSystem } from '../Sim';
import type { InputFrame } from '../input';
import type { Agent } from '../traffic/Traffic';
import { DT, clamp, wrapAngle } from '../../core/math';
import { PoliceRouter } from './PoliceRouter';
import type { Vec2 } from '../world/types';

export type CrimeKind = 'hitPed' | 'hitVehicle' | 'steal' | 'shove' | 'arcadeRide' | 'redLight' | 'wrongWay' | 'reckless';
export const CRIME_SEVERITY: Record<CrimeKind, number> = { hitPed: 2, hitVehicle: 2, steal: 2, shove: 1, arcadeRide: 1, redLight: 1, wrongWay: 1, reckless: 1 };

export interface Crime { id: number; kind: CrimeKind; severity: number; x: number; z: number; t: number; witnesses: number[]; reported: boolean; cctv: boolean; filmed: boolean }
interface Witness { pedId: number; crimeId: number; timer: number; x: number; z: number; scared: boolean; d0: number }

export const LEVEL_HEAT = [0, 10, 40, 75];
export const WITNESS_RANGE = 35;

export interface WantedSave {
  heat: number; level: number; lastSeen: [number, number] | null; sinceSeen: number; searching: boolean; dispatchT: number;
  memory: { vehicleId: number; character: string; offenses: number };
  stats: { reports: number; unwitnessed: number; arrests: number; evasions: number };
  lastCrimeT: Partial<Record<CrimeKind, number>>;
}

export class WantedSystem implements SimSystem {
  readonly name = 'wanted';
  heat = 0;
  level = 0;
  lastSeen: [number, number] | null = null;
  sinceSeen = 999;
  searching = false;
  crimes: Crime[] = [];
  private witnesses: Witness[] = [];
  private cctvTimers: { crimeId: number; timer: number }[] = [];
  readonly police: Agent[] = [];
  private dispatchT = 0;
  memory = { vehicleId: -1 as number, character: '' as string, offenses: 0 };
  private bustT = 0;
  private cctv: { x: number; z: number }[] = [];
  /** debug/test toggle: when false, police never complete an arrest */
  arrestsEnabled = true;
  private lastCrimeT: Partial<Record<CrimeKind, number>> = {};
  stats = { reports: 0, unwitnessed: 0, arrests: 0, evasions: 0 };
  readonly router: PoliceRouter;
  private routes = new Map<number, { pts: Vec2[]; i: number; t: number; tgt: [number, number]; stuck: number }>();
  private losT = new Map<number, { t: number; los: boolean }>();
  /** per unit: seconds held up nose-to-nose by stopped civilian traffic, and the time left squeezing through it */
  private jam = new Map<number, { t: number; pass: number }>();

  constructor(private sim: Sim) {
    this.router = new PoliceRouter(sim.world.roads);
    for (const c of sim.world.chunks.values()) for (const p of c.props) if (p.kind === 'cctv') this.cctv.push({ x: p.x, z: p.z });
  }

  /** Report a crime at (x,z). Returns the crime (heat is added only when someone/something reports it). */
  commit(kind: CrimeKind, x: number, z: number, severityOverride?: number): Crime | null {
    const sim = this.sim;
    const t = sim.tick * DT;
    // de-bounce repeated minor offences (riding along an arcade is one offence, not 60 per second)
    const minGap = kind === 'arcadeRide' || kind === 'reckless' || kind === 'wrongWay' ? 20 : kind === 'redLight' ? 8 : 0.6;
    if (t - (this.lastCrimeT[kind] ?? -99) < minGap) return null;
    this.lastCrimeT[kind] = t;
    const crime: Crime = { id: sim.newId(), kind, severity: severityOverride ?? CRIME_SEVERITY[kind], x, z, t, witnesses: [], reported: false, cctv: false, filmed: false };
    this.crimes.push(crime);
    if (this.crimes.length > 40) this.crimes.shift();
    sim.emit({ type: 'crime', crime: kind, severity: crime.severity, x, z, id: crime.id });
    // police who see it: immediate heat
    for (const p of this.police) {
      if (Math.hypot(p.x - x, p.z - z) < 45 && sim.phys.lineOfSight(p.x, 1.5, p.z, x, 1.2, z)) { this.report(crime, 'police'); return crime; }
    }
    for (const a of sim.traffic.agents) {
      if ((a.kind === 'police' || a.kind === 'policeScooter') && Math.hypot(a.x - x, a.z - z) < 45 && sim.phys.lineOfSight(a.x, 1.5, a.z, x, 1.2, z)) { this.report(crime, 'police'); return crime; }
    }
    // pedestrian witnesses within range with line of sight
    for (const ped of sim.peds.peds) {
      if (ped.state === 'fall') continue;
      const d = Math.hypot(ped.x - x, ped.z - z);
      if (d > WITNESS_RANGE) continue;
      if (!sim.phys.lineOfSight(ped.x, 1.6, ped.z, x, 1.0, z)) continue;
      crime.witnesses.push(ped.id);
      this.witnesses.push({ pedId: ped.id, crimeId: crime.id, timer: sim.rng.range(4, 10), x, z, scared: false, d0: Math.hypot(ped.x - sim.player.pos.x, ped.z - sim.player.pos.z) });
      sim.emit({ type: 'witness', crimeId: crime.id, pedId: ped.id });
      // some witnesses film it (feeds the 鄉民 forum), others flee
      if (sim.rng.chance(0.35)) { ped.state = 'film'; ped.timer = sim.rng.range(5, 15); ped.heading = Math.atan2(x - ped.x, z - ped.z); crime.filmed = true; sim.emit({ type: 'pedFilm', pedId: ped.id, crimeId: crime.id }); }
      else if (d < 14 && sim.rng.chance(0.5)) { ped.state = 'flee'; ped.timer = sim.rng.range(2, 4); }
    }
    // CCTV at signalised junctions
    for (const c of this.cctv) {
      if (Math.hypot(c.x - x, c.z - z) < 32 && sim.phys.lineOfSight(c.x, 6, c.z, x, 1.2, z)) { crime.cctv = true; this.cctvTimers.push({ crimeId: crime.id, timer: 2 }); break; }
    }
    if (!crime.witnesses.length && !crime.cctv) this.stats.unwitnessed++;
    return crime;
  }

  private report(crime: Crime, by: 'ped' | 'cctv' | 'police'): void {
    if (crime.reported && by !== 'police') return;
    crime.reported = true;
    const add = crime.severity * (by === 'police' ? 16 : 12) * (1 + Math.min(0.5, this.memory.offenses * 0.1));
    this.heat = clamp(this.heat + add, 0, 100);
    this.lastSeen = [crime.x, crime.z];
    this.sinceSeen = by === 'police' ? 0 : Math.min(this.sinceSeen, 3);
    this.stats.reports++;
    this.sim.emit({ type: 'report', crimeId: crime.id, by, heat: this.heat });
    const pv = this.sim.player.vehicle;
    this.memory.vehicleId = pv ? pv.id : -1;
    this.memory.character = this.sim.player.active;
    this.updateLevel();
  }

  private updateLevel(): void {
    let lv = 0;
    for (let i = 1; i < LEVEL_HEAT.length; i++) if (this.heat >= LEVEL_HEAT[i]) lv = i;
    if (lv !== this.level) {
      const prev = this.level;
      this.level = lv;
      this.sim.emit({ type: 'wantedLevel', level: lv, prev });
      if (lv > prev && prev === 0) {
        // response time shrinks for repeat offenders (police memory)
        this.dispatchT = Math.max(1.5, 6 - this.memory.offenses * 1.2);
        this.memory.offenses++;
      }
      if (lv === 0 && prev > 0 && !this.quiet) { this.stats.evasions++; this.sim.emit({ type: 'toast', key: 'toast.evaded' }); }
    }
  }

  /** CCTV camera positions (minimap). */
  get cameras(): readonly { x: number; z: number }[] { return this.cctv; }

  /** Debug: force a level (also records the player's current vehicle/character as last seen). */
  setLevel(lv: number): void {
    this.heat = lv > 0 ? LEVEL_HEAT[lv] + 5 : 0;
    if (lv > 0) {
      const p = this.sim.player.pos; this.lastSeen = [p.x, p.z]; this.sinceSeen = 0;
      this.memory.vehicleId = this.sim.player.vehicle ? this.sim.player.vehicle.id : -1;
      this.memory.character = this.sim.player.active;
    }
    this.updateLevel();
  }
  /** Drop all heat at once (arrest, knock-out, debug): that is not an evasion — no 「甩掉警察了」 toast. */
  private quiet = false;
  clear(): void { this.heat = 0; this.quiet = true; this.updateLevel(); this.quiet = false; this.lastSeen = null; for (const p of this.police.splice(0)) this.sim.traffic.despawn(p); this.witnesses.length = 0; this.cctvTimers.length = 0; this.routes.clear(); this.losT.clear(); this.jam.clear(); this.bustT = 0; }

  step(sim: Sim, _input: InputFrame): void {
    void _input;
    // witnesses phone it in after a delay unless they wandered off / got despawned
    const pp0 = sim.player.pos;
    for (let i = this.witnesses.length - 1; i >= 0; i--) {
      const w = this.witnesses[i];
      w.timer -= DT;
      // walking right up to a witness before they call scares them off ("我什麼都沒看到！")
      if (!w.scared && (sim.tick & 7) === (i & 7)) {
        const ped = sim.peds.peds.find((p) => p.id === w.pedId);
        if (ped && ped.state !== 'fall' && Math.hypot(ped.x - pp0.x, ped.z - pp0.z) < Math.min(4.5, w.d0 - 2)) {
          w.scared = true; ped.state = 'flee'; ped.timer = 3; ped.fearX = pp0.x; ped.fearZ = pp0.z;
          sim.emit({ type: 'subtitle', speaker: 'npc.witness', key: `bark.scared.${sim.rng.int(0, 3)}`, duration: 2.5 });
        }
      }
      if (w.timer > 0) continue;
      this.witnesses.splice(i, 1);
      const ped = sim.peds.peds.find((p) => p.id === w.pedId);
      const crime = this.crimes.find((c) => c.id === w.crimeId);
      if (!ped || !crime || ped.state === 'fall') continue;
      if (w.scared) continue;
      if (Math.hypot(ped.x - w.x, ped.z - w.z) > 60) continue;
      this.report(crime, 'ped');
    }
    for (let i = this.cctvTimers.length - 1; i >= 0; i--) {
      const c = this.cctvTimers[i]; c.timer -= DT;
      if (c.timer <= 0) { this.cctvTimers.splice(i, 1); const crime = this.crimes.find((x) => x.id === c.crimeId); if (crime) this.report(crime, 'cctv'); }
    }
    const pp = sim.player.pos;
    // police line of sight to the player
    let seen = false;
    for (const p of this.police) {
      if (Math.hypot(p.x - pp.x, p.z - pp.z) < 55 && sim.phys.lineOfSight(p.x, 1.6, p.z, pp.x, 1.0, pp.z)) { seen = true; break; }
    }
    if (this.level > 0) {
      if (seen) { this.sinceSeen = 0; this.lastSeen = [pp.x, pp.z]; this.searching = false; }
      else { this.sinceSeen += DT; this.searching = this.sinceSeen > 4; }
      // hiding: out of sight for 15 s -> heat decays (faster if they lost track of your vehicle)
      if (this.sinceSeen > 15) {
        const pv = sim.player.vehicle;
        const switched = (pv ? pv.id : -1) !== this.memory.vehicleId || sim.player.active !== this.memory.character;
        const rain = sim.clock.weather.rain > 0.5 ? 1.25 : 1;
        this.heat = Math.max(0, this.heat - DT * 3.2 * (switched ? 2 : 1) * rain);
        this.updateLevel();
      }
      this.dispatch(sim);
      this.arrestCheck(sim);
    } else if (this.heat > 0) {
      // below level 1 nobody is looking for you: residual heat fades
      this.heat = Math.max(0, this.heat - DT * 3.2);
    }
    this.drivePolice(sim);
  }

  // ------------------------------------------------------------------ police
  private dispatch(sim: Sim): void {
    this.dispatchT -= DT;
    if (this.dispatchT > 0) return;
    const rain = sim.clock.weather.rain > 0.5;
    const want = [0, 1, 3, 5][this.level];
    this.police.splice(0, this.police.length, ...this.police.filter((p) => !p.dead));
    if (this.police.length >= want) { this.dispatchT = 1; return; }
    this.dispatchT = Math.max(2, 8 - this.memory.offenses * 1.5);
    const target = this.lastSeen ?? [sim.player.pos.x, sim.player.pos.z];
    // spawn on a lane 110–240 m away, on the connected road network
    const net = sim.world.roads;
    const cands: { lane: number; x: number; z: number; alley: boolean }[] = [];
    for (const lane of net.lanes) {
      const seg = net.segments[lane.seg];
      if (seg.cls === 'service' || seg.cls === 'pedestrian' || seg.pedOnly) continue;
      const p = lane.pts[Math.floor(lane.pts.length / 2)];
      const d = Math.hypot(p[0] - target[0], p[1] - target[1]);
      if (d < 110 || d > 240) continue;
      // never pop a unit in next to the player (the last-seen point can be far behind where they are now)
      if (Math.hypot(p[0] - sim.player.pos.x, p[1] - sim.player.pos.z) < 90) continue;
      cands.push({ lane: lane.id, x: p[0], z: p[1], alley: seg.cls === 'alley' });
    }
    for (let tries = 0; tries < 40 && cands.length; tries++) {
      const c = cands[sim.rng.int(0, cands.length - 1)];
      const lane = net.lanes[c.lane];
      // level 3: box the player in — new units come from a different side than the ones already chasing
      if (this.level >= 3 && this.police.length && tries < 30) {
        const b = Math.atan2(c.x - target[0], c.z - target[1]);
        if (this.police.some((q) => Math.abs(wrapAngle(Math.atan2(q.x - target[0], q.z - target[1]) - b)) < 1.3)) continue;
      }
      const scooter = !rain && (c.alley || sim.rng.chance(0.35));
      if (!this.router.reachable(lane.seg, scooter)) continue;
      const a = sim.traffic.spawnOnLane(lane.id, sim.traffic.paths.lane[lane.id].len / 2, scooter ? 'policeScooter' : 'police', true);
      a.v = 8;
      this.police.push(a);
      sim.emit({ type: 'policeSpawn', id: a.id, kind: a.kind });
      sim.emit({ type: 'sfx', name: 'siren_start', x: a.x, y: 1, z: a.z, intensity: 1 });
      return;
    }
    this.dispatchT = 0.5; // nothing suitable this time: retry soon
  }

  /** Police units drive straight-line pursuit with building avoidance (kinematic, ignore signals). */
  private drivePolice(sim: Sim): void {
    const pp = sim.player.pos;
    for (let i = this.police.length - 1; i >= 0; i--) if (this.police[i].dead) { this.routes.delete(this.police[i].id); this.losT.delete(this.police[i].id); this.jam.delete(this.police[i].id); this.police.splice(i, 1); }
    const rain = sim.clock.weather.rain > 0.5 ? 0.85 : 1;
    const pv = sim.player.mode === 'vehicle' ? sim.player.vehicle : null;
    for (const a of this.police) {
      if (a.dead || !a.scripted) continue;
      a.px = a.x; a.pz = a.z; a.ph = a.h;
      // stood down: drive away from the player and disappear out of view
      if (this.level === 0) {
        const away = Math.atan2(a.x - pp.x, a.z - pp.z);
        a.h = wrapAngle(a.h + clamp(wrapAngle(away - a.h), -1.5 * DT, 1.5 * DT));
        a.v = Math.min(a.v + 3 * DT, 11);
        const nx = a.x + Math.sin(a.h) * a.v * DT, nz = a.z + Math.cos(a.h) * a.v * DT;
        if (!sim.query.buildingAt(nx, nz)) { a.x = nx; a.z = nz; }
        if (Math.hypot(a.x - pp.x, a.z - pp.z) > 90) sim.traffic.despawn(a);
        if (a.body && !a.dead) { a.body.setNextKinematicTranslation({ x: a.x, y: a.spec.h / 2, z: a.z }); a.body.setNextKinematicRotation({ x: 0, y: Math.sin(a.h / 2), z: 0, w: Math.cos(a.h / 2) }); }
        continue;
      }
      const tgt: [number, number] = this.sinceSeen < 4 ? [pp.x, pp.z] : this.lastSeen ?? [pp.x, pp.z];
      const dist = Math.hypot(tgt[0] - a.x, tgt[1] - a.z);
      const scooter = a.kind === 'policeScooter';
      // direct chase when close with line of sight (cached 0.25 s), otherwise follow a road route
      let L = this.losT.get(a.id);
      if (!L || L.t <= 0) { L = { t: 0.25, los: dist < 40 && sim.phys.lineOfSight(a.x, 1.2, a.z, tgt[0], 1.0, tgt[1]) }; this.losT.set(a.id, L); }
      L.t -= DT;
      let aimX = tgt[0], aimZ = tgt[1], cornerSlow = 1;
      if (!L.los) {
        let r = this.routes.get(a.id);
        if (!r || r.t <= 0 || Math.hypot(r.tgt[0] - tgt[0], r.tgt[1] - tgt[1]) > 20) {
          r = { pts: this.router.route(a.x, a.z, tgt[0], tgt[1], scooter), i: 0, t: 2 + sim.rng.range(0, 1), tgt, stuck: r ? r.stuck : 0 };
          this.routes.set(a.id, r);
        }
        r.t -= DT;
        const pts = r.pts;
        // advance along the route: skip points we are close to or that a later point supersedes
        while (r.i < pts.length - 1 && Math.hypot(pts[r.i][0] - a.x, pts[r.i][1] - a.z) < 3 + a.v * 0.25) r.i++;
        aimX = pts[r.i][0]; aimZ = pts[r.i][1];
        if (r.i < pts.length - 1) {
          const nx = pts[r.i + 1][0] - aimX, nz = pts[r.i + 1][1] - aimZ;
          const dCorner = Math.hypot(aimX - a.x, aimZ - a.z);
          const turn = Math.abs(wrapAngle(Math.atan2(nx, nz) - Math.atan2(aimX - a.x, aimZ - a.z)));
          if (turn > 0.5 && dCorner < 8 + a.v * 0.9) cornerSlow = turn > 1.2 ? 0.42 : 0.65;
        }
      }
      let want = Math.atan2(aimX - a.x, aimZ - a.z);
      // avoid buildings: probe ahead, steer to the clearer side
      const probe = (h: number, d: number) => { const x = a.x + Math.sin(h) * d, z = a.z + Math.cos(h) * d; return sim.query.buildingAt(x, z) ? 0 : 1; };
      const look = 3 + a.v * 0.5;
      if (!probe(want, look)) {
        for (const off of [0.4, -0.4, 0.8, -0.8, 1.3, -1.3]) if (probe(want + off, look) && probe(want + off, look * 0.5)) { want += off; break; }
      }
      // traffic ahead: follow it, and squeeze past on the left when it is crawling
      let follow = Infinity;
      const fx = Math.sin(a.h), fz = Math.cos(a.h);
      // siren on: after 2 s nose-to-nose with stopped civilian traffic (two queues facing each other in a narrow
      // street) the civilians make way — the unit squeezes through for a few seconds instead of a permanent standoff
      let jm = this.jam.get(a.id); if (!jm) { jm = { t: 0, pass: 0 }; this.jam.set(a.id, jm); }
      if (jm.pass > 0) jm.pass -= DT;
      let civBlock = false;
      for (const o of sim.traffic.agents) {
        if (o === a || o.dead) continue;
        if (jm.pass > 0 && !o.scripted) continue;
        const dx = o.x - a.x, dz = o.z - a.z;
        if (Math.abs(dx) > 14 || Math.abs(dz) > 14) continue;
        const ahead = dx * fx + dz * fz, lat = dx * fz - dz * fx;
        const halfW = (scooter ? 0.4 : 0.9) + (o.kind === 'scooter' ? 0.4 : 0.9);
        if (ahead > 0 && ahead < 12 && Math.abs(lat) < halfW) {
          follow = Math.min(follow, o.v + Math.max(0, ahead - 5) * 0.8);
          if (o.v < 4 && ahead < 9) want += lat > 0 ? 0.35 : -0.35;
          if (!o.scripted && o.v < 0.5 && ahead < 7) civBlock = true;
        }
      }
      if (civBlock && a.v < 0.5) { jm.t += DT; if (jm.t > 2) { jm.t = 0; jm.pass = 3; } } else jm.t = Math.max(0, jm.t - DT);
      // people on the road: police slow down for them too (cars can't plough through a night market crowd)
      for (const pd of sim.peds.peds) {
        const dx = pd.x - a.x, dz = pd.z - a.z;
        if (Math.abs(dx) > 12 || Math.abs(dz) > 12 || pd.state === 'fall') continue;
        const ahead = dx * fx + dz * fz, lat = Math.abs(dx * fz - dz * fx);
        if (ahead > 0 && ahead < 11 && lat < (scooter ? 0.8 : 1.4)) follow = Math.min(follow, Math.max(scooter ? 1.5 : 0.8, (ahead - 2.2) * 0.9));
      }
      const turnRate = a.kind === 'policeScooter' ? 2.6 : 1.7;
      const dh = wrapAngle(want - a.h);
      a.h = wrapAngle(a.h + clamp(dh, -turnRate * DT, turnRate * DT));
      const vmax = (a.kind === 'policeScooter' ? 17 : 19) * rain * (this.level >= 3 ? 1.1 : 1);
      const close = dist < 7 ? Math.max(0, (dist - 3.5) / 3.5) : 1;
      // pull up behind the suspect instead of ramming: never faster than we can stop in the gap (6 m/s²), plus however
      // fast the suspect is pulling away from us
      const ux = (tgt[0] - a.x) / (dist || 1), uz = (tgt[1] - a.z) / (dist || 1);
      const away = pv ? Math.max(0, pv.preVx * ux + pv.preVz * uz) : 0;
      const stopV = Math.sqrt(2 * 6 * Math.max(0, dist - 4.5)) + away;
      // inside a 徒步區 / night-market crowd the police crawl too: ducking into one is a real escape route
      const crowdCap = sim.query.inZone(a.x, a.z, 'pedestrian') || sim.query.inZone(a.x, a.z, 'nightmarket') ? (scooter ? 5.5 : 3.5) : Infinity;
      const vt = Math.min(follow, stopV, crowdCap, vmax * close * cornerSlow * (Math.abs(dh) > 1.2 ? 0.4 : 1));
      a.v += clamp(vt - a.v, -8 * DT, 4.5 * DT);
      const nx = a.x + Math.sin(a.h) * a.v * DT, nz = a.z + Math.cos(a.h) * a.v * DT;
      if (!sim.query.buildingAt(nx, nz)) { a.x = nx; a.z = nz; }
      else { a.v *= 0.3; const r = this.routes.get(a.id); if (r) r.t = 0; }
      // stuck (wedged on a corner, blocked street): re-route, and after a while quietly replace the unit off-screen
      const rr = this.routes.get(a.id);
      if (rr) {
        if (a.v < 1 && dist > 12) rr.stuck += DT; else rr.stuck = Math.max(0, rr.stuck - DT);
        if (rr.stuck > 3 && rr.t > 0.5) rr.t = 0;
        if (rr.stuck > 9 && Math.hypot(a.x - pp.x, a.z - pp.z) > 50) { sim.traffic.despawn(a); this.dispatchT = Math.min(this.dispatchT, 1); }
      }
      if (a.body) { a.body.setNextKinematicTranslation({ x: a.x, y: a.spec.h / 2, z: a.z }); a.body.setNextKinematicRotation({ x: 0, y: Math.sin(a.h / 2), z: 0, w: Math.cos(a.h / 2) }); }
    }
  }

  private arrestCheck(sim: Sim): void {
    const p = sim.player;
    const pos = p.pos;
    const speed = p.mode === 'vehicle' && p.vehicle ? Math.abs(p.vehicle.speed) : p.speed;
    // a unit right next to us — or one pulled up within ~9 m that can see us (the officer walks over)
    const near = this.police.some((a) => {
      const d = Math.hypot(a.x - pos.x, a.z - pos.z);
      return d < 4.5 || (d < 9 && a.v < 0.5 && (this.losT.get(a.id)?.los ?? false));
    });
    if (near && speed < 2) this.bustT += DT; else this.bustT = Math.max(0, this.bustT - DT * 2);
    if (this.bustT >= 3 && this.arrestsEnabled) {
      this.bustT = 0;
      this.stats.arrests++;
      const ch = p.chars[p.active];
      const fine = Math.max(500, Math.round(ch.money * 0.1));
      ch.money = Math.max(0, ch.money - fine);
      sim.emit({ type: 'arrest' });
      sim.emit({ type: 'money', delta: -fine, reason: 'fine' });
      const station = sim.world.manifest.places.find((q) => q.id === 'police');
      if (p.mode === 'vehicle') p.dismount();
      if (station) p.teleport(station.x, 1, station.z, station.heading);
      this.clear();
    }
  }

  get bustProgress(): number { return this.bustT / 3; }

  /** Persistent part (save games): heat/level, search state, police memory, dispatch timer, offence debounce, stats.
   *  Police units, witnesses, pending CCTV reports and routes are transient (police are re-dispatched after a load). */
  serialize(): WantedSave {
    return {
      heat: this.heat, level: this.level, lastSeen: this.lastSeen ? [this.lastSeen[0], this.lastSeen[1]] : null, sinceSeen: this.sinceSeen,
      searching: this.searching, dispatchT: this.dispatchT, memory: { ...this.memory }, stats: { ...this.stats }, lastCrimeT: { ...this.lastCrimeT },
    };
  }

  /** Exact restore (no level-change side effects); tolerant of missing fields (older saves). */
  load(d: unknown): void {
    const o = (d && typeof d === 'object' ? d : {}) as Partial<Record<keyof WantedSave, unknown>>;
    const num = (v: unknown, def: number) => (typeof v === 'number' && Number.isFinite(v) ? v : def);
    for (const p of this.police.splice(0)) this.sim.traffic.despawn(p);
    this.witnesses.length = 0; this.cctvTimers.length = 0; this.crimes.length = 0;
    this.routes.clear(); this.losT.clear(); this.bustT = 0;
    this.heat = clamp(num(o.heat, 0), 0, 100);
    this.level = clamp(Math.round(num(o.level, 0)), 0, LEVEL_HEAT.length - 1);
    const ls = o.lastSeen;
    this.lastSeen = Array.isArray(ls) && ls.length === 2 && ls.every((v) => typeof v === 'number' && Number.isFinite(v)) ? [ls[0], ls[1]] : null;
    this.sinceSeen = num(o.sinceSeen, 999);
    this.searching = o.searching === true;
    this.dispatchT = num(o.dispatchT, 0);
    const m = (o.memory && typeof o.memory === 'object' ? o.memory : {}) as Record<string, unknown>;
    this.memory = { vehicleId: num(m.vehicleId, -1), character: typeof m.character === 'string' ? m.character : '', offenses: num(m.offenses, 0) };
    const st = (o.stats && typeof o.stats === 'object' ? o.stats : {}) as Record<string, unknown>;
    this.stats = { reports: num(st.reports, 0), unwitnessed: num(st.unwitnessed, 0), arrests: num(st.arrests, 0), evasions: num(st.evasions, 0) };
    this.lastCrimeT = {};
    const lc = (o.lastCrimeT && typeof o.lastCrimeT === 'object' ? o.lastCrimeT : {}) as Record<string, unknown>;
    for (const k of Object.keys(CRIME_SEVERITY) as CrimeKind[]) { const t = lc[k]; if (typeof t === 'number' && Number.isFinite(t)) this.lastCrimeT[k] = t; }
  }
}
