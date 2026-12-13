// T2V Studio: a thin client for the topic2video Google Sheet queue. No build step, no libraries.
const $ = (s) => document.querySelector(s);
const cfg = { url: localStorage.t2vUrl || '', secret: localStorage.t2vSecret || '' };
let rows = [];
let caps = {}; // what the deployed Sheet backend supports (sent with list); empty on older deployments
let worker = null; // the laptop worker's last heartbeat {at, state, row}, sent by sheet_worker.py every 2 minutes
const WORKER_LATE_MS = 6 * 60000;
let routeTouched = false;
let timer = null;
let powerFreshUntil = 0;
let powerTimeout = null;
let loadSequence = 0;
let openRow = null;
const POWER_FRESH_MS = 45000;
const KAGGLE_WAIT_MS = 30 * 60000;

// ---------- API (Apps Script web app) ----------
async function api(action, params = {}) {
  if (!cfg.url) throw new Error('Not connected yet. Open Setup.');
  // Always POST: the secret travels in the body, never in a URL (URLs end up in logs and history).
  // text/plain avoids a CORS preflight, which Apps Script cannot answer.
  const r = await fetch(cfg.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, secret: cfg.secret, ...params }) });
  const data = await r.json().catch(() => ({ error: 'The Sheet did not answer with data (check the URL and deployment access "Anyone").' }));
  if (data.error) throw new Error(data.error);
  return data;
}
const update = (row, fields) => api('update', { row, fields: JSON.stringify(fields) });

// ---------- views ----------
function show(name) {
  document.querySelectorAll('.view').forEach((v) => (v.hidden = v.id !== 'v-' + name));
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('on', b.dataset.go === name));
  clearInterval(timer);
  if (name === 'queue' || name === 'job') {
    if (name === 'queue') { openRow = null; load(); }
    timer = setInterval(() => document.visibilityState === 'visible' && load(), 30000);
  } else { openRow = null; }
  renderPower();
}
document.querySelectorAll('nav button').forEach((b) => (b.onclick = () => show(b.dataset.go)));
$('#back').onclick = () => show('queue');
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && timer) { powerFreshUntil = 0; renderPower(); load(); }
});

function msg(el, text, kind = '') { el.textContent = text; el.className = 'msg ' + kind; }
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const linkify = (s) => esc(s).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);

// ---------- setup ----------
$('#url').value = cfg.url;
$('#secret').value = cfg.secret;
$('#save').onclick = async () => {
  cfg.url = $('#url').value.trim();
  cfg.secret = $('#secret').value.trim();
  msg($('#setup-msg'), 'Checking…');
  try {
    if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(cfg.url)) throw new Error('That is not an Apps Script web-app URL.');
    await api('list');
    localStorage.t2vUrl = cfg.url;
    localStorage.t2vSecret = cfg.secret;
    msg($('#setup-msg'), 'Connected.', 'ok');
    setTimeout(() => show('queue'), 600);
  } catch (e) { msg($('#setup-msg'), e.message, 'err'); }
};

// ---------- new video ----------
const countWords = () => {
  const w = ($('#n-script').value.match(/\S+/g) || []).length;
  const where = route() === 'laptop' ? 'Keep the laptop awake while it imports and renders. It waits for your approval first.' : 'Kaggle renders this job. This job does not need your laptop.';
  $('#n-count').textContent = w ? `${w} words ≈ ${(w / 160).toFixed(1)} min at a normal pace. ${where}` : 'No script: the laptop will write one from the title, then wait for your approval.';
};
// the laptop route needs the updated backend (sheet/apps_script.gs with laptopScript); older ones only know Kaggle
const route = () => (caps.laptopScript && $('#n-script').value.trim() ? $('#n-route').value : '');
function showRoute() {
  $('#n-route-wrap').hidden = !caps.laptopScript;
  // newer backends say whether Kaggle is set up (keys + cloudTick trigger); never default a script into a dead route
  if ('cloudReady' in caps) {
    $('#n-route option[value=cloud]').textContent = caps.cloudReady ? 'Kaggle (cloud)' : 'Kaggle (not set up yet: jobs would wait)';
    if (!routeTouched) $('#n-route').value = caps.cloudReady ? 'cloud' : 'laptop';
  }
  countWords();
}
$('#n-script').oninput = () => {
  // fill the channel from the script's CHANNEL: line when it is empty, so a pasted script needs no extra typing
  const m = $('#n-script').value.match(/^[ \t#>*_]*CHANNEL[ \t*_]*[:–-][ \t*_]*([a-z0-9_-]+)/im);
  if (m && !$('#n-channel').value.trim()) $('#n-channel').value = m[1].toLowerCase();
  countWords();
};
$('#n-route').onchange = () => { routeTouched = true; countWords(); };
countWords();
$('#submit').onclick = async () => {
  const b = $('#submit');
  b.disabled = true;
  msg($('#n-msg'), 'Sending…');
  try {
    const p = { title: $('#n-title').value, channel: $('#n-channel').value.trim().toLowerCase(), minutes: $('#n-min').value, script: $('#n-script').value };
    if (route()) p.route = route();
    if (p.route === 'laptop' && !p.channel) throw new Error('Pick the channel for a laptop render (the same as the CHANNEL: line in the script).');
    const r = await api('submit', p);
    msg($('#n-msg'), r.route === 'cloud' ? `Queued for Kaggle (row ${r.row}). Waiting for Apps Script to hand it to Kaggle.`
      : p.script ? `Sent to the laptop (row ${r.row}). It imports the script, then waits for your approval in Queue.`
      : `Queued for the laptop (row ${r.row}).`, 'ok');
    $('#n-title').value = ''; $('#n-script').value = ''; countWords();
  } catch (e) { msg($('#n-msg'), e.message, 'err'); }
  b.disabled = false;
};

// ---------- queue ----------
const st = (r) => String(r.Status || '').trim().toLowerCase();
const POWER_TERMINAL = new Set(['done', 'failed', 'rejected', 'planned']);
const POWER_CLOUD = new Set(['cloud', 'cloud-queued', 'cloud-rendering']);
const POWER_LOCAL = new Set(['', 'queued', 'local-script', 'importing', 'planning', 'writing', 'review', 'approved', 'rendering']);
function jobPower(r, now = Date.now()) {
  const s = st(r);
  if (POWER_TERMINAL.has(s)) return { kind: 'idle', text: 'Laptop not needed for this job now.' };
  if (POWER_CLOUD.has(s)) {
    const updated = Date.parse(r.Updated);
    const overdue = s === 'cloud' && Number.isFinite(updated) && now - updated >= KAGGLE_WAIT_MS;
    return { kind: 'cloud', overdue, text: s === 'cloud'
      ? 'Laptop not needed. Apps Script has not confirmed a Kaggle start.' : 'Laptop not needed. This job is on Kaggle.' };
  }
  if (POWER_LOCAL.has(s)) return {
    kind: 'local',
    text: s === 'review' && r.Approve !== true
      ? 'Waiting for approval. Keep the laptop awake when you approve to start rendering.'
      : 'Keep the laptop awake for this job.'
  };
  return { kind: 'unknown', text: 'Laptop requirement unknown. Check this job before shutting down.' };
}
function queuePower(jobs, fresh, now = Date.now()) {
  if (!fresh) return ['Checking laptop requirements. Don’t shut down based on an old queue.', ''];
  const info = jobs.map((r) => jobPower(r, now));
  const local = info.filter((p) => p.kind === 'local').length;
  if (local) return ['Keep the laptop awake: ' + local + (local === 1 ? ' job needs it.' : ' jobs need it.'), 'err'];
  if (info.some((p) => p.kind === 'unknown')) return ['Can’t confirm you can turn the laptop off. Check the jobs with unknown status.', 'err'];
  return ['Laptop can be off for these queued jobs. Check for any renders started outside T2V Studio.', 'ok'];
}
// Is the laptop worker (run.bat) actually running? Only newer backends report it (capabilities.workerHeartbeat).
function workerState(now = Date.now()) {
  if (!caps.workerHeartbeat) return null;
  const at = worker && Date.parse(worker.at);
  if (!at) return { on: false, text: 'Laptop worker has not checked in yet. Start run.bat on the laptop.' };
  const mins = Math.max(0, Math.round((now - at) / 60000));
  if (/^stopped/.test(worker.state || '') || now - at > WORKER_LATE_MS) {
    return { on: false, text: `Laptop worker is off (last seen ${mins} min ago). Start run.bat on the laptop; laptop jobs wait until then.` };
  }
  return { on: true, text: `Laptop worker is on (${mins ? mins + ' min ago' : 'just now'}): ${worker.state || 'running'}.` };
}
function renderPower() {
  const fresh = Date.now() < powerFreshUntil;
  const [summary, tone] = queuePower(rows, fresh);
  const queue = $('#power-summary');
  if (queue) msg(queue, summary, tone);
  const w = fresh ? workerState() : null;
  const wl = $('#worker-line');
  if (wl) {
    const local = rows.some((r) => jobPower(r).kind === 'local');
    msg(wl, w ? w.text : '', w ? (w.on ? 'ok' : local ? 'err' : '') : '');
  }
  const panel = $('#j-power');
  if (!panel) return;
  const r = rows.find((x) => x.row === openRow);
  if (!fresh || !r) return msg(panel, 'Laptop requirement unconfirmed. Refresh the queue.', 'err');
  const p = jobPower(r);
  const overdue = p.overdue ? ' Waiting over 30 minutes. Check Apps Script → Executions for cloudTick before retrying.' : '';
  const off = p.kind === 'local' && w && !w.on ? ' ' + w.text : '';
  msg(panel, p.text + overdue + off, p.overdue || off || p.kind === 'unknown' ? 'err' : '');
}
function label(r) {
  const s = st(r);
  if (!s) return ['queued', ''];
  if (s === 'done') return ['done', 'done'];
  if (s === 'failed' || s === 'rejected') return [s, 'failed'];
  if (s === 'review') return [r.Approve === true ? 'approved, waiting' : 'needs review', 'review'];
  if (s === 'cloud') return jobPower(r).overdue ? ['cloud start overdue', 'failed'] : ['waiting for Apps Script', 'run'];
  if (s === 'cloud-queued') return ['queued on Kaggle', 'run'];
  if (s === 'cloud-rendering') return ['rendering on Kaggle', 'run'];
  if (s === 'local-script') return ['waiting for the laptop', 'run'];
  if (s === 'importing') return ['laptop is reading the script', 'run'];
  if (s === 'writing') return ['laptop is writing the script', 'run'];
  if (s === 'rendering') return ['rendering on the laptop', 'run'];
  return [s, 'run'];
}
function bucket(r) { const s = st(r); return s === 'done' ? 'done' : s === 'failed' || s === 'rejected' ? 'failed' : s === 'planned' ? 'done' : 'active'; }
const when = (v) => (v ? new Date(v).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');

async function load() {
  const seq = ++loadSequence;
  $('#sync').textContent = 'syncing…';
  try {
    const d = await api('list');
    if (seq !== loadSequence) return;
    rows = d.rows.reverse();
    powerFreshUntil = Date.now() + POWER_FRESH_MS;
    clearTimeout(powerTimeout);
    powerTimeout = setTimeout(renderPower, POWER_FRESH_MS + 50);
    caps = d.capabilities || {};
    worker = d.worker || null;
    showRoute();
    render();
    $('#sync').textContent = 'updated ' + new Date().toLocaleTimeString([], { timeStyle: 'short' });
  } catch (e) {
    if (seq !== loadSequence) return;
    powerFreshUntil = 0;
    $('#sync').textContent = '';
    $('#jobs').innerHTML = `<li class="msg err">${esc(e.message)}</li>`;
  }
  renderPower();
}
$('#filter').onchange = render;
function render() {
  const f = $('#filter').value;
  const list = rows.filter((r) => f === 'all' || bucket(r) === f);
  $('#jobs').innerHTML = list.length ? list.map((r) => {
    const [t, c] = label(r);
    return `<li data-row="${r.row}"><div class="t">${esc(r.Title || r.Topic)}</div>
      <div class="m"><span class="pill ${c}">${esc(t)}</span>${esc(r.Channel || '')} · ${esc(r.Minutes || '?')} min · ${esc(when(r.Updated))}</div></li>`;
  }).join('') : '<li class="muted">Nothing here.</li>';
  document.querySelectorAll('#jobs li[data-row]').forEach((li) => (li.onclick = () => openJob(Number(li.dataset.row))));
}

// ---------- one job ----------
function openJob(n) {
  const r = rows.find((x) => x.row === n);
  if (!r) return;
  openRow = n;
  show('job');
  const s = st(r);
  const [t, c] = label(r);
  const acts = [];
  if (s === 'review' && r.Approve !== true) acts.push('<button data-a="approve">Approve render</button>');
  if (s === 'failed' || s === 'rejected') acts.push('<button data-a="retry">Retry</button>');
  if (s === 'done' && r.Cloud) acts.push('<button data-a="files">Get video + upload kit</button>');
  $('#job').innerHTML = `
    <div class="card"><div class="t"><b>${esc(r.Title || r.Topic)}</b></div>
      <div class="m"><span class="pill ${c}">${esc(t)}</span>${esc(r.Channel || 'default')} · ${esc(r.Minutes || '?')} min · row ${r.row}</div>
      ${r.Cost ? `<div class="muted">Cost ${esc(r.Cost)}</div>` : ''}
      <p class="msg" id="j-power" role="status"></p>
      <div class="actions">${acts.join('')}</div><p class="msg" id="j-msg"></p></div>
    ${r.Notes ? `<div class="card"><div class="muted">Notes</div><pre>${linkify(r.Notes)}</pre></div>` : ''}
    ${r.Files ? `<div class="card"><a href="${esc(r.Files)}" target="_blank" rel="noopener">Open video + upload kit (private Drive folder)</a></div>` : ''}
    ${r.Review ? `<div class="card"><a href="${esc(r.Review)}" target="_blank" rel="noopener">Read the script for review</a></div>` : ''}
    ${r.Doc && r.Doc !== r.Review ? `<div class="card"><a href="${esc(r.Doc)}" target="_blank" rel="noopener">Open script (Google Doc)</a></div>` : ''}
    ${r.Cloud ? `<div class="card"><a href="${esc(r.Cloud)}" target="_blank" rel="noopener">Open Kaggle run</a></div>` : ''}
    ${s === 'review' ? '<div class="card muted">Read the script before approving. Facts first.</div>' : ''}
    ${s === 'done' && !r.Cloud && !r.Files ? '<div class="card muted">Rendered on the laptop: the files are in the folder shown in Notes (phone downloads need DRIVE_REMOTE on the laptop).</div>' : ''}
    <div id="files"></div>`;
  renderPower();
  document.querySelectorAll('#job [data-a]').forEach((b) => (b.onclick = () => act(r, b.dataset.a, b)));
}

async function act(r, a, b) {
  const m = $('#j-msg');
  b.disabled = true;
  msg(m, 'Working…');
  try {
    if (a === 'approve') { await update(r.row, { Approve: true }); msg(m, 'Approved. The laptop renders it next.', 'ok'); }
    // a pasted laptop script (Doc = Review) goes back to the laptop, a Kaggle job (Doc only) to Kaggle, a topic to the writer
    if (a === 'retry') { await update(r.row, { Status: r.Doc && r.Doc === r.Review ? 'local-script' : r.Doc ? 'cloud' : '', Notes: '' }); msg(m, 'Queued again.', 'ok'); }
    if (a === 'files') { showFiles(await api('files', { row: r.row })); msg(m, ''); }
    if (a !== 'files') { await load(); }
  } catch (e) { msg(m, e.message, 'err'); }
  b.disabled = false;
}

function showFiles(d) {
  const order = ['phone-720p.mp4', 'master-1440p.mp4', 'thumbnail.png', 'youtube.txt'];
  const files = d.files.sort((x, y) => (order.indexOf(x.name) + 1 || 9) - (order.indexOf(y.name) + 1 || 9));
  $('#files').innerHTML = `<div class="card"><div class="muted">Downloads (links expire, tap Get again if one fails)</div>
      ${files.map((f) => `<div><a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.name)}</a></div>`).join('') || 'No files found.'}</div>
    ${d.youtube ? `<div class="card"><div class="row between"><span class="muted">Upload kit (youtube.txt)</span><button class="ghost" id="copy">Copy</button></div><pre>${esc(d.youtube)}</pre>
      <p class="muted">Tick YouTube's altered/synthetic content box only if an AI presenter or AI footage was used.</p></div>` : ''}`;
  const c = $('#copy');
  if (c) c.onclick = async () => { await navigator.clipboard.writeText(d.youtube); c.textContent = 'Copied'; };
}

// ---------- start ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
show(cfg.url ? 'queue' : 'setup');
