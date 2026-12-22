// Mocked DOM test for the code each laptop runs and the Undo update button (topic2video #189, Sheet action update_ctl).
// Run: node tests/undo-update.test.cjs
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
  get(`powerFreshUntil=Date.now()+60000; caps={devices:true,devicePause:true}; devices=[
    {device:'MIAN',at:'${at}',state:'idle',code:'3f2a1c9 trial'},
    {device:'G3',at:'${at}',state:'idle'}]`);
  let html = get('devicesHtml()');
  assert.doesNotMatch(html, /Undo update/, 'an older Sheet script (no updateCtl): no button');
  get('caps.updateCtl = true');
  html = get('devicesHtml()');
  assert.match(html, /Code 3f2a1c9 trial\s*<button class="link" data-undo="MIAN">Undo update<\/button>/);
  assert.equal((html.match(/data-undo=/g) || []).length, 1, 'a laptop that sends no code gets no button');
  const b = { disabled: false };
  confirmed = false;
  await get('undoUpdate')('MIAN', b);
  assert.ok(!calls.some((c) => c[0] === 'update_ctl'), 'Cancel sends nothing');
  confirmed = true;
  answers.update_ctl = { ok: true, device: 'MIAN', update: { undo_at: at } };
  await get('undoUpdate')('MIAN', b);
  const sent = calls.find((c) => c[0] === 'update_ctl')[1];
  assert.equal(sent.device, 'MIAN');
  assert.equal(sent.op, 'undo');
  assert.match(element('#now-msg').textContent || element('#now-msg').innerHTML, /MIAN goes back to its earlier code/);
  answers.update_ctl = { error: 'op must be undo, hold or resume' };
  const b2 = { disabled: false };
  await get('undoUpdate')('MIAN', b2);
  assert.equal(b2.disabled, false, 'an error leaves the button usable');
  console.log('PASS: code and Undo update on the Devices card.');
})().catch((e) => { console.error(e); process.exit(1); });
