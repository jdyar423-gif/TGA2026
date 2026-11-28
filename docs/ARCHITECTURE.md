# 架構（ARCHITECTURE）

> 模組、資料流、介面與預算。介面一旦在此定案，平行子代理就依此實作；要改介面先改這份文件。
> 識別字、程式碼一律英文；說明用繁體中文。

## 1. 總覽與資料流

```
data/raw/ (OSM XML, TPE SHP)            離線
   │  npm run world:build  (tools/world/*.ts, Node)
   ▼
public/world/manifest.json + roads.json + chunk_<cx>_<cz>.json      (ODbL 衍生資料)
   │  fetch()（瀏覽器）或 fs（Node 測試）
   ▼
src/sim  ── Sim.step(InputFrame) 固定 60 Hz ──► SimState（唯讀快照）＋ SimEvent 事件
   ▲                                         │
src/input（鍵鼠／手把／腳本）               ├─► src/render（three.js WebGPU，插值繪製）
src/debug（window.__game）                  ├─► src/audio（WebAudio 合成）
                                            └─► src/ui（DOM HUD、手機、選單、字幕）
```

- **模擬與渲染分離**：`src/sim` 與 `src/core` 不得 import three、DOM、WebAudio（ESLint `no-restricted-imports` 強制）。Sim 能在 Node 以固定種子無頭執行（Vitest `tests/sim`）。
- 隨機：sim 內只用 `core/rng.ts` 的種子化 RNG，禁止 `Math.random()`／`Date.now()`。
- 時間：固定步長 `DT = 1/60` 秒。瀏覽器主迴圈用累加器，每幀最多追 5 步；渲染在 `prev` 與 `curr` 狀態間插值（`alpha`）。
- 物理：Rapier `@dimforge/rapier3d-compat`（WASM inline，Node 與瀏覽器同一套）。

## 2. 座標系

- 區域 ENU 公尺座標：**x = 東、y = 上、z = 南**（北 = −z），與 three.js 右手 Y-up 一致。
- 原點：切片 bbox 中心（lat 25.0395, lon 121.504），以自訂 Transverse Mercator（`+proj=tmerc +lat_0=25.0395 +lon_0=121.504 +k=1`）投影。
- OSM（WGS84）與建管處 SHP（TWD97 / EPSG:3826）都先轉 WGS84 再投影到同一個區域座標（`tools/world/proj.ts`）。
- 角度：`heading` = 繞 +y 軸的旋轉角（弧度）；模型本地前方為 +z，所以前進方向 = `(sin h, 0, cos h)`（h=0 朝南、h=π 朝北、h=π/2 朝東）。四元數 = `axisAngle(+y, h)`。所有模組只透過 `core/math.ts` 的 `headingToDir()`／`dirToHeading()` 換算。

## 3. 模組地圖

| 路徑 | 職責 | 可依賴 |
|---|---|---|
| `src/core/` | 數學、RNG、事件匯流排、i18n 字串表、常數、設定型別 | 無 |
| `src/sim/world/` | 載入 WorldData、空間索引（格網）、道路／車道圖查詢、行人圖 | core |
| `src/sim/physics/` | Rapier 世界、建物與地面碰撞體、射線查詢、碰撞群組 | core, world |
| `src/sim/vehicles/` | 載具定義（調校表）、玩家駕駛的 Rapier 射線載具（機車、汽車、計程車）、損壞 | physics |
| `src/sim/player/` | 步行（Rapier 運動學角色控制器）、上下車、雙主角切換 | vehicles |
| `src/sim/traffic/` | 號誌、車道代理人（IDM）、機車潮／停等區、兩段式左轉、公車計程車 | world |
| `src/sim/peds/` | 行人代理人、作息排程、反應（逃跑、罵人、拍片）、垃圾車儀式 | world |
| `src/sim/wanted/` | 犯罪事件、目擊者、監視器、通緝熱度、警察派遣與 AI、記憶 | peds, traffic |
| `src/sim/clock/` | 時鐘（遊戲時間）、天氣狀態機（晴、陰、雨、雷陣雨）、抓地力係數 | core |
| `src/sim/missions/` | 任務框架（步驟、目標、觸發、失敗）、主線三任務、支線（外送、競速、夾娃娃機） | 全部 sim |
| `src/sim/social/` | 鄉民論壇貼文生成、手機訊息 | wanted, missions |
| `src/sim/save/` | 存讀檔（JSON，版本化） | 全部 sim |
| `src/sim/Sim.ts` | 頂層：建構、`step()`、`state`、`events`、`serialize()` | 全部 sim |
| `src/render/` | WebGPURenderer（`?renderer=webgl` 強制 WebGL2）、TSL 材質、區塊網格與 LOD 串流、天空霧光、濕地反射、雨、載具與行人實例化、後製、鏡頭 | three, sim 型別 |
| `src/audio/` | WebAudio：引擎聲、環境音床、事件音效、兩個程序化電台、垃圾車音樂 | sim 型別 |
| `src/ui/` | DOM HUD、手機（地圖、訊息、論壇、外送 app）、選單、設定、字幕、製作名單、夾娃娃機小遊戲 | sim 型別, i18n |
| `src/input/` | 鍵鼠／手把 → `InputFrame`、按鍵重設、腳本化輸入佇列 | core |
| `src/debug/` | `window.__game`、遙測、`?bench=1` | 全部 |
| `tools/world/` | 離線世界管線 | Node only |
| `tools/verify/`, `tools/shots/`, `tools/bench/`, `tools/e2e/` | 驗證階梯、截圖、效能、機器人試玩 | Node + Playwright |

## 4. 世界資料格式（`public/world/`）

所有座標為區域公尺，保留 2 位小數。檔案皆為 JSON。

```ts
interface WorldManifest {
  version: 1;
  builtAt: string;               // ISO 時間
  origin: { lat: number; lon: number };
  bounds: { minX: number; minZ: number; maxX: number; maxZ: number }; // 可玩範圍
  chunkSize: 200;
  chunks: { id: string; cx: number; cz: number; file: string; buildings: number }[];
  sources: { name: string; license: string; attribution: string; fetchedAt: string }[];
  compressions: string[];        // 距離壓縮紀錄（目前無）
}

// roads.json —— 全域道路網（交通與導航需要整張圖）
interface RoadNetwork {
  nodes: { id: number; x: number; z: number; signal?: number; degree: number }[];
  segments: RoadSegment[];
  lanes: Lane[];
  connections: LaneConnection[];   // 路口內的車道銜接
  signals: SignalSpec[];
  pedNodes: { id: number; x: number; z: number }[];   // 行人圖（人行道、騎樓、徒步區、斑馬線）
  pedEdges: { a: number; b: number; kind: 'sidewalk'|'arcade'|'crossing'|'footway'|'plaza'; signal?: number }[];
  streetNames: { seg: number; zh: string; en: string }[];
}
interface RoadSegment {
  id: number; a: number; b: number;            // node id
  pts: [number, number][];                      // 中心線
  cls: 'trunk'|'primary'|'secondary'|'tertiary'|'residential'|'service'|'alley'|'pedestrian';
  width: number;                                // 車道路面寬
  lanesF: number; lanesB: number;               // 順向（a→b）、逆向車道數
  oneway: boolean; name?: string; nameEn?: string;
  sidewalk: number;                             // 每側人行道寬（0 = 無）
  arcade: boolean;                              // 兩側是否騎樓
  scooterBox: boolean;                          // 路口是否畫機車停等區
  twoStageLeft: boolean;                        // 機車是否須兩段式左轉
}
interface Lane {
  id: number; seg: number; dir: 1 | -1; index: number;  // index 0 = 最內側
  pts: [number, number][]; width: number; speed: number; // m/s
  from: number; to: number;                              // node id（行進方向）
  kind: 'mixed'|'car'|'scooter';                         // 最外側常為機車優先
  stopS: number;                                          // 停止線沿線距離（公尺）
}
interface LaneConnection { id: number; from: number; to: number; node: number; turn: 'L'|'S'|'R'|'U'; pts: [number, number][]; group: number }
interface SignalSpec { id: number; node: number; cycle: number; offset: number; phases: { groups: number[]; green: number; yellow: number; allRed: number }[] }

// chunk_<cx>_<cz>.json
interface ChunkData {
  id: string; cx: number; cz: number;
  buildings: Building[];
  pois: Poi[];
  props: Prop[];              // 路邊機車、樹、路燈、號誌桿、垃圾桶、消防栓、變電箱…
  zones: Zone[];              // 夜市、廟埕、徒步區、騎樓街、住宅巷弄、河濱
  ground: GroundMesh;         // 路面／人行道／標線三角網（離線三角化）
  signs: SignSpec[];          // 招牌（直立、橫式、霓虹、路牌）
}
interface Building {
  id: number; poly: [number, number][];  // 逆時針（從上往下看）外環
  h: number; floors: number; minH?: number;
  style: 'apartment70'|'apartment90'|'tower'|'shophouse'|'redbrick'|'temple'|'octagon'|'glass'|'market'|'shed';
  arcade: number[];            // 有騎樓的邊索引
  roof: 'flat'|'addon'|'temple'|'pitched';
  src: 'osm'|'tpe'|'infill'; name?: string; landmark?: string; seed: number;
}
```

## 5. Sim 介面（`src/sim/Sim.ts`）

```ts
class Sim {
  static async create(opts: { seed: number; world: WorldData; startTime?: number; character?: 'kai'|'yun' }): Promise<Sim>;
  step(input: InputFrame): void;             // 推進一個 1/60 s tick
  readonly tick: number;
  readonly state: SimState;                  // 唯讀；渲染／UI／音訊每幀讀取
  readonly events: EventBus<SimEvent>;       // 每 tick 產生的事件
  serialize(): SaveData; load(save: SaveData): void;
  debug: SimDebug;                           // teleport、setTime、setWeather、spawn…（給 window.__game）
}
interface InputFrame {           // 由 src/input 或腳本產生；全部數值有界
  moveX: number; moveY: number;  // 步行 −1..1
  throttle: number; brake: number; steer: number; // 0..1, 0..1, −1..1
  handbrake: boolean; horn: boolean; sprint: boolean; jump: boolean;
  interact: boolean;             // 上下車／互動（邊緣觸發由 sim 判斷）
  lookYaw: number; lookPitch: number; // 鏡頭角（render 回傳給 sim 作為步行方向參考）
  switchChar: boolean; action: boolean;
}
interface SimState {
  tick: number; clock: ClockState; weather: WeatherState;
  player: PlayerState;           // 角色、位置、朝向、模式（foot|vehicle）、載具 id、金錢、債務
  vehicles: VehicleView[];       // 玩家載具＋交通載具＋警車（位置、四元數、速度、種類、燈號、壓車角）
  peds: PedView[];               // 位置、朝向、動作（walk|idle|flee|film|fall|queue）、外觀種子
  signals: { id: number; state: number[] }[];
  wanted: WantedState;           // heat、level 0–3、警方最後目擊位置、搜索狀態
  mission: MissionView | null;   // 目前任務、目標文字 key、標記
  activity: ActivityView | null;
  forum: ForumPost[]; messages: PhoneMessage[];
}
```

事件（`SimEvent`，`type` 字串聯集）：`crime`、`witness`、`report`、`wantedLevel`、`policeSpawn`、`arrest`、`missionStart|Step|Complete|Fail`、`subtitle`、`forumPost`、`message`、`sfx`（碰撞、喇叭、煞車）、`signalChange`、`garbageTruck`、`vehicleEnter|Exit`、`characterSwitch`、`weatherChange`。

### 5.1 實作中的系統契約（M1，以程式碼為準）

```ts
interface SimSystem { readonly name: string; step(sim: Sim, input: InputFrame): void; serialize?(): unknown; load?(d: unknown): void }
// Sim 依 systems 陣列順序呼叫 step；sim.events 每 tick 開頭清空，系統以 sim.emit(e) 發事件，
// 排在後面的系統可在同一 tick 讀到前面系統的事件（社群系統排在 wanted 之後）。
class Sim { world; query; phys; clock; rng; player; vehicles: Map<number, Vehicle>; systems: SimSystem[];
  signals; peds; traffic; wanted; offenses; events: SimEvent[]; tick; emit(e); newId(); spawnVehicle(); tryHijack(); hurt(f) }
```

- 系統順序：`signals → traffic → peds → garbage → offenses → wanted`。
- `src/sim/peds/`：`PedSystem`（行人圖代理人、區域×時段密度、`PedRouter` A* 選路、活動點 `sites.ts`：排隊／參拜／便利商店門口／晨運／捷運出口，任務 `PedTask` 讓行人離圖走到站位再回圖或「進屋」消失）；
  `GarbageSystem`（`Garbage.ts`：每世界規劃一次的萬華住宅區垃圾車路線，腳本化 `garbageTruck` 交通代理人，停靠時發 `garbageTruck` arrive/leave 事件〔`stop`、`truckId`、`final`〕，居民 `carrying = 1` 聚集、丟袋、回家）。
  AudioBridge 每幀以 `garbageTruckAudio(sim.garbage)` 把垃圾車放進音源並同步曲目。
- `src/sim/wanted/`：`WantedSystem`（目擊、CCTV、熱度、派遣、`PoliceRouter` 道路圖追捕、逮捕）。
- `src/sim/player/Offenses.ts`：撞人、推人、騎樓、闖紅燈、逆向 → `wanted.commit(kind, x, z)`。
- `src/sim/social/`（M1-PHN-004..006）：`SocialSystem` — `forum: ForumPost[]`、`threads`；讀同 tick 的 `pedFilm`／`crime`／`report`／`missionComplete` 事件產生貼文（引用街名、時間、天氣），推噓隨時間演進；`postMessage(thread, fromKey, key, vars)` 給任務用。
- `src/sim/activities/`：`DeliverySystem`（飽嗝外送：訂單來自餐飲 POI → 住宅地址、取餐／送達、計時、碰撞降低完好度、收入）、`RaceSystem`、`ClawSystem`。
- `src/sim/missions/`：`MissionSystem` — 資料驅動步驟（目標 key、標記、條件、檢查點、失敗原因），主線 3 條。
- `src/sim/save/Save.ts`（M1-SAV-001..003，ADR-017）：`SaveData { version, savedAt, tick, nextId, rng, clock, player, vehicles, systems: Record<name, unknown> }`；
  `serializeSim(sim)`、`loadSim(sim, data, { defaults?, repopulate? })`（新 Sim 或執行中的遊戲皆可）、`migrate(raw)`（版本鏈，v0 = M0 原型格式）、
  `stateHash(save)`（鍵排序 canonical JSON 的 64-bit 雜湊，不含 `savedAt`）。存檔槽 `SaveSlot`：localStorage `taipeirush.save.v1`（canonical JSON）。
  - 系統契約：同時實作 `serialize()` 與 `load(d)` 的系統自動依 `name` 存讀。`serialize()` 只回傳純 JSON 資料（不要 Map/Set/Infinity/undefined）；
    `load(d)` 必須**完整覆寫**該系統的持久狀態（新遊戲與「讀進執行中的遊戲」都走這條路），並容忍缺欄位（舊存檔）；
    舊存檔沒有的系統由新遊戲快照（`defaults`）補上。`load` 內用掉的 `sim.rng` 不影響結果（RNG 最後才還原）。
  - 不存：環境交通、行人、警車（讀檔後在玩家周圍重新生成，如 GTA）、目擊者／待回報、載具速度。姿態只存地面姿態：x、z 取 1 cm、朝向取 1 mrad；
    高度讀檔時由地面推得（停好的懸吊高度可能離四捨五入邊界不到 0.1 mm）。時鐘、熱度等 JS double 原值保存。
  - 自動存檔（`Autosaver`，Game 每 tick 呼叫）：`missionComplete` 事件，或 `activity { kind: 'delivery', state: 'complete' }`（外送完成的正式狀態名；
    `'completed'`／`'delivered'` 也接受）。成功時發 `toast.autosaved`。
  - 標題畫面存檔明細：`summarizeSave()`；`progress` 讀 `systems.missions.progress`（0..1 主線進度，任務系統請在 serialize 中提供）。
  - Game：`newGame()`（載入開機快照）、`saveGame()`、`loadGame(data?)`、`hasSave()`、`saveSummary()`；除錯 API `__game.save/load/hasSave/saveHash`。
- UI 只透過 `src/ui/viewModel.ts` 的 `buildUIView(game)` 讀上述系統（`UIView.phone/objective/activity/wanted`），
  動作經 `src/ui/actions.ts` 的 `GameUIHooks` 回到 Game。

## 6. 渲染（`src/render/`）

- `WebGPURenderer({ forceWebGL })`；`?renderer=webgl` 強制 WebGL2（自動化截圖一律用它）。後製用 `THREE.RenderPipeline`（r183 起 `PostProcessing` 改名）＋ MRT emissive ＋ `bloom()`。
- 區塊：每 200 m 區塊合併成少數幾個 mesh（建物立面一個材質、地面一個、招牌一個實例化），距離 LOD：近（全細節＋騎樓柱＋冷氣機實例）、中（立面 shader only）、遠（簡化盒體）。
- 立面材質（TSL）：依 UV（公尺）程序化產生樓層、窗格、磁磚、鐵窗、夜間窗燈（依時鐘與種子）；騎樓一樓為內縮店面＋發光櫥窗。
- 濕地：路面粗糙度依雨量與積水遮罩降低；霓虹倒影以「地面拉長光條」實例化（廉價、全平台）＋高畫質可選 SSR。
- 鏡頭：跟隨鏡頭（速度感 FOV、碰撞避讓、自動回正）、自由鏡頭（除錯）、鏡頭書籤（`src/render/bookmarks.ts`）。

## 7. 預算（初始；依量測校準，每次變更都記在 docs/DECISIONS.md）

| 項目 | 預算 |
|---|---|
| 中階獨顯／M2 筆電 1080p | 60 fps |
| 內顯低畫質 | ≥30 fps |
| 切片最糟視角 draw calls | ≤ 2,000 |
| 切片最糟視角三角形 | ≤ 4,000,000 |
| 首次可玩前下載 | ≤ 25 MB |
| 區塊串流卡頓 | 無 >50 ms 長幀 |
| Sim CPU 每 tick（Node，含交通＋行人） | ≤ 4 ms（目標） |

自動化（軟體渲染）只斷言 draw calls、三角形、heap、CPU 每幀時間；真實 fps 用 `?bench=1` 在真硬體量測（輸出 JSON）。

## 8. 驗證階梯

見 `.claude/skills/verify/SKILL.md`。`npm run verify:fast`（迭代）與 `npm run verify`（完整）。
