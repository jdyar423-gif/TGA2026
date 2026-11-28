# 除錯 API（`window.__game`）

> 測試、機器人、評審都靠這個 API 操作遊戲，**必須保持穩定**。新增可以，改名或改語意要先在此標記棄用並保留舊名一個里程碑。
> 實作：`src/debug/api.ts`。型別：`src/debug/types.ts`。

## 網址參數

| 參數 | 意義 |
|---|---|
| `renderer=webgl` | 強制 WebGL2 後端（自動化截圖一律使用，見 ADR-009） |
| `seed=<int>` | 模擬亂數種子（預設 1337） |
| `time=<0-24>` | 起始遊戲時間（小時，可小數） |
| `weather=clear\|cloudy\|rain\|storm\|afterRain` | 起始天氣 |
| `bookmark=<name>` | 載入後直接套用鏡頭書籤（含時間與天氣） |
| `quality=low\|medium\|high` | 畫質預設 |
| `lang=zh-TW\|en` | 介面語言 |
| `skipIntro=1` | 跳過標題畫面，直接進遊戲 |
| `ui=0` | 不掛載 DOM UI（HUD、手機、選單）；純世界畫面截圖用 |
| `norender=1` | 不渲染（機器人加速用；sim、UI、音訊照跑） |
| `bench=1` | 效能量測模式：飛越腳本後輸出 JSON 報告（`__game.benchReport`）；`benchFrames=N` 改每個飛越點的幀數（預設 90，自動化用小值） |
| `char=kai\|yun` | 起始主角 |
| `mission=<id>` | 直接開始某任務（測試用） |

## 狀態

- `__game.ready: boolean` — 世界載入完成且已渲染第一幀（`norender=1` 時為 sim 就緒）。
- `__game.version: string`、`__game.seed: number`

## 時間、天氣、流程

```ts
__game.setTime(hours: number): void          // 0–24，立即跳轉
__game.getTime(): number
__game.setTimeScale(gameSecondsPerRealSecond: number): void   // 預設 60（1 真實秒 = 1 遊戲分）
__game.setWeather(kind: 'clear'|'cloudy'|'rain'|'storm'|'afterRain', intensity?: number): void
__game.pause(paused: boolean): void
__game.step(ticks: number): void             // 同步推進 sim N 個 1/60 s tick（暫停狀態下也可用；跟隨鏡頭也逐 tick 推進），之後渲染一幀
```

## 玩家與實體

```ts
__game.teleport(x: number, z: number, opts?: { heading?: number }): void   // 區域公尺座標，自動貼地
__game.teleportTo(place: string): void       // 具名地點：'ximending', 'octagon', 'longfu', 'redbrick', 'nightmarket', 'arcade_kangding', ...（list 見 places()）
__game.places(): { id: string; x: number; z: number; label: string }[]
__game.spawn(kind: 'scooter'|'car'|'taxi'|'police'|'ped', x?: number, z?: number, opts?: { heading?: number }): number   // 回傳實體 id
__game.enterVehicle(id?: number): boolean    // 不給 id = 最近的載具
__game.exitVehicle(): void
__game.switchCharacter(who?: 'kai'|'yun'): void
```

## 腳本化輸入

```ts
__game.input.set(frame: Partial<InputFrame>): void   // 持續套用直到 clear()；與真實裝置輸入合併（腳本優先）
__game.input.clear(): void
__game.input.hold(frame: Partial<InputFrame>, ticks: number): void  // 套用 N tick 後自動清除（搭配 step 或即時遊玩）
__game.input.press(key: 'interact'|'horn'|'switchChar'|'action'|'jump'|'phone'|'pause'): void      // 單次邊緣觸發
```

`InputFrame` 欄位見 docs/ARCHITECTURE.md §5（`throttle`、`brake`、`steer`、`moveX`、`moveY`、`handbrake`、`horn`、`sprint`、`interact`…）。

## 鏡頭

```ts
__game.camera.bookmarks(): string[]
__game.camera.bookmark(name: string): void   // 套用書籤（位置、目標、FOV、時間、天氣）
__game.camera.mode(m: 'follow'|'free'|'fixed'): void
__game.camera.set(pos: [x,y,z], target: [x,y,z], fov?: number): void
```

## 任務、通緝、存讀檔

```ts
__game.missions.list(): { id: string; kind: 'main'|'side'; state: 'locked'|'available'|'active'|'done' }[]
__game.missions.start(id: string): void
__game.missions.state(): MissionView | null
__game.wanted.get(): { heat: number; level: number; lastSeen: [number, number] | null; searching: boolean }
__game.wanted.set(level: 0|1|2|3): void
__game.wanted.clear(): void
__game.save(): SaveData        // 目前的持久狀態，也寫入存檔槽 localStorage 'taipeirush.save.v1'
__game.load(data?: SaveData | string): boolean   // 載入指定存檔（任何支援的版本，經 migrate）或存檔槽；無可載入時回傳 false
__game.hasSave(): boolean      // 存檔槽有可讀的存檔（標題畫面「繼續遊戲」）
__game.saveHash(): string      // 目前持久狀態的 stateHash（決定性比對用）
```

## 音訊

```ts
__game.audio(): { started: boolean; state: 'suspended'|'running'|'closed'; oneShots: number; aiVoices: number[];
                  layers: Record<string, number>; playerEngine; sirens; garbageTruck } | null   // null = ?norender
```
第一次按鍵／點擊後 `started` 為 true、`state` 轉為 `running`；`layers` 是平滑後的環境音層音量（0..1）。

## UI（`window.__ui`）

實作：`src/ui/UIRoot.ts`。`__game.ready` 為真時 UI 已掛載（同一個 task 內）。

```ts
__ui.press(key: 'phone'|'pause'|'map'|'radio'|'back'): void   // 等同按下對應動作鍵（__game.input.press 也會轉送到這裡）
__ui.show(screen: 'title'|'hud'|'pause'|'settings'|'credits'): void
__ui.select(act: string): boolean      // 觸發選單項目／設定控制項的 data-act，例如 'settings'、'resume'、'tab-audio'、'key-horn'
__ui.app(id: 'map'|'messages'|'bbs'|'burp'): void   // 打開手機到指定 app
__ui.state(): { screen; phone: { open; app }; tab; capture; lang; toasts: string[] }
__ui.settings(): Settings              // 目前設定（localStorage 'taipeirush.settings.v1'）
__ui.mock(patch: Partial<UIView> | null): void   // 除錯：把資料疊在遊戲的 UIView 上（尚未實作的系統也能預覽、測版面）
__ui.view(): UIView | null             // 最後一幀實際渲染的 view
__ui.maps(): { minimap: { labels: string[]; rot: number; markers: number; police: number; search: boolean }; phone: { labels: string[]; markers: number } }
                                        // 地圖畫布上一幀畫了哪些街名、旋轉角與標記數（畫布內容無法從 DOM 讀）
__ui.perf(): { frames; avgMs; maxMs }  // 最近 120 幀 UI update 耗時
__ui.bench(n?: number): { n; avgMs }   // 用最後一幀的 view 連跑 n 次 update（含小地圖完整重繪），量穩態成本
```

## 遙測

```ts
__game.telemetry(): {
  tick: number; fps: number; frameMs: number; simMs: number;
  drawCalls: number; triangles: number; heapMB: number | null; errors: number;
  chunksLoaded: number; renderer: 'webgpu'|'webgl'|'none';
  time: number; weather: string;
  player: { x: number; y: number; z: number; heading: number; speedKmh: number; mode: 'foot'|'vehicle'; vehicle: string | null; grounded: boolean; lean: number; character: 'kai'|'yun' };
  wanted: { heat: number; level: number };
  counts: { vehicles: number; peds: number; police: number };
}
__game.errors(): string[]      // 收集到的 console.error 與未捕捉例外
```

## 範例（Playwright）

```js
await page.goto('http://127.0.0.1:4173/?renderer=webgl&skipIntro=1&seed=7&time=21&weather=afterRain');
await page.waitForFunction(() => window.__game?.ready);
await page.evaluate(() => { __game.teleportTo('ximending'); __game.spawn('scooter'); __game.enterVehicle(); });
await page.evaluate(() => { __game.input.set({ throttle: 1 }); __game.step(180); });
const t = await page.evaluate(() => __game.telemetry());
```

## 機器人與任務（M1）

```ts
__game.bot.mission(id: 'lastOrder'|'nightRun'|'temple'): true  // 由只走輸入的 MissionBot 接手（走到標記→GPS 自動駕駛→完成）
__game.bot.stop(): void                                        // 還給玩家輸入
__game.bot.state(): { active: boolean; limit: string; objective: string }  // 自動駕駛目前的限速原因（'signal'、'traffic:car'、'ped:walk'…）與任務目標 key
__game.missions.list(): { id; done; available }[]
__game.missions.start(id) / .state() / .retry() / .abandon() / .complete(id)
```
