// Mocked DOM test for per-video stats, moving jobs between Kaggle and the laptop, and the "needs you" count.
// Run: node tests/stats-move-alerts.test.cjs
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
  // ---- 1. stats ----
  const stats = JSON.stringify({ v: 1, where: 'kaggle', total_s: 1500, video_s: 413, stages: { narration: 60, pick: 300, final: 900 }, steps: { setup: 90 }, cost_usd: 0 });
  get(`rows=[{row:5,Status:'done',Title:'El Nino',Stats:${JSON.stringify(stats)},Updated:new Date().toISOString()}]`);
  eq("dur(45)", '45 s');
  eq("dur(1500)", '25 min');
  eq("dur(4000)", '1 h 7 min');
  eq("parseStats({Stats:'nonsense'})", null);
  eq("parseStats({})", null);
  eq("tookText(rows[0])", ' · took 25 min');
  eq("tookText({Status:'failed',Stats:rows[0].Stats})", '');
  get("openJob(5)");
  const files = element('#files');
  assert.match(element('#job').innerHTML, /id="files"/);
  // the stats card goes before #files; our mock appends it to #files' innerHTML
  assert.match(files.innerHTML, /Took <b>25 min<\/b> on Kaggle/);
  assert.match(files.innerHTML, /video 6:53/);
  assert.match(files.innerHTML, /cost <b>\$0\.00<\/b>, rendering is free on Kaggle/);
  assert.match(files.innerHTML, /Picking visuals/);
  assert.match(files.innerHTML, /Final video/);
  assert.match(files.innerHTML, /width:100%/);
  assert.match(files.innerHTML, /Steps: setup 2 min/);
  // a job with no stats shows no stats card
  files.innerHTML = '';
  get("rows=[{row:6,Status:'done',Title:'Old'}]; openJob(6)");
  assert.equal(files.innerHTML, '');
  // stats text is escaped
  get(`rows=[{row:7,Status:'done',Stats:JSON.stringify({v:1,where:'laptop',total_s:30,stages:{'<b>x</b>':5},cost_usd:0.03})}]; openJob(7)`);
  assert.doesNotMatch(files.innerHTML, /<b>x<\/b>/);
  assert.match(files.innerHTML, /\$0\.03<\/b> \(script writing\)/);

  // ---- 2. move ----
  const LAPTOP = { Doc: 'D', Review: 'D' }; // pasted laptop script
  const KAGGLE = { Doc: 'D' }; // Kaggle job
  const targets = (r) => JSON.parse(get(`JSON.stringify(moveTargets(${JSON.stringify(r)}))`));
  get("caps={}");
  assert.deepEqual(targets({ ...LAPTOP, Status: 'local-script' }), [], 'old backend: no move buttons');
  get("caps={move:true,cloudReady:true}");
  assert.deepEqual(targets({ ...LAPTOP, Status: 'local-script' }), ['cloud']);
  assert.deepEqual(targets({ ...LAPTOP, Status: 'review' }), ['cloud']);
  assert.deepEqual(targets({ ...LAPTOP, Status: 'failed' }), ['cloud']);
  assert.deepEqual(targets({ ...LAPTOP, Status: 'rendering' }), [], 'never move a job the laptop is rendering');
  assert.deepEqual(targets({ ...LAPTOP, Status: 'approved' }), []);
  assert.deepEqual(targets({ ...KAGGLE, Status: 'cloud' }), ['laptop']);
  assert.deepEqual(targets({ ...KAGGLE, Status: 'cloud-rendering' }), ['laptop']);
  assert.deepEqual(targets({ ...KAGGLE, Status: 'failed' }), ['laptop']);
  assert.deepEqual(targets({ Status: 'failed' }), [], 'a topic with no Doc cannot move');
  assert.deepEqual(targets({ ...KAGGLE, Status: 'done' }), []);
  assert.match(get("moveQuestion({Status:'cloud-rendering'},'laptop')"), /not stopped/);
  assert.doesNotMatch(get("moveQuestion({Status:'cloud'},'laptop')"), /not stopped/);
  get("caps={move:true,cloudReady:false}");
  assert.match(get("moveQuestion({Status:'review'},'cloud')"), /approval/);
  assert.match(get("moveQuestion({Status:'local-script'},'cloud')"), /not set up yet/);
  get("caps={move:true,cloudReady:true}");

  // the button is added on the job screen
  const actions = element('#job .actions');
  actions.innerHTML = '';
  get(`rows=[{row:9,Status:'cloud-rendering',Doc:'D',Channel:'weather',Updated:new Date().toISOString()}]; openJob(9)`);
  assert.match(actions.innerHTML, /data-move="laptop">Move to laptop/);
  // the move call: confirm, then POST move with row and to
  answers = { move: { ok: true, to: 'laptop', kaggleStillRunning: true }, list: { rows: [] } };
  calls.length = 0;
  const b = { disabled: false };
  ctx.__b = b;
  await get("(async () => { await moveJob(rows[0],'laptop',__b); })()");
  const mv = calls.filter((c) => c[0] === 'move');
  assert.equal(mv.length >= 1, true);
  assert.equal(mv[0][1].row, 9);
  assert.equal(mv[0][1].to, 'laptop');
  assert.equal(mv[0][1].channel, undefined, 'channel taken from the row');
  assert.ok(calls.some((c) => c[0] === 'confirm'));
  // no confirm, no call
  get(`rows=[{row:9,Status:'cloud-rendering',Doc:'D',Channel:'weather'}]`);
  confirmed = false; calls.length = 0;
  await get("(async () => { await moveJob(rows[0],'laptop',__b); })()");
  assert.equal(calls.filter((c) => c[0] === 'move').length, 0);
  confirmed = true;
  // missing channel: ask for it; cancel means no call
  get(`rows=[{row:10,Status:'cloud',Doc:'D',Updated:new Date().toISOString()}]`);
  prompted = null; calls.length = 0;
  await get("(async () => { await moveJob(rows[0],'laptop',__b); })()");
  assert.equal(calls.filter((c) => c[0] === 'move').length, 0);
  prompted = ' Weather '; calls.length = 0;
  answers = { move: { ok: true, to: 'laptop' }, list: { rows: [] } };
  await get("(async () => { await moveJob(rows[0],'laptop',__b); })()");
  assert.equal(calls.find((c) => c[0] === 'move')[1].channel, 'weather');
  // an error from the Sheet shows on the job screen
  answers = { move: { error: 'The laptop is working on this job now. Wait for it to finish.' } };
  get(`rows=[{row:11,Status:'review',Doc:'D',Review:'D',Channel:'weather'}]`);
  await get("(async () => { await moveJob(rows[0],'cloud',__b); })()");
  assert.match(element('#j-msg').textContent, /laptop is working on this job/);
  assert.equal(element('#j-msg').className, 'msg err');

  // ---- 3. needs you ----
  const now = Date.parse('2026-12-14T12:00:00Z');
  const need = (r) => get(`needsYou(${JSON.stringify(r)}, ${now})`);
  assert.match(need({ Status: 'review', Approve: false }), /approval/);
  assert.equal(need({ Status: 'review', Approve: true }), '');
  assert.match(need({ Status: 'failed', Updated: '2026-12-14T02:00:00Z' }), /failed/);
  assert.equal(need({ Status: 'failed', Updated: '2026-12-12T02:00:00Z' }), '', 'old failures stop nagging after a day');
  assert.match(need({ Status: 'cloud', Updated: '2026-12-14T11:00:00Z' }), /Kaggle has not started/);
  assert.equal(need({ Status: 'cloud', Updated: '2026-12-14T11:50:00Z' }), '');
  assert.equal(need({ Status: 'rendering' }), '');
  assert.equal(need({ Status: 'done' }), '');
  // count on the Queue button and the app icon, and the "Needs you" filter
  const recent = new Date().toISOString();
  get(`rows=[{row:2,Status:'review',Approve:false,Title:'A'},{row:3,Status:'failed',Updated:${JSON.stringify(recent)},Title:'B'},{row:4,Status:'done',Title:'C'}]`);
  element('#filter').value = 'needs';
  get("render()");
  const queueBtn = element('nav button[data-go=queue]');
  assert.equal(queueBtn.children[0].textContent, '2');
  assert.equal(queueBtn.children[0].hidden, false);
  assert.equal(badge, 2);
  const list = element('#jobs').innerHTML;
  assert.match(list, /data-row="2"/);
  assert.match(list, /data-row="3"/);
  assert.doesNotMatch(list, /data-row="4"/);
  get("rows=[{row:4,Status:'done'}]; render()");
  assert.equal(queueBtn.children.length, 1, 'badge reused, not duplicated');
  assert.equal(queueBtn.children[0].hidden, true);
  assert.equal(badge, 0);
  // the job screen says why it needs you
  element('#j-msg').innerHTML = '';
  get("rows=[{row:2,Status:'review',Approve:false,Doc:'D',Review:'D'}]; openJob(2)");
  assert.match(element('#j-msg').innerHTML, /Needs you: the script waits for your approval/);

  // ---- test alert button ----
  answers = { alert_test: { ok: true } };
  calls.length = 0;
  await element('#alert-test').onclick();
  assert.equal(calls[0][0], 'alert_test');
  assert.match(element('#alert-msg').textContent, /Sent/);
  answers = { alert_test: { error: 'Set NTFY_TOPIC in Script Properties first.' } };
  await element('#alert-test').onclick();
  assert.match(element('#alert-msg').textContent, /NTFY_TOPIC/);

  console.log('PASS: stats, move and needs-you assertions.');
})().catch((e) => { console.error(e); process.exit(1); });
