// 鄉民夜市 BBS content tables (original PTT-style parody): topics, how many i18n templates each has, virality, board
// and ambient-topic schedules. Template keys (src/core/i18n/*.json):
//   forum.t.<topic>.<i> title · forum.b.<topic>.<i> body · forum.c.<topic>.<p|b|a><i> comment (推 / 噓 / →)
//   forum.c.any.<p|b|a><i> generic comments · forum.c.again.<i> "it happened again" follow-ups.
// tests/sim/social.test.ts checks that every key exists in both languages and only uses the vars listed here.
import type { Rng } from '../../core/rng';

export type Board = 'gossip' | 'wanhua' | 'ximen';
export type Tag = 'p' | 'b' | 'a';
export type IncidentTopic = 'hitPed' | 'hitVehicle' | 'steal' | 'shove' | 'arcadeRide' | 'redLight' | 'wrongWay' | 'reckless'
  | 'chase' | 'arrest' | 'evaded' | 'crash' | 'mission';
export type AmbientTopic = 'rain' | 'afterRain' | 'crowd' | 'nightmarket' | 'garbage' | 'mrt' | 'latenight' | 'breakfast'
  | 'scooter' | 'claw' | 'temple' | 'delivery' | 'performer';
export type Topic = IncidentTopic | AmbientTopic;

export interface TopicSpec {
  titles: number; bodies: number; comments: Record<Tag, number>;
  /** base virality (reach of push/boo, number of comments) */
  viral: number;
  /** share of 推 among reactions */
  push: number;
  /** body indices that fit each title (title i -> bodies); omitted = every body fits every title */
  pairs?: readonly (readonly number[])[];
}

const c = (p: number, b: number, a: number): Record<Tag, number> => ({ p, b, a });

export const TOPICS: Record<Topic, TopicSpec> = {
  hitPed: { titles: 4, bodies: 3, comments: c(3, 2, 2), viral: 1.0, push: 0.7, pairs: [[0, 2], [0, 2], [1], [0, 2]] },
  hitVehicle: { titles: 4, bodies: 3, comments: c(2, 2, 2), viral: 0.9, push: 0.66, pairs: [[0, 2], [0, 2], [1], [0, 2]] },
  steal: { titles: 4, bodies: 3, comments: c(2, 1, 2), viral: 1.1, push: 0.7, pairs: [[0, 2], [1], [1], [0, 2]] },
  shove: { titles: 3, bodies: 2, comments: c(2, 1, 2), viral: 0.6, push: 0.62, pairs: [[0], [1], [0, 1]] },
  arcadeRide: { titles: 3, bodies: 2, comments: c(2, 1, 2), viral: 0.55, push: 0.72, pairs: [[0, 1], [0, 1], [0]] },
  redLight: { titles: 3, bodies: 2, comments: c(2, 1, 2), viral: 0.45, push: 0.6, pairs: [[0, 1], [0, 1], [0]] },
  wrongWay: { titles: 3, bodies: 2, comments: c(2, 1, 2), viral: 0.5, push: 0.62 },
  reckless: { titles: 2, bodies: 2, comments: c(1, 1, 2), viral: 0.5, push: 0.6 },
  chase: { titles: 3, bodies: 2, comments: c(3, 1, 2), viral: 1.3, push: 0.74, pairs: [[0], [0, 1], [0, 1]] },
  arrest: { titles: 3, bodies: 2, comments: c(2, 1, 2), viral: 1.0, push: 0.7, pairs: [[0, 1], [0], [1]] },
  evaded: { titles: 3, bodies: 2, comments: c(2, 1, 2), viral: 0.9, push: 0.58, pairs: [[0, 1], [0, 1], [0]] },
  crash: { titles: 3, bodies: 2, comments: c(2, 1, 2), viral: 0.75, push: 0.64 },
  mission: { titles: 2, bodies: 2, comments: c(1, 1, 2), viral: 0.8, push: 0.6 },
  rain: { titles: 3, bodies: 2, comments: c(2, 1, 1), viral: 0.4, push: 0.62, pairs: [[0], [0], [1]] },
  afterRain: { titles: 2, bodies: 1, comments: c(1, 1, 1), viral: 0.3, push: 0.66 },
  crowd: { titles: 2, bodies: 1, comments: c(1, 1, 1), viral: 0.3, push: 0.55 },
  nightmarket: { titles: 3, bodies: 3, comments: c(2, 1, 1), viral: 0.45, push: 0.64, pairs: [[0], [2], [1]] },
  garbage: { titles: 3, bodies: 2, comments: c(2, 1, 1), viral: 0.4, push: 0.7, pairs: [[0, 1], [0], [0]] },
  mrt: { titles: 3, bodies: 3, comments: c(1, 1, 2), viral: 0.3, push: 0.5, pairs: [[0], [1], [2]] },
  latenight: { titles: 2, bodies: 1, comments: c(1, 1, 1), viral: 0.25, push: 0.6 },
  breakfast: { titles: 2, bodies: 2, comments: c(1, 1, 1), viral: 0.4, push: 0.68, pairs: [[0], [1]] },
  scooter: { titles: 3, bodies: 3, comments: c(2, 1, 1), viral: 0.35, push: 0.6, pairs: [[1], [0], [2]] },
  claw: { titles: 2, bodies: 1, comments: c(1, 1, 1), viral: 0.35, push: 0.55 },
  temple: { titles: 2, bodies: 2, comments: c(2, 0, 1), viral: 0.3, push: 0.9, pairs: [[0], [1]] },
  delivery: { titles: 2, bodies: 1, comments: c(1, 1, 1), viral: 0.35, push: 0.6 },
  performer: { titles: 2, bodies: 1, comments: c(1, 1, 1), viral: 0.3, push: 0.7 },
};

export const ANY_COMMENTS: Record<Tag, number> = c(7, 5, 7);
export const AGAIN_COMMENTS = 4;
/** Escalation comment on a chase thread ({n} police units). */
export const CHASE_UP_KEY = 'forum.c.chase.up';

/** Vars the system provides to incident / ambient templates (streets come as bilingual `loc`). */
export const INCIDENT_VARS: readonly string[] = ['street', 'time', 'weather', 'who', 'ride', 'n'];
export const AMBIENT_VARS: readonly string[] = ['street', 'time', 'weather', 'place', 'tune', 'n'];

/** Incidents of the same family close in time/space are one thread ("又來了，這次在…") instead of new posts. */
export const FAMILY: Record<IncidentTopic, string> = {
  hitPed: 'ride', hitVehicle: 'ride', crash: 'ride', reckless: 'ride', arcadeRide: 'ride', redLight: 'traffic', wrongWay: 'traffic',
  steal: 'steal', shove: 'shove', chase: 'chase', arrest: 'arrest', evaded: 'evaded', mission: 'mission',
};

export interface AmbientCtx { hours: number; weather: string; rain: number; wetness: number }
export interface AmbientSpec {
  weight: (c: AmbientCtx) => number;
  /** fixed board, or 'local' (ximen/wanhua by where the street is) */
  board: Board | 'local';
  /** place id (world manifest) the post is about: its street + an `@place.<id>` var */
  place?: string | ((rng: Rng) => string);
}

const within = (h: number, a: number, b: number): boolean => (a <= b ? h >= a && h < b : h >= a || h < b);
const wet = (c: AmbientCtx): boolean => c.weather === 'rain' || c.weather === 'storm';

export const AMBIENT: Record<AmbientTopic, AmbientSpec> = {
  rain: { weight: (x) => (wet(x) ? 5 : 0), board: 'local' },
  afterRain: { weight: (x) => (x.weather === 'afterRain' || (x.wetness > 0.4 && x.rain < 0.05) ? 2.5 : 0), board: 'local' },
  crowd: { weight: (x) => (within(x.hours, 15, 23.5) && x.weather !== 'storm' ? 1.4 : 0), board: 'ximen', place: 'ximending' },
  nightmarket: { weight: (x) => (within(x.hours, 17, 1) ? 2 : 0), board: 'wanhua', place: 'nightmarket' },
  garbage: { weight: (x) => (within(x.hours, 18.8, 21.6) ? 2.4 : 0), board: 'local' },
  mrt: { weight: (x) => (within(x.hours, 6.5, 23.5) ? 1 : 0), board: 'local', place: (r) => (r.chance(0.5) ? 'mrt_ximen' : 'mrt_longshan') },
  latenight: { weight: (x) => (within(x.hours, 0, 5) ? 2.5 : 0), board: 'gossip' },
  breakfast: { weight: (x) => (within(x.hours, 5.5, 10.5) ? 2.5 : 0), board: 'gossip' },
  scooter: { weight: (x) => (within(x.hours, 6, 24) ? 1 : 0.3), board: 'gossip' },
  claw: { weight: (x) => (within(x.hours, 11, 2) ? 0.8 : 0), board: 'ximen', place: 'claw' },
  temple: { weight: (x) => (within(x.hours, 6, 21.5) ? 0.9 : 0), board: 'wanhua', place: 'longfu' },
  delivery: { weight: (x) => (within(x.hours, 10, 2) ? 0.9 : 0), board: 'gossip' },
  performer: { weight: (x) => (within(x.hours, 14, 22.5) && !wet(x) ? 1 : 0), board: 'ximen', place: 'performer' },
};

// PTT-style account ids (letters + digits, ≤ 12 chars). Generic words only: no real people.
const ID_A = ['boba', 'tako', 'bento', 'oyster', 'guava', 'mango', 'taro', 'tofu', 'douhua', 'lurou', 'ahbo', 'ahma', 'scooter', 'mrt',
  'wanhua', 'ximen', 'bangka', 'rainy', 'night', 'neon', 'kiki', 'yoyo', 'pinky', 'lucky', 'momo', 'gogo', 'cat', 'doge', 'bear',
  'goose', 'hotpot', 'mochi', 'congee', 'sugar', 'icetea', 'helmet', 'raincoat', 'arcade', 'lantern', 'pepper'];
const ID_B = ['king', 'boy', 'girl', 'man', 'lover', 'fan', 'rider', 'cat', 'dog', 'star', 'chan', 'god', 'kid', 'night', 'tw'];

export function pttId(rng: Rng): string {
  const a = rng.pick(ID_A);
  const r = rng.next();
  let id: string;
  if (r < 0.45) id = `${a}${rng.int(10, 9999)}`;
  else if (r < 0.75) { const b = rng.pick(ID_B); id = `${a[0].toUpperCase()}${a.slice(1)}${b[0].toUpperCase()}${b.slice(1)}`; }
  else if (r < 0.9) id = `${a}${rng.pick(ID_B)}${rng.int(1, 99)}`;
  else id = `i${rng.pick(['love', 'miss', 'am'])}${a}`;
  return id.slice(0, 12);
}
