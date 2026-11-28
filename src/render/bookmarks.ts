// Camera bookmarks for screenshots, art review and regression. Defined relative to world places so they survive
// world rebuilds: camera at place - forward*back + right*side + up*height, looking forward*ahead.
import type { Place } from '../sim/world/types';
import type { WeatherKind } from '../sim/clock/Clock';

export interface BookmarkDef {
  name: string; place: string; back: number; side: number; height: number; ahead: number; lookY: number; turn: number;
  fov: number; hours: number; weather: WeatherKind; note: string; spawnScooter?: boolean;
}

export const BOOKMARKS: BookmarkDef[] = [
  { name: 'ximending_rain_2100', place: 'ximending', back: 14, side: 1.5, height: 2.6, ahead: 40, lookY: 4.5, turn: 0, fov: 58, hours: 21, weather: 'afterRain', note: '西門町徒步區 雨後 21:00' },
  { name: 'ximending_crowd_2000', place: 'wuchang', back: 8, side: -2, height: 1.7, ahead: 30, lookY: 3.2, turn: 0, fov: 62, hours: 20, weather: 'afterRain', note: '武昌街二段 人潮 20:00' },
  { name: 'arcade_xining_2100', place: 'arcade_xining', back: 10, side: 7.5, height: 1.8, ahead: 35, lookY: 2.8, turn: 0, fov: 60, hours: 21, weather: 'afterRain', note: '西寧南路騎樓 雨後 21:00' },
  { name: 'arcade_rush_0800', place: 'arcade_kangding', back: 16, side: 0, height: 4.5, ahead: 40, lookY: 1.5, turn: 0, fov: 60, hours: 8, weather: 'cloudy', note: '康定路 尖峰 08:00' },
  { name: 'longfu_1900', place: 'longfu', back: 6, side: 0, height: 2.2, ahead: 60, lookY: 6, turn: 0, fov: 60, hours: 19, weather: 'clear', note: '艋舺龍福寺 19:00' },
  { name: 'zhonghua_overview_2100', place: 'zhonghua', back: 30, side: 6, height: 22, ahead: 120, lookY: 3, turn: 0, fov: 55, hours: 21.2, weather: 'afterRain', note: '中華路俯瞰 21:00' },
  { name: 'scooter_ride_2100', place: 'ximending', back: 0, side: 0, height: 0, ahead: 0, lookY: 0, turn: 0, fov: 62, hours: 21, weather: 'afterRain', note: '騎乘鏡頭', spawnScooter: true },
  { name: 'nightmarket_2030', place: 'nightmarket', back: 12, side: 0, height: 2.4, ahead: 30, lookY: 2.5, turn: 0, fov: 60, hours: 20.5, weather: 'clear', note: '廣華夜市 20:30' },
  { name: 'day_ximending_1400', place: 'ximending', back: 14, side: 1.5, height: 2.6, ahead: 40, lookY: 4.5, turn: 0, fov: 58, hours: 14, weather: 'clear', note: '西門町 白天 14:00' },
];

export function resolveBookmark(b: BookmarkDef, places: Place[]): { pos: [number, number, number]; target: [number, number, number] } | null {
  const p = places.find((q) => q.id === b.place);
  if (!p) return null;
  const h = p.heading + b.turn;
  const fx = Math.sin(h), fz = Math.cos(h), rx = -fz, rz = fx;
  const pos: [number, number, number] = [p.x - fx * b.back + rx * b.side, b.height, p.z - fz * b.back + rz * b.side];
  const target: [number, number, number] = [p.x + fx * b.ahead, b.lookY, p.z + fz * b.ahead];
  return { pos, target };
}
