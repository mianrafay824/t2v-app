// Fix 6: "Keep the laptop awake" names the laptop(s): the one that has the job or it was sent to, else the ones that
// are on now. With an older Sheet script (no device names) the old wording stays. Run: node tests/laptop-names.test.cjs
const assert = require('node:assert/strict');
const { makeApp } = require('./lib/harness.cjs');

const A = makeApp();
const now = new Date().toISOString();
const old = new Date(Date.now() - 3600e3).toISOString();
const eq = (s, exp) => assert.equal(A.get(s), exp);

// no device names (older Sheet script): unchanged text
eq("queuePower([{Status:'rendering'}],true)[0]", 'Keep the laptop awake: 1 job needs it.');
eq("jobPower({Status:'rendering'}).text", 'Keep the laptop awake for this job.');

A.get(`caps = { devices: true, workerHeartbeat: true, laptopScript: true, pickDevice: true };
  devices = [{ device: 'MIAN', at: '${now}', state: 'working', row: 5 }, { device: 'G3', at: '${now}', state: 'idle' },
    { device: 'OLDPC', at: '${old}', state: 'idle' }]`);
eq("jobPower({row:5,Status:'rendering'}).text", 'Keep MIAN awake for this job.');
eq("jobPower({row:8,Status:'local-script',Device:'G3'}).text", 'Keep G3 awake for this job.');
eq("jobPower({row:9,Status:''}).text", 'Keep MIAN or G3 awake for this job.');
eq("jobPower({row:9,Status:'review',Approve:false}).text", 'Waiting for approval. Keep MIAN or G3 awake when you approve to start rendering.');
eq("jobPower({row:4,Status:'uploaded',Device:'G3'}).text", "Keep G3 on: it deletes this video's files within about 2 minutes.");
eq("queuePower([{row:5,Status:'rendering'},{row:8,Status:'local-script',Device:'G3'}],true)[0]", 'Keep MIAN and G3 awake: 2 jobs need them.');
eq("queuePower([{row:5,Status:'rendering'},{row:9,Status:''}],true)[0]", 'Keep MIAN awake: 1 job needs it. And MIAN or G3 awake: 1 job needs the first free laptop.');
eq("queuePower([{row:9,Status:''},{row:10,Status:''}],true)[0]", 'Keep MIAN or G3 awake: 2 jobs need the first free laptop.');

// New video with a pasted script for the laptop: the laptop picked, else the ones that are on
A.get(`fillDevicePick(); $('#n-script').value = 'script'; $('#n-route').value = 'laptop'; $('#n-dev').value = 'G3'; countWords()`);
assert.match(A.element('#n-count').textContent, /Keep G3 awake while it imports and renders/);
A.get("$('#n-dev').value = ''; countWords()");
assert.match(A.element('#n-count').textContent, /Keep MIAN or G3 awake while it imports and renders/);
console.log('laptop-names: all passed');
