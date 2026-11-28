# 決策紀錄（ADR）

> 每個不明顯的選擇或假設都寫一段附日期的 ADR。最新的放最上面。格式：背景／決定／後果。

## ADR-017 2026-11-28 行人作息：活動點、垃圾車排程、行人圖修正
- 背景：M1-PED-004..009/012/013 要求「跟著時鐘運轉」的人群；遊戲時間 1 實秒 = 1 遊戲分鐘，持續數十秒的事件會跨越遊戲裡的一兩個小時。
- 決定：
  1. 活動點（`src/sim/peds/sites.ts`，由世界資料推導、依 WorldData 快取）：雞排／珍奶／早餐招牌前沿店面（有騎樓就在騎樓下）的排隊線、夜市熱門攤位的排隊、便利商店門口、廟埕參拜（地標廟以 place 決定正面，其他廟朝最近的街道）、公園晨運隊形、捷運出口（尖峰湧出與進站）。每點有營業時段×天氣的需求曲線；同時在活動點的人數上限為當地目標人數的 24%（離玩家近的先排），優先招募附近路人，不足時才在玩家 28 m 外生成。
  2. 行人以 A*（`src/sim/peds/PedRouter.ts`）走到活動點的錨點節點，再離開行人圖直線走到站位；被嚇到或逃跑就放棄任務，以漸消偏移回到圖上（不跳位）。
  3. 目標人數下降（入夜、下雨）時，離玩家 32 m 外、沒有任務的人在下一個節點「進屋」。雨天露天節點密度 −74%、騎樓節點 −22%，選路偏好騎樓，傘在騎樓下收起。
  4. 垃圾車：每個世界規劃一次的固定路線（萬華住宅區 `residential` 街道，3–4 站、站距 55–170 m、儘量避開號誌路口），以腳本化交通代理人行駛：IDM 不推它，但它維持 elem/s/onConn，後車把它當前車（佔用車道），也照號誌停車。受時間壓縮影響，排程為 18:54 第一站居民出門、19:06 垃圾車出現、第一站約 19:20–19:40，整趟到 21:00 左右。音樂在整趟巡迴期間播放，AudioBridge 每幀同步並把垃圾車放進音源清單（不只靠 arrive 事件）。
  5. 行人圖（`tools/world/roads.ts`）：穿越車道中心線（住宅街以上）的人行邊一律標為 crossing，號誌路口附近的帶燈號與群組；刪除與主網不連通的小島（78 個節點）。巷弄（alley/service）視為人車共用，不算過馬路。
- 後果：Node 中 400+ 行人 step 約 0.3 ms；整體 sim 每 tick 仍以 Rapier 物理（約 2–2.5 ms）為大宗。約 10% 行人圖節點仍落在建物牆內（主要是 infill 蓋在人行道／footway 上），生成點會避開（≥ 0.3 m），但行人仍可能穿牆走過，待世界管線修正。

## ADR-016 2026-11-28 生成資料不進 git
- 背景：`public/world/`（約 16 MB JSON）與 `public/fonts/` 由確定性管線產生，每次重建都會讓 git 歷史膨脹。
- 決定：兩者列入 .gitignore；`predev`／`prebuild` 執行 `tools/world/ensure.ts`，輸入較新時自動重建。決定性由 `tests/sim/world.test.ts` 的雙建置雜湊比對保證。
- 後果：乾淨 clone 需先 `npm run build` 或 `bash scripts/init.sh`（約 10 秒）。

## ADR-015 2026-11-28 人群：圖上代理人＋GPU 骨架動畫
- 決定：行人是行人圖上的運動學代理人（不進 Rapier），密度＝區域×時段曲線×天氣；渲染用單一 InstancedMesh，四肢擺動在 TSL 頂點著色器中依每實例相位計算；夜間以地面光照貼圖照亮人物。
- 後果：640 人在 Node 每 tick 約 1.7 ms（含物理）；行人與載具的碰撞反應在 M1 以距離判定實作。

## ADR-014 2026-11-28 關閉 MSAA，改用 FXAA 後製
- 背景：WebGL2 後端在 MSAA＋MRT（emissive 給 bloom）時，強發光表面出現雜點（實測：關閉 antialias 即消失）。
- 決定：`antialias: false`，RenderPipeline 輸出 `fxaa(renderOutput(scene + bloom))`；低畫質不做 FXAA。
- 後果：邊緣略軟；效能更好。WebGPU 後端日後可再評估 MSAA。

## ADR-013 2026-11-28 TSL 以寬鬆型別使用
- 背景：@types/three 0.187 的 TSL 泛型對程序化著色器過嚴，型別體操成本遠高於收益。
- 決定：著色器模組經 `src/render/tsl.ts`（`any`）取用 TSL；其餘程式維持 strict。著色器正確性以截圖與 e2e 驗證。

## ADR-012 2026-11-28 世界尺度不壓縮
- 背景：VISION 允許為節奏壓縮距離，但每一處都要記錄。
- 決定：M0/M1 切片維持 1:1（約 1.4 × 1.4 km）。西門町到龍山寺騎機車約 2 分鐘，節奏可接受。
- 後果：`manifest.compressions` 為空陣列。若日後壓縮，在此記錄並寫進 manifest。

## ADR-011 2026-11-28 建物資料：OSM 為主、建管處 SHP 補樓層、程序化填補空白街廓
- 背景：建管處資料集 151936（建築執照套繪圖）全市僅 10,052 筆，切片內 214 筆，多為較新的 7–15 樓建案；OSM 切片內 972 棟建物（589 棟有 `building:levels`）。兩者都不足以呈現萬華真實的密度（實際數千棟）。
- 決定：(1) OSM 輪廓為主；(2) 與 SHP 多邊形重疊（IoU>0.3 或中心點落入）者，以 SHP `bud_floor` 覆寫樓層（SHP 為官方）；(3) 不與 OSM 重疊的 SHP 多邊形直接加入；(4) 道路圍出的街廓內若建物覆蓋率低於門檻，依 VISION 規則程序化填補窄面寬（4–8 m）、深 12–20 m 的 4–7 樓公寓（`src: 'infill'`）。
- 後果：管線吃真實資料，日後 OSM 或 SHP 更新不需改程式碼即可重建；infill 比例會在 `world:build` 報告中列出。

## ADR-010 2026-11-28 Overpass 連不上，改用 OSM API 0.6 `map` 分塊抓取
- 背景：本環境對 overpass-api.de 的連線被重置（egress proxy `ws_closed_mid_exchange`），api.openstreetmap.org 可用。
- 決定：`tools/world/fetch.ts` 以 3×3 分塊呼叫 `GET /api/0.6/map?bbox=`（每塊遠低於 50,000 節點上限），合併後依 id 去重。抓取範圍比切片 bbox 外擴約 200 m，讓邊界道路連續。原始 XML 以 gzip 快取在 `data/raw/osm/`，附 `FETCHED_AT.txt`。
- 後果：重新抓取只在快取不存在或加 `--refresh` 時進行；`world:build` 完全離線。

## ADR-009 2026-11-28 自動化截圖一律走 WebGL2 後端
- 背景：Linux 無頭 Chromium（無 GPU）中 WebGPU 初始化後 `Instance dropped in popErrorScope`，截圖全黑；`forceWebGL` 的 WebGL2（SwiftShader）實測可正確渲染含 MRT＋bloom 的畫面（見 PROGRESS.md 第一個 session）。
- 決定：`?renderer=webgl` 開關映射到 `WebGPURenderer({ forceWebGL: true })`。`npm run shots`、e2e、bench:ci 一律加此參數。真實玩家預設 WebGPU，不支援時 three 自動退回 WebGL2。
- 後果：WebGPU（WGSL）路徑在本環境無法自動驗證，列為已知風險；只用 three 內建 TSL 節點以降低兩後端差異。

## ADR-008 2026-11-28 npm 使用 legacy-peer-deps
- 背景：npm 10.9.9 的 arborist 在解析 eslint 10 ＋ typescript-eslint ＋ vitest 的 peer set 時崩潰（`Cannot read properties of null (reading 'edgesOut')`）。
- 決定：repo 根目錄 `.npmrc` 設 `legacy-peer-deps=true`。所有版本精確鎖定，peer 相容性已人工確認（typescript-eslint 8.74 要求 TS <6.1；vitest 5.1.1 接受 vite ^8）。
- 後果：升級套件時要手動檢查 peer 範圍。

## ADR-007 2026-11-28 字型：Noto Sans TC（OFL）建置時子集化
- 決定：原始可變字型 `NotoSansTC[wght].ttf` 放 `data/raw/fonts/`（含 OFL.txt）。`npm run fonts:build` 掃描字串表、世界資料（街名、店名）、UI 與 mockup，產生 `public/fonts/` 下的 woff2 子集（固定 wght 實例），遊戲執行期不做網路請求。
- 後果：新增文字後要重跑 `fonts:build`（verify 會檢查缺字）。

## ADR-006 2026-11-28 座標系與投影
- 決定：區域 ENU（x 東、y 上、z 南），原點 bbox 中心，自訂 tmerc。TWD97（EPSG:3826, TM2 121°E, k=0.9999, FE=250000）以 proj4 轉 WGS84 再投影；TWD97 與 WGS84 的基準差 < 1 m，忽略。
- 後果：所有世界資料、sim 與 render 共用一套座標；測試以已知地標（龍山寺、紅樓）的經緯度驗證投影誤差 < 2 m。

## ADR-005 2026-11-28 載具：Rapier 射線載具控制器＋自訂輔助力
- 背景：技術方向指定 Rapier 的 `DynamicRayCastVehicleController`。機車兩輪會傾倒。
- 決定：汽車與計程車用 4 輪射線載具。機車用 4 個射線輪（窄輪距 0.24 m 模擬前後輪接地）＋ 鎖定世界 roll；壓車角由 sim 依速度與轉向計算（物理不倒，視覺傾斜），並以壓車角回饋到可用轉向。額外的偏航輔助、速度敏感轉向、甩尾控制都寫在 `src/sim/vehicles/assists.ts`，可單元測試。底盤開 CCD，防止 150 km/h 穿模。
- 後果：機車手感主要由調校表與輔助決定；sim 測試量測 0–50 km/h、煞車距離、迴轉半徑、壓車反應時間。

## ADR-004 2026-11-28 交通代理人不跑剛體動力學
- 決定：交通車與行人是運動學代理人（沿車道折線，IDM 跟車），在 Rapier 中以 `kinematicPositionBased` 剛體存在，讓玩家載具能撞上它們；被大力撞擊時轉為動態剛體數秒（翻車、打滑），之後淡出回收。
- 後果：數百台機車的成本可控；碰撞仍有真實反應。

## ADR-003 2026-11-28 版本鎖定（2026-11-28 查證）
- three **0.187.0**（2026-10-30；`three/webgpu`、`three/tsl`；`RenderPipeline` 取代已棄用的 `PostProcessing`（r183））、@types/three 0.187.0
- @dimforge/rapier3d-compat **0.21.0**（2026-09-25；`world.createVehicleController(chassis)`、`world.createCharacterController(offset)`）
- vite 8.3.8、vitest 5.1.1、typescript 6.0.3（TS 7 為 Go 原生版，typescript-eslint 尚不支援）、eslint 10.14.0、typescript-eslint 8.74.0、playwright 1.63.0（與預裝的 chromium-1243 相符）、tsx 4.23.15
- 建置工具：proj4 2.23.0（MIT）、shapefile 0.6.6（BSD-3）、subset-font 2.9.0（BSD-3）
- 查證方式：`npm view <pkg> version time`、直接閱讀已安裝套件原始碼（`node_modules/three/src/Three.WebGPU.js`、`node_modules/@dimforge/rapier3d-compat/dist/control/*.d.ts`）。**無法確認**：WebGPU 後端在真實 GPU 上的行為（本機無 GPU）；Safari/Firefox 的 WebGPU 狀態未實測。

## ADR-002 2026-11-28 repo 根目錄 = /home/user
- 決定：工作目錄即 repo 根，CLAUDE.md 在根目錄，冷啟動的 session 自動載入。

## ADR-001 2026-11-28 執行時間預算
- 開始：2026-11-28T05:41:12Z；預算 16 小時（至約 21:41Z）。目標：完成 M1，有剩才做 M2。
