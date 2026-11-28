# Raw data cache (offline world build input)

| Path | Source | License | Fetched |
|---|---|---|---|
| `osm/tile_<r>_<c>.osm.gz` | OpenStreetMap API 0.6 `map` (3x3 tiles, bbox 121.495,25.031 – 121.513,25.048) | ODbL 1.0 — © OpenStreetMap contributors | see `osm/FETCHED_AT.txt` |
| `taipei_buildings/taipei_buildings.zip` | data.gov.tw dataset 151936 臺北市建築執照套繪圖 (SHP, TWD97/EPSG:3826) | 政府資料開放授權條款－第1版 (CC BY 4.0 compatible) — 臺北市建築管理工程處 | see `taipei_buildings/FETCHED_AT.txt` |
| `fonts/NotoSansTC-VF.ttf` | google/fonts `ofl/notosanstc/NotoSansTC[wght].ttf` | SIL OFL 1.1 (`fonts/OFL-NotoSansTC.txt`) | 2026-11-28 |

Re-fetch: `npm run world:fetch -- --refresh` (OSM + SHP). The build (`npm run world:build`) never touches the network.
