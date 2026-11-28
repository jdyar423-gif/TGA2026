// Camera bookmarks for screenshots, art review and regression. Defined relative to world places so they survive
// world rebuilds: camera at place - forward*back + right*side + up*height, looking forward*ahead.
import type { Place } from '../sim/world/types';
import type { WeatherKind } from '../sim/clock/Clock';

export interface BookmarkDef {
  name: string; place: string; back: number; side: number; height: number; ahead: number; lookY: number; turn: number;
  fov: number; hours: number; weather: WeatherKind; note: string; spawnScooter?: boolean; arcade?: boolean;
  /** staged / auto-framed scene for art review (see Game.sceneCamera): the camera is placed from the world data */
  scene?: 'police' | 'lineup' | 'junction' | 'facade' | 'store' | 'peds';
  /** facade scenes: only buildings of this style */
  facadeStyle?: string;
}

export const BOOKMARKS: BookmarkDef[] = [
  { name: 'ximending_rain_2100', place: 'ximending', back: 14, side: 1.5, height: 2.6, ahead: 40, lookY: 4.5, turn: 0, fov: 58, hours: 21, weather: 'afterRain', note: '西門町徒步區 雨後 21:00' },
  { name: 'ximending_plaza_2000', place: 'performer', back: 13, side: 1.5, height: 2.1, ahead: 6, lookY: 1.6, turn: -Math.PI / 2, fov: 60, hours: 20, weather: 'clear', note: '峨眉街×漢中街 街頭藝人 20:00' },
  { name: 'ximending_crowd_2000', place: 'wuchang', back: 8, side: -2, height: 1.7, ahead: 30, lookY: 3.2, turn: 0, fov: 62, hours: 20, weather: 'afterRain', note: '武昌街二段 人潮 20:00' },
  { name: 'arcade_xining_2100', place: 'arcade_xining', back: 0, side: 0, height: 1.65, ahead: 26, lookY: 1.9, turn: 0, fov: 64, hours: 21, weather: 'afterRain', note: '西寧南路騎樓 雨後 21:00', arcade: true },
  { name: 'arcade_kangding_2100', place: 'arcade_kangding', back: 0, side: 0, height: 1.65, ahead: 26, lookY: 1.9, turn: 0, fov: 64, hours: 21, weather: 'afterRain', note: '康定路騎樓 21:00', arcade: true },
  { name: 'arcade_rush_0800', place: 'arcade_kangding', back: 16, side: 0, height: 4.5, ahead: 40, lookY: 1.5, turn: 0, fov: 60, hours: 8, weather: 'cloudy', note: '康定路 尖峰 08:00' },
  { name: 'octagon_1900', place: 'octagon', back: 10, side: 0, height: 1.8, ahead: 28, lookY: 7, turn: 0, fov: 62, hours: 19, weather: 'clear', note: '西門紅樓（八角樓）與廣場 19:00' },
  { name: 'longfu_1900', place: 'longfu', back: 6, side: 0, height: 2.4, ahead: 40, lookY: 6.5, turn: 0, fov: 62, hours: 19, weather: 'clear', note: '艋舺龍福寺 19:00' },
  { name: 'longfu_gate_1500', place: 'longfu', back: -37, side: 9, height: 1.9, ahead: 48, lookY: 3.4, turn: 0, fov: 66, hours: 15, weather: 'clear', note: '龍福寺 廟埕：三川門、門神、香爐 15:00' },
  { name: 'zhonghua_overview_2100', place: 'zhonghua', back: 30, side: 6, height: 22, ahead: 120, lookY: 3, turn: 0, fov: 55, hours: 21.2, weather: 'afterRain', note: '中華路俯瞰 21:00' },
  // the same view through the day (M1-CLK-002: dawn, noon, dusk)
  { name: 'zhonghua_overview_0600', place: 'zhonghua', back: 30, side: 6, height: 22, ahead: 120, lookY: 3, turn: 0, fov: 55, hours: 6.0, weather: 'clear', note: '中華路俯瞰 06:00 晨光' },
  { name: 'zhonghua_overview_1200', place: 'zhonghua', back: 30, side: 6, height: 22, ahead: 120, lookY: 3, turn: 0, fov: 55, hours: 12.0, weather: 'clear', note: '中華路俯瞰 12:00' },
  { name: 'zhonghua_overview_1830', place: 'zhonghua', back: 30, side: 6, height: 22, ahead: 120, lookY: 3, turn: 0, fov: 55, hours: 18.5, weather: 'clear', note: '中華路俯瞰 18:30 黃昏' },
  { name: 'scooter_ride_2100', place: 'ximending', back: 0, side: 0, height: 0, ahead: 0, lookY: 0, turn: 0, fov: 62, hours: 21, weather: 'afterRain', note: '騎乘鏡頭', spawnScooter: true },
  { name: 'nightmarket_2030', place: 'nightmarket', back: 12, side: 0, height: 2.4, ahead: 30, lookY: 2.5, turn: 0, fov: 60, hours: 20.5, weather: 'clear', note: '廣華夜市 20:30' },
  { name: 'rain_ximending_2030', place: 'ximending', back: 14, side: 1.5, height: 2.6, ahead: 40, lookY: 4.5, turn: 0, fov: 58, hours: 20.5, weather: 'rain', note: '西門町徒步區 下雨 20:30' },
  { name: 'day_ximending_1400', place: 'ximending', back: 14, side: 1.5, height: 2.6, ahead: 40, lookY: 4.5, turn: 0, fov: 58, hours: 14, weather: 'clear', note: '西門町 白天 14:00' },
  // M1 art checklist views: road markings at 中華路×成都路 (scooter box, 待轉區, zebra, kerb lines), 剝皮寮 red brick,
  // convenience store at night, police lights, all vehicle types
  { name: 'junction_chengdu_1500', place: 'mrt_ximen', back: 0, side: 0, height: 0, ahead: 0, lookY: 0, turn: 0, fov: 60, hours: 15, weather: 'cloudy', note: '中華路×成都路 機車停等區與路口標線 15:00', scene: 'junction' },
  { name: 'junction_night_2130', place: 'mrt_ximen', back: 0, side: 0, height: 0, ahead: 0, lookY: 0, turn: 0, fov: 60, hours: 21.5, weather: 'afterRain', note: '中華路×成都路 雨後夜：停等車輛的煞車燈、頭燈光束、濕地倒影 21:30', scene: 'junction' },
  { name: 'redbrick_1600', place: 'redbrick', back: 0, side: 0, height: 0, ahead: 0, lookY: 0, turn: 0, fov: 62, hours: 16, weather: 'clear', note: '剝皮寮 紅磚老街 16:00', scene: 'facade', facadeStyle: 'redbrick' },
  { name: 'store_2200', place: 'store', back: 0, side: 0, height: 0, ahead: 0, lookY: 0, turn: 0, fov: 62, hours: 22, weather: 'afterRain', note: '全日便利 夜間店面 22:00', scene: 'store' },
  { name: 'police_2200', place: 'zhonghua', back: 0, side: 0, height: 0, ahead: 0, lookY: 0, turn: 0, fov: 60, hours: 22, weather: 'afterRain', note: '警車與警用機車 警燈 22:00', scene: 'police' },
  { name: 'vehicles_1700', place: 'arcade_xining', back: 0, side: 0, height: 0, ahead: 0, lookY: 0, turn: 0, fov: 60, hours: 17, weather: 'clear', note: '七種載具 17:00', scene: 'lineup' },
  { name: 'peds_2030', place: 'ximending', back: 10, side: 1.5, height: 1.7, ahead: 30, lookY: 1.3, turn: 0, fov: 60, hours: 20.5, weather: 'clear', note: '峨眉街人潮：走、站、拍手機、被撞倒（行人姿態；撐傘見 rain_ximending_2030）', scene: 'peds' },
];

import type { Building } from '../sim/world/types';
import { ARCADE_DEPTH } from '../sim/world/buildingGeom';

/** Camera inside the nearest 騎樓: half-way into the arcade depth, looking along the colonnade. */
export function resolveArcade(b: BookmarkDef, places: Place[], near: (x: number, z: number, r: number) => Building[]): { pos: [number, number, number]; target: [number, number, number] } | null {
  const p = places.find((q) => q.id === b.place);
  if (!p) return null;
  let best: { d: number; pos: [number, number, number]; target: [number, number, number] } | null = null;
  for (const bd of near(p.x, p.z, 120)) {
    for (const e of bd.arcade) {
      const a = bd.poly[e], c = bd.poly[(e + 1) % bd.poly.length];
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (len < 7) continue;
      const tx = (c[0] - a[0]) / len, tz = (c[1] - a[1]) / len, nx = tz, nz = -tx;
      const d = Math.hypot((a[0] + c[0]) / 2 - p.x, (a[1] + c[1]) / 2 - p.z);
      if (best && d >= best.d) continue;
      // stand near the shopfront side of the arcade (parked scooters line the street side) and a little way in
      const inX = -nx * ARCADE_DEPTH * 0.62, inZ = -nz * ARCADE_DEPTH * 0.62;
      best = { d, pos: [a[0] + tx * 1.6 + inX, b.height + 0.55, a[1] + tz * 1.6 + inZ], target: [a[0] + tx * b.ahead + inX * 0.8, b.lookY, a[1] + tz * b.ahead + inZ * 0.8] };
    }
  }
  return best ? { pos: best.pos, target: best.target } : null;
}

export function resolveBookmark(b: BookmarkDef, places: Place[]): { pos: [number, number, number]; target: [number, number, number] } | null {
  const p = places.find((q) => q.id === b.place);
  if (!p) return null;
  const h = p.heading + b.turn;
  const fx = Math.sin(h), fz = Math.cos(h), rx = -fz, rz = fx;
  const pos: [number, number, number] = [p.x - fx * b.back + rx * b.side, b.height, p.z - fz * b.back + rz * b.side];
  const target: [number, number, number] = [p.x + fx * b.ahead, b.lookY, p.z + fz * b.ahead];
  return { pos, target };
}
