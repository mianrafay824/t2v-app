// T2V Studio: a thin client for the topic2video Google Sheet queue. No build step, no libraries.
const $ = (s) => document.querySelector(s);
const cfg = { url: localStorage.t2vUrl || '', secret: localStorage.t2vSecret || '' };
let rows = [];
let timer = null;

// ---------- API (Apps Script web app) ----------
async function api(action, params = {}, post = false) {
  if (!cfg.url) throw new Error('Not connected yet. Open Setup.');
  let r;
  if (post) {
    // text/plain avoids a CORS preflight, which Apps Script cannot answer
    r = await fetch(cfg.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, secret: cfg.secret, ...params }) });
  } else {
    const q = new URLSearchParams({ action, secret: cfg.secret, ...params });
    r = await fetch(cfg.url + (cfg.url.includes('?') ? '&' : '?') + q);
  }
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
  if (name === 'queue') { load(); timer = setInterval(() => document.visibilityState === 'visible' && load(), 30000); }
}
document.querySelectorAll('nav button').forEach((b) => (b.onclick = () => show(b.dataset.go)));
$('#back').onclick = () => show('queue');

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
  $('#n-count').textContent = w ? `${w} words ≈ ${(w / 160).toFixed(1)} min at a normal pace. Renders on Kaggle.` : 'No script: the laptop will write one from the title, then wait for your approval.';
};
$('#n-script').oninput = countWords;
countWords();
$('#submit').onclick = async () => {
  const b = $('#submit');
  b.disabled = true;
  msg($('#n-msg'), 'Sending…');
  try {
    const r = await api('submit', { title: $('#n-title').value, channel: $('#n-channel').value, minutes: $('#n-min').value, script: $('#n-script').value }, true);
    msg($('#n-msg'), r.route === 'cloud' ? `Queued for Kaggle (row ${r.row}). It starts within 15 minutes.` : `Queued for the laptop (row ${r.row}).`, 'ok');
    $('#n-title').value = ''; $('#n-script').value = ''; countWords();
  } catch (e) { msg($('#n-msg'), e.message, 'err'); }
  b.disabled = false;
};

// ---------- queue ----------
const st = (r) => String(r.Status || '').trim().toLowerCase();
function label(r) {
  const s = st(r);
  if (!s) return ['queued', ''];
  if (s === 'done') return ['done', 'done'];
  if (s === 'failed' || s === 'rejected') return [s, 'failed'];
  if (s === 'review') return [r.Approve === true ? 'approved, waiting' : 'needs review', 'review'];
  if (s === 'cloud') return ['waiting for Kaggle', 'run'];
  return [s, 'run'];
}
function bucket(r) { const s = st(r); return s === 'done' ? 'done' : s === 'failed' || s === 'rejected' ? 'failed' : s === 'planned' ? 'done' : 'active'; }
const when = (v) => (v ? new Date(v).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');

async function load() {
  $('#sync').textContent = 'syncing…';
  try {
    rows = (await api('list')).rows.reverse();
    render();
    $('#sync').textContent = 'updated ' + new Date().toLocaleTimeString([], { timeStyle: 'short' });
  } catch (e) { $('#sync').textContent = ''; $('#jobs').innerHTML = `<li class="msg err">${esc(e.message)}</li>`; }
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
      <div class="actions">${acts.join('')}</div><p class="msg" id="j-msg"></p></div>
    ${r.Notes ? `<div class="card"><div class="muted">Notes</div><pre>${linkify(r.Notes)}</pre></div>` : ''}
    ${r.Review ? `<div class="card"><a href="${esc(r.Review)}" target="_blank" rel="noopener">Read the script for review</a></div>` : ''}
    ${r.Doc ? `<div class="card"><a href="${esc(r.Doc)}" target="_blank" rel="noopener">Open script (Google Doc)</a></div>` : ''}
    ${r.Cloud ? `<div class="card"><a href="${esc(r.Cloud)}" target="_blank" rel="noopener">Open Kaggle run</a></div>` : ''}
    ${s === 'review' ? '<div class="card muted">Read the script before approving. Facts first.</div>' : ''}
    ${s === 'done' && !r.Cloud ? '<div class="card muted">Rendered on the laptop: the files are in the folder shown in Notes.</div>' : ''}
    <div id="files"></div>`;
  document.querySelectorAll('#job [data-a]').forEach((b) => (b.onclick = () => act(r, b.dataset.a, b)));
}

async function act(r, a, b) {
  const m = $('#j-msg');
  b.disabled = true;
  msg(m, 'Working…');
  try {
    if (a === 'approve') { await update(r.row, { Approve: true }); msg(m, 'Approved. The laptop renders it next.', 'ok'); }
    if (a === 'retry') { await update(r.row, { Status: r.Doc ? 'cloud' : '', Notes: '' }); msg(m, 'Queued again.', 'ok'); }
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
