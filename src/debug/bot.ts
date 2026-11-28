// Playtest bot: produces ordinary InputFrames (walk to markers, ride with the GPS autopilot, switch characters,
// evade police through alleys). Used by sim tests, e2e bots in the production build and playtest automation.
// It never teleports or edits game state — everything goes through the same input path as a player.
import type { Sim } from '../sim/Sim';
import { neutralInput, type InputFrame } from '../sim/input';
import { Autopilot } from '../sim/nav/Autopilot';

export class MissionBot {
  readonly ap: Autopilot;
  private lastTarget = '';
  private sw = false;
  private evadeT = 0;
  private bestD = Infinity;
  private stallT = 0;
  private parkT = 0;
  /** where evade() decided to hide (null = not evading) */
  private evadeGoal: [number, number] | null = null;
  private blockT = 0;
  private backT = 0;
  private backSteer = 0;
  private wedgeT = 0;
  private replanCd = 0;

  /** Reverse ~1.2 s, turning the nose away from the nearest unit (or just straight back when wedged). */
  private backOff(cops: { x: number; z: number }[]): void {
    const v = this.sim.player.vehicle; if (!v) return;
    const q = v.position(), h = v.heading(), fx = Math.sin(h), fz = Math.cos(h);
    let side = 0, best = Infinity, behind = false;
    for (const c of cops) { const dx = c.x - q.x, dz = c.z - q.z, d = Math.hypot(dx, dz); if (d < best && d < 15) { best = d; side = dx * fz - dz * fx; behind = dx * fx + dz * fz < 0; } }
    // never reverse into a unit that is behind us: skip straight to the hard turn away
    this.backT = behind ? 1.15 : 1.7; this.backSteer = side >= 0 ? 1 : -1;
  }
  readonly log: string[] = [];

  constructor(private sim: Sim) { this.ap = new Autopilot(sim); }

  private startStillT = 0;
  private startLast: [number, number] = [0, 0];

  /** Walk into a mission's start marker (on foot) and stop there. */
  toStart(id: string): InputFrame {
    const sim = this.sim, def = sim.missions.defs.find((d) => d.id === id);
    if (!def || sim.missions.active) return neutralInput();
    const [sx, sz] = sim.missions.startPos(def);
    const pos = sim.player.pos;
    // walk in, then press interact: at the centre, or anywhere inside once something (a kerb, a parked bike) stops us
    const d = Math.hypot(pos.x - sx, pos.z - sz);
    this.startStillT = Math.hypot(pos.x - this.startLast[0], pos.z - this.startLast[1]) < 0.01 ? this.startStillT + 1 / 60 : 0;
    this.startLast = [pos.x, pos.z];
    return d > 2 && !(d < def.start.radius - 1 && this.startStillT > 1) ? this.ap.walk(sx, sz, false) : { ...neutralInput(), interact: (sim.tick & 7) < 4 };
  }

  input(): InputFrame {
    const sim = this.sim, m = sim.missions, o = m.objective();
    const p = sim.player;
    if (!o) return neutralInput();
    if (o.key === 'mis.temple.obj.switch') { this.sw = !this.sw; return { ...neutralInput(), switchChar: this.sw }; }
    // story beats (the hand-over at the door, the temple finale): stand and watch, don't wander off to the bike
    if (o.key.endsWith('.obj.handover') || o.key.endsWith('.obj.finale')) return neutralInput();
    const onFoot = p.mode === 'foot';
    if (o.key.endsWith('obj.ride') || o.key.endsWith('obj.car')) {
      if (!o.target) return neutralInput();
      const pos = p.pos; const d = Math.hypot(o.target[0] - pos.x, o.target[1] - pos.z);
      if (d > 2.6) return this.ap.walk(o.target[0], o.target[1]);
      return { ...neutralInput(), interact: (sim.tick & 7) < 4 };
    }
    if (onFoot && this.parkT > 0 && o.target) {
      const pos = p.pos;
      if (Math.hypot(o.target[0] - pos.x, o.target[1] - pos.z) > 3) return this.ap.walk(o.target[0], o.target[1]);
      // walked up and the step still isn't done (it wants us on the bike, e.g. a passenger): go back for the vehicle
      this.parkT += 1 / 60;
      if (this.parkT > 4) { this.parkT = 0; this.stallT = -20; }
      return neutralInput();
    }
    if (onFoot) {
      // re-mount the nearest own vehicle
      const v = sim.nearestVehicle(p.pos.x, p.pos.z, 150);
      if (v) { const q = v.position(); if (Math.hypot(q.x - p.pos.x, q.z - p.pos.z) > 2.6) return this.ap.walk(q.x, q.z); return { ...neutralInput(), interact: (sim.tick & 7) < 4 }; }
      return neutralInput();
    }
    if (sim.wanted.level > 0) return this.evade();
    if (this.evadeGoal) { this.evadeGoal = null; this.evadeT = 0; this.lastTarget = ''; } // chase over: back to the objective
    if (!o.target) return { ...neutralInput(), brake: 1 };
    const key = `${o.key}:${o.target[0].toFixed(0)},${o.target[1].toFixed(0)}`;
    if (key !== this.lastTarget) { this.ap.goTo(o.target[0], o.target[1], { arriveR: 4 }); this.lastTarget = key; this.log.push(o.key); this.bestD = Infinity; this.stallT = 0; this.parkT = 0; }
    // close to the marker but not getting closer (one-way loop, kerb, wall): park and walk the last bit, like a rider would
    const d = this.ap.distToGoal();
    // waiting at a red light is not being stuck
    if (d < this.bestD - 1) { this.bestD = d; this.stallT = Math.min(this.stallT, 0); } else if (this.ap.limit !== 'signal') this.stallT += 1 / 60;
    if (this.parkT > 0 || (d < 45 && this.stallT > 6)) {
      this.parkT += 1 / 60;
      if (p.mode === 'vehicle') return { ...neutralInput(), brake: 1, interact: true };
    }
    return this.ap.drive();
  }

  /** Evade like a local: duck into an alley away from the police (cars can't follow), then lie low out of sight
   *  until the heat fades; only run again if a unit comes close. Needs the player on a vehicle. */
  evade(): InputFrame {
    const sim = this.sim, p = sim.player;
    // backing off (a unit parked across our path, or wedged after a crash): reverse, steering away, then re-plan
    if (this.backT > 0) {
      this.backT -= 1 / 60;
      // a short reverse that swings the nose away, then a hard turn on the throttle round the unit (a scooter turns
      // in ~2 m at walking pace; backing off slowly would still count as stopped next to the police)
      if (this.backT > 1.15) return { ...neutralInput(), brake: 1, steer: -this.backSteer };
      return { ...neutralInput(), throttle: 0.75, steer: this.backSteer };
    }
    {
      const pos = p.pos;
      const cops = sim.wanted.police.filter((a) => !a.dead);
      const nearest = cops.length ? Math.min(...cops.map((c) => Math.hypot(c.x - pos.x, c.z - pos.z))) : Infinity;
      this.evadeT -= 1 / 60; this.replanCd -= 1 / 60;
      const hiding = !!this.evadeGoal && Math.hypot(this.evadeGoal[0] - pos.x, this.evadeGoal[1] - pos.z) < 14;
      // a unit coming at us from ahead (we are riding toward it): turn round now, hide the other way
      if (this.evadeGoal && !hiding && this.replanCd <= 0 && p.vehicle) {
        const vh = p.vehicle.heading(), fx = Math.sin(vh), fz = Math.cos(vh);
        for (const c of cops) {
          const dx = c.x - pos.x, dz = c.z - pos.z, ahead = dx * fx + dz * fz;
          if (ahead > 8 && ahead < 70 && Math.abs(dx * fz - dz * fx) < 12) { this.evadeT = 0; this.replanCd = 8; break; }
        }
      }
      if (hiding && nearest > 110 && sim.wanted.sinceSeen > 2) return { ...neutralInput(), brake: 1 };
      if (this.evadeT <= 0 || !this.evadeGoal || (hiding && nearest <= 110)) {
        let ax = 0, az = 0; for (const c of cops) { ax += c.x - pos.x; az += c.z - pos.z; }
        const away = cops.length ? Math.atan2(-ax, -az) : p.vehicle!.heading();
        const vh = p.vehicle ? p.vehicle.heading() : away;
        let best: [number, number] | null = null, score = -Infinity;
        for (const sg of sim.world.roads.segments) {
          if (sg.cls !== 'alley' || sg.len < 30) continue;
          const mpt = sg.pts[Math.floor(sg.pts.length / 2)];
          const d = Math.hypot(mpt[0] - pos.x, mpt[1] - pos.z);
          if (d < 120 || d > 450) continue;
          let da = Math.abs(Math.atan2(mpt[0] - pos.x, mpt[1] - pos.z) - away); if (da > Math.PI) da = 2 * Math.PI - da;
          if (da > 1.6) continue;
          const copD = cops.length ? Math.min(...cops.map((c) => Math.hypot(c.x - mpt[0], c.z - mpt[1]))) : 300;
          // and prefer not to turn around in a narrow street (a U-turn under pursuit costs seconds)
          let dv = Math.abs(Math.atan2(mpt[0] - pos.x, mpt[1] - pos.z) - vh); if (dv > Math.PI) dv = 2 * Math.PI - dv;
          const sc = copD - da * 60 - Math.abs(d - 250) * 0.3 - Math.max(0, dv - 1.2) * 45;
          if (sc > score) { score = sc; best = [mpt[0], mpt[1]]; }
        }
        if (!best) { const b = sim.world.manifest.bounds; best = [Math.min(b.maxX - 60, Math.max(b.minX + 60, pos.x + Math.sin(away) * 300)), Math.min(b.maxZ - 60, Math.max(b.minZ + 60, pos.z + Math.cos(away) * 300))]; }
        // ignore lights only while a unit is close behind; otherwise ride lawfully (no new crimes, no crashes)
        this.ap.goTo(best[0], best[1], { obeySignals: nearest > 90, maxSpeed: 15, arriveR: 10 });
        this.evadeGoal = best; this.evadeT = 20; this.lastTarget = '';
      }
      this.ap.opts.obeySignals = nearest > 90;
      this.ap.opts.urgent = nearest < 40;
      // a unit parked across our path: turn away from it now (pick a new hiding spot on the far side)
      if (this.ap.limit.startsWith('traffic:police')) { this.blockT += 1 / 60; if (this.blockT > 0.4) { this.blockT = 0; this.evadeT = 0; this.evadeGoal = null; this.backOff(cops); } } else this.blockT = 0;
      const sp = p.vehicle ? Math.abs(p.vehicle.speed) : 0;
      // (people in the way are not a wedge: the autopilot honks and swings round them)
      this.wedgeT = sp < 0.4 && this.ap.limit !== 'signal' && !this.ap.limit.startsWith('traffic:') && !this.ap.limit.startsWith('ped:') ? this.wedgeT + 1 / 60 : 0;
      if (this.wedgeT > 1.5) { this.wedgeT = 0; this.evadeT = 0; this.evadeGoal = null; this.backOff(cops); }
      return this.ap.drive();
    }
  }
}
