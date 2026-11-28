// Sim events: produced during a tick, consumed by render/audio/UI after the tick. Cleared each step.
export type SimEvent =
  | { type: 'sfx'; name: string; x: number; y: number; z: number; intensity: number }
  | { type: 'horn'; source: 'player' | 'ai'; x: number; z: number; vehicleId: number }
  | { type: 'crash'; x: number; y: number; z: number; force: number; vehicleId: number; other: 'static' | 'vehicle' | 'ped' | 'kerb' }
  | { type: 'vehicleEnter'; vehicleId: number } | { type: 'vehicleExit'; vehicleId: number }
  | { type: 'characterSwitch'; to: 'kai' | 'yun' }
  | { type: 'subtitle'; speaker: string; key: string; vars?: Record<string, string | number>; duration: number }
  | { type: 'thunder' }
  | { type: 'weatherChange'; kind: string }
  | { type: 'signalChange'; signal: number; phase: number }
  | { type: 'crime'; crime: string; severity: number; x: number; z: number; id: number }
  | { type: 'witness'; crimeId: number; pedId: number }
  | { type: 'report'; crimeId: number; by: 'ped' | 'cctv' | 'police'; heat: number }
  | { type: 'wantedLevel'; level: number; prev: number }
  | { type: 'policeSpawn'; id: number; kind: string }
  | { type: 'arrest' } | { type: 'hospital' }
  | { type: 'pedHit'; pedId: number; x: number; z: number; speed: number }
  | { type: 'pedFilm'; pedId: number; crimeId: number }
  | { type: 'forumPost'; id: number } | { type: 'message'; thread: string; id: number }
  | { type: 'missionStart'; id: string } | { type: 'missionStep'; id: string; step: number } | { type: 'missionComplete'; id: string; reward: number } | { type: 'missionFail'; id: string; reason: string }
  | { type: 'activity'; kind: string; state: string; value?: number }
  | { type: 'garbageTruck'; state: 'arrive' | 'leave'; x: number; z: number; tune: 'elise' | 'prayer'; stop?: number; truckId?: number; final?: boolean }
  | { type: 'money'; delta: number; reason: string }
  | { type: 'toast'; key: string; vars?: Record<string, string | number> }
  /** a framed story shot: the game holds a fixed camera for `duration` s (or until the player walks off / the run ends) */
  | { type: 'cutscene'; pos: [number, number, number]; target: [number, number, number]; fov: number; duration: number };

export type SimEventType = SimEvent['type'];
