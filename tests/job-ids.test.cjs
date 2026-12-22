// Fix 2: every action on a job carries its permanent job id (newer Sheet scripts), so a sorted Sheet can't make
// Uploaded or Reject hit another video. Rows without an id (older Sheet script) work as before.
// Run: node tests/job-ids.test.cjs
const assert = require('node:assert/strict');
const { makeApp } = require('./lib/harness.cjs');

(async () => {
  const A = makeApp();
  const sent = (action) => A.calls.filter((c) => c[0] === action).map((c) => c[1]);
  const done = { row: 5, Status: 'done', Title: 'El Nino', Notes: 'E:\\x\\el-nino.mp4', JobId: 'jdone12345' };
  A.state.answers.list = { rows: [done, { row: 6, Status: 'review', Approve: false, Title: 'Fog', JobId: 'jfog123456' },
    { row: 7, Status: 'failed', Title: 'Old one' }], capabilities: { jobControl: true } };
  await A.get('load()');
  const press = async (row, a) => { A.get(`openJob(${row})`); await A.get(`act(rows.find((r) => r.row === ${row}), '${a}', { disabled: false })`); };

  A.state.answers.update = { ok: true };
  await press(5, 'uploaded');
  assert.deepEqual([sent('update')[0].row, sent('update')[0].job_id], [5, 'jdone12345']);
  A.state.answers.jobctl = { ok: true };
  await press(6, 'reject');
  assert.equal(sent('jobctl')[0].job_id, 'jfog123456');
  await press(6, 'approve');
  assert.equal(sent('update')[1].job_id, 'jfog123456');
  await press(7, 'retry');
  assert.equal(sent('update')[2].row, 7);
  assert.equal('job_id' in sent('update')[2], false, 'a row with no id (older Sheet script) is sent as before');
  // job controls and Move carry it too
  await A.get(`control(rows.find((r) => r.row === 5), 'reject', { dataset: {}, disabled: false })`);
  assert.equal(sent('jobctl')[1].job_id, 'jdone12345');
  A.state.answers.move = { ok: true };
  await A.get(`moveJob(Object.assign({}, rows.find((r) => r.row === 6), { Channel: 'weather' }), 'cloud', { disabled: false })`);
  assert.equal(sent('move')[0].job_id, 'jfog123456');

  // the Sheet refuses because the job moved: the message is shown and the queue is read again
  A.state.answers.update = { error: 'This job moved to row 3 in the Sheet (rows were sorted or deleted). Nothing was changed. Open it again from Queue.', moved: true, row: 3 };
  A.get('openJob(5)');
  await A.get(`act(rows.find((r) => r.row === 5), 'uploaded', { disabled: false })`);
  assert.match(A.element('#j-msg').textContent, /moved to row 3.*Nothing was changed/);
  console.log('job-ids: all passed');
})().catch((e) => { console.error(e); process.exit(1); });
