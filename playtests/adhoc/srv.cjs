// Persistent playtest browser: POST JS (page expression) to http://127.0.0.1:PORT/ev ; GET /shot?name=x
const http = require('http');
const { open, SHOT } = require('./lib.cjs');
const port = +process.argv[2] || 4399; const params = process.argv[3] || '';
(async () => {
  let g = await open(params);
  console.log('ready', g.loadMs);
  http.createServer(async (req, res) => {
    let body = ''; req.on('data', d => body += d); await new Promise(r => req.on('end', r));
    try {
      const u = new URL(req.url, 'http://x');
      if (u.pathname === '/ev') { const r = await g.page.evaluate(body); res.end(typeof r === 'string' ? r : JSON.stringify(r)); }
      else if (u.pathname === '/shot') { res.end(await g.shot(u.searchParams.get('name'))); }
      else if (u.pathname === '/key') { const [k, ms] = body.split(' '); await g.page.keyboard.down(k); await g.page.waitForTimeout(+ms||100); await g.page.keyboard.up(k); res.end('ok'); }
      else if (u.pathname === '/console') { res.end(JSON.stringify(g.consoleErr.filter(s=>!/GPU stall|PCFSoft/.test(s)))); }
      else if (u.pathname === '/reload') { await g.browser.close(); g = await open(body); res.end('reloaded ' + g.loadMs); }
      else if (u.pathname === '/quit') { res.end('bye'); await g.browser.close(); process.exit(0); }
    } catch (e) { res.end('ERR ' + String(e).slice(0, 500)); }
  }).listen(port, '127.0.0.1');
})();
