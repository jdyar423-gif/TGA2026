#!/usr/bin/env bash
# Idempotent environment setup for TAIPEI RUSH. Safe to re-run.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p logs reports/shots reports/art reports/playtest public/world public/fonts

echo "[init] node $(node --version), npm $(npm --version)"
if [ ! -f .npmrc ] || ! grep -q legacy-peer-deps .npmrc; then echo "legacy-peer-deps=true" >> .npmrc; fi

if [ ! -d node_modules ] || [ package.json -nt node_modules/.package-lock.json ]; then
  echo "[init] installing npm deps"
  if [ -f package-lock.json ]; then npm ci --no-audit --no-fund > logs/init-npm.log 2>&1; else npm install --no-audit --no-fund > logs/init-npm.log 2>&1; fi
fi

# Playwright browsers are pre-installed in /opt/pw-browsers on the cloud image; never run `playwright install` there.
if [ -n "${PLAYWRIGHT_BROWSERS_PATH:-}" ] && [ -d "${PLAYWRIGHT_BROWSERS_PATH}" ]; then
  echo "[init] playwright browsers at ${PLAYWRIGHT_BROWSERS_PATH}"
else
  echo "[init] WARN no PLAYWRIGHT_BROWSERS_PATH; run 'npx playwright install chromium' on a dev machine"
fi
command -v Xvfb >/dev/null 2>&1 && echo "[init] Xvfb available" || echo "[init] WARN Xvfb missing (only needed for headed WebGPU checks)"

# Raw data: OSM cache (gz) and Taipei building SHP are committed under data/raw/.
if [ ! -f data/raw/osm/FETCHED_AT.txt ]; then
  echo "[init] OSM cache missing -> npm run world:fetch"; npm run -s world:fetch
fi

if [ ! -f public/world/manifest.json ] || [ -n "$(find tools/world data/raw -newer public/world/manifest.json -type f 2>/dev/null | head -1)" ]; then
  echo "[init] building world"; npm run -s world:build > logs/init-world.log 2>&1 && tail -3 logs/init-world.log
fi

if [ ! -f public/fonts/manifest.json ]; then
  echo "[init] building font subsets"; npm run -s fonts:build > logs/init-fonts.log 2>&1 && tail -2 logs/init-fonts.log
fi
echo "[init] done"
