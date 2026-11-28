// Player-side offence detection + pedestrian contact: hitting/shoving peds (comedic tumble, never injury),
// riding on 騎樓 arcades (speed-capped, bumpy), red lights, wrong-way riding. Offences become crimes via WantedSystem
// and only add heat if witnessed / caught on CCTV / seen by police. Temples: peds there cannot be knocked down.
import type { Sim, SimSystem } from '../Sim';
import type { InputFrame } from '../input';
import { groundRing } from '../world/buildingGeom';
import { pointInPolygon } from '../../core/geom';
import { DT } from '../../core/math';
import { GREEN, YELLOW } from '../traffic/Signals';

export class OffenseSystem implements SimSystem {
  readonly name = 'offenses';
  onArcade = false;
  private wrongT = 0;
  private tan = { x: 0, z: 0, h: 0 };
  private lastLane = -1; private lastS = 0;
  private prevAction = false;
  private hintT = 0;
  private bumpT = 0;
  private complainT = 0;
  stats = { pedHits: 0, dodges: 0, shoves: 0, bumps: 0, complaints: 0 };

  step(sim: Sim, input: InputFrame): void {
    const p = sim.player;
    const v = p.mode === 'vehicle' ? p.vehicle : null;
    const pos = p.pos;
    this.hintT -= DT;
    // ---- arcade riding
    const b = sim.query.buildingAt(pos.x, pos.z);
    this.onArcade = !!b && b.arcade.length > 0 && !pointInPolygon(pos.x, pos.z, groundRing(b));
    if (v) {
      v.speedCap = this.onArcade ? 5 : Infinity;
      if (this.onArcade && Math.abs(v.speed) > 3.5) sim.wanted.commit('arcadeRide', pos.x, pos.z);
      // the 騎樓 floor steps up and down shop by shop: bumps (a small vertical kick + camera jolt)
      this.bumpT -= DT;
      if (this.onArcade && Math.abs(v.speed) > 1.5 && this.bumpT <= 0) {
        this.bumpT = 0.35 + sim.rng.range(0, 0.45);
        const lv = v.body.linvel();
        v.body.setLinvel({ x: lv.x, y: Math.max(lv.y, 0.9 + Math.abs(v.speed) * 0.12), z: lv.z }, true);
        const q = v.position();
        sim.emit({ type: 'crash', x: q.x, y: q.y, z: q.z, force: 0.12, vehicleId: v.id, other: 'kerb' });
        this.stats.bumps++;
      }
      // people under the arcade complain at a rider squeezing past (a witnessed arcadeRide raises heat)
      this.complainT -= DT;
      if (this.onArcade && Math.abs(v.speed) > 1 && this.complainT <= 0) {
        for (const ped of sim.peds.peds) {
          if (ped.state === 'fall' || Math.abs(ped.x - pos.x) > 3.5 || Math.abs(ped.z - pos.z) > 3.5) continue;
          if (Math.hypot(ped.x - pos.x, ped.z - pos.z) > 3.5) continue;
          ped.state = 'shout'; ped.timer = 1.6;
          sim.emit({ type: 'subtitle', speaker: 'npc.passerby', key: `bark.arcade.${sim.rng.int(0, 4)}`, duration: 2.6 });
          this.complainT = 4 + sim.rng.range(0, 2); this.stats.complaints++;
          break;
        }
      }
    }
    // ---- riding fast through a night-market / 徒步區 crowd: people jump aside and complain, and it is a witnessed
    // reckless-riding offence (playtest M1 r2 N-3: 25 km/h down the 華西街 aisle cost nothing, a shove did)
    const crowdZone = !!v && (sim.query.inZone(pos.x, pos.z, 'nightmarket') || sim.query.inZone(pos.x, pos.z, 'pedestrian'));
    if (v && crowdZone && Math.abs(v.speed) > 4.5) {
      let close = 0, nearest: (typeof sim.peds.peds)[number] | null = null, nd = Infinity;
      for (const ped of sim.peds.peds) {
        if (ped.state === 'fall' || Math.abs(ped.x - pos.x) > 4 || Math.abs(ped.z - pos.z) > 4) continue;
        const d = Math.hypot(ped.x - pos.x, ped.z - pos.z);
        if (d < 4) { close++; if (d < nd) { nd = d; nearest = ped; } }
      }
      if (close >= 2) {
        sim.wanted.commit('reckless', pos.x, pos.z);
        if (nearest && this.complainT <= 0) {
          nearest.state = 'shout'; nearest.timer = 1.6;
          sim.emit({ type: 'subtitle', speaker: 'npc.passerby', key: `bark.crowd.${sim.rng.int(0, 4)}`, duration: 2.6 });
          this.complainT = 3.5 + sim.rng.range(0, 2); this.stats.complaints++;
        }
      }
    }
    // ---- vehicle vs pedestrians
    if (v && Math.abs(v.speed) > 1.2) {
      const h = v.heading(), fx = Math.sin(h), fz = Math.cos(h);
      const sp = Math.abs(v.speed) * Math.sign(v.speed);
      const halfW = v.def.half[0], halfL = v.def.half[2];
      for (const ped of sim.peds.peds) {
        const dx = ped.x - pos.x, dz = ped.z - pos.z;
        if (Math.abs(dx) > 14 || Math.abs(dz) > 14) continue;
        const ahead = (dx * fx + dz * fz) * Math.sign(sp || 1), side = dx * fz - dz * fx;
        if (ped.state === 'fall') continue;
        // flee from a fast vehicle bearing down on them
        if (ahead > 0 && ahead < 12 && Math.abs(side) < 3 && Math.abs(sp) > (crowdZone ? 4.5 : 7) && ped.state !== 'flee') { ped.state = 'flee'; ped.timer = 1.5; }
        if (ahead > -halfL && ahead < halfL + 0.45 && Math.abs(side) < halfW + 0.35) {
          const temple = sim.query.inZone(ped.x, ped.z, 'temple');
          // people step aside for a scooter creeping through a crowd; at speed it's a coin toss, then a tumble
          const dodge = temple || Math.abs(sp) < 3 || sim.rng.chance(Math.max(0, 0.75 - Math.abs(sp) * 0.06));
          if (dodge) {
            // hop aside
            const s = side >= 0 ? 1 : -1;
            sim.peds.displace(ped, fz * s * 0.9, -fx * s * 0.9); ped.state = 'shout'; ped.timer = 1.4;
            this.stats.dodges++;
            if (temple && this.hintT <= 0) { this.hintT = 8; sim.emit({ type: 'toast', key: 'hint.templeRespect' }); }
          } else {
            sim.peds.knockDown(ped, pos.x, pos.z);
            sim.peds.displace(ped, fx * 0.8, fz * 0.8);
            this.stats.pedHits++;
            sim.emit({ type: 'pedHit', pedId: ped.id, x: ped.x, z: ped.z, speed: Math.abs(sp) });
            sim.emit({ type: 'subtitle', speaker: 'npc.passerby', key: `bark.hit.${sim.rng.int(0, 7)}`, duration: 2.5 });
            sim.wanted.commit('hitPed', ped.x, ped.z, Math.abs(sp) > 11 ? 3 : 2);
            // the bump scrubs speed
            const lv = v.body.linvel(); v.body.setLinvel({ x: lv.x * 0.82, y: lv.y, z: lv.z * 0.82 }, true);
          }
        }
      }
    }
    // ---- shove on foot (action)
    const actEdge = input.action && !this.prevAction; this.prevAction = input.action;
    if (!v && actEdge) {
      const fx = Math.sin(p.heading), fz = Math.cos(p.heading);
      for (const ped of sim.peds.peds) {
        const dx = ped.x - pos.x, dz = ped.z - pos.z;
        const ahead = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
        if (ahead > 0 && ahead < 1.4 && side < 0.7 && ped.state !== 'fall') {
          if (sim.query.inZone(ped.x, ped.z, 'temple')) { sim.emit({ type: 'toast', key: 'hint.templeRespect' }); break; }
          sim.peds.knockDown(ped, pos.x, pos.z);
          this.stats.shoves++;
          sim.emit({ type: 'subtitle', speaker: 'npc.passerby', key: `bark.shove.${sim.rng.int(0, 4)}`, duration: 2.5 });
          sim.wanted.commit('shove', ped.x, ped.z);
          break;
        }
      }
    }
    // ---- red lights and wrong-way riding (vehicles only)
    if (v && Math.abs(v.speed) > 2) {
      const nl = sim.query.nearestLane(pos.x, pos.z, 2.2);
      if (nl) {
        const lane = nl.lane;
        const h = v.heading();
        sim.traffic.paths.lane[lane.id].sample(nl.s, this.tan); // local direction (long lanes bend)
        const lh = this.tan.h;
        const dot = Math.sin(h) * Math.sin(lh) + Math.cos(h) * Math.cos(lh);
        // wrong way: heading against the nearest lane and clearly on its side of the road — straddling the centre
        // line on a narrow two-way street (passing a parked car) is tolerated by up to 1 m
        const other = sim.query.nearestLane(pos.x, pos.z, nl.d + 1.2, (l) => l.seg === lane.seg && l.dir !== lane.dir);
        if (dot < -0.6 && !(other && other.d < nl.d + 1.0)) this.wrongT += DT; else this.wrongT = Math.max(0, this.wrongT - DT * 2);
        if (this.wrongT > 2.5) sim.wanted.commit('wrongWay', pos.x, pos.z);
        // red light: crossing the stop line of the lane we ride along
        const stop = sim.traffic.stopLine(lane.id);
        if (dot > 0.6 && stop >= 0 && this.lastLane === lane.id && this.lastS < stop && nl.s >= stop) {
          const node = sim.world.roads.nodes[lane.to];
          const group = lane.out.length ? sim.world.roads.connections[lane.out[0]].group : 0;
          const st = sim.signals.get(node.signal, group);
          if (st !== GREEN && st !== YELLOW) sim.wanted.commit('redLight', pos.x, pos.z);
        }
        this.lastLane = lane.id; this.lastS = nl.s;
      }
    }
  }
}
