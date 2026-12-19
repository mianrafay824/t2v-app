// Mocked DOM test for disk and charger on the Devices card (topic2video heartbeat disk_gb, battery, plugged).
// Run: node tests/device-health.test.cjs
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
  const at = new Date().toISOString();
  eq("healthLine({device:'OLD',at:'x'})", null, 'an older worker sends nothing: no line');
  eq("healthLine({disk_gb:143.6,battery:88,plugged:true})", { text: '144 GB free · on charger 88%', low: false });
  eq("healthLine({disk_gb:12.4,plugged:true})", { text: 'Low disk: 12 GB free · on mains power', low: true });
  eq("healthLine({disk_gb:6.25,battery:20,plugged:false})", { text: 'Low disk: 6.3 GB free · on battery 20%', low: true });
  eq("healthLine({disk_gb:80,battery:60,plugged:false})", { text: '80 GB free · on battery 60%', low: false });
  eq("healthLine({disk_gb:80,battery:25,plugged:false})", { text: '80 GB free · on battery 25%', low: true });
  eq("healthLine({disk_gb:null,battery:null,plugged:null})", null);
  get(`powerFreshUntil=Date.now()+60000; caps={devices:true,devicePause:true,deviceHealth:true}; devices=[
    {device:'MIAN',at:'${at}',state:'idle',disk_gb:143.6,battery:88,plugged:true},
    {device:'SPARE',at:'${at}',state:'working',row:5,disk_gb:12,battery:20,plugged:false}]`);
  const html = get('devicesHtml()');
  assert.match(html, /<div class="dev-ch muted">144 GB free · on charger 88%<\/div>/);
  assert.match(html, /<div class="dev-ch low">Low disk: 12 GB free · on battery 20%<\/div>/);
  console.log('PASS: disk and charger on the Devices card.');
})().catch((e) => { console.error(e); process.exit(1); });
