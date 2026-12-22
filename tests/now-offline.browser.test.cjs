// Fix 7: a real-browser test of Now going offline. Starts headless Chrome, serves the app from this folder, answers
// the Sheet's list with two laptops on, then cuts the connection: Now must show the error with the last good update
// time and no old "devices on", also after the app is reopened offline.
// No libraries: Chrome is driven through its DevTools protocol over Node's own WebSocket (Node 22+).
// Run: node tests/now-offline.browser.test.cjs   (CHROME_BIN=/path/to/chrome to pick the browser)
// Without Chrome it skips, except on GitHub (CI=true), where it fails instead.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const SHEET = 'https://script.google.com/macros/s/browser-test/exec';

function findChrome() {
  if (process.env.CHROME_BIN && fs.existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
  for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome']) {
    try { return execFileSync('which', [name], { encoding: 'utf8' }).trim(); } catch (e) {}
  }
  return '';
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
function serve() {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

function launch(bin) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't2v-chrome-'));
  const proc = spawn(bin, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + dir, '--no-first-run',
    '--no-default-browser-check', '--disable-gpu', '--no-sandbox', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  return new Promise((ok, fail) => {
    let err = '';
    const t = setTimeout(() => fail(new Error('Chrome did not start: ' + err.slice(-400))), 30000);
    proc.stderr.on('data', (b) => {
      err += b;
      const m = err.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(t); ok({ proc, dir, ws: m[1] }); }
    });
    proc.on('exit', (c) => { clearTimeout(t); fail(new Error('Chrome exited (' + c + '): ' + err.slice(-400))); });
  });
}

function cdp(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const waiting = new Map();
  const handlers = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waiting.has(m.id)) {
      const { ok, fail } = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) fail(new Error(m.error.message)); else ok(m.result);
    } else if (m.method) handlers.forEach((h) => h(m));
  };
  const send = (method, params = {}, sessionId) => new Promise((ok, fail) => {
    const n = ++id;
    waiting.set(n, { ok, fail });
    ws.send(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  return new Promise((ok, fail) => {
    ws.onopen = () => ok({ send, on: (h) => handlers.push(h), close: () => ws.close() });
    ws.onerror = () => fail(new Error('no DevTools connection'));
  });
}

(async () => {
  if (typeof WebSocket !== 'function') throw new Error('Node 22 or newer is needed (built-in WebSocket).');
  const bin = findChrome();
  if (!bin) {
    if (process.env.CI) throw new Error('No Chrome found on the test machine (set CHROME_BIN).');
    console.log('now-offline.browser: skipped, no Chrome on this machine (set CHROME_BIN to run it)');
    return;
  }
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const chrome = await launch(bin);
  let c;
  try {
    c = await cdp(chrome.ws);
    const { targetId } = await c.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await c.send('Target.attachToTarget', { targetId, flatten: true });
    const page = (method, params) => c.send(method, params, sessionId);

    // the Sheet: answered here, or cut off like a phone with no signal
    let online = true;
    let lists = 0;
    const beat = (device, row) => ({ device, at: new Date().toISOString(), state: 'working', row,
      job: row ? { stage: 'shots', percent: 40 } : null });
    c.on((m) => {
      if (m.method !== 'Fetch.requestPaused' || m.sessionId !== sessionId) return;
      const req = m.params.requestId;
      if (!online) { page('Fetch.failRequest', { requestId: req, errorReason: 'InternetDisconnected' }).catch(() => {}); return; }
      lists++;
      const body = JSON.stringify({ rows: [{ row: 2, Topic: 'Fog', Status: 'rendering', Updated: new Date().toISOString(), JobId: 'jbrowser01' }],
        worker: beat('MIAN', 2), workers: [beat('MIAN', 2), beat('G3', null)], capabilities: { workerHeartbeat: true, devices: true } });
      page('Fetch.fulfillRequest', { requestId: req, responseCode: 200, body: Buffer.from(body).toString('base64'),
        responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Access-Control-Allow-Origin', value: '*' }] }).catch(() => {});
    });
    await page('Fetch.enable', { patterns: [{ urlPattern: 'https://script.google.com/*' }] });
    await page('Page.enable');
    const evaluate = async (expr) => {
      const r = await page('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
      return r.result.value;
    };
    const until = async (what, expr, ms = 15000) => {
      const end = Date.now() + ms;
      let last;
      while (Date.now() < end) {
        try { last = await evaluate(expr); if (last) return last; } catch (e) { last = e.message; }
        await new Promise((r) => setTimeout(r, 200));
      }
      throw new Error(`Timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
    };
    const nowText = "(document.querySelector('#now-worker') || {}).textContent || ''";

    await page('Page.navigate', { url: base + 'index.html' });
    await until('the app', "document.readyState === 'complete' && Boolean(document.querySelector('#v-setup'))");
    await evaluate(`localStorage.t2vUrl = ${JSON.stringify(SHEET)}; localStorage.t2vSecret = 'test'; true`);
    await page('Page.reload');
    await until('Now with two laptops on', `/2 of 2 devices on: MIAN, G3/.test(${nowText})`);
    assert.match(await evaluate("document.querySelector('#now-devices').innerHTML"), /MIAN/);
    assert.ok(lists >= 1);

    // the connection drops; the next refresh fails
    online = false;
    await evaluate('load().then(() => true)');
    const off = await until('the offline message', `/No connection to the Sheet/.test(${nowText}) && ${nowText}`);
    assert.match(off, /Last good update \d{1,2}:\d\d.*\(just now\)\. The laptops' state since then is unknown\./);
    assert.doesNotMatch(off, /devices on/);
    assert.equal(await evaluate("document.querySelector('#now-devices').innerHTML"), '', 'no old devices card');
    assert.equal(await evaluate("document.querySelector('#now-job').innerHTML"), '', 'no old live job');
    assert.equal(await evaluate("document.querySelector('#now-worker').className"), 'msg err');

    // the app is reopened while still offline: the last good time comes from the device
    await page('Page.reload');
    const again = await until('the offline message after a reload', `/No connection to the Sheet/.test(${nowText}) && ${nowText}`);
    assert.match(again, /Last good update .*\. The laptops' state since then is unknown\./);
    console.log('now-offline.browser: all passed (' + path.basename(bin) + ')');
  } finally {
    try { c && c.close(); } catch (e) {}
    chrome.proc.kill('SIGKILL');
    server.close();
    try { fs.rmSync(chrome.dir, { recursive: true, force: true }); } catch (e) {}
  }
})().catch((e) => { console.error(e); process.exit(1); });
