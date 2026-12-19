// Mocked DOM test for five laptops: Hand to lists only laptops that are on and not paused; the Devices card lists all five.
// Run: node tests/five-laptops.test.cjs
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const nodes = new Map();
const created = [];
const element = (key) => {
  if (!nodes.has(key)) {
    nodes.set(key, {
      id: key, innerHTML: '', textContent: '', value: '', className: '', hidden: false, disabled: false, dataset: {},
      classList: { toggle() {} },
      insertAdjacentHTML(p, h) { this.innerHTML += h; },
      children: [],
      querySelector(s) { return this.children.find((c) => '.' + c.className === s) || null; },
      appendChild(c) { this.children.push(c); },
    });
  }
  return nodes.get(key);
};
const calls = [];
let answers = {};
let confirmed = true;
let prompted = null;
let badge = null;
const ctx = vm.createContext({
  document: {
    querySelector: element,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement() { const e = { className: '', textContent: '', hidden: false }; created.push(e); return e; },
    visibilityState: 'visible',
  },
  localStorage: { t2vUrl: 'https://script.google.com/macros/s/x/exec', t2vSecret: 's' },
  navigator: {
    setAppBadge(n) { badge = n; return Promise.resolve(); },
    clearAppBadge() { badge = 0; return Promise.resolve(); },
  },
  confirm: (q) => { calls.push(['confirm', q]); return confirmed; },
  prompt: () => prompted,
  fetch: async (url, opt) => {
    const body = JSON.parse(opt.body);
    calls.push([body.action, body]);
    return { json: async () => answers[body.action] || { rows: [] } };
  },
  clearInterval() {}, setInterval() { return 1; }, clearTimeout() {}, setTimeout() { return 1; },
});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'), ctx);
const get = (s) => vm.runInContext(s, ctx);
const eq = (s, exp, why) => assert.deepEqual(JSON.parse(JSON.stringify(get(s))), exp, why);


(async () => {
  await new Promise((r) => setImmediate(r));
  const on = new Date().toISOString();
  const off = new Date(Date.now() - 30 * 60000).toISOString();
  get(`powerFreshUntil=Date.now()+60000; caps={devices:true,devicePause:true,jobControl:true,deviceChannels:true,deviceHealth:true};
    pausedDevices=['LAP3']; deviceChannels={SPARE:['space']};
    devices=[{device:'MIAN',at:'${on}',state:'working',row:4,disk_gb:90},{device:'SPARE',at:'${on}',state:'idle',disk_gb:70},
      {device:'LAP3',at:'${on}',state:'paused',disk_gb:60},{device:'LAP4',at:'${on}',state:'idle',disk_gb:12},
      {device:'LAP5',at:'${off}',state:'idle',disk_gb:50}]`);
  const PASTED = { Doc: 'D', Review: 'D', Channel: 'weather' };
  eq(`handoffTargets(${JSON.stringify({ ...PASTED, Status: 'rendering', Device: 'MIAN' })})`, ['SPARE', 'LAP4', ''],
    'on and not paused, not the one that has it; LAP3 is paused, LAP5 is off');
  eq(`handoffTargets(${JSON.stringify({ ...PASTED, Status: 'review', Device: 'LAP5' })})`, ['MIAN', 'SPARE', 'LAP4', '']);
  eq(`handoffTargets(${JSON.stringify({ Status: '', Device: '' })})`, ['MIAN', 'SPARE', 'LAP4'], 'a topic not started: no "another laptop" without a holder');
  const h = get(`jobControls(${JSON.stringify({ ...PASTED, Status: 'rendering', Device: 'MIAN' })}).join('|')`);
  assert.match(h, /Hand to SPARE/);
  assert.match(h, /Hand to LAP4/);
  assert.match(h, /Hand to another laptop/);
  assert.doesNotMatch(h, /Hand to LAP3|Hand to LAP5/);
  const card = get('devicesHtml()');
  ['MIAN', 'SPARE', 'LAP3', 'LAP4', 'LAP5'].forEach((d) => assert.match(card, new RegExp('<b>' + d + '</b>')));
  assert.match(card, /<b>LAP3<\/b><span class="muted">idle, paused<\/span>/);
  assert.match(card, /<b>LAP5<\/b><span class="muted">off, last seen 30 min ago<\/span>/);
  assert.match(card, /Low disk: 12 GB free/);
  assert.match(card, /Channels: space/);
  get('caps.workerHeartbeat=true');
  eq('workerState().text', '4 of 5 devices on: MIAN, SPARE, LAP3, LAP4.');
  console.log('PASS: five laptops in Hand to and on the Devices card.');
})().catch((e) => { console.error(e); process.exit(1); });
