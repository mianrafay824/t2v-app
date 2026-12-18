// Mocked DOM test for the job controls: Pause job, Resume job, Reject at any stage, Hand to another laptop,
// Pause one device, the new-channel hint and "Checking the queue…" (topic2video sheet action jobctl).
// Run: node tests/job-controls.test.cjs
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
const eq = (s, exp) => assert.deepEqual(JSON.parse(JSON.stringify(get(s))), exp);

(async () => {
  const PASTED = { Doc: 'D', Review: 'D', Channel: 'weather' };
  const now = new Date().toISOString();
  const ctl = (r) => get(`jobControls(${JSON.stringify(r)}).join('|')`);
  const targets = (r) => JSON.parse(get(`JSON.stringify(handoffTargets(${JSON.stringify(r)}))`));

  // ---- older backend: no new buttons, Reject still works the old way
  get("caps={devices:true}; devices=[{device:'MIAN',at:new Date().toISOString()},{device:'SPARE',at:new Date().toISOString()}]");
  assert.equal(ctl({ ...PASTED, Status: 'rendering', Device: 'MIAN' }), '');
  assert.deepEqual(targets({ ...PASTED, Status: 'review', Device: 'MIAN' }), []);

  // ---- which buttons show
  get("caps={devices:true,jobControl:true,devicePause:true}");
  let h = ctl({ ...PASTED, Status: 'rendering', Device: 'MIAN' });
  assert.match(h, /data-c="hold">Pause job/);
  assert.match(h, /data-c="reject">Reject</);
  assert.match(h, /data-c="handoff" data-to="SPARE">Hand to SPARE/);
  assert.doesNotMatch(h, /Hand to MIAN/, 'never offer the laptop that has it');
  h = ctl({ ...PASTED, Status: 'held', Device: 'MIAN' });
  assert.match(h, /data-c="resume">Resume job/);
  assert.doesNotMatch(h, /Pause job/);
  assert.match(h, /Hand to SPARE/);
  h = ctl({ Status: 'writing', Device: 'MIAN' });
  assert.doesNotMatch(h, /Pause job/, 'writing uses Claude: it finishes first');
  assert.match(h, /Reject/);
  assert.doesNotMatch(h, /Hand to/, 'a script being written stays on its laptop');
  assert.deepEqual(targets({ Status: 'review', Device: 'MIAN', Review: 'R' }), [], 'a laptop-written script cannot move');
  assert.deepEqual(targets({ Status: '', Device: '' }), ['MIAN', 'SPARE'], 'a topic not started can go to either');
  h = ctl({ Status: 'done', Device: 'MIAN', Notes: 'E:\\x.mp4' });
  assert.match(h, /Reject video/);
  assert.doesNotMatch(h, /Hand to/, 'a finished video stays where it is');
  assert.doesNotMatch(ctl({ Status: 'done', Cloud: 'https://www.kaggle.com/x' }), /Reject/);
  assert.equal(ctl({ Status: 'rejected' }), '');
  assert.equal(ctl({ Status: 'uploaded' }), '');
  assert.doesNotMatch(ctl({ ...PASTED, Status: 'review' }), /data-c="reject"/, 'review keeps its own Reject button');
  get("devices=[{device:'MIAN',at:new Date().toISOString()},{device:'SPARE',at:new Date().toISOString()},{device:'PC',at:new Date().toISOString()}]");
  assert.deepEqual(targets({ ...PASTED, Status: 'approved', Device: 'MIAN' }), ['SPARE', 'PC', '']);
  assert.match(ctl({ ...PASTED, Status: 'approved', Device: 'MIAN' }), /data-to="">Hand to another laptop/);
  get("devices=[{device:'MIAN',at:new Date().toISOString()}]");
  assert.deepEqual(targets({ ...PASTED, Status: 'approved', Device: 'MIAN' }), [], 'one laptop: nothing to hand to');
  get("devices=[{device:'MIAN',at:new Date().toISOString()},{device:'SPARE',at:new Date().toISOString()}]");

  // ---- the questions say what happens
  get(`worker={device:'MIAN',at:new Date().toISOString(),row:4,job:{stage:'final'}}; devices=[{device:'MIAN',at:new Date().toISOString(),row:4,job:{stage:'final'}},{device:'SPARE',at:new Date().toISOString()}]`);
  const q = (r, op, to = '') => get(`controlQuestion(${JSON.stringify(r)}, '${op}', '${to}')`);
  const running = { ...PASTED, row: 4, Title: 'El Nino', Status: 'rendering', Device: 'MIAN', Approve: true };
  assert.match(q(running, 'hold'), /stops it within a minute.*carries on from its finished steps/);
  assert.match(q(running, 'handoff', 'SPARE'), /Hand El Nino to SPARE\?.*partial files stay.*renders it \(your approval is kept\)/);
  assert.match(q({ ...PASTED, row: 8, Title: 'B', Status: 'local-script' }, 'handoff', 'SPARE'), /waits for your approval/);
  assert.match(q({ row: 9, Title: 'V', Status: 'done' }, 'reject'), /deletes the video files/);
  assert.match(q({ row: 10, Title: 'K', Status: 'cloud-rendering' }, 'reject'), /Kaggle run is not stopped/);

  // ---- the calls
  answers = { jobctl: { ok: true, to: 'SPARE', stopping: true, device: 'MIAN', keepsApproval: true }, list: { rows: [running] } };
  get(`rows=[${JSON.stringify(running)}]`);
  calls.length = 0;
  ctx.__b = { disabled: false, dataset: { to: 'SPARE' } };
  await get("(async () => { await control(rows[0], 'handoff', __b); })()");
  const sent = calls.filter((c) => c[0] === 'jobctl').map((c) => c[1]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].op, 'handoff');
  assert.equal(sent[0].to, 'SPARE');
  assert.equal(sent[0].row, 4);
  assert.match(element('#j-msg').textContent, /Handed to SPARE\. MIAN stops it within a minute\. It renders there without asking again\./);
  // cancelled at the question: nothing sent
  confirmed = false;
  calls.length = 0;
  await get("(async () => { await control(rows[0], 'hold', {disabled:false,dataset:{}}); })()");
  assert.equal(calls.filter((c) => c[0] === 'jobctl').length, 0);
  confirmed = true;
  // hold / resume / reject send their op only (no "to")
  answers.jobctl = { ok: true, status: 'held', stopping: false };
  calls.length = 0;
  await get("(async () => { await control(rows[0], 'hold', {disabled:false,dataset:{}}); })()");
  assert.deepEqual(Object.keys(calls.find((c) => c[0] === 'jobctl')[1]).sort(), ['action', 'op', 'row', 'secret']);
  assert.match(element('#j-msg').textContent, /^Paused\. Press Resume job/);
  answers.jobctl = { ok: true, status: 'rejected', deletesFiles: true };
  await get("(async () => { await control(rows[0], 'reject', {disabled:false,dataset:{}}); })()");
  assert.match(element('#j-msg').textContent, /deletes the video files/);
  // an error from the Sheet shows and the button comes back
  answers.jobctl = { error: 'This script was written on MIAN and is kept only there.' };
  ctx.__b = { disabled: false, dataset: { to: 'SPARE' } };
  await get("(async () => { await control(rows[0], 'handoff', __b); })()");
  assert.match(element('#j-msg').textContent, /kept only there/);
  assert.equal(ctx.__b.disabled, false);
  // the review screen's Reject uses jobctl on a new backend (so a late status from a laptop can't undo it)
  const NEW = { devices: true, jobControl: true, devicePause: true };
  answers = { jobctl: { ok: true }, list: { rows: [], capabilities: NEW } };
  get("caps={devices:true,jobControl:true,devicePause:true}");
  calls.length = 0;
  await get("(async () => { await act({row:5,Status:'review'}, 'reject', {disabled:false}); })()");
  assert.equal(calls.filter((c) => c[0] === 'jobctl' && c[1].op === 'reject').length, 1);
  assert.equal(calls.filter((c) => c[0] === 'update').length, 0);
  get("caps={}");
  answers.list = { rows: [] };
  calls.length = 0;
  await get("(async () => { await act({row:5,Status:'review'}, 'reject', {disabled:false}); })()");
  assert.equal(calls.filter((c) => c[0] === 'update').length, 1, 'older backend: Reject still updates the row');
  get("caps={devices:true,jobControl:true,devicePause:true}");
  // Retry after "channel not set up" says the laptop sets it up first
  await get(`(async () => { await act({row:6,Status:'failed',Doc:'D',Review:'D',Notes:"Channel 'space' is not set up on this laptop (channels/space)"}, 'retry', {disabled:false}); })()`);
  assert.match(element('#j-msg').textContent, /sets up the channel first/);

  // ---- labels
  eq("label({Status:'held'})", ['paused', 'paused']);
  eq("label({Status:'local-script',Device:'SPARE'})", ['waiting for SPARE', 'run']);
  eq("label({Status:'rejected',Notes:'Rejected after render: the laptop deletes the video files.'})", ['rejected, deleting files', 'failed']);
  eq("label({Status:'rejected',Notes:'Rejected. Video files deleted.'})", ['rejected', 'failed']);
  eq("jobPower({Status:'held'}).kind", 'idle');
  eq("jobPower({Status:'rejected',Notes:'Rejected after render: x'}).kind", 'local');
  eq("bucket({Status:'held'})", 'active');

  // ---- pause one device
  get(`powerFreshUntil=Date.now()+60000; caps={devices:true,devicePause:true,workerHeartbeat:true}; pausedDevices=['SPARE']; devices=[{device:'MIAN',at:new Date().toISOString(),state:'idle'},{device:'SPARE',at:new Date().toISOString(),state:'paused'}]`);
  const dh = get('devicesHtml()');
  assert.match(dh, /<b>SPARE<\/b><span class="muted">idle, paused<\/span><button class="ghost small" data-dev="SPARE">Resume<\/button>/);
  assert.match(dh, /data-dev="MIAN">Pause</);
  answers = { pause: { ok: true, device: 'MIAN', paused: true, pausedDevices: ['SPARE', 'MIAN'] } };
  calls.length = 0;
  await get("(async () => { await pauseDevice('MIAN', {disabled:false}); })()");
  const pc = calls.find((c) => c[0] === 'pause')[1];
  assert.equal(pc.device, 'MIAN');
  assert.equal(pc.paused, true);
  eq('pausedDevices', ['SPARE', 'MIAN']);
  assert.match(element('#now-msg').textContent, /MIAN paused\..*other devices carry on/);
  get("caps={devices:true,workerHeartbeat:true}");
  assert.doesNotMatch(get('devicesHtml()'), /data-dev/, 'older backend: no device pause buttons');

  // ---- New: a channel no device has yet
  get("channelList=[{name:'weather',minutes:12}]");
  element('#n-channel').value = 'space';
  get('newChannelHint()');
  assert.equal(element('#n-chan-hint').textContent, 'New channel: the laptop sets up its folder when the job starts.');
  element('#n-channel').value = 'weather';
  get('newChannelHint()');
  assert.equal(element('#n-chan-hint').textContent, '');

  // ---- job screen: "Checking the queue…" while a reload runs, red only after a failed load
  get(`rows=[{row:3,Status:'review'}]; openRow=3; powerFreshUntil=0; loading=true; loadFailed=false; renderPower()`);
  assert.equal(element('#j-power').textContent, 'Checking the queue…');
  assert.doesNotMatch(element('#j-power').className, /err/);
  get('loading=false; loadFailed=true; renderPower()');
  assert.match(element('#j-power').textContent, /unconfirmed/);
  assert.match(element('#j-power').className, /err/);

  console.log('PASS: job controls, device pause, new channel hint and queue check text.');
})().catch((e) => { console.error(e); process.exit(1); });
