// Mocked DOM test for channels per laptop (Devices card on Now, the "no laptop takes this channel" label).
// Run: node tests/device-channels.test.cjs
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
  await new Promise((r) => setImmediate(r)); // the app's own first load() at start, before the test sets its state
  const fresh = new Date().toISOString();
  get(`powerFreshUntil=Date.now()+60000; channelList=[{name:'space',display:'Space'},{name:'weather',display:'Weather'}]; devices=[{device:'MIAN',at:'${fresh}',state:'idle'},{device:'SPARE',at:'${fresh}',state:'idle'}]`);

  // older backend: no channel line, no label change
  get("caps={devices:true,devicePause:true}; deviceChannels={SPARE:['space']}");
  assert.doesNotMatch(get('devicesHtml()'), /Channels:/);
  eq("noLaptopTakes({Status:'local-script',Channel:'weather'})", false);

  get("caps={devices:true,devicePause:true,deviceChannels:true}");
  const html = get('devicesHtml()');
  assert.match(html, /<b>MIAN<\/b>[\s\S]*Channels: all/);
  assert.match(html, /<b>SPARE<\/b>[\s\S]*Channels: Space\s*<button class="link" data-devch="SPARE">Change<\/button>/);
  eq("devChannels('spare')", ['space']);
  eq("devChannels('MIAN')", []);

  // a channel no laptop takes
  get("deviceChannels={SPARE:['space'],MIAN:['space']}");
  eq("noLaptopTakes({Status:'local-script',Channel:'weather'})", true);
  eq("label({Status:'local-script',Channel:'weather'})", ['no laptop takes this channel', 'failed']);
  eq("label({Status:'',Channel:'weather'})", ['no laptop takes this channel', 'failed']);
  assert.match(get("needsYou({Status:'',Channel:'weather'})"), /no laptop takes its channel/);
  eq("noLaptopTakes({Status:'local-script',Channel:'weather',Device:'SPARE'})", false, 'handed to SPARE: it takes it');
  eq("noLaptopTakes({Status:'review',Channel:'weather'})", false, 'already started somewhere');
  eq("noLaptopTakes({Status:'local-script',Channel:''})", false);
  eq("noLaptopTakes({Status:'local-script',Channel:'space'})", false);
  get("deviceChannels={SPARE:['space']}");
  eq("noLaptopTakes({Status:'local-script',Channel:'weather'})", false, 'MIAN takes every channel');

  // Change: prompt, then device_channels with the typed list
  prompted = 'space, Weather';
  answers = { device_channels: { ok: true, device: 'SPARE', channels: ['space', 'weather'], deviceChannels: { SPARE: ['space', 'weather'] } } };
  calls.length = 0;
  await get("(async () => { await setDeviceChannels('SPARE', {disabled:false}); })()");
  const sent = calls.find((c) => c[0] === 'device_channels')[1];
  assert.equal(sent.device, 'SPARE');
  assert.deepEqual(sent.channels, ['space', 'Weather']);
  eq("devChannels('SPARE')", ['space', 'weather']);
  assert.match(element('#now-msg').textContent, /SPARE now starts only Space, Weather jobs/);
  // cancel the prompt: nothing sent
  prompted = null;
  calls.length = 0;
  await get("(async () => { await setDeviceChannels('SPARE', {disabled:false}); })()");
  assert.equal(calls.length, 0);
  // empty = every channel
  prompted = '';
  answers = { device_channels: { ok: true, device: 'SPARE', channels: [], deviceChannels: {} } };
  await get("(async () => { await setDeviceChannels('SPARE', {disabled:false}); })()");
  assert.match(element('#now-msg').textContent, /SPARE takes every channel again/);
  // an error shows
  prompted = 'bad name!';
  answers = { device_channels: { error: 'Not a channel name: name! (letters, digits, - and _).' } };
  await get("(async () => { await setDeviceChannels('SPARE', {disabled:false}); })()");
  assert.match(element('#now-msg').textContent, /Not a channel name/);

  console.log('PASS: channels per laptop on the Devices card and the queue label.');
})().catch((e) => { console.error(e); process.exit(1); });
