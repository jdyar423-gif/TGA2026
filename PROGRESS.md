# PROGRESS（最新在最上面）

執行開始：**2026-11-28T05:41:12Z**　預算 16 小時（至約 21:41Z）　目標：M1（有剩做 M2）

## Session 1（續 3）— 12:05Z
- **Known gap（M0 美術總監，第 3 輪後）**：M0 台北辨識度、原創性停在 3（第 3 輪 SCORES 3,4,3,3,3，`reports/art/M0-20261128-1031.md`）。
  西門町缺招牌級識別：截圖中看不到大看板或 LED、也沒有街頭藝人；程序化痕跡仍在：同一張內景卡重複、騎樓和騎車書籤的街道是空的、
  路人都是同一個方塊人。對應修正（報告第 2–5 項）移到 M1 視覺工作，M1 關卡由美術總監重新評分。一致性首次 ≥4。
- 美術第 3 輪唯一 blocker（收據顯示 `{street}`／`{food}` 範本字串）已修：所有收據行都帶變數，格式化不再漏出 `{…}`
  （`tests/sim/missions.test.ts` M1-MIS-007b）。
- 改了什麼：交通硬上限與密度基準分開、AI 在玩家擋住的車陣裡按喇叭、被撞 AI 車用撞前速度推動、AI 繞過走在車道上的行人；
  撞車犯罪看「玩家朝對方」的接近速度、逆向容許跨中線（ADR-024）；GPS 多起點（可迴轉）＋擴大終點半徑、自動駕駛無路線時不再直線穿牆、
  牆面感測；警車依煞停距離減速不再撞人、派遣不在玩家身邊冒出；OSM 日文新字體正規化（観→觀，ADR-023）；字型子集 cmap 覆蓋測試。

## Session 1（續 2）— 10:05Z
- 改了什麼：M1 核心玩法——目擊制通緝（視線、通報延遲、監視器、警察親見、1–3 級、躲藏降溫、記憶、道路圖追捕＋3 級包夾、逮捕）、
  犯行偵測（撞人／推人／搶車／騎樓／闖紅燈／逆向）、行人閃避跌倒、送醫流程；任務框架＋三條主線；GPS（有向車道圖）＋自動駕駛 bot；
  街頭競速（2 條巷弄賽道、3 名 AI）、夾娃娃機、活動 UI；合併 UI（HUD／手機／選單／i18n）與存讀檔分支。
- 美術第 3 輪修正：天空逆 ACES（修掉 sRGB 重複線性化）、行人四肢（positionNode 在 instancing 之後——見陷阱）、
  看板／LED、店名去重與品牌衛生、字型子集隨世界重建、鏡頭與玩家入鏡、近距離淡出、行道樹打光；世界：移除吞掉車道的建物。
- 證據：`tests/sim/wanted.test.ts` 23/23（`reports/evidence/sim-20261128-0834.log`），M1 14 項翻為 passing；任務 MIS-001/005/006/007 通過。
- 接下來：任務 bot 全通、社群／外送與城市作息分支合併、美術第 3 輪審查、M0 功能逐項驗證翻牌、playtester。
- 風險：任務 2 追逐 bot 不穩；WebGPU 路徑仍未實測；平行分支合併衝突（i18n JSON）。

## Session 1（續）— 07:35Z
- 改了什麼：世界管線（7,000 棟、真實街名、號誌、停等區／待轉區、行人圖）、TSL 立面／地面／招牌、人群、機車、鏡頭書籤、
  音訊（合併 audio-engine 分支並接上遊戲）、UI mockup（合併）、驗證階梯（world/vehicle sim、unit、e2e、bench:ci、verify）。
- 證據：`tests/sim/world.test.ts` 13/13、`tests/sim/vehicles.test.ts` 8/8、`npm run e2e` 6/6、`bench:ci` 全過（最糟視角 1,419 draw calls、1.37M 三角形、
  chunk 串流 16 ms、heap 232 MB）；截圖 `reports/shots/*.png`。
- 修掉的大坑：屬性抖動被 sin-hash 放大成逐像素雜點；招牌 atlas 索引抖動；MSAA+MRT 雜點（見 CLAUDE.md 陷阱）。
- 接下來：M0 美術總監審查 → 修正 → M1 交通（車道 AI、號誌、機車潮、兩段式左轉）→ 行人反應／通緝。
- 風險：WebGPU 路徑未實測；人物造型仍偏方塊；夜市與廟宇細節不足（M1）。

## Session 1 — 2026-11-28 05:41Z 起
- 改了什麼：建立 repo（/home/user，origin = jdyar423-gif/tga2026，空 repo、唯讀）、鎖定版本（ADR-003）、
  抓取 OSM（API 分塊，Overpass 被擋，ADR-010）與建管處 SHP、Noto Sans TC 字型；寫好 CLAUDE.md、docs/、評審代理、verify skill。
- 證據：smoke 截圖 WebGL2 後端含 bloom 正常、WebGPU 無頭全黑（ADR-009）；OSM 切片內 972 棟建物、156 個號誌節點、308 個街名。
- 接下來：features.json → 世界管線 world:build → M0 渲染＋機車。
- 風險：無 GPU，WebGPU 路徑無法自動驗證；建物資料稀疏需程序化填補（ADR-011）。
