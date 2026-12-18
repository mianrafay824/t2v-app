// Mocked DOM test: several devices on Now, channel chips and names, channel minutes on New, the QA card.
// Run: node tests/channels-devices-qa.test.cjs
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const nodes = new Map();
const element = (key) => {
  if (!nodes.has(key)) {
    nodes.set(key, {
      id: key, innerHTML: '', textContent: '', value: '', className: '', hidden: false, disabled: false, dataset: {},
      classList: { toggle() {} }, children: [],
      insertAdjacentHTML(p, h) { this.innerHTML += h; },
      querySelector() { return null; }, querySelectorAll() { return []; }, appendChild(c) { this.children.push(c); },
    });
  }
  return nodes.get(key);
};
let answers = {};
const ctx = vm.createContext({
  document: { querySelector: element, querySelectorAll: () => [], addEventListener() {},
    createElement() { return { className: '', textContent: '', hidden: false }; }, visibilityState: 'visible' },
  localStorage: { t2vUrl: 'https://script.google.com/macros/s/x/exec', t2vSecret: 's' },
  navigator: {},
  confirm: () => true,
  fetch: async (url, opt) => ({ json: async () => answers[JSON.parse(opt.body).action] || { rows: [] } }),
  clearInterval() {}, setInterval() { return 1; }, clearTimeout() {}, setTimeout() { return 1; },
});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'), ctx);
const get = (s) => vm.runInContext(s, ctx);

(async () => {
  const now = new Date().toISOString();
  const old = new Date(Date.now() - 3 * 3600e3).toISOString();
  answers.list = {
    rows: [
      { row: 2, Topic: 'Rain in Seattle', Status: 'rendering', Channel: 'weather', Device: 'Laptop', Minutes: 12, Updated: now },
      { row: 3, Topic: 'First farmers', Status: 'writing', Channel: 'ancient-dna', Device: 'Office PC', Minutes: 15, Updated: now },
      { row: 4, Topic: 'Fog', Status: 'done', Channel: 'weather', Updated: now,
        Stats: JSON.stringify({ v: 1, where: 'laptop', total_s: 3600, stages: {}, cost_usd: 0,
          qa: { ok: 'warn', fail: [], warn: ['Captions end 1.4 s after the voice', '<b>x</b>'] } }) },
    ],
    capabilities: { workerHeartbeat: true, devices: true, channels: true },
    worker: { at: now, state: 'working', row: 3, device: 'Office PC', job: { stage: 'narration', percent: 10 } },
    workers: [
      { device: 'Office PC', at: now, state: 'working', row: 3, job: { stage: 'narration', percent: 10 } },
      { device: 'Laptop', at: now, state: 'working', row: 2, job: { stage: 'final', percent: 80, eta_seconds: 600 } },
      { device: 'Old PC', at: old, state: 'idle', row: null },
    ],
    channels: [
      { name: 'weather', display: 'Weather', minutes: 12, accent: '#ffd600', devices: ['Laptop', 'Office PC'] },
      { name: 'ancient-dna', display: 'Ancient DNA', minutes: 15, accent: 'red;}', devices: ['Office PC'] },
    ],
  };
  await get('load()');

  // Now: one live card per working device, and the devices card with the old one off
  const nowHtml = element('#now-job').innerHTML;
  assert.match(nowHtml, /Office PC is working on row 3/);
  assert.match(nowHtml, /Laptop is working on row 2/);
  assert.match(nowHtml, /Final edit and encode/);
  const dev = element('#now-devices').innerHTML;
  assert.match(dev, /Old PC/);
  assert.match(dev, /Offline · last seen 180 min ago/);
  assert.match(dev, /row 2: Final edit and encode/);
  assert.match(element('#now-worker').textContent, /2 of 3 devices on: Office PC, Laptop/);
  assert.equal(get("validEndpoint('https://script.google.com.evil.invalid/macros/s/x/exec')"), false);
  assert.equal(get("validEndpoint('https://script.google.com/macros/s/x/exec')"), true);
  get("devices[0].state = 'blocked: private path'; renderNow()");
  assert.match(element('#now-worker').textContent, /Needs attention/);
  assert.doesNotMatch(element('#now-worker').textContent, /private path/);
  assert.match(element('#now-worker').className, /err/);
  // no device on
  get("devices = devices.map((b) => Object.assign({}, b, { at: " + JSON.stringify(old) + " })); renderNow()");
  assert.match(element('#now-worker').textContent, /No device is on/);
  assert.equal(element('#now-job').innerHTML, '');
  await get('load()');

  // an older Sheet script (no device list): the single heartbeat still works as before
  const keep = answers.list;
  answers.list = { rows: keep.rows, capabilities: { workerHeartbeat: true }, worker: keep.worker };
  await get('load()');
  assert.match(element('#now-job').innerHTML, /Laptop is working on row 3/);
  assert.match(element('#now-devices').innerHTML, /Add a laptop/);
  assert.match(element('#now-devices').innerHTML, /Office PC/);
  const healthy = new Date().toISOString();
  for (const [state, label] of [['idle', 'Idle'], ['sleeping (outside RUN_HOURS)', 'Outside render hours'],
    ['blocked: local detail', 'Needs attention'], ['paused', 'Paused'], ['waiting for the Sheet', 'Waiting for Sheet']]) {
    const b = {device:'Test Laptop', at:healthy, state};
    assert.equal(get('deviceDisplay(' + JSON.stringify(b) + ').label'), label);
  }
  assert.equal(get('deviceDisplay({at:"bad date"}).detail'), 'no check-in yet');
  assert.doesNotMatch(get('deviceDisplay({at:' + JSON.stringify(healthy) +
    ', state:"blocked: C:\\private"}).detail'), /private/);
  assert.match(element('#now-worker').textContent, /Laptop worker is on/);
  answers.list = keep;
  await get('load()');

  // Queue: chips per channel, display names, filter by channel
  element('#filter').value = 'all';
  get('render()');
  const chips = element('#chips').innerHTML;
  assert.match(chips, /data-chan="">All/);
  assert.match(chips, /data-chan="weather"><i style="background:#ffd600"><\/i>Weather/);
  assert.match(chips, /data-chan="ancient-dna">Ancient DNA/, 'a bad accent colour is not put into the page');
  assert.match(element('#jobs').innerHTML, /Weather · 12 min/);
  get("chanFilter = 'ancient-dna'; render()");
  const list = element('#jobs').innerHTML;
  assert.match(list, /First farmers/);
  assert.doesNotMatch(list, /Rain in Seattle/);
  get("chanFilter = ''; render()");
  assert.match(element('#jobs').innerHTML, /QA: check/);

  // New: the channel list and its usual length
  assert.match(element('#channels').innerHTML, /value="ancient-dna">Ancient DNA/);
  element('#n-channel').value = 'ancient-dna';
  element('#n-min').value = '12';
  get('channelPicked()');
  assert.equal(element('#n-min').value, '15');
  element('#n-min').dataset.touched = '1';
  element('#n-channel').value = 'weather';
  get('channelPicked()');
  assert.equal(element('#n-min').value, '15', 'a length you typed stays');

  // Job screen: device and the QA card (escaped)
  get('openJob(4)');
  element('#files').innerHTML = '';
  get('jobExtras(rows.find((r) => r.row === 4))');
  const qa = element('#files').innerHTML;
  assert.match(qa, /Quality check: worth a look/);
  assert.match(qa, /Captions end 1\.4 s after the voice/);
  assert.match(qa, /&lt;b&gt;x&lt;\/b&gt;/);
  get('openJob(3)');
  assert.match(element('#job').innerHTML, /on Office PC/);
  assert.equal(get("qaOf({qa:{ok:'maybe'}})"), null);
  assert.equal(get("qaBadge({Status:'done',Stats:'{\"v\":1,\"qa\":{\"ok\":\"fail\",\"fail\":[\"Black frames\"]}}'})"), ' · <span class="qa bad">QA failed</span>');

  console.log('PASS: devices, channels and quality check assertions.');
})().catch((e) => { console.error(e); process.exit(1); });
