# PROGRESS（最新在最上面）

執行開始：**2026-11-28T05:41:12Z**　預算 16 小時（至約 21:41Z）　目標：M1（有剩做 M2）

## Session 1 — 2026-11-28 05:41Z 起
- 改了什麼：建立 repo（/home/user，origin = jdyar423-gif/tga2026，空 repo、唯讀）、鎖定版本（ADR-003）、
  抓取 OSM（API 分塊，Overpass 被擋，ADR-010）與建管處 SHP、Noto Sans TC 字型；寫好 CLAUDE.md、docs/、評審代理、verify skill。
- 證據：smoke 截圖 WebGL2 後端含 bloom 正常、WebGPU 無頭全黑（ADR-009）；OSM 切片內 972 棟建物、156 個號誌節點、308 個街名。
- 接下來：features.json → 世界管線 world:build → M0 渲染＋機車。
- 風險：無 GPU，WebGPU 路徑無法自動驗證；建物資料稀疏需程序化填補（ADR-011）。
