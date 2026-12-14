// Odd Sheet values (e.g. header labels shifted over the wrong columns): no "Invalid Date", no "done min",
// no timestamp as the job name, and the Sheet's own warning replaces the "unknown status" banner.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const nodes = new Map();
const element = (key) => {
  if (!nodes.has(key)) nodes.set(key, { id: key, innerHTML: '', textContent: '', value: 'all', className: '', dataset: {}, classList: { toggle() {} }, querySelector: () => null, appendChild() {}, insertAdjacentHTML(p, h) { this.innerHTML += h; } });
  return nodes.get(key);
};
const c = vm.createContext({
  document: { querySelector: element, createElement: () => ({}), querySelectorAll: () => [], addEventListener() {}, visibilityState: 'visible' },
  localStorage: {}, navigator: {}, clearInterval() {}, setInterval() { return 1; }, clearTimeout() {}, setTimeout() { return 1; },
});
vm.runInContext(fs.readFileSync(require('node:path').join(__dirname, '..', 'app.js'), 'utf8'), c);
const get = (s) => vm.runInContext(s, c);

// the three rows from the phone on 2026-12-14, as the shifted header row labelled them
get(`rows = [
  { row: 4, Topic: 'Fog', Title: '2026-12-14T06:46:04.567Z', Channel: 2, Minutes: 'done', Status: 'failed', Updated: '2026-12-14T11:21:00Z' },
  { row: 3, Topic: 'Snow', Title: '2026-12-13T21:49:46.726Z', Channel: 2, Minutes: 'failed', Status: 'weather', Updated: '$0.00' },
  { row: 2, Topic: '2026-12-12T16:58:24.125Z', Title: '', Channel: 12, Minutes: 'cloud', Status: 'failed', Updated: '' }];
  render();`);
const html = element('#jobs').innerHTML;
assert.doesNotMatch(html, /Invalid Date/);
assert.doesNotMatch(html, /(done|failed|cloud) min/);
assert.doesNotMatch(html, /\d{4}-\d\d-\d\dT/);
assert.match(html, />Fog</);
assert.match(html, />Snow</);
assert.match(html, />Row 2</);
assert.match(html, /\? min/);

// healthy rows look as before
get(`rows = [{ row: 5, Topic: 'Why fog forms', Title: 'Why Fog Forms', Channel: 'weather', Minutes: 12, Status: 'done', Updated: '2026-12-14T11:21:00Z' }]; render();`);
assert.match(element('#jobs').innerHTML, /Why Fog Forms<\/div>/);
assert.match(element('#jobs').innerHTML, /weather · 12 min · /);

// the backend's header warning wins over the generic unknown-status banner
get(`sheetProblem = 'Row 1 headers look out of place (Status holds "weather").';`);
assert.match(get(`queuePower([{ Status: 'weather' }], true)[0]`), /headers look out of place/);
assert.equal(get(`queuePower([{ Status: 'weather' }], true)[1]`), 'err');
get(`sheetProblem = '';`);
assert.match(get(`queuePower([{ Status: 'weather' }], true)[0]`), /unknown status/);
console.log('PASS: odd Sheet values and the header warning.');
