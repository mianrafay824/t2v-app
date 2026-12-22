// Fix 4: each video gets one submit id; sending it again after a timeout reuses that id (the Sheet then returns the
// first job), a changed video gets a new one, and the id survives a reload. Run: node tests/submit-id.test.cjs
const assert = require('node:assert/strict');
const { makeApp } = require('./lib/harness.cjs');

(async () => {
  const storage = { t2vUrl: 'https://script.google.com/macros/s/x/exec', t2vSecret: 's' };
  const A = makeApp({ storage });
  const ids = () => A.calls.filter((c) => c[0] === 'submit').map((c) => c[1].submit_id);
  A.val('#n-title', 'Why fog forms'); A.val('#n-channel', 'weather'); A.val('#n-min', '10');
  A.state.answers.submit = { error: 'The Sheet took too long to answer. Check the Queue before sending again.' };
  await A.get('$("#submit").onclick()');
  await A.get('$("#submit").onclick()');
  assert.match(ids()[0], /^s[A-Za-z0-9]{12,}$/);
  assert.equal(ids()[1], ids()[0], 'a resend of the same video carries the same id');

  // the app is closed and opened again: the same video still has the same id
  const B = makeApp({ storage });
  B.state.answers.submit = { ok: true, row: 4, route: 'laptop', duplicate: true };
  await B.get('$("#submit").onclick()');
  assert.equal(B.calls.find((c) => c[0] === 'submit')[1].submit_id, ids()[0]);
  assert.match(B.element('#n-msg').textContent, /already in the queue \(row 4\), so it was not added twice/);

  // after a good send, the next video gets a new id; a changed video does too
  B.state.answers.submit = { error: 'timeout' };
  B.val('#n-title', 'Why hail forms');
  await B.get('$("#submit").onclick()');
  B.val('#n-title', 'Why hail forms (part 2)');
  await B.get('$("#submit").onclick()');
  const s = B.calls.filter((c) => c[0] === 'submit').map((c) => c[1].submit_id);
  assert.equal(new Set(s).size, 3, 'new video, new id; changed video, new id');
  console.log('submit-id: all passed');
})().catch((e) => { console.error(e); process.exit(1); });
