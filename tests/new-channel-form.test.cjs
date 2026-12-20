// Mocked DOM test for the New channel form and the Laptop pick on New video.
// Run: node tests/new-channel-form.test.cjs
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
const val = (id, v) => { element(id).value = v; };

(async () => {
  await new Promise((r) => setImmediate(r));
  const fresh = new Date().toISOString();
  const old = new Date(Date.now() - 3600000).toISOString();
  get(`powerFreshUntil=Date.now()+60000; channelList=[{name:'weather',display:'Weather',devices:['MIAN']}]; devices=[{device:'MIAN',at:'${fresh}',state:'idle'},{device:'SPARE',at:'${old}',state:'idle'}]`);

  // older backend: no form, no laptop pick
  get('caps={devices:true}; fillChannelForm(); fillDevicePick()');
  assert.equal(element('#nc').hidden, true);
  assert.equal(element('#n-dev-wrap').hidden, true);
  assert.equal(get('pickedDevice()'), '');

  // newer backend: the pick lists every laptop, Auto first, an off laptop marked
  get('caps={devices:true,pickDevice:true,newChannel:true,laptopScript:true}; fillChannelForm(); fillDevicePick()');
  assert.equal(element('#nc').hidden, false);
  assert.equal(element('#n-dev-wrap').hidden, false);
  const opts = element('#n-dev').innerHTML;
  assert.match(opts, /^<option value="">Auto \(the first free laptop\)<\/option>/);
  assert.match(opts, /<option value="MIAN">MIAN<\/option>/);
  assert.match(opts, /<option value="SPARE">SPARE \(off now\)<\/option>/);

  // Send with SPARE picked: submit carries device; the message names it
  val('#n-title', 'Why fog forms'); val('#n-channel', 'weather'); val('#n-min', '12'); val('#n-voice', ''); val('#n-script', '');
  val('#n-dev', 'SPARE');
  answers = { submit: { ok: true, row: 12, route: 'laptop', device: 'SPARE' } };
  calls.length = 0;
  await get('$("#submit").onclick()');
  const sent = calls.find((c) => c[0] === 'submit')[1];
  assert.equal(sent.device, 'SPARE');
  assert.match(element('#n-msg').textContent, /Sent to SPARE \(row 12\)\. If SPARE is off for 30 minutes, another laptop takes it\./);
  // Auto: no device sent
  val('#n-title', 'Hail'); val('#n-dev', '');
  answers = { submit: { ok: true, row: 13, route: 'laptop', device: '' } };
  calls.length = 0;
  await get('$("#submit").onclick()');
  assert.equal(calls.find((c) => c[0] === 'submit')[1].device, undefined);
  // a Kaggle job never carries a laptop
  val('#n-script', 'x '.repeat(300)); val('#n-route', 'cloud'); val('#n-dev', 'MIAN');
  get('fillDevicePick()');
  assert.equal(element('#n-dev-wrap').hidden, true);
  assert.equal(get('pickedDevice()'), '');
  val('#n-script', ''); val('#n-route', 'laptop');

  // New channel: checks before sending
  const add = async () => { await get('(async () => { await addChannel(); })()'); return element('#nc-msg').textContent; };
  val('#nc-name', 'Deep Ocean'); val('#nc-display', ''); val('#nc-preset', ''); val('#nc-niche', ''); val('#nc-voice', '');
  val('#nc-accent', ''); val('#nc-min', ''); val('#nc-aud', '');
  calls.length = 0;
  assert.match(await add(), /Folder name: 2-40 characters/);
  val('#nc-name', 'deep-ocean');
  assert.match(await add(), /Pick a niche/);
  val('#nc-name', 'weather'); val('#nc-preset', 'weather');
  assert.match(await add(), /already a channel named weather/);
  assert.equal(calls.length, 0, 'nothing sent for a form that fails its checks');

  // a good form: new_channel with the values, the list and the job's channel update
  val('#nc-name', 'deep-ocean'); val('#nc-display', 'Deep Ocean'); val('#nc-preset', 'nature'); val('#nc-accent', 'e8b24a');
  answers = { new_channel: { ok: true, channel: { name: 'deep-ocean', display: 'Deep Ocean', voice: 'bm_fable', accent: '#e8b24a', requested: true, devices: [] },
    channels: [{ name: 'deep-ocean', display: 'Deep Ocean', requested: true, devices: [] }, { name: 'weather', display: 'Weather', devices: ['MIAN'] }] } };
  const text = await add();
  const body = calls.find((c) => c[0] === 'new_channel')[1];
  assert.equal(body.name, 'deep-ocean');
  assert.equal(body.preset, 'nature');
  assert.equal(body.accent, '#e8b24a', 'a colour typed without # gets one');
  assert.equal(body.voice, '');
  assert.match(text, /Deep Ocean added \(voice bm_fable, colour #e8b24a\)\. Each laptop sets it up within a minute or two\./);
  assert.equal(element('#nc-name').value, '', 'form cleared');
  assert.equal(element('#n-channel').value, 'deep-ocean', 'the New video channel is the new one');
  assert.match(element('#n-chan-hint').textContent, /being set up/);
  assert.equal(get("chanInfo('deep-ocean').requested"), true);
  // the server's error shows
  val('#nc-name', 'con-x'); val('#nc-preset', 'space');
  answers = { new_channel: { error: 'There is already a channel named con-x.' } };
  assert.match(await add(), /already a channel named con-x/);
  // a typed unknown channel points to the form
  val('#n-channel', 'cooking');
  get('newChannelHint()');
  assert.match(element('#n-chan-hint').textContent, /add it under New channel below first/);

  // the display name fills the folder name until it is typed by hand
  element('#nc-name').dataset = {}; val('#nc-name', '');
  val('#nc-display', 'Map Matters!'); get('$("#nc-display").oninput()');
  assert.equal(element('#nc-name').value, 'map-matters');

  console.log('PASS: New channel form and the Laptop pick on New video.');
})().catch((e) => { console.error(e); process.exit(1); });
