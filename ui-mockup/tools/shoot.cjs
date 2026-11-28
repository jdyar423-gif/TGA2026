// Screenshot the UI mockups at 1920×1080 into reports/shots/ (headless Chromium, no network).
// usage (from repo root): node ui-mockup/tools/shoot.cjs
// Uses the repo's pinned playwright (matches the preinstalled browsers; never `playwright install`).
const path = require('node:path');
const { chromium } = require(path.join(__dirname, '../../node_modules/playwright'));

const ROOT = path.join(__dirname, '../..');
const url = (f) => 'file://' + path.join(ROOT, 'ui-mockup', f);
const out = (f) => path.join(ROOT, 'reports/shots', f);
const SHOTS = [
  { page: 'hud.html', file: 'mockup-hud.png' },
  { page: 'phone.html', file: 'mockup-phone.png' },
  { page: 'menu.html', file: 'mockup-menu.png', clip: { x: 0, y: 1080, width: 1920, height: 1080 } }, // #pause (settings)
  { page: 'menu.html', file: 'mockup-menu-title.png', clip: { x: 0, y: 0, width: 1920, height: 1080 } }, // #title
];

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
  page.on('requestfailed', (r) => problems.push(`request failed: ${r.url()}`));
  for (const s of SHOTS) {
    await page.goto(url(s.page), { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1500); // the 12 MB variable font needs a moment to rasterise
    const font = await page.evaluate(() => [...document.fonts].map((f) => `${f.family}:${f.status}`).join(','));
    await page.screenshot({ path: out(s.file), clip: s.clip, fullPage: Boolean(s.clip) });
    console.log(`${s.file}  (${font})`);
  }
  await browser.close();
  if (problems.length) { console.error('ERROR ' + problems.join('\nERROR ')); process.exit(1); }
})();
