// Contract between the game and the DOM UI (HUD, phone, menus). The Game builds a UIView every frame (cheap,
// plain data); the UI renders it and calls UIActions. The UI never touches sim internals.
import type { WeatherKind } from '../sim/clock/Clock';

export type Lang = 'zh-TW' | 'en';
export type I18nVars = Record<string, string | number>;

export interface ObjectiveLine { key: string; vars?: I18nVars; state: 'done' | 'active' | 'todo' | 'optional'; distM?: number }
export interface ObjectiveView {
  id: string; titleKey: string; vars?: I18nVars;
  lines: ObjectiveLine[];
  timerS?: number;            // countdown seconds (receipt timer)
  payout?: number;            // NT$
  target?: [number, number];  // world x,z of current marker
  storeKey?: string;          // receipt header (e.g. 'brand.allday')
}

// untilMs / atMs are performance.now() milliseconds (the clock the UI animates with).
export interface SubtitleView { speakerKey: string; key: string; vars?: I18nVars; untilMs: number }
export interface ToastView { key: string; vars?: I18nVars; kind: 'info' | 'money' | 'wanted' | 'message'; atMs: number }

// board: 'gossip' | 'wanhua' | 'ximen'. atGameMin (here and in MessageView) = day * 1440 + minute of day.
export interface ForumPostView {
  id: number; board: string; titleKey: string; vars?: I18nVars; author: string; push: number; boo: number; atGameMin: number;
  comments: { author: string; key: string; vars?: I18nVars; push: boolean; /** Optional (added): BBS tag, overrides `push` (arrow = neutral →). */ tag?: 'push' | 'boo' | 'arrow' }[];
  /** Optional (added): post body shown in the thread view. */
  bodyKey?: string; bodyVars?: I18nVars;
}
export interface MessageView { id: number; thread: string; fromKey: string; key: string; vars?: I18nVars; mine: boolean; atGameMin: number }
export interface DeliveryOfferView {
  id: number; restaurantKey: string; restaurantName: string; pickup: [number, number]; dropoff: [number, number]; pickupStreet: string; dropoffStreet: string; payout: number; timeLimitS: number;
  /** Optional (added, active order only): current leg and remaining seconds (falls back to objective.timerS). */
  stage?: 'pickup' | 'dropoff'; timeLeftS?: number;
}
/** Optional (added): BURP earnings shown in the delivery app. */
export interface EarningsView { today: number; orders: number; log: { id: number; name: string; nameKey?: string; payout: number; atGameMin: number }[] }
/** Optional (added): summary of the save slot for the title screen's receipt. */
export interface SaveSummaryView { character: 'kai' | 'yun'; streetZh: string; streetEn: string; day: number; hours: number; weather: WeatherKind; money: number; debt: number; playedS: number; progress: number }

export interface UIView {
  lang: Lang;
  paused: boolean;
  time: { hours: number; day: number; weather: WeatherKind; rain: number };
  player: {
    character: 'kai' | 'yun'; money: number; debt: number; mode: 'foot' | 'vehicle';
    vehicleKind: string | null; vehicleNameKey: string | null; plate: string | null;
    speedKmh: number; health: number; stamina: number; vehicleCondition: number; // 0..1
    x: number; z: number; heading: number; streetZh: string; streetEn: string; wetGripPct: number;
  };
  wanted: { level: number; heat: number; searching: boolean; searchCenter: [number, number] | null; searchRadius: number; police: [number, number][]; pursuit: boolean };
  objective: ObjectiveView | null;
  waypoint: [number, number] | null;
  route: [number, number][] | null;    // GPS polyline (world x,z)
  /** screen (optional, added): anchor of the prompt in normalized viewport coords (0..1, y down), e.g. above the vehicle. */
  prompt: { key: string; keyLabel: string; vars?: I18nVars; screen?: [number, number]; hold?: boolean } | null;
  subtitles: SubtitleView[];
  toasts: ToastView[];
  radio: { station: number | null; nameKey: string | null; freq: string | null };
  phone: { messages: MessageView[]; forum: ForumPostView[]; offers: DeliveryOfferView[]; activeDelivery: DeliveryOfferView | null; unread: number; /** Optional (added). */ earnings?: EarningsView };
  markers: { kind: 'mission' | 'delivery' | 'race' | 'claw' | 'store' | 'police' | 'mrt' | 'temple' | 'cctv'; x: number; z: number; labelKey: string }[];
  activity: { kind: 'race' | 'claw' | 'delivery' | null; data: Record<string, number | string> };
  /** full-screen black fade 0..1 (arrest / waking up at the clinic: no death screen) */
  fade?: number;
}

export type MapStreet = { pts: [number, number][]; width: number; name: string; nameEn: string; cls: string };
export type MapData = {
  streets: MapStreet[]; bounds: { minX: number; minZ: number; maxX: number; maxZ: number }; buildings: [number, number][][];
  /** Optional (added): filled areas, kind = world ZoneKind ('park', 'pedestrian', ...). */
  areas?: { kind: string; poly: [number, number][] }[];
  /** Optional (added): named places drawn as map labels (key = i18n key, e.g. 'place.octagon'). */
  labels?: { key: string; x: number; z: number; kind: 'landmark' | 'station' | 'area' }[];
};

export interface Settings {
  quality: 'low' | 'medium' | 'high';
  lang: Lang;
  subtitles: boolean; subtitleSize: 'small' | 'medium' | 'large';
  fov: number; cameraShake: boolean; motionBlur: boolean; speedFov: boolean; autoCenter: boolean; invertY: boolean; sensitivity: number;
  volumes: { master: number; music: number; sfx: number; ambience: number; voice: number };
  bindings: Record<string, string[]>;
}

export const DEFAULT_SETTINGS: Settings = {
  quality: 'medium', lang: 'zh-TW', subtitles: true, subtitleSize: 'medium', fov: 62, cameraShake: true, motionBlur: false, speedFov: true, autoCenter: true, invertY: false, sensitivity: 1,
  volumes: { master: 0.9, music: 0.7, sfx: 0.9, ambience: 0.8, voice: 1 }, bindings: {},
};

export interface UIActions {
  /** save(): true when the save slot was written. */
  newGame(): void; continueGame(): void; hasSave(): boolean; save(): boolean;
  pause(p: boolean): void;
  applySettings(s: Settings): void;
  rebind(action: string, code: string): { swappedWith: string | null };
  setRadio(station: number | null): void;
  setWaypoint(x: number, z: number): void; clearWaypoint(): void;
  acceptDelivery(id: number): void;
  startActivity(kind: 'race' | 'claw' | 'delivery'): void;
  clawInput(cmd: 'left' | 'right' | 'up' | 'down' | 'drop'): void;
  quitToTitle(): void;
  /** Static data for maps: street polylines and labels (world coords). */
  mapData(): MapData;
  /** Optional (added): live key bindings (action -> KeyboardEvent.code list) for the rebinding table and key hints. */
  bindings?(): Record<string, string[]>;
  /** Optional (added): restore the default key bindings. */
  resetBindings?(): void;
  /** Optional (added): summary of the save slot for the title screen, null when there is none. */
  saveSummary?(): SaveSummaryView | null;
}
