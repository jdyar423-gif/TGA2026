# CREDITS 製作名單 · 授權明細

TAIPEI RUSH 台北狂飆 is an original work. Landmarks and brands in the game are fictional parodies; no real people,
politicians or political messages appear. 原創作品；地標與品牌皆為虛構諧仿。

The same list is shown in game (title screen → 製作名單 Credits, and on the pause screen), from `src/ui/credits.ts`.
`tests/unit/credits.test.ts` keeps this file, the in-game list and `package.json` in sync.

## Data 資料來源

| Source | Use | Licence | Attribution |
|---|---|---|---|
| OpenStreetMap (API 0.6, cached in `data/raw/osm/`) | Streets, street names, rail, land use, POIs; minimap and phone map | ODbL 1.0 (derived data stays ODbL) | © OpenStreetMap contributors |
| 臺北市建築執照套繪圖 (data.gov.tw dataset 151936) | Building footprints and floor counts | 政府資料開放授權條款－第1版 (Open Government Data License, version 1.0; compatible with CC BY 4.0) | 臺北市建築管理工程處 (Taipei City Construction Management Office) |

## Typeface 字型

| Font | Use | Licence |
|---|---|---|
| Noto Sans TC (Google Fonts `ofl/notosanstc`), subset at build time into `public/fonts/` | All UI and in-world text | SIL Open Font License 1.1 (SIL OFL 1.1, `data/raw/fonts/OFL-NotoSansTC.txt`) |

## Runtime dependencies 執行期相依套件

| Package | Version | Use | Licence |
|---|---|---|---|
| three (three.js) | 0.187.0 | 3D rendering (WebGPU / WebGL2) | MIT |
| @dimforge/rapier3d-compat (Rapier) | 0.21.0 | Physics | Apache-2.0 |

## Build and test tools 建置與測試工具 (not shipped)

| Package | Version | Use | Licence |
|---|---|---|---|
| Vite | 8.3.8 | Dev server and bundler | MIT |
| Playwright | 1.63.0 | Automated testing (e2e bots, screenshots) | Apache-2.0 |
| TypeScript | 6.0.3 | Type checking | Apache-2.0 |
| Vitest | 5.1.1 | Unit and simulation tests | MIT |
| ESLint, @eslint/js | 10.14.0, 10.0.1 | Linting | MIT |
| typescript-eslint | 8.74.0 | Linting | MIT |
| tsx | 4.23.15 | Running TypeScript tools | MIT |
| subset-font | 2.9.0 | Font subsetting | BSD-3-Clause |
| proj4 | 2.23.0 | TWD97 (EPSG:3826) → WGS84 conversion | MIT |
| shapefile | 0.6.6 | Reading the building SHP | BSD-3-Clause |
| pngjs | 7.0.0 | Screenshot analysis | MIT |
| @types/three, @types/node, @types/pngjs | 0.187.0, 22.19.1, 6.0.5 | Type definitions | MIT |

## Music and sound 音樂與音效

All sound effects, ambience and both radio stations are synthesized in real time by the game (WebAudio); no
recordings or samples are used. 所有音效與電台音樂皆為程式即時合成。

| Work | Composer | Use | Status |
|---|---|---|---|
| 〈給愛麗絲〉 Für Elise | Ludwig van Beethoven (貝多芬) | Garbage-truck jingle | 公有領域，原創編曲 Public domain; original arrangement |
| 〈少女的祈禱〉 A Maiden's Prayer | Tekla Bądarzewska (巴達捷夫斯卡) | Garbage-truck jingle | 公有領域，原創編曲 Public domain; original arrangement |
