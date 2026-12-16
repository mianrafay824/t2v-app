// Break tests (Dec 15): hostile or broken Sheet data must not run code in the app, and a dead network must not
// leave buttons stuck. Run: node tests/break.test.cjs
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

function boot() {
  const nodes = new Map();
  const element = (key) => {
    if (!nodes.has(key)) nodes.set(key, { id: key, innerHTML: '', textContent: '', value: '', className: '', hidden: false,
      disabled: false, dataset: {}, classList: { toggle() {} }, insertAdjacentHTML(p, h) { this.innerHTML += h; },
      children: [], querySelector() { return null; }, appendChild(c) { this.children.push(c); } });
    return nodes.get(key);
  };
  const env = { answers: {}, fetchImpl: null };
  const ctx = vm.createContext({
    document: { querySelector: element, querySelectorAll: () => [], addEventListener() {},
      createElement() { return { className: '', textContent: '', hidden: false }; }, visibilityState: 'visible' },
    localStorage: { t2vUrl: 'https://script.google.com/macros/s/x/exec', t2vSecret: 's' }, navigator: {},
    confirm: () => true, prompt: () => null, AbortController,
    fetch: (url, opt) => (env.fetchImpl ? env.fetchImpl(url, opt)
      : Promise.resolve({ json: async () => env.answers[JSON.parse(opt.body).action] || { rows: [] } })),
    clearInterval() {}, setInterval() { return 1; }, clearTimeout, setTimeout: (f, ms) => setTimeout(f, ms > 1000 ? 5 : ms),
    console,
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'), ctx);
  return { ctx, nodes, env, run: (s) => vm.runInContext(s, ctx) };
}

const UNSAFE = /<img|<script|<svg|javascript:|url\(/i;
const X = '<img src=x onerror=alert(1)>';

(async () => {
  // 1. every text field of every row, device and channel holds HTML: nothing may come out as live HTML or a script link
  {
    const a = boot();
    const now = new Date().toISOString();
    const stats = JSON.stringify({ v: 1, qa: { ok: 'fail', reasons: [X], summary: X }, total_seconds: 60, cost_usd: X, stages: { [X]: 5 } });
    a.env.answers.list = {
      rows: [
        { row: 2, Topic: X, Title: X, Notes: X + ' https://x.test/"><script>a</script>', Channel: X, Device: X, Status: 'done',
          Stats: stats, Minutes: X, Updated: X, Cost: X, Review: 'javascript:alert(1)', Files: 'javascript:alert(2)',
          Doc: 'JavaScript:alert(3)', Cloud: ' javascript:alert(4)' },
        { row: 3, Topic: X, Status: 'review', Channel: 'weather', Stats: stats, Updated: now },
        { row: 4, Topic: X, Status: X, Channel: 'weather', Updated: now },
      ],
      worker: { at: now, state: X, row: 3, device: X, job: { topic: X, stage: X, kind: X, last: X, percent: 50, started: X, eta_seconds: 100 } },
      workers: [{ device: X, at: now, state: X, row: 3, job: { topic: X, stage: X, last: X, percent: 50 } },
        { device: X + '2', at: now, row: 2, job: { stage: 'final' } }],
      channels: [{ name: 'weather', display: X, niche: X, accent: 'red;background:url(x)', minutes: X, devices: [X] }, { name: X, display: X }],
      capabilities: { pause: true, laptopScript: true, channels: true, devices: true }, sheetProblem: X,
    };
    await a.run('load()');
    a.run("document.querySelector('#filter').value='all'; render(); renderNow(); openJob(3); openJob(4); openJob(2)");
    a.run("showFiles({ files: [{ name: X, url: 'javascript:alert(5)' }, { name: 'phone-720p.mp4', url: 'https://k.test/a' }], youtube: X })".replace(/X/g, JSON.stringify(X)));
    for (const [k, n] of a.nodes) assert.doesNotMatch(String(n.innerHTML), UNSAFE, 'unsafe HTML in ' + k);
    assert.match(a.nodes.get('#files').innerHTML, /https:\/\/k\.test\/a/, 'real https links still show');
  }

  // 2. odd list replies: no crash, the queue just shows nothing
  for (const bad of [{}, { rows: null }, { rows: 'x' }, { rows: [null, 5, 'x', { Topic: 'no row' }] }]) {
    const a = boot();
    a.env.answers.list = bad;
    await a.run('load()');
    assert.equal(a.run('rows.length'), 0, JSON.stringify(bad));
  }

  // 3. no network: a plain message, and the Send button comes back
  {
    const a = boot();
    a.env.fetchImpl = () => Promise.reject(new TypeError('Failed to fetch'));
    a.nodes.set('#n-title', Object.assign(a.run("document.querySelector('#n-title')"), { value: 'Rain' }));
    await a.run("$('#submit').onclick()");
    assert.match(a.nodes.get('#n-msg').textContent, /No connection/);
    assert.equal(a.nodes.get('#submit').disabled, false);
  }

  // 4. a request that never answers: given up after the timeout, with a message that says to check before sending again
  {
    const a = boot();
    a.env.fetchImpl = (url, opt) => new Promise((resolve, reject) => {
      opt.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    });
    await a.run("$('#submit').onclick()");
    assert.match(a.nodes.get('#n-msg').textContent, /took too long/);
    assert.equal(a.nodes.get('#submit').disabled, false);
  }

  // 5. an error that is not text (an object) still reads as a sentence
  {
    const a = boot();
    a.env.answers.pause = { error: { code: 500 } };
    a.run('caps = { pause: true }');
    await a.run("$('#pause').onclick()");
    assert.equal(a.nodes.get('#now-msg').textContent, 'The Sheet reported a problem.');
  }

  console.log('PASS: break tests (no unsafe HTML or links, odd replies, offline, timeout).');
})().catch((e) => { console.error(e); process.exit(1); });
