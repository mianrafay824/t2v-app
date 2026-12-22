// Fix 5: "Render on" (Kaggle or laptop) shows only for a pasted script. A topic alone always goes to a laptop, so the
// choice is hidden instead of showing Kaggle that would be ignored. Run: node tests/route-hidden.test.cjs
const assert = require('node:assert/strict');
const { makeApp } = require('./lib/harness.cjs');

const A = makeApp();
A.get("caps = { laptopScript: true, cloudReady: true }; showRoute()");
assert.equal(A.element('#n-route-wrap').hidden, true, 'no script: no Render on');
A.val('#n-script', 'CHANNEL: weather\n' + 'text '.repeat(60)); A.get("$('#n-script').oninput()");
assert.equal(A.element('#n-route-wrap').hidden, false, 'a pasted script shows the choice');
A.val('#n-script', '   '); A.get("$('#n-script').oninput()");
assert.equal(A.element('#n-route-wrap').hidden, true, 'cleared script hides it again');
A.get("caps = {}; showRoute()");
assert.equal(A.element('#n-route-wrap').hidden, true, 'older Sheet scripts never show it');
console.log('route-hidden: all passed');
