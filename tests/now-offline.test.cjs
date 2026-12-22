// Fix 1: when the Sheet can't be reached, Now says so with the last good update time and drops old "devices on" data.
// Run: node tests/now-offline.test.cjs
const assert = require('node:assert/strict');
const { makeApp } = require('./lib/harness.cjs');

(async () => {
  // first start with no connection: Now is not blank, it says why and that nothing has reached this device yet
  const fresh = makeApp({ storage: { t2vUrl: 'https://script.google.com/macros/s/x/exec', t2vSecret: 's' } });
  fresh.state.offline = true;
  await fresh.get('load()');
  assert.match(fresh.element('#now-worker').textContent, /No connection to the Sheet.*No update has reached this device yet/);
  assert.match(fresh.element('#now-worker').className, /err/);
  assert.equal(fresh.element('#now-today').innerHTML, '', 'no "0 done today" made up from an empty queue');

  // a good update with two laptops on, then the connection drops
  const A = makeApp();
  const beat = (device, row) => ({ device, at: new Date().toISOString(), state: 'working', row, job: row ? { stage: 'shots', percent: 40 } : null });
  A.state.answers.list = { rows: [{ row: 2, Topic: 'Fog', Status: 'rendering', Updated: new Date().toISOString(), JobId: 'jaaaaaaaa1' }],
    worker: beat('MIAN', 2), workers: [beat('MIAN', 2), beat('G3', null)], capabilities: { workerHeartbeat: true, devices: true } };
  await A.get('load()');
  assert.match(A.element('#now-worker').textContent, /2 of 2 devices on: MIAN, G3/);
  assert.match(A.element('#now-job').innerHTML, /MIAN is working on row 2/);
  assert.match(A.element('#now-devices').innerHTML, /MIAN/);
  assert.match(A.storage.t2vLastOk, /^\d{13}$/, 'the last good update is kept on the device');

  A.state.offline = true;
  await A.get('load()');
  const text = A.element('#now-worker').textContent;
  assert.match(text, /No connection to the Sheet\. Check your internet, then try again\./);
  assert.match(text, /Last good update \d{1,2}:\d\d.*\(just now\)\. The laptops' state since then is unknown\./);
  assert.doesNotMatch(text, /devices on/);
  assert.equal(A.element('#now-job').innerHTML, '', 'no old live job');
  assert.equal(A.element('#now-devices').innerHTML, '', 'no old "devices on"');
  assert.equal(A.element('#sync').textContent, 'not updated');

  // reopened later, still offline: the time comes from the device's storage
  const B = makeApp({ storage: { t2vUrl: 'https://script.google.com/macros/s/x/exec', t2vSecret: 's', t2vLastOk: String(Date.now() - 5 * 60000) } });
  B.state.offline = true;
  await B.get('load()');
  assert.match(B.element('#now-worker').textContent, /Last good update .*\(5 min ago\)/);

  // back online: the error goes away
  A.state.offline = false;
  await A.get('load()');
  assert.match(A.element('#now-worker').textContent, /2 of 2 devices on/);
  console.log('now-offline: all passed');
})().catch((e) => { console.error(e); process.exit(1); });
