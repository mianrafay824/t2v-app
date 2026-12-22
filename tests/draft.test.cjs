// Fix 3: the New video form is kept on the device while it is filled in, comes back after a reload, and is cleared
// only after a successful send. Run: node tests/draft.test.cjs
const assert = require('node:assert/strict');
const { makeApp } = require('./lib/harness.cjs');

(async () => {
  const storage = { t2vUrl: 'https://script.google.com/macros/s/x/exec', t2vSecret: 's' };
  const A = makeApp({ storage });
  const SCRIPT = 'CHANNEL: weather\n' + 'Fog forms when air cools. '.repeat(30);
  A.val('#n-title', 'Why fog forms'); A.get("$('#n-title').oninput()");
  A.val('#n-script', SCRIPT); A.get("$('#n-script').oninput()");
  A.val('#n-min', '11'); A.get("$('#n-min').oninput()");
  A.val('#n-voice', 'am_onyx'); A.get("$('#n-voice').onchange()");
  const saved = JSON.parse(storage.t2vDraft);
  assert.equal(saved.title, 'Why fog forms');
  assert.equal(saved.script, SCRIPT);
  assert.equal(saved.channel, 'weather', 'the channel filled from the CHANNEL: line is kept too');
  assert.equal(saved.minutes, '11');

  // reload (a new app on the same storage): everything is back and the user is told
  const B = makeApp({ storage });
  assert.equal(B.element('#n-title').value, 'Why fog forms');
  assert.equal(B.element('#n-script').value, SCRIPT);
  assert.equal(B.element('#n-channel').value, 'weather');
  assert.equal(B.element('#n-min').value, '11');
  assert.equal(B.element('#n-voice').value, 'am_onyx');
  assert.match(B.element('#n-msg').textContent, /unsent draft is back/);

  // a failed send keeps the draft
  B.state.offline = true;
  await B.get('$("#submit").onclick()');
  assert.match(B.element('#n-msg').textContent, /No connection/);
  assert.ok(JSON.parse(storage.t2vDraft).script, 'still saved after a failed send');
  const C = makeApp({ storage });
  assert.equal(C.element('#n-script').value, SCRIPT);
  assert.match(C.element('#n-msg').textContent, /may have reached the Sheet already/);

  // a good send clears it; the next reload starts empty
  C.state.answers.submit = { ok: true, row: 9, route: 'laptop' };
  await C.get('$("#submit").onclick()');
  assert.match(C.element('#n-msg').textContent, /row 9/);
  assert.equal(storage.t2vDraft, undefined);
  const D = makeApp({ storage });
  assert.equal(D.element('#n-title').value, '');
  assert.equal(D.element('#n-script').value, '');

  // an emptied form leaves nothing behind
  D.val('#n-title', 'x'); D.get("$('#n-title').oninput()");
  assert.ok(storage.t2vDraft);
  D.val('#n-title', ''); D.get("$('#n-title').oninput()");
  assert.equal(storage.t2vDraft, undefined);
  console.log('draft: all passed');
})().catch((e) => { console.error(e); process.exit(1); });
