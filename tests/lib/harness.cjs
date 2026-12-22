// Loads app.js in a fake browser (no libraries): a mocked DOM, localStorage and fetch that answers per action.
// Used by the review-fix tests. Not a test itself (it sits outside tests/*.cjs).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function makeApp({ storage = { t2vUrl: 'https://script.google.com/macros/s/x/exec', t2vSecret: 's' }, now } = {}) {
  const nodes = new Map();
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
  const state = { answers: {}, offline: false, confirmed: true };
  const ctx = vm.createContext({
    document: {
      querySelector: element,
      querySelectorAll: () => [],
      addEventListener() {},
      createElement() { return { className: '', textContent: '', hidden: false }; },
      visibilityState: 'visible',
    },
    localStorage: storage,
    navigator: {},
    confirm: () => state.confirmed,
    prompt: () => null,
    fetch: async (url, opt) => {
      const body = JSON.parse(opt.body);
      calls.push([body.action, body]);
      if (state.offline) throw new TypeError('Failed to fetch');
      const a = state.answers[body.action];
      const out = typeof a === 'function' ? a(body) : a;
      return { json: async () => out || { rows: [] } };
    },
    clearInterval() {}, setInterval() { return 1; }, clearTimeout() {}, setTimeout() { return 1; },
    ...(now ? { Date: class extends Date { constructor(...a) { super(...(a.length ? a : [now()])); } static now() { return now(); } } } : {}),
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', '..', 'app.js'), 'utf8'), ctx);
  const get = (s) => vm.runInContext(s, ctx);
  return { element, calls, state, get, storage, ctx, val: (id, v) => { element(id).value = v; } };
}
module.exports = { makeApp };
