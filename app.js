// T2V Studio: a thin client for the topic2video Google Sheet queue. No build step, no libraries.
const $ = (s) => document.querySelector(s);
const cfg = { url: localStorage.t2vUrl || '', secret: localStorage.t2vSecret || '' };
let rows = [];
let caps = {}; // what the deployed Sheet backend supports (sent with list); empty on older deployments
let worker = null; // the laptop worker's last heartbeat {at, state, row, job}, every 30 s while working, 2 min idle
let paused = false; // the app's Pause switch for the laptop queue (backend capability "pause")
let sheetProblem = ''; // the Sheet's header row doesn't fit its data (newer backends report it with list)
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
  if (name === 'queue' || name === 'job' || name === 'now') {
    if (name !== 'job') { openRow = null; load(); }
    // Now and an open job refresh faster: the laptop sends live progress every 30 s
    timer = setInterval(() => document.visibilityState === 'visible' && load(), name === 'queue' ? 30000 : 15000);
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
    setTimeout(() => show('now'), 600);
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
// "uploaded" (the Uploaded button): the laptop deletes the video's big files, then writes a Notes line starting "Uploaded."
const cleared = (r) => /^Uploaded\./.test(String(r.Notes || ''));
function jobPower(r, now = Date.now()) {
  const s = st(r);
  if (s === 'uploaded') return cleared(r) ? { kind: 'idle', text: 'Laptop not needed for this job now.' }
    : { kind: 'local', text: 'Keep the laptop on: it deletes this video\'s files within about 2 minutes.' };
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
  if (sheetProblem) return [sheetProblem + ' The list below may show the wrong values.', 'err'];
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
  if (s === 'uploaded') return cleared(r) ? ['uploaded', 'done'] : ['uploaded, deleting files', 'run'];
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
function bucket(r) { const s = st(r); return s === 'done' || s === 'uploaded' ? 'done' : s === 'failed' || s === 'rejected' ? 'failed' : s === 'planned' ? 'done' : 'active'; }
const when = (v) => { const d = v ? new Date(v) : null; return d && !isNaN(d) ? d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : ''; };
// Minutes only when it is a length; a stray word (shifted columns, a typo) shows as "? min", never "done min"
const minText = (v) => { const n = Number(v); return v !== '' && v !== null && Number.isFinite(n) && n > 0 && n <= 600 ? `${n} min` : '? min'; };
const looksLikeDate = (v) => v instanceof Date || /^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(String(v || ''));
// the job's name: Title, else Topic, skipping a timestamp that landed in either
const jobName = (r) => [r.Title, r.Topic].map((v) => String(v || '').trim()).find((v) => v && !looksLikeDate(v)) || `Row ${r.row}`;
const meta = (...parts) => parts.filter((x) => x !== '' && x !== null && x !== undefined).map(esc).join(' · ');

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
    sheetProblem = String(d.sheetProblem || '');
    paused = Boolean(d.paused);
    showRoute();
    render();
    renderNow();
    renderJobLive();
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
  renderNeeds();
  const list = rows.filter((r) => (f === 'needs' ? needsYou(r) : f === 'all' || bucket(r) === f));
  $('#jobs').innerHTML = list.length ? list.map((r) => {
    const [t, c] = label(r);
    return `<li data-row="${r.row}"><div class="t">${esc(jobName(r))}</div>
      <div class="m"><span class="pill ${c}">${esc(t)}</span>${meta(r.Channel || '', minText(r.Minutes), when(r.Updated))}${tookText(r)}</div></li>`;
  }).join('') : '<li class="muted">Nothing here.</li>';
  document.querySelectorAll('#jobs li[data-row]').forEach((li) => (li.onclick = () => openJob(Number(li.dataset.row))));
}

// ---------- now ----------
const isToday = (v) => { const d = new Date(v); return !isNaN(d) && d.toDateString() === new Date().toDateString(); };
function fmtEta(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '';
  const m = Math.max(1, Math.round(sec / 60));
  return m < 60 ? `about ${m} min left` : `about ${Math.floor(m / 60)} h ${m % 60} min left`;
}
// The laptop's current job, from its heartbeat; null when the worker is off or idle.
function liveJob() {
  const w = workerState();
  return w && w.on && worker && worker.job && worker.row ? worker.job : null;
}
// the renderer's stage names (topic2video t2v/assemble2.py) in plain words
const STAGES = { narration: 'Recording the voice', pick: 'Picking visuals', shots: 'Building the shots', final: 'Final edit and encode',
  thumbnails: 'Thumbnails and upload kit', done: 'Finishing' };
function liveCard(job, clickable) {
  const r = rows.find((x) => x.row === worker.row);
  const pct = Number.isFinite(job.percent) ? Math.min(100, Math.max(0, job.percent)) : null;
  const started = job.started ? new Date(job.started.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) : null;
  const since = started && !isNaN(started) ? ' · started ' + started.toLocaleTimeString([], { timeStyle: 'short' }) : '';
  return `<div class="card${clickable ? ' live' : ''}"${clickable ? ` data-row="${Number(worker.row)}"` : ''}>
    <div class="muted">Laptop is working on row ${Number(worker.row)}${esc(since)}</div>
    <div class="t"><b>${esc(r ? jobName(r) : job.topic || 'Job')}</b></div>
    <div class="stage">${esc(STAGES[job.stage] || job.stage || job.kind || 'working')}</div>
    ${pct !== null ? `<div class="bar"><i style="width:${pct}%"></i></div>
      <div class="row between muted"><span>${pct.toFixed(0)}%</span><span>${esc(fmtEta(job.eta_seconds))}</span></div>` : ''}
    ${job.last ? `<div class="muted">${esc(job.last)}</div>` : ''}</div>`;
}
function renderNow() {
  const box = $('#now-job');
  if (!box) return;
  const fresh = Date.now() < powerFreshUntil;
  const w = fresh ? workerState() : null;
  msg($('#now-worker'), !fresh ? 'Checking the laptop…'
    : w ? w.text + (paused ? ' Queue is paused: the current job finishes, no new one starts.' : '')
    : 'Update the Sheet script to see the laptop here.', w ? (w.on && !paused ? 'ok' : 'err') : '');
  const pb = $('#pause');
  if (pb) { pb.hidden = !caps.pause; pb.textContent = paused ? 'Resume queue' : 'Pause queue'; }
  const job = fresh ? liveJob() : null;
  box.innerHTML = job ? liveCard(job, true)
    : w && w.on ? `<div class="card muted">${paused ? 'Paused. Press Resume queue to carry on.' : 'Nothing running right now. The laptop picks up the next job within a minute.'}</div>` : '';
  const needs = rows.filter((r) => st(r) === 'review' && r.Approve !== true);
  $('#now-needs').innerHTML = needs.length ? `<div class="card need" data-row="${needs[needs.length - 1].row}">
    <div class="big">${needs.length}</div><div><b>${needs.length === 1 ? 'script needs' : 'scripts need'} your review</b></div>
    <div class="muted">Oldest: ${esc(jobName(needs[needs.length - 1]))}</div></div>` : '';
  const today = rows.filter((r) => isToday(r.Updated));
  const n = (f) => today.filter(f).length;
  const waiting = rows.filter((r) => bucket(r) === 'active').length;
  $('#now-today').innerHTML = `<div class="stats">
    <div><div class="big">${n((r) => st(r) === 'done')}</div><div class="muted">done today</div></div>
    <div><div class="big">${n((r) => st(r) === 'failed')}</div><div class="muted">failed today</div></div>
    <div><div class="big">${waiting}</div><div class="muted">in the queue</div></div></div>`;
  document.querySelectorAll('#v-now [data-row]').forEach((el) => (el.onclick = () => openJob(Number(el.dataset.row))));
}
function renderJobLive() {
  const box = $('#j-live');
  if (!box) return;
  const job = Date.now() < powerFreshUntil ? liveJob() : null;
  box.innerHTML = job && worker.row === openRow ? liveCard(job, false) : '';
}
$('#pause').onclick = async () => {
  const b = $('#pause');
  b.disabled = true;
  try {
    const r = await api('pause', { paused: !paused });
    paused = Boolean(r.paused);
    msg($('#now-msg'), paused ? 'Paused. The laptop finishes the current job and starts nothing new.' : 'Resumed. The laptop carries on with the queue.', 'ok');
    renderNow();
  } catch (e) { msg($('#now-msg'), e.message, 'err'); }
  b.disabled = false;
};

// ---------- one job ----------
function openJob(n) {
  const r = rows.find((x) => x.row === n);
  if (!r) return;
  openRow = n;
  show('job');
  const s = st(r);
  const [t, c] = label(r);
  const acts = [];
  if (s === 'review' && r.Approve !== true) acts.push('<button data-a="approve">Approve render</button>', '<button class="ghost" data-a="reject">Reject</button>');
  if (s === 'failed' || s === 'rejected') acts.push('<button data-a="retry">Retry</button>');
  if (s === 'done' && r.Cloud) acts.push('<button data-a="files">Get video + upload kit</button>');
  // a laptop video you have put on YouTube: the laptop deletes its big files (script, notes and stats stay)
  if (s === 'done' && !r.Cloud) acts.push('<button class="ghost" data-a="uploaded">Uploaded</button>');
  $('#job').innerHTML = `
    <div class="card"><div class="t"><b>${esc(jobName(r))}</b></div>
      <div class="m"><span class="pill ${c}">${esc(t)}</span>${meta(r.Channel || 'default', minText(r.Minutes), 'row ' + r.row)}</div>
      ${r.Cost ? `<div class="muted">Cost ${esc(r.Cost)}</div>` : ''}
      <p class="msg" id="j-power" role="status"></p>
      <div class="actions">${acts.join('')}</div><p class="msg" id="j-msg"></p></div>
    <div id="j-live"></div>
    ${r.Notes ? `<div class="card"><div class="muted">Notes</div><pre>${linkify(r.Notes)}</pre></div>` : ''}
    ${r.Files ? `<div class="card"><a href="${esc(r.Files)}" target="_blank" rel="noopener">Open video + upload kit (private Drive folder)</a></div>` : ''}
    ${r.Review ? `<div class="card"><a href="${esc(r.Review)}" target="_blank" rel="noopener">Read the script for review</a></div>` : ''}
    ${r.Doc && r.Doc !== r.Review ? `<div class="card"><a href="${esc(r.Doc)}" target="_blank" rel="noopener">Open script (Google Doc)</a></div>` : ''}
    ${r.Cloud ? `<div class="card"><a href="${esc(r.Cloud)}" target="_blank" rel="noopener">Open Kaggle run</a></div>` : ''}
    ${s === 'review' ? '<div class="card muted">Read the script before approving. Facts first.</div>' : ''}
    ${s === 'done' && !r.Cloud && !r.Files ? '<div class="card muted">Rendered on the laptop: the video is in the folder shown in Notes. Videos stay on the laptop, never in Drive. After you upload it to YouTube, press Uploaded to free the laptop\'s disk.</div>' : ''}
    ${s === 'uploaded' && !cleared(r) ? '<div class="card muted">Marked uploaded. The laptop deletes the video files within about 2 minutes while it is on; Notes then say how much space was freed.</div>' : ''}
    <div id="files"></div>`;
  renderPower();
  renderJobLive();
  document.querySelectorAll('#job [data-a]').forEach((b) => (b.onclick = () => act(r, b.dataset.a, b)));
  jobExtras(r);
}

function uploadedQuestion(r) { return `Delete the video files for ${jobName(r)}? Script, notes and stats are kept.`; }
async function act(r, a, b) {
  const m = $('#j-msg');
  if (a === 'uploaded' && !confirm(uploadedQuestion(r))) return;
  b.disabled = true;
  msg(m, 'Working…');
  try {
    if (a === 'approve') { await update(r.row, { Approve: true }); msg(m, 'Approved. The laptop renders it next.', 'ok'); }
    if (a === 'reject') { await update(r.row, { Status: 'rejected' }); msg(m, 'Rejected. It will not render. Retry brings it back.', 'ok'); }
    // a pasted laptop script (Doc = Review) goes back to the laptop, a Kaggle job (Doc only) to Kaggle, a topic to the writer
    if (a === 'retry') { await update(r.row, { Status: r.Doc && r.Doc === r.Review ? 'local-script' : r.Doc ? 'cloud' : '', Notes: '' }); msg(m, 'Queued again.', 'ok'); }
    if (a === 'uploaded') { await update(r.row, { Status: 'uploaded' }); msg(m, 'Marked uploaded. The laptop deletes the video files within about 2 minutes.', 'ok'); }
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

// ---------- per-video stats (Stats column, written when a job ends) ----------
function parseStats(r) {
  try { const x = JSON.parse(r.Stats || ''); return x && typeof x === 'object' && x.v === 1 ? x : null; } catch (e) { return null; }
}
const STAGE_NAMES = { narration: 'Voice', pick: 'Picking visuals', shots: 'Building shots', captions: 'Captions', final: 'Final video', thumbs: 'Thumbnails' };
function dur(sec) {
  sec = Number(sec);
  if (!Number.isFinite(sec) || sec < 0) return '?';
  if (sec < 60) return Math.round(sec) + ' s';
  const m = Math.round(sec / 60);
  return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min';
}
const clock = (sec) => { const t = Math.round(Number(sec)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
function tookText(r) {
  const x = (st(r) === 'done' || st(r) === 'uploaded') && parseStats(r);
  return x && Number.isFinite(Number(x.total_s)) ? ' · took ' + dur(x.total_s) : '';
}
function statsHtml(x) {
  const where = x.where === 'kaggle' ? 'Kaggle' : 'the laptop';
  const head = [`Took <b>${esc(dur(x.total_s))}</b> on ${where}`];
  if (Number(x.video_s) > 0) head.push(`video ${esc(clock(x.video_s))}`);
  const cost = Number(x.cost_usd) || 0;
  head.push(`cost <b>$${cost.toFixed(2)}</b>` + (cost ? ' (script writing)' : '') + `, rendering is free on ${where}`);
  const stages = Object.entries(x.stages || {}).filter(([, v]) => Number.isFinite(Number(v)));
  const most = Math.max(1, ...stages.map(([, v]) => Number(v)));
  const bars = stages.map(([k, v]) => `<div class="srow"><span>${esc(STAGE_NAMES[k] || k)}</span>
      <span class="sbar"><i style="width:${Math.max(2, Math.round((100 * v) / most))}%"></i></span><span>${esc(dur(v))}</span></div>`).join('');
  const steps = Object.entries(x.steps || {}).filter(([, v]) => Number.isFinite(Number(v)))
    .map(([k, v]) => `${esc(k)} ${esc(dur(v))}`).join(' · ');
  return `<div class="card"><div class="muted">Stats</div><div>${head.join(' · ')}</div>
    ${bars ? `<div class="muted" style="margin-top:8px">Render stages</div>${bars}` : ''}
    ${steps ? `<div class="muted" style="margin-top:8px">Steps: ${steps}</div>` : ''}</div>`;
}

// ---------- move a job between Kaggle and the laptop ----------
// Only pasted scripts can move (they have a Doc). A pasted laptop script has Review = Doc; a Kaggle job has Doc only.
function moveTargets(r) {
  if (!caps.move || !r.Doc) return [];
  const s = st(r);
  const onLaptop = r.Doc === r.Review;
  const ended = s === 'failed' || s === 'rejected';
  const out = [];
  if (s === 'local-script' || s === 'review' || (ended && onLaptop)) out.push('cloud');
  if (s === 'cloud' || s === 'cloud-queued' || s === 'cloud-rendering' || (ended && !onLaptop)) out.push('laptop');
  return out;
}
function moveQuestion(r, to) {
  const s = st(r);
  if (to === 'cloud') {
    return 'Move this job to Kaggle? It renders there and does not need your laptop.' +
      (s === 'review' ? ' Your approval on the laptop is cleared.' : '') +
      (caps.cloudReady === false ? ' Kaggle is not set up yet, so the job would wait.' : '');
  }
  return 'Move this job to the laptop? The laptop reads the script, then waits for your Approve.' +
    (s === 'cloud-queued' || s === 'cloud-rendering' ? ' The Kaggle run is not stopped: it ends on its own and its result is ignored.' : '');
}
async function moveJob(r, to, b) {
  const m = $('#j-msg');
  if (!confirm(moveQuestion(r, to))) return;
  const p = { row: r.row, to };
  if (to === 'laptop' && !String(r.Channel || '').trim()) {
    const ch = prompt('Which channel? (the same as the CHANNEL: line in the script)', '');
    if (!ch || !ch.trim()) return;
    p.channel = ch.trim().toLowerCase();
  }
  b.disabled = true;
  msg(m, 'Moving…');
  try {
    const d = await api('move', p);
    await load();
    openJob(r.row);
    msg($('#j-msg'), to === 'cloud'
      ? (d.cloudReady === false ? 'Moved to Kaggle. Kaggle is not set up yet, so it waits.' : 'Moved to Kaggle. Apps Script starts it within 15 minutes.')
      : (d.kaggleStillRunning ? 'Moved to the laptop. The Kaggle run ends on its own and is ignored.' : 'Moved to the laptop. Keep it awake and approve the script when it asks.'), 'ok');
  } catch (e) { msg(m, e.message, 'err'); b.disabled = false; }
}

// ---------- what needs you (count on the Queue button and on the app icon) ----------
function needsYou(r, now = Date.now()) {
  const s = st(r);
  if (s === 'review' && r.Approve !== true) return 'the script waits for your approval';
  if (s === 'failed' && now - Date.parse(r.Updated) < 24 * 3600e3) return 'it failed, retry or move it';
  if (s === 'cloud' && jobPower(r, now).overdue) return 'Kaggle has not started it';
  return '';
}
function renderNeeds() {
  const n = rows.filter((r) => needsYou(r)).length;
  const q = document.querySelector('nav button[data-go=queue]');
  if (q) {
    let b = q.querySelector('.badge');
    if (!b) { b = document.createElement('span'); b.className = 'badge'; q.appendChild(b); }
    b.textContent = n ? String(n) : '';
    b.hidden = !n;
  }
  // the number on the installed app's icon (Android Chrome, iPhone 16.4+, desktop); skipped where not supported
  try { if (navigator.setAppBadge) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {}); } catch (e) {}
  return n;
}

function jobExtras(r) {
  const x = parseStats(r);
  if (x) $('#files').insertAdjacentHTML('beforebegin', statsHtml(x));
  const why = needsYou(r);
  if (why) $('#j-msg').insertAdjacentHTML('beforebegin', `<p class="msg err">Needs you: ${esc(why)}.</p>`);
  const box = $('#job .actions');
  moveTargets(r).forEach((to) => {
    box.insertAdjacentHTML('beforeend', `<button class="ghost" data-move="${to}">${to === 'cloud' ? 'Move to Kaggle' : 'Move to laptop'}</button>`);
  });
  document.querySelectorAll('#job [data-move]').forEach((b) => (b.onclick = () => moveJob(r, b.dataset.move, b)));
}

// ---------- phone alerts (Setup) ----------
$('#alert-test').onclick = async () => {
  const m = $('#alert-msg');
  msg(m, 'Sending…');
  try { await api('alert_test'); msg(m, 'Sent. Check the ntfy app on your phone.', 'ok'); } catch (e) { msg(m, e.message, 'err'); }
};

// ---------- start ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
show(cfg.url ? 'now' : 'setup');
