// Mocked DOM test for the Uploaded button: confirm first, then Status "uploaded"; labels before and after the laptop clears files.
// Run: node tests/uploaded.test.cjs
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
const eq = (s, exp) => assert.deepEqual(get(s), exp);

(async () => {
  const actions = element('#job .actions');
  const job = element('#job');
  // a finished laptop video shows the Uploaded button; a Kaggle one and an unfinished one do not
  actions.innerHTML = '';
  get("rows=[{row:5,Status:'done',Title:'El Nino',Notes:'E:\\\\x\\\\el-nino.mp4 (rendered in 100 min).'}]; openJob(5)");
  assert.match(job.innerHTML, /data-a="uploaded">Uploaded</);
  get("rows=[{row:6,Status:'done',Title:'K',Cloud:'https://www.kaggle.com/code/u/s'}]; openJob(6)");
  assert.doesNotMatch(job.innerHTML, /data-a="uploaded"/);
  get("rows=[{row:7,Status:'review',Title:'R'}]; openJob(7)");
  assert.doesNotMatch(job.innerHTML, /data-a="uploaded"/);

  // pressing it: the confirm names the video and says what is kept; no confirm, no call
  get("rows=[{row:5,Status:'done',Title:'El Nino'}]");
  const b = { disabled: false };
  ctx.__b = b;
  confirmed = false; calls.length = 0;
  await get("(async () => { await act(rows[0],'uploaded',__b); })()");
  assert.equal(calls.filter((c) => c[0] === 'update').length, 0);
  assert.equal(calls[0][1], 'Delete the video files for El Nino? Script, notes and stats are kept.');
  confirmed = true; calls.length = 0;
  answers = { update: { ok: true }, list: { rows: [] } };
  await get("(async () => { await act(rows[0],'uploaded',__b); })()");
  const up = calls.filter((c) => c[0] === 'update');
  assert.equal(up.length, 1);
  assert.equal(up[0][1].row, 5);
  assert.deepEqual(JSON.parse(up[0][1].fields), { Status: 'uploaded' });
  assert.match(element('#j-msg').textContent, /laptop deletes the video files/);

  // labels: waiting for the laptop, then cleared (the worker's note starts with "Uploaded.")
  assert.deepEqual(JSON.parse(get("JSON.stringify(label({Status:'uploaded',Notes:''}))")), ['uploaded, deleting files', 'run']);
  assert.deepEqual(JSON.parse(get("JSON.stringify(label({Status:'uploaded',Notes:'Uploaded. Video files deleted from the laptop: 3.4 GB freed.'}))")), ['uploaded', 'done']);
  eq("bucket({Status:'uploaded'})", 'done');
  eq("jobPower({Status:'uploaded',Notes:''}).kind", 'local');
  eq("jobPower({Status:'uploaded',Notes:'Uploaded. No video files for this job on the laptop.'}).kind", 'idle');
  get("rows=[{row:8,Status:'uploaded',Title:'U',Notes:''}]; openJob(8)");
  assert.match(job.innerHTML, /Marked uploaded/);
  assert.doesNotMatch(job.innerHTML, /data-a="uploaded"/, 'no second press');
  get("rows=[{row:8,Status:'uploaded',Title:'U',Notes:'Uploaded. Video files deleted from the laptop: 3.4 GB freed.'}]; openJob(8)");
  assert.doesNotMatch(job.innerHTML, /Marked uploaded/);
  assert.match(job.innerHTML, /3\.4 GB freed/);

  console.log('PASS: Uploaded button and labels.');
})().catch((e) => { console.error(e); process.exit(1); });
