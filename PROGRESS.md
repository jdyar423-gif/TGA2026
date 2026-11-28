# PROGRESS（最新在最上面）

執行開始：**2026-11-28T05:41:12Z**　預算 16 小時（至約 21:41Z）　目標：M1（有剩做 M2）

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
