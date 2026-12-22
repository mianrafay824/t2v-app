// T2V Studio: a thin client for the topic2video Google Sheet queue. No build step, no libraries.
const $ = (s) => document.querySelector(s);
const cfg = { url: localStorage.t2vUrl || '', secret: localStorage.t2vSecret || '' };
let rows = [];
let caps = {}; // what the deployed Sheet backend supports (sent with list); empty on older deployments
let worker = null; // the laptop worker's last heartbeat {at, state, row, job}, every 30 s while working, 2 min idle
let paused = false; // the app's Pause switch for the laptop queue (backend capability "pause")
let pausedDevices = [];
let deviceChannels = {}; // {device: [channels]} each laptop renders (capability "deviceChannels"); not listed = all // devices paused on their own (backend capability "devicePause"); the others carry on
let loading = false; // a list request is on its way (the job screen says "Checking the queue…", not a red warning)
let loadFailed = false; // the last list request failed
let sheetProblem = ''; // the Sheet's header row doesn't fit its data (newer backends report it with list)
let devices = []; // every device that runs the worker: [{device, at, state, row, job}] (capability "devices")
let channelList = []; // channels the devices know: [{name, display, niche, minutes, accent, devices}] (capability "channels")
let chanFilter = ''; // Queue: show one channel only ('' = all)
const WORKER_LATE_MS = 6 * 60000;
let routeTouched = false;
let timer = null;
let powerFreshUntil = 0;
let powerTimeout = null;
let loadSequence = 0;
let openRow = null;
let lastOk = Number(localStorage.t2vLastOk) || 0; // when the Sheet last answered a list (kept on this device)
let lastError = ''; // why the last list failed ('' after a good one)
const POWER_FRESH_MS = 45000;
const KAGGLE_WAIT_MS = 30 * 60000;

// ---------- API (Apps Script web app) ----------
async function api(action, params = {}) {
  if (!cfg.url) throw new Error('Not connected yet. Open Setup.');
  // Always POST: the secret travels in the body, never in a URL (URLs end up in logs and history).
  // text/plain avoids a CORS preflight, which Apps Script cannot answer.
  // a phone on a weak network can hang a request for minutes: give up after API_TIMEOUT_MS so buttons come back
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const t = ctl ? setTimeout(() => ctl.abort(), API_TIMEOUT_MS) : null;
  let r;
  try {
    r = await fetch(cfg.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, secret: cfg.secret, ...params }), ...(ctl ? { signal: ctl.signal } : {}) });
  } catch (e) {
    throw new Error(e && e.name === 'AbortError' ? 'The Sheet took too long to answer. Check the Queue before sending again.'
      : 'No connection to the Sheet. Check your internet, then try again.');
  } finally { if (t) clearTimeout(t); }
  const data = await r.json().catch(() => ({ error: 'The Sheet did not answer with data (check the URL and deployment access "Anyone").' }));
  if (!data || typeof data !== 'object') throw new Error('The Sheet sent an answer this app does not understand.');
  // the job is no longer on the row the app saw (the Sheet was sorted or rows were deleted): nothing was changed there
  if (data.moved) setTimeout(() => load(), 0);
  if (data.error) throw new Error(typeof data.error === 'string' ? data.error : 'The Sheet reported a problem.');
  return data;
}
const API_TIMEOUT_MS = 60000;
// only real web links open from a job (a typed "javascript:" link in a Sheet cell could read the saved secret)
const safeUrl = (u) => (/^https:\/\/[^\s"'<>]+$/i.test(String(u || '').trim()) ? String(u).trim() : '');
// a job's row plus its permanent id (newer Sheet scripts): the Sheet refuses the action if that row now holds another job
const jobRef = (r) => (r && r.JobId ? { row: r.row, job_id: String(r.JobId) } : { row: r.row });
const update = (r, fields) => api('update', { ...jobRef(r), fields: JSON.stringify(fields) });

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
  const where = route() === 'laptop' ? `Keep ${newJobLaptops()} awake while it imports and renders. It waits for your approval first.` : 'Kaggle renders this job. This job does not need your laptop.';
  $('#n-count').textContent = w ? `${w} words ≈ ${(w / 160).toFixed(1)} min at a normal pace. ${where}` : 'No script: the laptop will write one from the title, then wait for your approval.';
};
// the laptop route needs the updated backend (sheet/apps_script.gs with laptopScript); older ones only know Kaggle
const route = () => (caps.laptopScript && $('#n-script').value.trim() ? $('#n-route').value : '');
function showRoute() {
  // only a pasted script has a choice: a topic alone is always written and rendered on a laptop
  $('#n-route-wrap').hidden = !caps.laptopScript || !$('#n-script').value.trim();
  // newer backends say whether Kaggle is set up (keys + cloudTick trigger); never default a script into a dead route
  if ('cloudReady' in caps) {
    $('#n-route option[value=cloud]').textContent = caps.cloudReady ? 'Kaggle (cloud)' : 'Kaggle (not set up yet: jobs would wait)';
    if (!routeTouched) $('#n-route').value = caps.cloudReady ? 'cloud' : 'laptop';
  }
  countWords();  fillDevicePick();
}
$('#n-script').oninput = () => {
  // fill the channel from the script's CHANNEL: line when it is empty, so a pasted script needs no extra typing
  const m = $('#n-script').value.match(/^[ \t#>*_]*CHANNEL[ \t*_]*[:–-][ \t*_]*([a-z0-9_-]+)/im);
  if (m && !$('#n-channel').value.trim()) $('#n-channel').value = m[1].toLowerCase();
  showRoute();
  saveDraft();
};
$('#n-route').onchange = () => { routeTouched = true; countWords(); fillDevicePick(); saveDraft(); };
$('#n-channel').onchange = () => { channelPicked(); saveDraft(); };
$('#n-channel').oninput = () => { newChannelHint(); saveDraft(); };
$('#n-min').oninput = () => { $('#n-min').dataset.touched = '1'; saveDraft(); };
$('#n-title').oninput = saveDraft;
$('#n-voice').onchange = saveDraft;
$('#n-dev').onchange = () => { countWords(); saveDraft(); };

// ---------- the New video draft: kept on this device until it is sent, so a reload or a closed app loses nothing ----------
const DRAFT_FIELDS = { title: '#n-title', channel: '#n-channel', minutes: '#n-min', voice: '#n-voice', script: '#n-script', route: '#n-route', device: '#n-dev' };
let draftPending = null; // {id, sig}: the submit id of a send that got no clear answer, reused when the same video is sent again
let draftDevice = ''; // a laptop picked in the saved draft, set once the laptops are known
function saveDraft() {
  try {
    const d = { routeTouched, minTouched: Boolean($('#n-min').dataset.touched), pending: draftPending };
    Object.entries(DRAFT_FIELDS).forEach(([k, id]) => { d[k] = String($(id).value ?? ''); });
    if (!d.title.trim() && !d.script.trim() && !d.pending) { clearDraft(); return; }
    localStorage.t2vDraft = JSON.stringify(d);
  } catch (e) {} // storage full or blocked: the form still works, it is just not kept
}
function clearDraft() {
  try { if (typeof localStorage.removeItem === 'function') localStorage.removeItem('t2vDraft'); else delete localStorage.t2vDraft; } catch (e) {}
}
function restoreDraft() {
  let d = null;
  try { d = JSON.parse(localStorage.t2vDraft || 'null'); } catch (e) { d = null; }
  if (!d || typeof d !== 'object') return false;
  Object.entries(DRAFT_FIELDS).forEach(([k, id]) => { if (typeof d[k] === 'string' && k !== 'device') $(id).value = d[k]; });
  draftDevice = typeof d.device === 'string' ? d.device : '';
  routeTouched = Boolean(d.routeTouched);
  if (d.minTouched) $('#n-min').dataset.touched = '1';
  draftPending = d.pending && typeof d.pending.id === 'string' && typeof d.pending.sig === 'string' ? d.pending : null;
  return true;
}
// a short fingerprint of what is being sent: a changed video gets a new submit id, the same one keeps its id
function sigOf(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36) + '.' + text.length;
}
function newSubmitId() {
  const c = typeof crypto !== 'undefined' && crypto ? crypto : null;
  if (c && typeof c.randomUUID === 'function') return 's' + c.randomUUID().replace(/-/g, '').slice(0, 24);
  return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 8);
}
// one submit id per video: sending again after a timeout reuses it, so the Sheet (with submitId) never adds it twice
function submitIdFor(p) {
  const sig = sigOf(JSON.stringify([p.title, p.channel, p.minutes, p.voice, p.script, p.route || '', p.device || '']));
  if (!draftPending || draftPending.sig !== sig) draftPending = { id: newSubmitId(), sig };
  saveDraft();
  return draftPending.id;
}
if (restoreDraft() && ($('#n-title').value.trim() || $('#n-script').value.trim())) {
  msg($('#n-msg'), draftPending ? 'Your draft is back. It may have reached the Sheet already: Send again does not add it twice.'
    : 'Your unsent draft is back.');
}
countWords();
$('#submit').onclick = async () => {
  const b = $('#submit');
  b.disabled = true;
  msg($('#n-msg'), 'Sending…');
  try {
    const p = { title: $('#n-title').value, channel: $('#n-channel').value.trim().toLowerCase(), minutes: $('#n-min').value, voice: $('#n-voice').value, script: $('#n-script').value };
    if (route()) p.route = route();
    const dev = pickedDevice();
    if (dev) p.device = dev;
    if (p.route === 'laptop' && !p.channel) throw new Error('Pick the channel for a laptop render (the same as the CHANNEL: line in the script).');
    p.submit_id = submitIdFor(p);
    const r = await api('submit', p);
    draftPending = null;
    const to = r.device ? `Sent to ${r.device} (row ${r.row}). If ${r.device} is off for 30 minutes, another laptop takes it.` : '';
    msg($('#n-msg'), r.route === 'cloud' ? `Queued for Kaggle (row ${r.row}). Waiting for Apps Script to hand it to Kaggle.`
      : to ? to + (p.script ? ' It imports the script, then waits for your approval in Queue.' : '')
      : p.script ? `Sent to the laptop (row ${r.row}). It imports the script, then waits for your approval in Queue.`
      : `Queued for the laptop (row ${r.row}).`, 'ok');
    if (r.duplicate) msg($('#n-msg'), `This video was already in the queue (row ${r.row}), so it was not added twice.`, 'ok');
    $('#n-title').value = ''; $('#n-script').value = ''; clearDraft(); showRoute();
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
// the laptops a job needs, by name: the one that has it (or it was sent to), else the laptops that are on now (any of
// them may take it), else every laptop that has checked in. [] when the Sheet script reports no named laptops.
function namedDevices() {
  if (caps.devices && devices.length) return devices.filter((b) => b && b.device);
  return worker && worker.device ? [worker] : [];
}
function laptopsFor(r, now = Date.now()) {
  const known = namedDevices();
  if (!known.length) return [];
  if (r && String(r.Device || '').trim()) return [String(r.Device).trim()];
  const live = r && known.find((b) => deviceOn(b, now) && b.row === r.row);
  if (live) return [String(live.device)];
  const on = known.filter((b) => deviceOn(b, now) && !devPaused(b.device));
  return (on.length ? on : known).map((b) => String(b.device));
}
const nameList = (names, joiner) => (names.length < 2 ? names[0] || ''
  : names.slice(0, -1).join(', ') + ' ' + joiner + ' ' + names[names.length - 1]);
const laptopWord = (r, now) => nameList(laptopsFor(r, now), 'or') || 'the laptop';
// New video: the laptop picked, else the ones that are on now
function newJobLaptops() {
  const dev = pickedDevice();
  return dev || laptopWord(null);
}
function jobPower(r, now = Date.now()) {
  const s = st(r);
  if (s === 'uploaded') return cleared(r) ? { kind: 'idle', text: 'Laptop not needed for this job now.' }
    : { kind: 'local', text: `Keep ${laptopWord(r, now)} on: it deletes this video's files within about 2 minutes.` };
  if (s === 'rejected' && rejectedVideo(r)) return { kind: 'local', text: `Keep ${laptopWord(r, now)} on: it deletes this video's files within about 2 minutes.` };
  if (POWER_TERMINAL.has(s)) return { kind: 'idle', text: 'Laptop not needed for this job now.' };
  if (s === 'held') return { kind: 'idle', text: 'Paused: no laptop needed until you press Resume job.' };
  if (POWER_CLOUD.has(s)) {
    const updated = Date.parse(r.Updated);
    const overdue = s === 'cloud' && Number.isFinite(updated) && now - updated >= KAGGLE_WAIT_MS;
    return { kind: 'cloud', overdue, text: s === 'cloud'
      ? 'Laptop not needed. Apps Script has not confirmed a Kaggle start.' : 'Laptop not needed. This job is on Kaggle.' };
  }
  if (POWER_LOCAL.has(s)) return {
    kind: 'local',
    text: s === 'review' && r.Approve !== true
      ? `Waiting for approval. Keep ${laptopWord(r, now)} awake when you approve to start rendering.`
      : `Keep ${laptopWord(r, now)} awake for this job.`
  };
  return { kind: 'unknown', text: 'Laptop requirement unknown. Check this job before shutting down.' };
}
function queuePower(jobs, fresh, now = Date.now()) {
  if (!fresh) return ['Checking laptop requirements. Don’t shut down based on an old queue.', ''];
  if (sheetProblem) return [sheetProblem + ' The list below may show the wrong values.', 'err'];
  const info = jobs.map((r) => jobPower(r, now));
  const localJobs = jobs.filter((r, i) => info[i].kind === 'local');
  const local = localJobs.length;
  const jobsText = (n) => n + (n === 1 ? ' job needs ' : ' jobs need ');
  if (local && !namedDevices().length) return ['Keep the laptop awake: ' + jobsText(local) + 'it.', 'err'];
  if (local) {
    // jobs that are on (or sent to) one laptop name it; the rest can go to any laptop that is on
    const fixed = localJobs.filter((r) => String(r.Device || '').trim() || namedDevices().some((b) => deviceOn(b, now) && b.row === r.row));
    const names = [...new Set(fixed.map((r) => laptopsFor(r, now)[0]))];
    const loose = local - fixed.length;
    const parts = [];
    if (fixed.length) parts.push(`Keep ${nameList(names, 'and')} awake: ${jobsText(fixed.length)}${names.length > 1 ? 'them' : 'it'}.`);
    if (loose) parts.push(`${fixed.length ? 'And ' : 'Keep '}${laptopWord(null, now)} awake: ${jobsText(loose)}the first free laptop.`);
    return [parts.join(' '), 'err'];
  }
  if (info.some((p) => p.kind === 'unknown')) return ['Can’t confirm you can turn the laptop off. Check the jobs with unknown status.', 'err'];
  return ['Laptop can be off for these queued jobs. Check for any renders started outside T2V Studio.', 'ok'];
}
// Is the laptop worker (run.bat) actually running? Only newer backends report it (capabilities.workerHeartbeat).
const deviceOn = (b, now = Date.now()) => {
  const at = b && Date.parse(b.at);
  return Boolean(at) && now - at <= WORKER_LATE_MS && !/^stopped/.test(b.state || '');
};
const ago = (at, now = Date.now()) => { const m = Math.max(0, Math.round((now - Date.parse(at)) / 60000)); return m ? m + ' min ago' : 'just now'; };
// the devices to show: the device list from newer Sheet scripts, else the one heartbeat older ones keep
function deviceList() {
  if (caps.devices && devices.length) return devices.filter((b) => b && b.device);
  return worker ? [Object.assign({ device: worker.device || 'Laptop' }, worker)] : [];
}
function workerState(now = Date.now()) {
  if (!caps.workerHeartbeat) return null;
  if (caps.devices && devices.length > 1) {
    const on = devices.filter((b) => deviceOn(b, now));
    if (!on.length) return { on: false, text: `No device is on (last seen ${ago(devices[0].at, now)}). Start run.bat on one; laptop jobs wait until then.` };
    const names = on.map((b) => String(b.device)).join(', ');
    return { on: true, text: `${on.length} of ${devices.length} devices on: ${names}.` };
  }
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
  if (!r) return msg(panel, '', '');
  if (!fresh) return loading && !loadFailed ? msg(panel, 'Checking the queue…', '') : msg(panel, 'Laptop requirement unconfirmed. Refresh the queue.', 'err');
  const p = jobPower(r);
  const overdue = p.overdue ? ' Waiting over 30 minutes. Check Apps Script → Executions for cloudTick before retrying.' : '';
  const off = p.kind === 'local' && w && !w.on ? ' ' + w.text : '';
  msg(panel, p.text + overdue + off, p.overdue || off || p.kind === 'unknown' ? 'err' : '');
}
function label(r) {
  const s = st(r);
  if (noLaptopTakes(r)) return ['no laptop takes this channel', 'failed'];
  if (!s) return ['queued', ''];
  if (s === 'done') return ['done', 'done'];
  if (s === 'uploaded') return cleared(r) ? ['uploaded', 'done'] : ['uploaded, deleting files', 'run'];
  if (s === 'rejected') return [rejectedVideo(r) ? 'rejected, deleting files' : 'rejected', 'failed'];
  if (s === 'failed') return [s, 'failed'];
  if (s === 'held') return ['paused', 'paused'];
  if (s === 'review') return [r.Approve === true ? 'approved, waiting' : 'needs review', 'review'];
  if (s === 'cloud') return jobPower(r).overdue ? ['cloud start overdue', 'failed'] : ['waiting for Apps Script', 'run'];
  if (s === 'cloud-queued') return ['queued on Kaggle', 'run'];
  if (s === 'cloud-rendering') return ['rendering on Kaggle', 'run'];
  if (s === 'local-script') return [r.Device ? 'waiting for ' + r.Device : 'waiting for the laptop', 'run'];
  if (s === 'approved') return ['approved, render starts soon', 'run'];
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
  loading = true;
  $('#sync').textContent = 'syncing…';
  try {
    const d = await api('list');
    if (seq !== loadSequence) return;
    rows = (Array.isArray(d.rows) ? d.rows : []).filter((r) => r && typeof r === 'object' && Number.isFinite(Number(r.row))).reverse();
    powerFreshUntil = Date.now() + POWER_FRESH_MS;
    clearTimeout(powerTimeout);
    powerTimeout = setTimeout(renderPower, POWER_FRESH_MS + 50);
    caps = d.capabilities || {};
    worker = d.worker || null;
    devices = Array.isArray(d.workers) ? d.workers : [];
    channelList = Array.isArray(d.channels) ? d.channels.filter((c) => c && c.name) : [];
    fillChannels();
    fillDevicePick();
    fillChannelForm();
    sheetProblem = String(d.sheetProblem || '');
    paused = Boolean(d.paused);
    pausedDevices = Array.isArray(d.pausedDevices) ? d.pausedDevices.map(String) : [];
    deviceChannels = d.deviceChannels && typeof d.deviceChannels === 'object' && !Array.isArray(d.deviceChannels) ? d.deviceChannels : {};
    loading = false;
    loadFailed = false;
    lastError = '';
    lastOk = Date.now();
    try { localStorage.t2vLastOk = String(lastOk); } catch (e) {}
    showRoute();
    render();
    renderNow();
    renderJobLive();
    $('#sync').textContent = 'updated ' + new Date().toLocaleTimeString([], { timeStyle: 'short' });
  } catch (e) {
    if (seq !== loadSequence) return;
    loading = false;
    loadFailed = true;
    lastError = e.message;
    powerFreshUntil = 0;
    $('#sync').textContent = 'not updated';
    $('#jobs').innerHTML = `<li class="msg err">${esc(e.message)}</li>`;
    renderNow();
  }
  renderPower();
}
$('#filter').onchange = render;
function render() {
  const f = $('#filter').value;
  renderNeeds();
  renderChips();
  const list = rows.filter((r) => (f === 'needs' ? needsYou(r) : f === 'all' || bucket(r) === f))
    .filter((r) => !chanFilter || chanOf(r) === chanFilter);
  $('#jobs').innerHTML = list.length ? list.map((r) => {
    const [t, c] = label(r);
    return `<li data-row="${r.row}"><div class="t">${esc(jobName(r))}</div>
      <div class="m"><span class="pill ${c}">${esc(t)}</span>${meta(chanName(r.Channel), minText(r.Minutes), when(r.Updated))}${tookText(r)}${qaBadge(r)}</div></li>`;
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
// every device that is on and working on a job, newest heartbeat first
function liveDevices(now = Date.now()) {
  return deviceList().filter((b) => deviceOn(b, now) && b.job && b.row);
}
// the renderer's stage names (topic2video t2v/assemble2.py) in plain words
const STAGES = { narration: 'Recording the voice', pick: 'Picking visuals', shots: 'Building the shots', final: 'Final edit and encode',
  thumbnails: 'Thumbnails and upload kit', done: 'Finishing' };
function liveCard(job, clickable, b = worker) {
  const r = rows.find((x) => x.row === b.row);
  const pct = Number.isFinite(job.percent) ? Math.min(100, Math.max(0, job.percent)) : null;
  const started = job.started ? new Date(job.started.replace(/([+-]\d\d)(\d\d)$/, '$1:$2')) : null;
  const since = started && !isNaN(started) ? ' · started ' + started.toLocaleTimeString([], { timeStyle: 'short' }) : '';
  const who = b.device && deviceList().length > 1 ? esc(b.device) : 'Laptop';
  return `<div class="card${clickable ? ' live' : ''}"${clickable ? ` data-row="${Number(b.row)}"` : ''}>
    <div class="muted">${who} is working on row ${Number(b.row)}${esc(since)}</div>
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
  // the last list failed: say so with the time of the last good update, and show no old "devices on" or live jobs
  if (!fresh && loadFailed) msg($('#now-worker'), offlineText(), 'err');
  else msg($('#now-worker'), !fresh ? 'Checking the laptop…'
    : w ? w.text + (paused ? ' Queue is paused: the current job finishes, no new one starts.' : '')
    : 'Update the Sheet script to see the laptop here.', w ? (w.on && !paused ? 'ok' : 'err') : '');
  const pb = $('#pause');
  if (pb) { pb.hidden = !caps.pause; pb.textContent = paused ? 'Resume queue' : 'Pause queue'; }
  const live = fresh ? liveDevices() : [];
  box.innerHTML = live.length ? live.map((b) => liveCard(b.job, true, b)).join('')
    : w && w.on ? `<div class="card muted">${paused ? 'Paused. Press Resume queue to carry on.' : 'Nothing running right now. The next job starts within a minute.'}</div>` : '';
  const dbox = $('#now-devices');
  if (dbox) dbox.innerHTML = fresh ? devicesHtml() : '';
  document.querySelectorAll('#now-devices [data-dev]').forEach((b) => (b.onclick = () => pauseDevice(b.dataset.dev, b)));
  document.querySelectorAll('#now-devices [data-devch]').forEach((b) => (b.onclick = () => setDeviceChannels(b.dataset.devch, b)));
  document.querySelectorAll('#now-devices [data-undo]').forEach((b) => (b.onclick = () => undoUpdate(b.dataset.undo, b)));
  const needs = rows.filter((r) => st(r) === 'review' && r.Approve !== true);
  $('#now-needs').innerHTML = needs.length ? `<div class="card need" data-row="${needs[needs.length - 1].row}">
    <div class="big">${needs.length}</div><div><b>${needs.length === 1 ? 'script needs' : 'scripts need'} your review</b></div>
    <div class="muted">Oldest: ${esc(jobName(needs[needs.length - 1]))}</div></div>` : '';
  if (!fresh && loadFailed && !rows.length) { $('#now-today').innerHTML = ''; return; }
  const today = rows.filter((r) => isToday(r.Updated));
  const n = (f) => today.filter(f).length;
  const waiting = rows.filter((r) => bucket(r) === 'active').length;
  $('#now-today').innerHTML = `<div class="stats">
    <div><div class="big">${n((r) => st(r) === 'done')}</div><div class="muted">done today</div></div>
    <div><div class="big">${n((r) => st(r) === 'failed')}</div><div class="muted">failed today</div></div>
    <div><div class="big">${waiting}</div><div class="muted">in the queue</div></div></div>`;
  document.querySelectorAll('#v-now [data-row]').forEach((el) => (el.onclick = () => openJob(Number(el.dataset.row))));
}
function offlineText(now = Date.now()) {
  const why = lastError || 'No connection to the Sheet.';
  if (!lastOk) return `${why} No update has reached this device yet, so the laptops' state is unknown.`;
  const d = new Date(lastOk);
  const at = d.toDateString() === new Date(now).toDateString() ? d.toLocaleTimeString([], { timeStyle: 'short' })
    : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  return `${why} Last good update ${at} (${ago(d.toISOString(), now)}). The laptops' state since then is unknown.`;
}
function renderJobLive() {
  const box = $('#j-live');
  if (!box) return;
  const b = Date.now() < powerFreshUntil ? liveDevices().find((x) => x.row === openRow) : null;
  box.innerHTML = b ? liveCard(b.job, false, b) : '';
}
// Devices card on Now: one line per device, only when more than one device has checked in
function devicesHtml(now = Date.now()) {
  const list = deviceList();
  if (list.length < 2) return '';
  const line = (b) => {
    const on = deviceOn(b, now);
    const off = devPaused(b.device);
    const doing = !on ? 'off, last seen ' + ago(b.at, now)
      : (b.row ? 'row ' + Number(b.row) + (b.job && STAGES[b.job.stage] ? ': ' + STAGES[b.job.stage] : '') : 'idle') + (off ? ', paused' : '');
    const btn = caps.devicePause ? `<button class="ghost small" data-dev="${esc(b.device)}">${off ? 'Resume' : 'Pause'}</button>` : '';
    const code = caps.updateCtl && b.code ? `<div class="dev-ch muted">Code ${esc(b.code)}
      <button class="link" data-undo="${esc(b.device)}">Undo update</button></div>` : '';
    const hl = healthLine(b);
    const health = hl ? `<div class="dev-ch ${hl.low ? 'low' : 'muted'}">${esc(hl.text)}</div>` : '';
    const chans = devChannels(b.device);
    const chanLine = caps.deviceChannels ? `<div class="dev-ch muted">Channels: ${esc(chans.length ? chans.map(chanName).join(', ') : 'all')}
      <button class="link" data-devch="${esc(b.device)}">Change</button></div>` : '';
    return `<div class="dev"><span class="dot ${on ? 'on' : ''}"></span><b>${esc(b.device)}</b><span class="muted">${esc(doing)}</span>${btn}</div>${health}${code}${chanLine}`;
  };
  return `<div class="card"><div class="muted">Devices</div>${list.map(line).join('')}</div>`;
}
// free disk and charger from the device's heartbeat (capability "deviceHealth"), with what runs low in front
const LOW_DISK_GB = 20, LOW_BATTERY = 25;
function healthLine(b) {
  if (!b) return null;
  const disk = Number.isFinite(b.disk_gb) && b.disk_gb !== null ? b.disk_gb : null;
  const bat = Number.isFinite(b.battery) && b.battery !== null ? Math.round(b.battery) : null;
  const parts = [];
  let low = false;
  if (disk !== null) { parts.push(`${disk < 10 ? disk.toFixed(1) : Math.round(disk)} GB free`); if (disk < LOW_DISK_GB) { low = true; parts[0] = 'Low disk: ' + parts[0]; } }
  if (b.plugged === true) parts.push(bat !== null ? `on charger ${bat}%` : 'on mains power');
  else if (b.plugged === false) { parts.push(bat !== null ? `on battery ${bat}%` : 'on battery'); if (bat !== null && bat <= LOW_BATTERY) low = true; }
  return parts.length ? { text: parts.join(' · '), low } : null;
}
// the channels a laptop renders ([] = every channel), set from the Devices card
function devChannels(name) {
  const k = Object.keys(deviceChannels).find((d) => d.toLowerCase() === String(name || '').toLowerCase());
  return k && Array.isArray(deviceChannels[k]) ? deviceChannels[k].map(String) : [];
}
// no laptop that has checked in will start a new job of this channel (every one has a list without it)
function noLaptopTakes(r) {
  const ch = chanOf(r);
  const list = deviceList();
  if (!caps.deviceChannels || !ch || !list.length || !['', 'local-script'].includes(st(r))) return false;
  if (r.Device && list.some((b) => String(b.device).toLowerCase() === String(r.Device).toLowerCase())) return false; // handed to one
  return list.every((b) => { const c = devChannels(b.device); return c.length && !c.includes(ch); });
}
async function setDeviceChannels(name, b) {
  const now = devChannels(name).join(', ');
  const known = channelList.map((c) => c.name).join(', ');
  const typed = prompt(`Channels ${name} renders, separated by commas. Leave empty for every channel.` +
    (known ? ` Known: ${known}.` : ''), now);
  if (typed === null) return;
  b.disabled = true;
  try {
    const r = await api('device_channels', { device: name, channels: typed.split(/[\s,]+/).filter(Boolean) });
    deviceChannels = r.deviceChannels && typeof r.deviceChannels === 'object' ? r.deviceChannels : deviceChannels;
    const c = devChannels(name);
    msg($('#now-msg'), c.length ? `${name} now starts only ${c.map(chanName).join(', ')} jobs. A job you hand to it is still taken.`
      : `${name} takes every channel again.`, 'ok');
    renderNow();
  } catch (e) { msg($('#now-msg'), e.message, 'err'); b.disabled = false; }
}
// Undo update: the laptop goes back to the code it had before its last auto-update (between jobs), and skips that update
async function undoUpdate(name, b) {
  if (!confirm(`Take ${name} back to the code it had before its last update? It does this between jobs.`)) return;
  b.disabled = true;
  try {
    await api('update_ctl', { device: name, op: 'undo' });
    msg($('#now-msg'), `${name} goes back to its earlier code when its current job ends.`, 'ok');
  } catch (e) { msg($('#now-msg'), e.message, 'err'); b.disabled = false; }
}
function devPaused(name) { return pausedDevices.some((d) => d.toLowerCase() === String(name || '').toLowerCase()); }
// Pause one device: its current job finishes, it starts nothing new; the other devices carry on
async function pauseDevice(name, b) {
  const on = !devPaused(name);
  b.disabled = true;
  try {
    const r = await api('pause', { device: name, paused: on });
    pausedDevices = Array.isArray(r.pausedDevices) ? r.pausedDevices.map(String) : pausedDevices;
    msg($('#now-msg'), on ? `${name} paused. It finishes its current job and starts nothing new; the other devices carry on.`
      : `${name} resumed.`, 'ok');
    renderNow();
  } catch (e) { msg($('#now-msg'), e.message, 'err'); b.disabled = false; }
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
      <div class="m"><span class="pill ${c}">${esc(t)}</span>${meta(r.Channel ? chanName(r.Channel) : 'default', minText(r.Minutes), 'row ' + r.row, r.Device ? 'on ' + r.Device : '')}</div>
      ${r.Cost ? `<div class="muted">Cost ${esc(r.Cost)}</div>` : ''}
      <p class="msg" id="j-power" role="status"></p>
      <div class="actions">${acts.join('')}</div><p class="msg" id="j-msg"></p></div>
    <div id="j-live"></div>
    ${r.Notes ? `<div class="card"><div class="muted">Notes</div><pre>${linkify(r.Notes)}</pre></div>` : ''}
    ${safeUrl(r.Files) ? `<div class="card"><a href="${esc(safeUrl(r.Files))}" target="_blank" rel="noopener">Open video + upload kit (private Drive folder)</a></div>` : ''}
    ${safeUrl(r.Review) ? `<div class="card"><a href="${esc(safeUrl(r.Review))}" target="_blank" rel="noopener">Read the script for review</a></div>` : ''}
    ${safeUrl(r.Doc) && r.Doc !== r.Review ? `<div class="card"><a href="${esc(safeUrl(r.Doc))}" target="_blank" rel="noopener">Open script (Google Doc)</a></div>` : ''}
    ${safeUrl(r.Cloud) ? `<div class="card"><a href="${esc(safeUrl(r.Cloud))}" target="_blank" rel="noopener">Open Kaggle run</a></div>` : ''}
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
    if (a === 'approve') { await update(r, { Approve: true }); msg(m, 'Approved. The laptop renders it next.', 'ok'); }
    if (a === 'reject') {
      if (caps.jobControl) await api('jobctl', { ...jobRef(r), op: 'reject' }); else await update(r, { Status: 'rejected' });
      msg(m, 'Rejected. It will not render. Retry brings it back.', 'ok');
    }
    // a pasted laptop script (Doc = Review) goes back to the laptop, a Kaggle job (Doc only) to Kaggle, a topic to the writer
    if (a === 'retry') {
      const noChannel = /not set up on this laptop|Channel '.*' is not set up/i.test(String(r.Notes || ''));
      await update(r, { Status: r.Doc && r.Doc === r.Review ? 'local-script' : r.Doc ? 'cloud' : '', Notes: '' });
      msg(m, noChannel ? 'Queued again. The laptop sets up the channel first.' : 'Queued again.', 'ok');
    }
    if (a === 'uploaded') { await update(r, { Status: 'uploaded' }); msg(m, 'Marked uploaded. The laptop deletes the video files within about 2 minutes.', 'ok'); }
    if (a === 'files') { showFiles(await api('files', jobRef(r))); msg(m, ''); }
    if (a !== 'files') {
      await load();
      // show the job again with its new buttons (an Approve button stayed after approving)
      if (openRow === r.row) { const keep = $('#j-msg').textContent; openJob(r.row); msg($('#j-msg'), keep, 'ok'); }
    }
  } catch (e) { msg(m, e.message, 'err'); }
  b.disabled = false;
}

function showFiles(d) {
  const order = ['phone-720p.mp4', 'master-1440p.mp4', 'thumbnail.png', 'youtube.txt'];
  const files = (Array.isArray(d.files) ? d.files : []).sort((x, y) => (order.indexOf(x.name) + 1 || 9) - (order.indexOf(y.name) + 1 || 9));
  $('#files').innerHTML = `<div class="card"><div class="muted">Downloads (links expire, tap Get again if one fails)</div>
      ${files.filter((f) => safeUrl(f.url)).map((f) => `<div><a href="${esc(safeUrl(f.url))}" target="_blank" rel="noopener">${esc(f.name)}</a></div>`).join('') || 'No files found.'}</div>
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

// ---------- quality check (Stats "qa", written by the laptop's QA step before a job is Done) ----------
// qa: {ok: 'pass'|'warn'|'fail', fail: [short lines], warn: [short lines]}
function qaOf(x) {
  const q = x && x.qa;
  return q && typeof q === 'object' && ['pass', 'warn', 'fail'].includes(q.ok) ? q : null;
}
function qaBadge(r) {
  const s = st(r);
  const q = (s === 'done' || s === 'uploaded') && qaOf(parseStats(r));
  return !q ? '' : q.ok === 'pass' ? ' · <span class="qa ok">QA passed</span>' : q.ok === 'warn' ? ' · <span class="qa warn">QA: check</span>' : ' · <span class="qa bad">QA failed</span>';
}
function qaHtml(q) {
  const list = (a) => (Array.isArray(a) ? a : []).slice(0, 6).map((t) => `<li>${esc(t)}</li>`).join('');
  const head = q.ok === 'pass' ? 'Quality check passed: picture, sound, captions and resolution look right.'
    : q.ok === 'warn' ? 'Quality check: worth a look before you upload.' : 'Quality check failed: fix before you upload.';
  return `<div class="card qa-card ${q.ok}"><div class="muted">Quality check</div><div><b>${esc(head)}</b></div>
    ${list(q.fail) ? `<ul class="qa-list bad">${list(q.fail)}</ul>` : ''}${list(q.warn) ? `<ul class="qa-list warn">${list(q.warn)}</ul>` : ''}</div>`;
}

// ---------- channels (separate name, look and folders per channel; the devices report them) ----------
const chanOf = (r) => String(r.Channel || '').trim().toLowerCase();
function chanInfo(name) { return channelList.find((c) => c.name === String(name || '').trim().toLowerCase()) || null; }
const chanName = (v) => { const c = chanInfo(v); return c && c.display ? c.display : String(v || ''); };
// the New tab's channel suggestions: channels the devices know, else the ones already in the queue
function fillChannels() {
  const dl = $('#channels');
  if (!dl) return;
  const names = channelList.length ? channelList.map((c) => c.name) : [...new Set(rows.map(chanOf).filter(Boolean))];
  if (names.length) dl.innerHTML = names.map((n) => `<option value="${esc(n)}">${esc(chanName(n) !== n ? chanName(n) : '')}</option>`).join('');
}
// Queue chips: All plus one per channel that has jobs or that a device knows
function renderChips() {
  const box = $('#chips');
  if (!box) return;
  const names = [...new Set([...channelList.map((c) => c.name), ...rows.map(chanOf).filter(Boolean)])].sort();
  if (names.length < 2) { box.innerHTML = ''; chanFilter = ''; return; }
  if (chanFilter && !names.includes(chanFilter)) chanFilter = '';
  const chip = (n, text) => {
    const c = chanInfo(n);
    const dot = c && /^#[0-9a-f]{3,8}$/i.test(c.accent || '') ? `<i style="background:${c.accent}"></i>` : '';
    const count = n ? rows.filter((r) => chanOf(r) === n && bucket(r) === 'active').length : 0;
    return `<button class="chip${chanFilter === n ? ' on' : ''}" data-chan="${esc(n)}">${dot}${esc(text)}${count ? ` <span class="muted">${count}</span>` : ''}</button>`;
  };
  box.innerHTML = chip('', 'All') + names.map((n) => chip(n, chanName(n))).join('');
  box.querySelectorAll && box.querySelectorAll('[data-chan]').forEach((b) => (b.onclick = () => { chanFilter = b.dataset.chan; render(); }));
}
// picking a channel fills its usual length when the minutes are still the default
function channelPicked() {
  const c = chanInfo($('#n-channel').value);
  const m = $('#n-min');
  if (c && Number(c.minutes) > 0 && (!m.dataset.touched)) m.value = String(c.minutes);
  newChannelHint();
}
// a channel typed that no device has yet is fine: the laptop sets up its folder when the job starts (no error, no block)
function newChannelHint() {
  const el = $('#n-chan-hint');
  if (!el) return;
  const name = $('#n-channel').value.trim().toLowerCase();
  const c = chanInfo(name);
  if (c && c.requested && !(c.devices || []).length) el.textContent = 'This channel is being set up: the laptops make it within a minute or two.';
  else el.textContent = name && channelList.length && !c ? (caps.newChannel
    ? 'New channel: add it under New channel below first, so it gets its own voice and look. Sent now, the laptop sets up a plain one.'
    : 'New channel: the laptop sets up its folder when the job starts.') : '';
}

// ---------- which laptop renders a new job (backend capability "pickDevice"); Auto = the first free laptop ----------
function fillDevicePick() {
  const wrap = $('#n-dev-wrap'), sel = $('#n-dev');
  if (!wrap || !sel) return;
  const list = deviceList().map((b) => String(b.device)).filter(Boolean);
  wrap.hidden = !caps.pickDevice || !list.length || route() === 'cloud';
  const keep = sel.value || draftDevice;
  const now = Date.now();
  sel.innerHTML = '<option value="">Auto (the first free laptop)</option>' + list.map((d) => {
    const b = deviceList().find((x) => String(x.device) === d);
    const note = !deviceOn(b, now) ? ' (off now)' : devPaused(d) ? ' (paused)' : '';
    return `<option value="${esc(d)}">${esc(d + note)}</option>`;
  }).join('');
  sel.value = list.includes(keep) ? keep : '';
  if (list.length) draftDevice = ''; // the saved pick is applied once the laptops are known
}
function pickedDevice() { return caps.pickDevice && route() !== 'cloud' && $('#n-dev') ? $('#n-dev').value : ''; }

// ---------- New channel form (backend capability "newChannel"): every laptop sets the channel up by itself ----------
const CHANNEL_NAME = /^[a-z0-9][a-z0-9_-]{1,39}$/;
function fillChannelForm() {
  const box = $('#nc');
  if (!box) return;
  box.hidden = !caps.newChannel;
}
async function addChannel() {
  const b = $('#nc-go');
  const v = (id) => String($(id).value || '').trim();
  const p = { name: v('#nc-name').toLowerCase(), display: v('#nc-display'), preset: v('#nc-preset'), niche: v('#nc-niche'),
    voice: v('#nc-voice'), accent: v('#nc-accent').toLowerCase(), minutes: v('#nc-min'), audience: v('#nc-aud') };
  if (p.accent && !p.accent.startsWith('#')) p.accent = '#' + p.accent;
  if (!CHANNEL_NAME.test(p.name)) return msg($('#nc-msg'), 'Folder name: 2-40 characters, lowercase letters, digits, - or _ (for example deep-ocean).', 'err');
  if (!p.preset && !p.niche) return msg($('#nc-msg'), 'Pick a niche, or say what the channel is about.', 'err');
  if (chanInfo(p.name)) return msg($('#nc-msg'), `There is already a channel named ${p.name}.`, 'err');
  b.disabled = true;
  msg($('#nc-msg'), 'Adding…');
  try {
    const r = await api('new_channel', p);
    if (Array.isArray(r.channels)) channelList = r.channels.filter((c) => c && c.name);
    fillChannels();
    renderChips();
    const c = r.channel || {};
    msg($('#nc-msg'), `${c.display || p.name} added (voice ${c.voice || 'auto'}, colour ${c.accent || 'auto'}). ` +
      'Each laptop sets it up within a minute or two. Its ChatGPT prompt and banner are in the channel folder on each laptop.', 'ok');
    ['#nc-name', '#nc-display', '#nc-niche', '#nc-accent', '#nc-min', '#nc-aud'].forEach((id) => { $(id).value = ''; });
    $('#nc-preset').value = ''; $('#nc-voice').value = '';
    $('#n-channel').value = p.name;
    channelPicked();
  } catch (e) { msg($('#nc-msg'), e.message, 'err'); }
  b.disabled = false;
}
if ($('#nc-go')) $('#nc-go').onclick = addChannel;
// typing the name on YouTube fills a folder name when it is still empty
if ($('#nc-display')) $('#nc-display').oninput = () => {
  const n = $('#nc-name');
  if (n.dataset.touched) return;
  n.value = $('#nc-display').value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
};
if ($('#nc-name')) $('#nc-name').oninput = () => { $('#nc-name').dataset.touched = '1'; };

// ---------- one job's controls: pause, resume, reject, hand over (backend capability "jobControl") ----------
// Laptop statuses a job can be paused from (writing uses Claude, so it finishes first); see sheet/apps_script.gs
const HOLD_FROM = new Set(['', 'queued', 'local-script', 'importing', 'review', 'approved', 'rendering']);
const HANDOFF_FROM = new Set(['local-script', 'importing', 'review', 'approved', 'rendering', 'held', 'failed', 'rejected']);
const RUNNING = new Set(['importing', 'rendering', 'writing']);
const isPasted = (r) => Boolean(r.Doc) && r.Doc === r.Review;
const rejectedVideo = (r) => /^Rejected after render/.test(String(r.Notes || ''));
// the other devices a job can be handed to: every device that has checked in, except the one that has the job
function handoffTargets(r) {
  if (!caps.jobControl) return [];
  const s = st(r);
  const topicOnly = !r.Doc && (s === '' || s === 'queued');
  if (!topicOnly && !(isPasted(r) && HANDOFF_FROM.has(s))) return [];
  const holder = String(r.Device || '').trim().toLowerCase();
  // only laptops that are on and not paused: a job handed to an off laptop would wait for it
  const others = deviceList().filter((b) => deviceOn(b) && !devPaused(b.device)).map((b) => String(b.device))
    .filter((d) => d && d.toLowerCase() !== holder);
  if (!others.length) return [];
  return others.length > 1 && holder ? [...others, ''] : others; // '' = any laptop but this one
}
function jobControls(r) {
  if (!caps.jobControl) return [];
  const s = st(r);
  const out = [];
  if (s === 'held') out.push('<button data-c="resume">Resume job</button>');
  else if (HOLD_FROM.has(s)) out.push('<button class="ghost" data-c="hold">Pause job</button>');
  if (!['rejected', 'uploaded', 'planned', 'review'].includes(s) && !(s === 'done' && r.Cloud)) {
    out.push(`<button class="ghost" data-c="reject">${s === 'done' ? 'Reject video' : 'Reject'}</button>`);
  }
  handoffTargets(r).forEach((d) => out.push(`<button class="ghost" data-c="handoff" data-to="${esc(d)}">${d ? 'Hand to ' + esc(d) : 'Hand to another laptop'}</button>`));
  return out;
}
function controlQuestion(r, op, to) {
  const s = st(r);
  const running = RUNNING.has(s) && liveDevices().some((b) => b.row === r.row);
  const where = r.Device ? ' on ' + r.Device : '';
  if (op === 'hold') return `Pause ${jobName(r)}?` + (running ? ` The laptop${where} stops it within a minute.` : '') +
    ' Resume puts it back in the queue' + (s === 'rendering' ? ' and the render carries on from its finished steps.' : '.');
  if (op === 'reject') {
    if (s === 'done') return `Reject ${jobName(r)}? The laptop deletes the video files (script, notes and stats stay). Retry renders it again.`;
    return `Reject ${jobName(r)}?` + (running ? ` The laptop${where} stops it within a minute.` : '') +
      (s.startsWith('cloud') ? ' The Kaggle run is not stopped; its result is ignored.' : '') + ' Retry brings it back.';
  }
  if (op === 'handoff') {
    const target = to || 'another laptop';
    if (!r.Doc) return `Hand ${jobName(r)} to ${target}? Only ${target} will start it.`;
    const approved = r.Approve === true || ['approved', 'rendering'].includes(s);
    return `Hand ${jobName(r)} to ${target}?` + (running ? ` The laptop${where} stops its work within a minute (its partial files stay there).` : '') +
      ` ${target} reads the script again and ` + (approved ? 'renders it (your approval is kept).' : 'waits for your approval.');
  }
  return '';
}
async function control(r, op, b) {
  const to = b.dataset.to || '';
  if (!confirm(controlQuestion(r, op, to))) return;
  const m = $('#j-msg');
  b.disabled = true;
  msg(m, 'Working…');
  try {
    const d = await api('jobctl', { ...jobRef(r), op, ...(op === 'handoff' ? { to } : {}) });
    await load();
    openJob(r.row);
    const stop = d.stopping ? ` ${d.device || 'The laptop'} stops it within a minute.` : '';
    msg($('#j-msg'), op === 'hold' ? 'Paused.' + stop + ' Press Resume job to carry on.'
      : op === 'resume' ? 'Resumed. It is back in the queue.'
      : op === 'reject' ? (d.deletesFiles ? 'Rejected. The laptop deletes the video files within about 2 minutes.' : 'Rejected.' + stop + ' Retry brings it back.')
      : `Handed to ${d.to || 'the next free laptop'}.` + stop + (d.keepsApproval ? ' It renders there without asking again.' : r.Doc ? ' Approve it when it asks.' : ''), 'ok');
  } catch (e) { msg(m, e.message, 'err'); b.disabled = false; }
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
  const p = { ...jobRef(r), to };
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
  if (noLaptopTakes(r)) return 'no laptop takes its channel: change a laptop\'s channels on Now';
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
  if (x && qaOf(x)) $('#files').insertAdjacentHTML('beforebegin', qaHtml(qaOf(x)));
  if (x) $('#files').insertAdjacentHTML('beforebegin', statsHtml(x));
  const why = needsYou(r);
  if (why) $('#j-msg').insertAdjacentHTML('beforebegin', `<p class="msg err">Needs you: ${esc(why)}.</p>`);
  const box = $('#job .actions');
  jobControls(r).forEach((h) => box.insertAdjacentHTML('beforeend', h));
  document.querySelectorAll('#job [data-c]').forEach((b) => (b.onclick = () => control(r, b.dataset.c, b)));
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
