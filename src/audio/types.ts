// Audio contract between the game (render loop) and the WebAudio engine.
// The engine never reads sim internals: the game builds an AudioFrame every rendered frame.

export type VehicleSoundKind = 'scooter' | 'car' | 'taxi' | 'bus' | 'police' | 'garbageTruck';

export interface AudioSource {
  id: number;                 // stable entity id (for voice reuse)
  kind: VehicleSoundKind;
  x: number; y: number; z: number;  // local meters (x east, y up, z south)
  speed: number;              // m/s
  throttle: number;           // 0..1 (AI vehicles: estimated from acceleration)
  siren?: boolean;            // police with siren on
}

export interface AudioFrame {
  dt: number;                 // real seconds since last frame
  listener: { x: number; y: number; z: number; heading: number }; // heading: forward = (sin h, 0, cos h)
  player: {
    mode: 'foot' | 'vehicle';
    vehicleKind: VehicleSoundKind | null;
    speed: number;            // m/s
    throttle: number;         // 0..1
    rpm01: number;            // 0..1 normalised engine speed (scooter CVT: rises fast, plateaus)
    onGround: boolean;
    skid: number;             // 0..1 tyre slip amount
    underArcade: boolean;     // under a 騎樓 roof (rain sounds change)
    /** Optional (added): entity id of the player's own vehicle, so it is never voiced twice via `sources`. */
    vehicleId?: number | null;
    /** Optional (added): the player's police car has its siren switched on. */
    siren?: boolean;
  };
  clock: { hours: number };   // 0..24 game time
  weather: { rain: number; wind: number }; // 0..1
  ambience: {
    traffic: number;          // 0..1 density of vehicles around the listener (drives the scooter-swarm drone)
    crowd: number;            // 0..1 pedestrians around (chatter)
    market: number;           // 0..1 proximity to an active night market (hawker calls, sizzling)
    temple: number;           // 0..1 proximity to a temple (bells, drum, chanting hum)
    cicadas: number;          // 0..1 (daytime, trees)
  };
  sources: AudioSource[];     // nearest vehicles (<= 24), sorted by distance
}

export type AudioEventType =
  | 'horn' | 'crash' | 'brake' | 'door' | 'pickup' | 'cash' | 'deliver'
  | 'ui_click' | 'ui_open' | 'ui_back' | 'phone_buzz' | 'message'
  | 'mrt_chime' | 'store_chime' | 'firecracker' | 'temple_drum' | 'temple_bell'
  | 'siren_start' | 'wanted_up' | 'wanted_down' | 'mission_start' | 'mission_complete' | 'mission_fail'
  | 'footstep' | 'ped_shout' | 'claw_move' | 'claw_drop' | 'claw_win' | 'thunder' | 'checkpoint';

export interface AudioEvent {
  type: AudioEventType;
  x?: number; y?: number; z?: number;   // omitted = non-positional (UI)
  intensity?: number;                    // 0..1
  variant?: number;                      // optional variation seed
  /** Optional (added): vehicle kind for horn/brake/door (scooter beep vs car horn). Inferred when omitted. */
  kind?: VehicleSoundKind;
}

export interface AudioVolumes { master: number; music: number; sfx: number; ambience: number; voice: number } // 0..1

export interface RadioStationInfo {
  id: number; nameKey: string; freq: string;
  /** Optional (added): display fallback while the i18n table has no entry for `nameKey`. */
  names?: { 'zh-TW': string; en: string };
}

/** Optional (added): snapshot for the debug API and the audio lab. */
export interface AudioDebugInfo {
  state: 'suspended' | 'running' | 'closed';
  oneShots: number;                 // live one-shot voices (events, notes)
  aiVoices: number[];               // source ids currently voiced by the positional pool
  sirens: number[];                 // source ids with an active siren voice
  playerEngine: { kind: VehicleSoundKind | null; rpm: number; gear: number };
  radio: {
    station: number | null; audible: boolean; item: 'song' | 'jingle' | null;
    section: string | null; bpm: number; key: string; bar: number;
  };
  garbageTruck: { sourceId: number | null; tune: 'elise' | 'prayer'; distance: number | null };
  layers: Record<string, number>;   // smoothed ambience levels (0..1)
  duck: number;                     // current music duck gain (1 = none)
}

export interface IAudioEngine {
  /** Must be called from a user gesture (click/key) before sound plays. */
  resume(): Promise<void>;
  update(frame: AudioFrame): void;
  trigger(ev: AudioEvent): void;
  setVolumes(v: Partial<AudioVolumes>): void;
  /** null = radio off. Radio only audible while player.mode === 'vehicle'. */
  setRadio(station: number | null): void;
  stations(): RadioStationInfo[];
  /** Garbage truck jingle: 'elise' (Für Elise) or 'prayer' (A Maiden's Prayer), positional at source id. */
  setGarbageTruck(sourceId: number | null, tune: 'elise' | 'prayer'): void;
  readonly state: 'suspended' | 'running' | 'closed';
  dispose(): void;
  /** Optional (added): fade world sounds and radio (not UI) while a pause menu is open. */
  setPaused?(paused: boolean): void;
  /** Optional (added): snapshot for the debug API / audio lab. */
  debugInfo?(): AudioDebugInfo;
}
