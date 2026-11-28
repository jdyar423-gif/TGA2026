// World data contract produced by `npm run world:build` (tools/world) and consumed by sim + render.
// All coordinates are local meters: x = east, y = up, z = south (see docs/ARCHITECTURE.md §2).

export type Vec2 = [number, number];

export interface WorldSource { name: string; license: string; attribution: string; fetchedAt: string }

export interface WorldManifest {
  version: 1;
  builtAt: string;
  inputHash: string;
  origin: { lat: number; lon: number };
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
  chunkSize: number;
  chunks: { id: string; cx: number; cz: number; file: string; buildings: number; bytes: number }[];
  sources: WorldSource[];
  compressions: string[];
  places: Place[];
  stats: Record<string, number>;
}

export interface Place { id: string; x: number; z: number; heading: number; labelZh: string; labelEn: string }

export type RoadClass = 'trunk' | 'primary' | 'secondary' | 'tertiary' | 'residential' | 'service' | 'alley' | 'pedestrian';

export interface RoadNode { id: number; x: number; z: number; degree: number; signal: number; junction: boolean; r: number }

export interface RoadSegment {
  id: number; a: number; b: number;
  pts: Vec2[];
  cls: RoadClass;
  width: number;          // carriageway width (m)
  lanesF: number; lanesB: number;
  oneway: boolean;
  name: string; nameEn: string;
  sidewalk: number;       // per side (m), 0 = none
  arcade: boolean;
  scooterBox: boolean;
  twoStageLeft: boolean;
  pedOnly: boolean;       // pedestrian street (no motor traffic, except scooters pushing)
  len: number;
}

export interface Lane {
  id: number; seg: number; dir: 1 | -1; index: number;
  pts: Vec2[]; width: number; speed: number;
  from: number; to: number;
  kind: 'mixed' | 'car' | 'scooter';
  len: number;
  out: number[];          // connection ids leaving this lane at `to`
}

export interface LaneConnection { id: number; from: number; to: number; node: number; turn: 'L' | 'S' | 'R' | 'U'; pts: Vec2[]; group: number; len: number }

export interface SignalPhase { groups: number[]; green: number; yellow: number; allRed: number }
export interface SignalSpec { id: number; node: number; cycle: number; offset: number; phases: SignalPhase[]; approaches: { seg: number; group: number; heading: number }[] }

export interface WaitBox { node: number; seg: number; kind: 'scooterStop' | 'twoStage'; x: number; z: number; heading: number; w: number; d: number; group: number }

export interface PedNode { id: number; x: number; z: number }
export interface PedEdge { a: number; b: number; kind: 'sidewalk' | 'arcade' | 'crossing' | 'footway' | 'plaza'; signal: number; group: number; len: number }

export interface RoadNetwork {
  nodes: RoadNode[];
  segments: RoadSegment[];
  lanes: Lane[];
  connections: LaneConnection[];
  signals: SignalSpec[];
  waitBoxes: WaitBox[];
  pedNodes: PedNode[];
  pedEdges: PedEdge[];
}

export type BuildingStyle =
  | 'apartment70' | 'apartment90' | 'tower' | 'shophouse' | 'redbrick' | 'temple' | 'octagon' | 'glass' | 'market' | 'shed' | 'school';

export interface Building {
  id: number;
  poly: Vec2[];            // outer ring, positive signed area (see core/geom.ts)
  h: number; floors: number;
  style: BuildingStyle;
  arcade: number[];        // edge indices (edge i = poly[i] -> poly[i+1]) with a 騎樓 arcade
  front: number[];         // edge indices facing a street (signs, shopfronts)
  roof: 'flat' | 'addon' | 'temple' | 'pitched';
  src: 'osm' | 'tpe' | 'infill';
  name?: string; landmark?: string;
  seed: number;
  color: number;           // tile/base colour as 0xRRGGBB
  biz?: number;            // ground-floor business type (render: shop interior + opening hours), +16 if in Ximending
}

export type PoiKind =
  | 'restaurant' | 'cafe' | 'fastfood' | 'drinks' | 'convenience' | 'clothes' | 'shoes' | 'toys' | 'hardware' | 'pharmacy'
  | 'clinic' | 'bank' | 'temple' | 'police' | 'mrt' | 'busstop' | 'youbike' | 'market' | 'cinema' | 'ktv' | 'hotel'
  | 'claw' | 'massage' | 'religious_goods' | 'herbal' | 'lottery' | 'hair' | 'eyeglasses' | 'shop' | 'school' | 'park' | 'stall';

export interface Poi { id: number; kind: PoiKind; x: number; z: number; heading: number; nameZh: string; nameEn: string; building: number; tags?: string[] }

export type PropKind =
  | 'scooter_parked' | 'tree' | 'lamp' | 'signal_pole' | 'bin' | 'hydrant' | 'utility_box' | 'bus_stop' | 'youbike_dock'
  | 'street_sign' | 'stall' | 'incense_burner' | 'lantern_string' | 'bollard' | 'cctv' | 'mrt_entrance' | 'claw_machine' | 'plant_pots' | 'water_tank'
  | 'stool' | 'aframe' | 'shoe_rack';

export interface Prop { kind: PropKind; x: number; z: number; y?: number; rot: number; v?: number; s?: string }

export type ZoneKind = 'pedestrian' | 'nightmarket' | 'temple' | 'arcadeStreet' | 'residential' | 'riverside' | 'park' | 'market' | 'redbrick';
export interface Zone { id: number; kind: ZoneKind; name: string; poly: Vec2[]; hours?: [number, number] }

export type SignKind = 'vertical' | 'horizontal' | 'neon' | 'street' | 'banner' | 'mrt' | 'storefront' | 'billboard';
export interface SignSpec {
  kind: SignKind;
  x: number; y: number; z: number; rot: number;  // centre, rotation about +y (heading of the sign's facing normal)
  w: number; h: number; d: number;
  text: string; sub?: string;
  palette: number;          // index into render palette table
  lit: number;              // 0..1 night brightness
  building: number;
}

export interface GroundMesh {
  // Flat triangle lists: positions [x,y,z,...] (cm precision) with a parallel per-vertex material id array.
  pos: number[];
  mat: number[];            // GroundMat per vertex
  uv: number[];             // [u,v,...] in meters
}

export const GroundMat = {
  asphalt: 0, asphaltOld: 1, sidewalk: 2, arcadeFloor: 3, plaza: 4, alley: 5,
  markWhite: 10, markYellow: 11, markRed: 12, zebra: 13, boxScooter: 14, boxTwoStage: 15, textDecal: 16, curb: 17, brickPaving: 18, markWhiteDash: 19,
} as const;

export interface ChunkData {
  id: string; cx: number; cz: number;
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number };
  buildings: Building[];
  pois: Poi[];
  props: Prop[];
  zones: number[];          // zone ids intersecting the chunk (zones themselves live in zones.json)
  ground: GroundMesh;
  signs: SignSpec[];
  decals: { text: string; x: number; z: number; rot: number; w: number; h: number; color: number }[]; // ground text (機車停等區, 慢, 待轉區)
  curbs: { x: number; z: number; rot: number; len: number; w: number; h: number }[]; // raised sidewalk boxes (physics + render)
}

export interface WorldData {
  manifest: WorldManifest;
  roads: RoadNetwork;
  zones: Zone[];
  chunks: Map<string, ChunkData>;
}

export function chunkId(cx: number, cz: number): string { return `${cx}_${cz}`; }
