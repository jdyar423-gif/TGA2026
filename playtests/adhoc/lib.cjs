const { chromium } = require('/home/user/node_modules/playwright');
const SHOT = process.env.SHOT || '/home/user/reports/playtest/M1-20261128-1426';
async function open(params = '', opts = {}) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const consoleErr = [];
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') consoleErr.push(m.type() + ': ' + m.text().slice(0, 300)); });
  page.on('pageerror', e => consoleErr.push('pageerror: ' + String(e).slice(0, 300)));
  const t0 = Date.now();
  await page.goto('http://127.0.0.1:4199/?renderer=webgl&skipIntro=1' + params);
  await page.waitForFunction('window.__game && window.__game.ready', null, { timeout: 180000 });
  const loadMs = Date.now() - t0;
  const ev = (s) => page.evaluate(s);
  const shot = async (name) => { await page.screenshot({ path: `${SHOT}/${name}.png` }); return `${SHOT}/${name}.png`; };
  const tel = () => ev('JSON.stringify(__game.telemetry())').then(JSON.parse);
  return { browser, page, ev, shot, tel, consoleErr, loadMs };
}
module.exports = { open, SHOT };
