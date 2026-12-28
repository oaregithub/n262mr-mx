/* N262MR maintenance app — front end (no build step). */
'use strict';

const GUIDES = [{ id: 'oil-change', title: 'Oil and filter change' }, { id: 'condition-inspection', title: 'Annual condition inspection' }];
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
let ME = { email: '', names: {} };

// ---------- network with offline cache + outbox ----------
const OUTBOX = 'n262mr-outbox';
const cacheKey = p => 'n262mr-cache:' + p;
const outbox = () => JSON.parse(localStorage.getItem(OUTBOX) || '[]');
function setOutbox(a) { localStorage.setItem(OUTBOX, JSON.stringify(a)); netBadge(); }

// fetch for /api with a timeout. A weak hangar signal can leave a request hanging forever,
// and an expired Cloudflare Access sign-in turns into a redirect that fetch can't follow
// (Safari: "Load failed"). Both are reported as NetError so callers queue instead of hanging.
class NetError extends Error {}
let SIGNIN_NEEDED = false;
async function apiFetch(url, opts = {}, ms = 25000) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { credentials: 'same-origin', redirect: 'manual', ...opts, signal: ac.signal });
    if (r.type === 'opaqueredirect' || r.status === 0 || (r.redirected && !r.url.includes(location.host))) { SIGNIN_NEEDED = true; netBadge(); throw new NetError('sign-in expired'); }
    if (SIGNIN_NEEDED) { SIGNIN_NEEDED = false; netBadge(); }
    return r;
  } catch (e) {
    if (e instanceof NetError) throw e;
    throw new NetError(e.name === 'AbortError' ? 'no response (weak signal?)' : 'no connection (' + e.message + ')');
  } finally { clearTimeout(t); }
}

async function get(path) {
  try {
    const r = await apiFetch('/api/' + path);
    if (!r.ok) throw new Error(r.status + ' ' + (await r.text()));
    const data = await r.json();
    localStorage.setItem(cacheKey(path), JSON.stringify(data));
    return data;
  } catch (e) {
    const c = localStorage.getItem(cacheKey(path));
    if (c) return JSON.parse(c);
    throw e;
  }
}
async function send(method, path, data, { queue = true } = {}) {
  try {
    const r = await apiFetch('/api/' + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }, 45000);
    if (!r.ok) throw new Error(r.status + ' ' + (await r.text()));
    return await r.json();
  } catch (e) {
    if (!queue || !(e instanceof NetError)) throw e;
    setOutbox([...outbox(), { method, path, data, at: Date.now() }]);
    return { queued: true };
  }
}
let FLUSHING = false;
async function flush() {
  if (FLUSHING || !navigator.onLine) return; FLUSHING = true;
  try {
    const q = outbox();
    if (q.length) {
      const rest = [];
      for (const it of q) {
        try { await send(it.method, it.path, it.data, { queue: false }); }
        catch (e) { if (e instanceof NetError) rest.push(it); else console.warn('dropped from outbox', it.path, e.message); }
      }
      // keep anything queued while we were flushing
      const now = outbox().filter(it => !q.some(o => o.at === it.at && o.path === it.path));
      setOutbox([...rest, ...now]);
    }
    await flushFiles();
  } finally { FLUSHING = false; netBadge(); }
}
// Raw flight log files waiting for a signal, kept in IndexedDB (too big for localStorage).
function fileDB() { return new Promise((ok, no) => { const r = indexedDB.open('n262mr-files', 1); r.onupgradeneeded = () => r.result.createObjectStore('pending', { keyPath: 'sha' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }); }
async function fileStore(mode, fn) { const db = await fileDB(); return new Promise((ok, no) => { const tx = db.transaction('pending', mode), st = tx.objectStore('pending'); const r = fn(st); tx.oncomplete = () => ok(r && r.result); tx.onerror = () => no(tx.error); }); }
async function gzipBuf(buf) {
  if (typeof CompressionStream === 'undefined') return null;
  try { return await new Response(new Blob([buf]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer(); } catch { return null; }
}
let PENDING_FILES = 0;
async function countFiles() { try { PENDING_FILES = await fileStore('readonly', st => st.count()); } catch { PENDING_FILES = 0; } netBadge(); }
async function flushFiles() {
  let all; try { all = await fileStore('readonly', st => st.getAll()); } catch { return; }
  for (const f of all || []) {
    try {
      const gz = await gzipBuf(f.buf), body = gz || f.buf;
      // allow for an uplink as slow as 50 kbit/s, never less than a minute
      const ms = Math.max(60000, body.byteLength * 8 / 50e3 * 1000);
      const r = await apiFetch('/api/flightfiles?' + new URLSearchParams({ name: f.name, sha: f.sha }), { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...(gz ? { 'x-gzip': '1' } : {}) }, body }, ms);
      if (r.ok) await fileStore('readwrite', st => st.delete(f.sha));
    } catch { break; }
  }
  await countFiles();
}
function netBadge() {
  const n = $('#net'), q = outbox().length + PENDING_FILES;
  if (SIGNIN_NEEDED) { n.innerHTML = '<a href="/" style="color:inherit">Sign in again' + (q ? ` · ${q} to sync` : '') + '</a>'; n.className = 'net off'; }
  else if (!navigator.onLine) { n.textContent = 'Offline' + (q ? ` · ${q} to sync` : ''); n.className = 'net off'; }
  else if (q) { n.textContent = `${q} to sync`; n.className = 'net pending'; }
  else { n.textContent = ''; n.className = 'net'; }
}
addEventListener('online', () => { netBadge(); flush().then(route); });
addEventListener('offline', netBadge);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') flush(); });
setInterval(() => { if (outbox().length || PENDING_FILES) flush(); }, 60000);
countFiles();

// ---------- helpers ----------
function who(email) { return (ME.names && ME.names[email]) || (email || '').split('@')[0]; }
function initials(email) { return who(email).split(/\s+/).map(w => w[0]).join('').toUpperCase(); }
function today() { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); }
function fmtDate(iso) { if (!iso) return ''; const [y, m, d] = iso.slice(0, 10).split('-'); return `${+m}/${+d}/${y}`; }
function endOfMonthAfter(iso, months) {
  const [y, m] = iso.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + months + 1, 0));
  return d.toISOString().slice(0, 10);
}
function dueCalc(it, tach) {
  let nextDate = it.fixed_next_date || null, nextTach = null;
  if (!nextDate && it.interval_months && it.last_date) nextDate = endOfMonthAfter(it.last_date, it.interval_months);
  if (it.interval_hours && it.last_tach != null) nextTach = Number(it.last_tach) + Number(it.interval_hours);
  const days = nextDate ? Math.round((Date.parse(nextDate) - Date.parse(today())) / 864e5) : null;
  const hrs = nextTach != null && tach != null ? nextTach - tach : null;
  let status = 'NONE';
  if (days != null || hrs != null) {
    status = 'OK';
    const hrWarn = /TBO|overhaul/i.test(it.item || '') ? 100 : 10; // Ed: yellow 2 months out; 10 tach hours (100 for TBO / overhauls)
    if ((days != null && days <= 61) || (hrs != null && hrs <= hrWarn)) status = 'SOON';
    if ((days != null && days < 0) || (hrs != null && hrs < 0)) status = 'OVERDUE';
  }
  return { nextDate, nextTach, days, hrs, status };
}
const guideCache = {};
async function guide(id) {
  if (!guideCache[id]) guideCache[id] = await (await fetch(`/guides/${id}.json`)).json();
  return guideCache[id];
}
function refLink(g, r) {
  const d = g.docs[r.doc] || { title: r.doc };
  if (!r.page) return `<li class="muted small">${esc(d.title)}</li>`;
  const img = `/manual-pages/${r.doc}-p${String(r.page).padStart(3, '0')}.png`;
  return `<li><a href="#" data-page="${img}" data-cap="${esc(r.doc + ' ' + r.label + ' (PDF page ' + r.page + ')')}" data-pdf="${d.file}#page=${r.page}">📖 ${esc(r.doc)} ${esc(r.label)}</a></li>`;
}
function lightbox(html) {
  const lb = $('#lightbox'); $('.lb-body', lb).innerHTML = html; lb.hidden = false; lb.scrollTop = 0;
}
$('#lightbox .close').onclick = () => { $('#lightbox').hidden = true; };
document.addEventListener('click', e => {
  const a = e.target.closest('a[data-page]');
  if (a) {
    e.preventDefault();
    lightbox(`<div class="cap">${esc(a.dataset.cap)} · <a style="color:#9cf" href="${(() => { const [f, h] = a.dataset.pdf.split('#page='); return pdfLink(f, a.dataset.cap, h); })()}">open full size</a></div><img src="${a.dataset.page}" alt="">`);
    return;
  }
  const f = e.target.closest('img.fig');
  if (f) lightbox(`<div class="cap">${esc(f.alt)}</div><img src="${f.src}" alt="">`);
});

// ---------- offline: keep a copy of all data on the device ----------
let OFFLINE = null;
const offlineText = () => !OFFLINE ? (INSTALL_TEXT || 'Checking offline copy…') : OFFLINE.saved >= OFFLINE.total
  ? `✅ Ready offline: all ${OFFLINE.total} files saved on this device. Data saved ${fmtDate(localStorage.getItem('n262mr-warm') || '')}. <span class="muted">App version ${esc((OFFLINE.version || '').replace('n262mr-', ''))}</span>`
  : `⏳ Saving for offline: ${OFFLINE.saved} of ${OFFLINE.total} files. Keep the app open with a signal.`;
// While the offline copy is first downloading, the page has no service worker in control yet,
// so read progress straight from the cache and say what is happening.
let INSTALL_TEXT = '', INSTALL_TIMER = null, INSTALL_TRIES = 0;
async function installStatus() {
  if (!('serviceWorker' in navigator) || !window.caches) { INSTALL_TEXT = 'This browser can’t keep an offline copy. Everything works here while you have a signal.'; return; }
  if (navigator.serviceWorker.controller) { INSTALL_TEXT = ''; return; }
  const reg = await navigator.serviceWorker.getRegistration().catch(() => null);
  INSTALL_TRIES++;
  if (!reg && INSTALL_TRIES < 4) { INSTALL_TEXT = '⏳ Starting the offline download…'; return; }
  if (!reg) { INSTALL_TEXT = 'No offline copy in this tab (private tabs never keep one). Everything works here while you have a signal.'; return; }
  if (reg.installing || reg.waiting) {
    let saved = 0, total = 0;
    try { const t = await (await fetch('/sw.js', { cache: 'no-store' })).text(); const m = t.match(/const V = '([^']+)'/), f = t.match(/const FILES = (\{.*?\});/);
      if (m && f) { total = Object.keys(JSON.parse(f[1])).length; saved = (await (await caches.open(m[1])).keys()).length; } } catch { }
    INSTALL_TEXT = `⏳ Downloading the offline copy${total ? `: ${saved} of ${total} files` : ''}. Keep the app open with a signal; it can take a few minutes the first time.`;
  } else if (reg.active) INSTALL_TEXT = '✅ Offline copy downloaded. Close and reopen the app to finish.';
  else INSTALL_TEXT = INSTALL_TRIES < 20 ? '⏳ Starting the offline download…' : '⚠️ The offline copy failed to download. Reopen the app with a signal to try again.';
}
async function refreshInstall() {
  await installStatus(); const el = $('#offline'); if (el && !OFFLINE) el.innerHTML = offlineText();
  clearTimeout(INSTALL_TIMER); if (INSTALL_TEXT.startsWith('⏳')) INSTALL_TIMER = setTimeout(refreshInstall, 3000);
}
function askOffline() { refreshInstall(); navigator.serviceWorker && navigator.serviceWorker.controller && navigator.serviceWorker.controller.postMessage('offline-status'); }
async function warmOffline() {
  if (!navigator.onLine) return askOffline();
  try {
    const [, , jobs, logbook] = await Promise.all([get('status'), get('squawks'), get('jobs'), get('logbook'), get('compliance'), get('docs')]);
    for (const j of jobs.slice(0, 40)) await get('jobs/' + j.id).catch(() => { });
    await keepRecentFlights(await get('flights').catch(() => []), true);
    await get('trends').catch(() => { });
    const photoIds = logbook.flatMap(e => (e.photos || []).map(p => p.id));
    for (const id of photoIds) await fetch('/api/photos/' + id).catch(() => { });
    localStorage.setItem('n262mr-warm', today());
  } catch { }
  askOffline(); setTimeout(askOffline, 8000);
}

// ---------- views ----------
async function viewStatus() {
  const s = await get('status');
  const tach = s.tach ? Number(s.tach.value) : null;
  const due = s.due.map(it => ({ ...it, c: dueCalc(it, tach) }));
  const order = { OVERDUE: 0, SOON: 1, OK: 2, NONE: 3 };
  due.sort((a, b) => order[a.c.status] - order[b.c.status] || (a.c.days ?? 1e9) - (b.c.days ?? 1e9));
  const grounding = s.squawks.filter(q => q.grounding && q.status === 'open');
  const over = due.filter(d => d.c.status === 'OVERDUE');
  app.innerHTML = `
    <div class="card ${grounding.length || over.length ? 'step disc' : 'step done'}">
      <div class="spread"><div><h3>${grounding.length ? '⛔ Grounding squawk open' : over.length ? '⚠️ Item overdue' : '✅ Nothing overdue'}</h3>
      <div class="muted small">${over.length} overdue · ${due.filter(d => d.c.status === 'SOON').length} due soon · ${s.squawks.length} open squawks</div></div>
      <div style="text-align:right"><div class="muted small">Tach</div><div style="font-size:22px;font-weight:700">${tach ?? '—'}</div>
      <button class="tachbtn" id="setTach">Update tach</button></div></div>
      ${s.tach ? `<div class="muted small">Tach set ${fmtDate(s.tach.updated_at)} by ${esc(who(s.tach.updated_by))}</div>` : ''}
    </div>
    <div id="trendline"></div>
    <div class="muted small noprint" id="offline" style="margin:-4px 0 10px">${offlineText()}</div>
    ${s.openJobs.length ? `<h2>Jobs in progress</h2>${s.openJobs.map(j => `<a class="card" style="display:block;color:inherit;text-decoration:none" href="#/job/${j.id}"><b>${esc(j.title)}</b> <span class="muted small">opened ${fmtDate(j.opened_at)} by ${esc(who(j.opened_by))}</span></a>`).join('')}` : ''}
    <div class="row noprint" style="margin:12px 0"><a class="btn yellow" href="#/squawks/new">New squawk</a><a class="btn sec" href="#/flights-import">Import flight log</a></div>
    <h2>Due items</h2>
    ${due.map(d => `<div class="card due-${d.c.status}"><div class="spread"><div><b>${esc(d.item)}</b><div class="muted small">${esc(d.source || '')}</div></div><span class="chip ${d.c.status}">${d.c.status === 'NONE' ? 'no data' : d.c.status}</span></div>
      <div class="small" style="margin-top:4px">${d.c.nextDate ? `Due ${fmtDate(d.c.nextDate)} (${d.c.days} days)` : ''}${d.c.nextDate && d.c.nextTach != null ? ' · ' : ''}${d.c.nextTach != null ? `Due at ${d.c.nextTach.toFixed(1)} tach (${d.c.hrs != null ? d.c.hrs.toFixed(1) + ' hr' : '?'})` : ''}</div>
      <div class="muted small">Last done ${fmtDate(d.last_date) || '—'}${d.last_tach != null ? ' at ' + d.last_tach : ''}${d.notes ? ' · ' + esc(d.notes) : ''} <a href="#/due/${d.id}">edit</a></div></div>`).join('')}
    ${s.squawks.length ? `<h2>Open squawks</h2>${s.squawks.map(squawkCard).join('')}` : ''}`;
  get('trends').then(t => { const a = (t.findings || []).filter(f => f.level === 'alert').length, w = (t.findings || []).filter(f => f.level === 'watch').length, el = $('#trendline');
    if (el) el.innerHTML = `<a class="card" style="display:block;color:inherit;text-decoration:none;border-left:5px solid ${a ? 'var(--over)' : w ? 'var(--soon)' : 'var(--ok)'}" href="#/trends"><b>${a ? '⛔' : w ? '⚠️' : '✅'} Engine trends</b> <span class="small">${a ? a + ' alert' + (a > 1 ? 's' : '') : ''}${a && w ? ' · ' : ''}${w ? w + ' to watch' : ''}${!a && !w ? 'nothing to watch' : ''} · ${t.flights} flight${t.flights === 1 ? '' : 's'} analysed</span></a>`; }).catch(() => { });
  $('#setTach').onclick = async () => {
    const v = await numPad('Current tach', tach); if (v == null) return;
    await send('PUT', 'tach', { value: v }); route();
  };
  askOffline();
}

function squawkCard(q) {
  return `<a class="card" style="display:block;color:inherit;text-decoration:none" href="#/squawk/${q.id}"><div class="spread"><b>${q.grounding ? '⛔ ' : ''}${esc(q.title)}</b><span class="chip ${q.status}">${q.status}</span></div>
  <div class="muted small">${fmtDate(q.created_at)} · ${esc(who(q.created_by))}${q.resolution ? ' · ' + esc(q.resolution) : ''}</div></a>`;
}

async function viewSquawks() {
  const list = await get('squawks');
  app.innerHTML = `<div class="spread"><h1>Squawks</h1><a class="btn" href="#/squawks/new">New</a></div>${list.map(squawkCard).join('') || '<p class="muted">No squawks yet.</p>'}`;
}
function viewSquawkNew(jobId) {
  app.innerHTML = `<h1>New squawk</h1><div class="card">
    <label>What's wrong</label><input id="t" placeholder="e.g. Oil seep at #3 rocker cover">
    <label>Detail</label><textarea id="d"></textarea>
    <label><input type="checkbox" id="g" style="width:auto"> Grounding (do not fly until fixed)</label>
    <label>Photo</label><input type="file" id="p" accept="image/*" capture="environment">
    <div class="row" style="margin-top:12px"><button id="save">Save</button><a class="btn sec" href="#/squawks">Cancel</a></div></div>`;
  $('#save').onclick = async () => {
    const title = $('#t').value.trim(); if (!title) return alert('Say what the squawk is.');
    const r = await send('POST', 'squawks', { title, detail: $('#d').value, grounding: $('#g').checked, job_id: jobId || null, created_at: new Date().toISOString() });
    const f = $('#p').files[0];
    if (f && r.id) await uploadPhoto(f, { squawk: r.id });
    location.hash = jobId ? `#/job/${jobId}` : '#/squawks';
  };
}
async function viewSquawk(id) {
  const list = await get('squawks'); const q = list.find(x => String(x.id) === String(id));
  if (!q) { app.innerHTML = '<p>Not found.</p>'; return; }
  app.innerHTML = `<h1>${q.grounding ? '⛔ ' : ''}${esc(q.title)}</h1><div class="card"><span class="chip ${q.status}">${q.status}</span>
    <p>${esc(q.detail || '')}</p><div class="muted small">Opened ${fmtDate(q.created_at)} by ${esc(who(q.created_by))}${q.closed_at ? ` · closed ${fmtDate(q.closed_at)} by ${esc(who(q.closed_by))}` : ''}</div>
    ${q.resolution ? `<p><b>Resolution:</b> ${esc(q.resolution)}</p>` : ''}</div>
    ${q.status !== 'closed' ? `<div class="card"><label>Resolution (what was done)</label><textarea id="res"></textarea>
    <div class="row" style="margin-top:10px"><button id="close">Close squawk</button>${q.status === 'open' ? '<button class="sec" id="defer">Defer</button>' : ''}</div></div>` : ''}`;
  if ($('#close')) $('#close').onclick = async () => { await send('PUT', 'squawks/' + id, { status: 'closed', resolution: $('#res').value }); location.hash = '#/squawks'; };
  if ($('#defer')) $('#defer').onclick = async () => { await send('PUT', 'squawks/' + id, { status: 'deferred' }); route(); };
}

async function viewDueEdit(id) {
  const s = await get('status'); const d = s.due.find(x => String(x.id) === String(id));
  if (!d) { app.innerHTML = '<p>Not found.</p>'; return; }
  const f = (k, l, t = 'text') => `<label>${l}</label><input id="f_${k}" type="${t}" value="${esc(d[k] ?? '')}">`;
  app.innerHTML = `<h1>${esc(d.item)}</h1><div class="card">
    ${f('last_date', 'Last done (date)', 'date')}${f('last_tach', 'Last done (tach)', 'number')}
    ${f('interval_months', 'Interval (calendar months)', 'number')}${f('interval_hours', 'Interval (hours)', 'number')}
    ${f('fixed_next_date', 'Fixed next-due date (overrides months)', 'date')}${f('source', 'Source / requirement')}
    <label>Notes</label><textarea id="f_notes">${esc(d.notes || '')}</textarea>
    <div class="row" style="margin-top:12px"><button id="save">Save</button><a class="btn sec" href="#/">Cancel</a></div>
    <p class="muted small">Last changed ${fmtDate(d.updated_at)} by ${esc(who(d.updated_by))}</p></div>`;
  $('#save').onclick = async () => {
    const b = {}; for (const k of ['last_date', 'last_tach', 'interval_months', 'interval_hours', 'fixed_next_date', 'source', 'notes']) b[k] = $('#f_' + k).value;
    await send('PUT', 'due/' + id, b); location.hash = '#/';
  };
}

async function viewGuides() {
  app.innerHTML = `<h1>Guides</h1>
  <div class="row noprint" style="margin:6px 0 4px"><button id="startOil">Start oil change</button><button class="sec" id="startCI">Start condition inspection</button></div>
  ${GUIDES.map(g => `<a class="card" style="display:block;color:inherit;text-decoration:none" href="#/guide/${g.id}"><b>${esc(g.title)}</b></a>`).join('')}
`;
  const tachNow = async () => { const st = await get('status').catch(() => null); return st && st.tach ? Number(st.tach.value) : null; };
  $('#startOil').onclick = async () => startJob('oil-change', await tachNow());
  $('#startCI').onclick = async () => startJob('condition-inspection', await tachNow());
}
function stepHtml(g, s, i, item) {
  return `<h3><span class="num">${i + 1}</span>${esc(s.title)}</h3>
    <p>${esc(s.body)}</p>
    ${s.caution ? `<div class="caution">⚠️ ${esc(s.caution)}</div>` : ''}
    ${s.figure ? `<img class="fig" src="${s.figure}" alt="${esc(s.figureCaption || '')}"><div class="muted small">${esc(s.figureCaption || '')}</div>` : ''}
    <ul class="refs">${s.refs.map(r => refLink(g, r)).join('')}</ul>
    ${s.link ? `<a class="btn sec sm noprint" href="${s.link}">Open ${s.link === '#/compliance' ? 'SB / AD review' : s.link === '#/squawks' ? 'squawks' : 'page'} →</a>` : ''}`;
}
async function viewGuide(id) {
  const g = await guide(id);
  app.innerHTML = `<h1>${esc(g.title)}</h1><div class="muted small">${esc(g.engine)}</div>
    ${g.overview ? `<div class="card"><h3>How it runs</h3><ol>${g.overview.map(p => `<li>${esc(p)}</li>`).join('')}</ol></div>` : ''}
    <div class="card"><h3>Parts and supplies</h3><ul>${g.parts.map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>
    ${groupsOf(g).map(gr => `${gr.name ? `<h2>${esc(gr.name)}</h2>` : ''}${gr.steps.map(([s, i]) => `<div class="card step">${stepHtml(g, s, i)}</div>`).join('')}`).join('')}
    <div class="noprint"><button id="go">Start this job</button></div>`;
  $('#go').onclick = async () => { const s = await get('status').catch(() => null); startJob(id, s && s.tach ? Number(s.tach.value) : null); };
}

async function startJob(guideId, tach) {
  const g = await guide(guideId);
  if (!navigator.onLine) return alert('Start the job with a signal; after that the checklist works offline.');
  const r = await send('POST', 'jobs', { guide: guideId, title: g.title, tach_start: tach }, { queue: false });
  location.hash = '#/job/' + r.id;
}

const groupId = g => 'g_' + String(g).replace(/[^a-z0-9]+/gi, '-');
function groupsOf(g) { const out = []; g.steps.forEach((s, i) => { const k = s.group || ''; if (!out.length || out[out.length - 1].name !== k) out.push({ name: k, steps: [] }); out[out.length - 1].steps.push([s, i]); }); return out; }

// Local copy of job items so the checklist works with no signal.
const jobLocalKey = id => 'n262mr-job:' + id;
async function viewJob(id) {
  const data = await get('jobs/' + id);
  const g = data.job.guide ? await guide(data.job.guide) : { steps: [], docs: {} };
  const local = JSON.parse(localStorage.getItem(jobLocalKey(id)) || '{}');
  const items = {};
  for (const it of data.items) items[it.step_id] = { ...it, data: JSON.parse(it.data || '{}') };
  for (const [k, v] of Object.entries(local)) if (!items[k] || (v.updated_at > (items[k].updated_at || ''))) items[k] = v;
  const doneN = g.steps.filter(s => items[s.id] && items[s.id].result).length;
  const closed = data.job.status === 'closed';
  app.innerHTML = `<h1>${esc(data.job.title)}</h1>
    <div class="muted small">Job ${id} · opened ${fmtDate(data.job.opened_at)} by ${esc(who(data.job.opened_by))} · ${doneN}/${g.steps.length} steps</div>
    ${closed ? `<div class="card">Closed ${fmtDate(data.job.closed_at)}. <a href="#/report/${id}">View report</a></div>` : ''}
    ${groupsOf(g).length > 1 ? `<div class="card noprint jump">${groupsOf(g).map(gr => { const n = gr.steps.filter(([s]) => items[s.id] && items[s.id].result).length; return `<a href="#" data-jump="${groupId(gr.name)}" class="chip ${n === gr.steps.length ? 'OK' : n ? 'SOON' : 'NONE'}">${esc(gr.name)} ${n}/${gr.steps.length}</a>`; }).join(' ')}</div>` : ''}
    ${g.steps.map((s, i) => {
      const it = items[s.id] || { data: {} };
      const head = s.group && (i === 0 || g.steps[i - 1].group !== s.group) ? `<h2 id="${groupId(s.group)}">${esc(s.group)}</h2>` : '';
      return `${head}<div class="card step ${it.result || ''}" id="s_${s.id}">${stepHtml(g, s, i)}
      ${(s.record || []).map(f => recordField(f, it.data[f.key], s.id)).join('')}
      <label>Note</label><textarea data-note="${s.id}" placeholder="optional">${esc(it.note || '')}</textarea>
      <div class="thumbs">${data.photos.filter(p => p.step_id === s.id).map(p => `<img src="/api/photos/${p.id}" class="fig" alt="Photo ${fmtDate(p.created_at)} ${esc(who(p.created_by))}">`).join('')}</div>
      ${closed ? '' : `<div class="row" style="margin-top:6px"><label class="btn sec sm" style="margin:0;color:var(--ink)">📷 Add photo<input type="file" accept="image/*" capture="environment" data-photo="${s.id}" hidden></label></div>
      <div class="results">
        <button class="${it.result === 'done' ? 'picked' : ''}" data-res="done" data-step="${s.id}">✓ Done</button>
        <button class="warn ${it.result === 'disc' ? 'picked' : ''}" data-res="disc" data-step="${s.id}">Discrepancy</button>
        <button class="sec ${it.result === 'na' ? 'picked' : ''}" data-res="na" data-step="${s.id}">N/A</button></div>`}
      ${it.updated_by ? `<div class="muted small" style="margin-top:4px">${esc(initials(it.updated_by))} · ${new Date(it.updated_at).toLocaleString()}</div>` : ''}
      </div>`;
    }).join('')}
    ${data.squawks.length ? `<h2>Squawks from this job</h2>${data.squawks.map(squawkCard).join('')}` : ''}
    ${closed ? '' : `<div class="row noprint" style="margin:14px 0"><a class="btn sec" href="#/squawks/new?job=${id}">Add squawk</a><a class="btn" href="#/close/${id}">Close job…</a></div>`}`;

  if (closed) app.querySelectorAll('input,select,textarea').forEach(el => el.disabled = true);
  app.querySelectorAll('[data-jump]').forEach(a => a.onclick = e => { e.preventDefault(); const t = document.getElementById(a.dataset.jump); if (t) t.scrollIntoView({ behavior: 'smooth' }); });
  const save = async stepId => {
    const card = $('#s_' + stepId);
    const d = {};
    card.querySelectorAll('[data-field]').forEach(el => { d[el.dataset.field] = el.value; });
    const picked = card.querySelector('.results .picked');
    const it = { step_id: stepId, result: picked ? picked.dataset.res : null, note: card.querySelector('[data-note]').value, data: d, updated_at: new Date().toISOString(), updated_by: ME.email };
    const loc = JSON.parse(localStorage.getItem(jobLocalKey(id)) || '{}'); loc[stepId] = it; localStorage.setItem(jobLocalKey(id), JSON.stringify(loc));
    await send('PUT', `jobs/${id}/items`, { items: [it] });
  };
  app.querySelectorAll('[data-res]').forEach(b => b.onclick = async () => {
    const card = $('#s_' + b.dataset.step);
    const was = b.classList.contains('picked');
    card.querySelectorAll('[data-res]').forEach(x => x.classList.remove('picked'));
    if (!was) b.classList.add('picked');
    card.className = 'card step ' + (was ? '' : b.dataset.res);
    await save(b.dataset.step);
    if (!was && b.dataset.res === 'disc' && confirm('Open a squawk for this discrepancy?')) location.hash = `#/squawks/new?job=${id}`;
  });
  app.querySelectorAll('[data-field],[data-note]').forEach(el => el.onchange = () => save(el.closest('.step').id.slice(2)));
  app.querySelectorAll('[data-photo]').forEach(inp => inp.onchange = async () => {
    if (!inp.files[0]) return;
    if (!navigator.onLine) return alert('Photos upload with a signal. Take it with the Camera app and add it later.');
    await uploadPhoto(inp.files[0], { job: id, step: inp.dataset.photo }); route();
  });
}
function recordField(f, v, stepId) {
  const val = v ?? f.default ?? '';
  const prev = f.prev != null && f.prev !== '' ? ` <span class="muted small">(last time: ${esc(f.prev)})</span>` : '';
  if (f.type === 'select') return `<label>${esc(f.label)}${prev}</label><select data-field="${f.key}"><option value=""></option>${f.options.map(o => `<option ${o === val ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  return `<label>${esc(f.label)}${prev}</label><input data-field="${f.key}" type="${f.type === 'number' ? 'number' : 'text'}" inputmode="${f.type === 'number' ? 'decimal' : 'text'}" step="any" value="${esc(val)}">`;
}

async function shrink(file) {
  // Resize to ~1600 px JPEG so uploads are quick on a hangar connection.
  const img = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k;
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise(r => c.toBlob(r, 'image/jpeg', 0.82));
}
async function uploadPhoto(file, q) {
  const blob = await shrink(file).catch(() => file);
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v != null)).toString();
  const r = await fetch('/api/photos?' + qs, { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: blob });
  if (!r.ok) alert('Photo upload failed: ' + r.status);
}

// ---------- close job: logbook entry + report ----------
function collect(g, items) {
  const all = {}; const disc = [];
  for (const s of g.steps) { const it = items[s.id]; if (!it) continue; Object.assign(all, it.data || {}); if (it.result === 'disc') disc.push(`${s.title}${it.note ? ': ' + it.note : ''}`); }
  return { all, disc };
}
function oilLogbook(g, items, job, tachEnd, signer) {
  const { all: d, disc } = collect(g, items);
  const lines = [
    `${fmtDate(today())}  Tach ${tachEnd || '____'}`,
    `Changed engine oil and filter. Drained oil${d.sample === 'Yes' ? ' (sample taken for analysis)' : ''}. Removed oil filter, cut open and inspected element: ${(d.filterFindings || '____').toLowerCase()}.`,
    `Removed and inspected oil suction screen: ${(d.screenFindings || '____').toLowerCase()}; cleaned and reinstalled with new crush gasket, tightened +135° and safety wired.`,
    `Installed new ${d.filterPN || '____'} oil filter, torqued ${d.filterTorque ? d.filterTorque + ' in-lb' : '192-216 in-lb'} and safety wired. Drain ${d.drainTorque ? 'torqued ' + d.drainTorque + ' and ' : ''}safety wired.`,
    `Serviced with ${d.oilQts || '__'} qt ${d.oilBrand || ''}`.trim() + '.',
    `Ground run${d.oilPress ? ', oil pressure ' + d.oilPress + ' psi' : ''}; ${d.leaks && d.leaks.startsWith('Found') ? 'leak found, see squawk' : 'no leaks'}.`,
    `Work performed IAW Superior SVMM01 05-20-00 and 72-50-00.`,
    disc.length ? `Discrepancies: ${disc.join('; ')}.` : 'No discrepancies.',
    ``, `Signed: ${signer}`
  ];
  return lines.join('\n');
}
function ciLogbook(g, items, tachEnd, signer, comp) {
  const v = (sid, k) => ((items[sid] || {}).data || {})[k] || '';
  const { disc } = collect(g, items);
  const rec = (comp || []).filter(c => c.recurring).map(c => c.doc_id);
  const comps = ['c1', 'c2', 'c3', 'c4'].map((k, i) => `#${i + 1} ${v('eng-3', k) || '__'}/80`).join(', ');
  return [
    `${fmtDate(today())}  Tach ${tachEnd || v('pre-times', 'tach') || '____'}  Total time ${v('pre-times', 'ttaf') || '____'}`,
    `Condition inspection completed per the scope and detail of 14 CFR Part 43 Appendix D, using the N262MR RV condition inspection checklist and Superior SVMM01 Rev B.`,
    `Compression (${(v('eng-3', 'hotcold') || 'cold').toLowerCase()}): ${comps}. Oil and filter changed, filter cut and inspected${v('eng-36', 'qts') ? ', serviced ' + v('eng-36', 'qts') + ' qt ' + (v('eng-36', 'oil') || '') : ''}.`,
    `Recurring service documents inspected, no defects: ${rec.join(', ') || '____'}. AD review: propeller, appliances and engine; no ADs applicable or due. ELT inspected per 91.207(d).`,
    disc.length ? `Discrepancies: ${disc.join('; ')}.` : 'No discrepancies found.',
    ``,
    `I certify that this aircraft has been inspected on ${fmtDate(today())} in accordance with the scope and detail of 14 CFR Part 43, Appendix D, and was found to be in a condition for safe operation.`,
    ``,
    `${signer}, Repairman Light-Sport (14 CFR 65.107), Inspection rating, Cert. # ________`
  ].join('\n');
}
async function viewClose(id) {
  const data = await get('jobs/' + id);
  const g = data.job.guide ? await guide(data.job.guide) : { steps: [] };
  const items = {}; for (const it of data.items) items[it.step_id] = { ...it, data: JSON.parse(it.data || '{}') };
  const local = JSON.parse(localStorage.getItem(jobLocalKey(id)) || '{}'); Object.assign(items, local);
  const missing = g.steps.filter(s => !items[s.id] || !items[s.id].result);
  const status = await get('status');
  const { all } = collect(g, items);
  const tachEnd = all.tachEnd || (data.job.guide === 'condition-inspection' && items['pre-times'] && items['pre-times'].data.tach) || (status.tach && status.tach.value) || '';
  const signer = who(ME.email);
  const comp = data.job.guide === 'condition-inspection' ? (await get('compliance').catch(() => ({ items: [] }))).items : [];
  const logtext = data.job.guide === 'oil-change' ? oilLogbook(g, items, data.job, tachEnd, signer)
    : data.job.guide === 'condition-inspection' ? ciLogbook(g, items, tachEnd, data.job.guide && signer === 'Ed Stratford' ? 'Edward P. Stratford' : signer, comp)
    : `${fmtDate(today())}  Tach ${tachEnd}\n${data.job.title}.\n\nSigned: ${signer}`;
  app.innerHTML = `<h1>Close: ${esc(data.job.title)}</h1>
    ${missing.length ? `<div class="caution">${missing.length} step(s) not marked: ${missing.map(s => esc(s.title)).join(', ')}. You can still close.</div>` : ''}
    ${outbox().length ? `<div class="caution">${outbox().length} change(s) waiting to sync. Get a signal first so the report is complete.</div>` : ''}
    <div class="card"><label>Tach at completion</label><input id="tach" type="text" inputmode="none" readonly class="tachfield" value="${esc(tachEnd)}">
    <label>Mark these due items done today</label>
    ${status.due.map(d => `<label style="color:var(--ink)"><input type="checkbox" style="width:auto" data-due="${d.id}" ${(g.updatesDueItems || []).includes(d.item) ? 'checked' : ''}> ${esc(d.item)}</label>`).join('')}
    <label>Logbook entry (edit before closing)</label><textarea id="log" style="min-height:260px">${esc(logtext)}</textarea>
    <div class="row" style="margin-top:12px"><button id="close">Close job and make report</button><a class="btn sec" href="#/job/${id}">Back</a></div></div>`;
  $('#close').onclick = async () => {
    await flush();
    const due_ids = [...app.querySelectorAll('[data-due]:checked')].map(x => Number(x.dataset.due));
    const tach_end = $('#tach').value ? Number($('#tach').value) : null;
    const summary = jobSummary(data.job, g, items, tach_end);
    await send('POST', `jobs/${id}/close`, { tach_end, due_ids, logbook_text: $('#log').value, summary, date: today(), book: g.logbookBook || 'engine', kind: g.logbookKind || null, signed_by: ME.email }, { queue: false });
    localStorage.removeItem(jobLocalKey(id));
    location.hash = '#/report/' + id;
  };
}
function jobSummary(job, g, items, tach) {
  const { all: d, disc } = collect(g, items);
  const bits = [`N262MR ${job.title} closed ${fmtDate(today())}${tach ? ' at tach ' + tach : ''} by ${who(ME.email)}.`];
  if (job.guide === 'oil-change') bits.push(`Filter: ${d.filterFindings || 'n/r'}. Screen: ${d.screenFindings || 'n/r'}. Oil: ${d.oilQts || '?'} qt ${d.oilBrand || ''}.`.replace(/ \./, '.'));
  if (job.guide === 'condition-inspection') { const done = g.steps.filter(s => items[s.id] && items[s.id].result).length; bits.push(`${done} of ${g.steps.length} checklist items marked.`); }
  bits.push(disc.length ? `Discrepancies: ${disc.join('; ')}.` : 'No discrepancies.');
  return bits.join(' ');
}
async function viewReport(id) {
  const data = await get('jobs/' + id);
  const g = data.job.guide ? await guide(data.job.guide) : { steps: [], docs: {} };
  const items = {}; for (const it of data.items) items[it.step_id] = { ...it, data: JSON.parse(it.data || '{}') };
  const refs = new Map(); g.steps.forEach(s => s.refs.forEach(r => { if (r.page) refs.set(r.doc + r.label, `${g.docs[r.doc].title}, ${r.label}`); }));
  const res = { done: '✓ Done', disc: '✗ Discrepancy', na: 'N/A' };
  const comp = data.job.guide === 'condition-inspection' ? (await get('compliance').catch(() => ({ items: [] }))).items.filter(c => c.applies === 'Yes' || c.recurring) : [];
  app.innerHTML = `<div class="noprint row" style="margin-bottom:10px"><button id="share">Post to Duet</button><button class="sec" onclick="print()">Print / PDF</button><button class="sec" id="copylog">Copy logbook entry</button></div>
  <div class="report">
    <h1>N262MR maintenance report</h1>
    <table><tr><th>Aircraft</th><td>N262MR, Van's RV-7A, S/N 72759, Experimental Amateur-Built. Owner N262MR, LLC.</td></tr>
    <tr><th>Job</th><td>${esc(data.job.title)} (job ${id})</td></tr>
    <tr><th>Opened</th><td>${fmtDate(data.job.opened_at)} by ${esc(who(data.job.opened_by))}${data.job.tach_start ? ', tach ' + data.job.tach_start : ''}</td></tr>
    <tr><th>Closed</th><td>${data.job.closed_at ? fmtDate(data.job.closed_at) + ' by ' + esc(who(data.job.closed_by)) : 'open'}${data.job.tach_end ? ', tach ' + data.job.tach_end : ''}</td></tr>
    <tr><th>Summary</th><td>${esc(data.job.summary || '')}</td></tr></table>
    <h2>Steps</h2><table><tr><th>#</th><th>Step</th><th>Result</th><th>Recorded</th><th>By</th></tr>
    ${g.steps.map((s, i) => { const it = items[s.id] || { data: {} }; const gh = s.group && (i === 0 || g.steps[i - 1].group !== s.group) ? `<tr><th colspan="5" style="background:#eef">${esc(s.group)}</th></tr>` : ''; const rec = (s.record || []).filter(f => it.data[f.key]).map(f => `${esc(f.label)}: <b>${esc(it.data[f.key])}</b>`).join('<br>');
      return `${gh}<tr><td>${i + 1}</td><td>${esc(s.title)}${it.note ? `<div class="muted small">${esc(it.note)}</div>` : ''}</td><td>${res[it.result] || '—'}</td><td>${rec}</td><td>${it.updated_by ? esc(initials(it.updated_by)) : ''}</td></tr>`; }).join('')}</table>
    ${data.squawks.length ? `<h2>Squawks</h2><table>${data.squawks.map(q => `<tr><td>${esc(q.title)}</td><td>${q.status}</td><td>${esc(q.resolution || '')}</td></tr>`).join('')}</table>` : ''}
    ${data.photos.length ? `<h2>Photos</h2><div class="thumbs">${data.photos.map(p => `<img src="/api/photos/${p.id}" style="width:160px;height:120px">`).join('')}</div>` : ''}
    ${comp.length ? `<h2>Service documents and ADs that apply</h2><table><tr><th>Document</th><th>Subject</th><th>Status</th><th>Complied</th><th>Method</th></tr>${comp.map(c => `<tr><td>${esc(c.doc_id)}</td><td>${esc(c.subject || '')}</td><td>${esc(c.status || '')}</td><td>${fmtDate(c.date_complied)}</td><td class="small">${esc(c.method || '')}</td></tr>`).join('')}</table><p class="muted small">Full list, including documents found not applicable: SB / AD review screen.</p>` : ''}
    <h2>Logbook entry</h2><pre class="logtext">${esc(data.job.logbook_text || '')}</pre>
    <h2>References used</h2><ul>${[...refs.values()].map(r => `<li class="small">${esc(r)}</li>`).join('')}</ul>
  </div>`;
  $('#share').onclick = async () => {
    const text = `${data.job.summary || data.job.title}\n\nLogbook entry:\n${data.job.logbook_text || ''}\n\nReport: ${location.origin}/#/report/${id}`;
    if (navigator.share) { try { await navigator.share({ title: 'N262MR ' + data.job.title, text }); } catch { } }
    else { await navigator.clipboard.writeText(text); alert('Summary copied. Paste it into the 262MR Canada channel.'); }
  };
  $('#copylog').onclick = async () => { await navigator.clipboard.writeText(data.job.logbook_text || ''); alert('Copied.'); };
}

async function viewJobs() {
  const list = await get('jobs');
  app.innerHTML = `<h1>Jobs</h1>${list.map(j => `<a class="card" style="display:block;color:inherit;text-decoration:none" href="#/${j.status === 'closed' ? 'report' : 'job'}/${j.id}"><div class="spread"><b>${esc(j.title)}</b><span class="chip ${j.status === 'closed' ? 'closed' : 'deferred'}">${j.status}</span></div><div class="muted small">${fmtDate(j.opened_at)} · ${esc(who(j.opened_by))}${j.tach_end ? ' · tach ' + j.tach_end : ''}</div></a>`).join('') || '<p class="muted">No jobs yet.</p>'}`;
}
const KINDS = { inspection: 'Inspection', service: 'Oil / service', repair: 'Repair', alteration: 'Alteration', test: 'Test / check', sb: 'SB / AD', weight: 'Weight & balance', certification: 'Certification', document: 'Document', other: 'Other' };
async function viewLogbook() {
  const all = await get('logbook');
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const book = q.get('book') || '', kind = q.get('kind') || '', term = (q.get('q') || '').toLowerCase();
  const nophoto = q.get('nophoto') === '1';
  const list = all.filter(e => (!nophoto || !logImages(e).length) && (!book || e.book === book) && (!kind || e.kind === kind) &&
    (!term || (e.text + ' ' + (e.signed_by || '') + ' ' + e.date).toLowerCase().includes(term)));
  const sel = (id, opts, v) => `<select id="${id}"><option value="">All</option>${Object.entries(opts).map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const years = {}; list.forEach(e => { const y = (e.date || '').slice(0, 4); (years[y] = years[y] || []).push(e); });
  app.innerHTML = `<div class="spread"><h1>Logbook</h1><div class="row"><a class="btn sec" href="#/compliance">SB / AD review</a><a class="btn" href="#/logbook-new">New entry</a></div></div>
  <div class="card noprint"><input id="lq" placeholder="Search: oil, ELT, SB-00036, Keck…" value="${esc(q.get('q') || '')}">
    <div class="row" style="margin-top:6px"><div style="flex:1"><label>Book</label>${sel('lb', { airframe: 'Airframe', engine: 'Engine', propeller: 'Propeller' }, book)}</div>
    <div style="flex:1"><label>Type</label>${sel('lk', KINDS, kind)}</div></div>
    <div class="muted small" style="margin-top:6px">${list.length} of ${all.length} entries · ${all.filter(e => !logImages(e).length).length} without a photo of the original${all.some(e => !logImages(e).length) ? ` (<a href="#/logbook?nophoto=1">show them</a>)` : ''}. Airframe, engine and propeller logs 2006–2026 (2024–26 from Ed's hangar photos), Joe's 2022–2024 typed entries, plus entries made here.</div></div>
  ${Object.keys(years).sort().reverse().map(y => `<h2>${esc(y)}</h2>${years[y].map(logCard).join('')}`).join('') || '<p class="muted">No entries match.</p>'}
  <div class="noprint"><button class="sec" onclick="print()">Print this list</button></div>`;
  const go = () => { const p = new URLSearchParams(); if ($('#lq').value) p.set('q', $('#lq').value); if ($('#lb').value) p.set('book', $('#lb').value); if ($('#lk').value) p.set('kind', $('#lk').value); location.hash = '#/logbook' + (p.toString() ? '?' + p : ''); };
  $('#lq').onchange = go; $('#lb').onchange = go; $('#lk').onchange = go;
}
function logImages(e) {
  const imgs = [];
  if (e.scan_file || e.scan_page) {
    const src = e.scan_file || `/logbook-scans/p-${String(e.scan_page).padStart(2, '0')}.jpg`;
    const book = src.includes('/entries/') ? 'Typed entry (original file)' : src.includes('engine-') ? 'Engine log page' : src.includes('prop-') ? 'Propeller log page' : `Airframe log page ${e.scan_page || ''}`;
    imgs.push({ src, label: book });
  }
  for (const a of JSON.parse(e.attachments || '[]')) if (!imgs.some(i => i.src === a.src)) imgs.push(a);
  for (const p of e.photos || []) imgs.push({ src: '/api/photos/' + p.id, label: `Photo ${fmtDate(p.created_at)} by ${who(p.created_by)}` });
  return imgs;
}
function logCard(e) {
  const imgs = logImages(e);
  return `<div class="card"><div class="spread"><div class="small"><b>${fmtDate(e.date)}</b>${e.tach != null ? ' · tach ' + e.tach : ''}${e.hobbs != null ? ' · Hobbs ' + e.hobbs : ''}</div>
    <span class="chip NONE">${esc(e.book || '')}${e.kind ? ' · ' + esc(KINDS[e.kind] || e.kind) : ''}</span></div>
    ${e.uncertain ? '<div class="caution small">Date or figures uncertain in the original. Check the photo.</div>' : ''}
    <div class="logrow"><p style="margin:6px 0;flex:1">${esc(e.text)}</p>
    ${imgs.length ? `<a href="#" class="logthumb" data-page="${imgs[0].src}" data-cap="${esc(fmtDate(e.date) + ' · ' + imgs[0].label)}" data-pdf="${imgs[0].src}"><img src="${imgs[0].src}" loading="lazy" alt="${esc(imgs[0].label)}"></a>` : ''}</div>
    <div class="muted small">${esc(e.signed_by || '')}</div>
    <div class="row small noprint" style="margin-top:4px;flex-wrap:wrap">${imgs.map(i => `<a href="#" data-page="${i.src}" data-cap="${esc(fmtDate(e.date) + ' · ' + i.label)}" data-pdf="${i.src}">📄 ${esc(i.label)}</a>`).join('')}
    ${imgs.length ? '' : '<span class="caution small" style="padding:1px 6px">No photo of the original yet</span>'}
    ${e.job_id ? `<a href="#/report/${e.job_id}">Report</a>` : ''}<a href="#/logbook-edit/${e.id}">Edit / add photo</a></div></div>`;
}
async function viewLogEdit(id) {
  const e = id ? (await get('logbook')).find(x => String(x.id) === String(id)) : { date: today(), book: 'airframe', kind: 'repair', signed_by: who(ME.email) };
  if (!e) { app.innerHTML = '<p>Not found.</p>'; return; }
  const opt = (o, v) => Object.entries(o).map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${esc(l)}</option>`).join('');
  app.innerHTML = `<h1>${id ? 'Edit entry' : 'New logbook entry'}</h1><div class="card">
    <div class="row"><div style="flex:1"><label>Date</label><input id="e_date" type="date" value="${esc(e.date || '')}"></div>
    <div style="flex:1"><label>Tach</label><input id="e_tach" type="number" step="any" value="${esc(e.tach ?? '')}"></div>
    <div style="flex:1"><label>Hobbs</label><input id="e_hobbs" type="number" step="any" value="${esc(e.hobbs ?? '')}"></div></div>
    <div class="row"><div style="flex:1"><label>Book</label><select id="e_book">${opt({ airframe: 'Airframe', engine: 'Engine', propeller: 'Propeller' }, e.book)}</select></div>
    <div style="flex:1"><label>Type</label><select id="e_kind">${opt(KINDS, e.kind)}</select></div></div>
    <label>Entry</label><textarea id="e_text" style="min-height:180px">${esc(e.text || '')}</textarea>
    <label>Signed by (name, certificate)</label><input id="e_signed_by" value="${esc(e.signed_by || '')}">
    ${id ? `<label style="color:var(--ink)"><input type="checkbox" id="e_unc" style="width:auto" ${e.uncertain ? 'checked' : ''}> Mark as uncertain</label>` : ''}
    <label>Photo of the original entry${id ? '' : ' (you can also add it after saving)'}</label>
    ${id ? `<div class="thumbs">${logImages(e).map(i => `<img class="fig" src="${i.src}" alt="${esc(i.label)}">`).join('')}</div>` : ''}
    <input type="file" id="e_photo" accept="image/*" capture="environment" multiple>
    <div class="row" style="margin-top:12px"><button id="save">Save</button><a class="btn sec" href="#/logbook">Cancel</a></div>
    ${e.updated_by ? `<p class="muted small">Last edited ${fmtDate(e.updated_at)} by ${esc(who(e.updated_by))}</p>` : ''}</div>`;
  $('#save').onclick = async () => {
    const b = {}; for (const k of ['date', 'tach', 'hobbs', 'book', 'kind', 'text', 'signed_by']) b[k] = $('#e_' + k).value;
    if (id) b.uncertain = $('#e_unc').checked;
    if (!b.text.trim()) return alert('Write the entry text.');
    const files = [...$('#e_photo').files];
    if (files.length && !navigator.onLine) return alert('Photos upload with a signal. Save the text now and add the photo later.');
    const r = await send(id ? 'PUT' : 'POST', id ? 'logbook/' + id : 'logbook', b);
    const lid = id || r.id;
    for (const f of files) if (lid) await uploadPhoto(f, { logbook: lid });
    location.hash = '#/logbook';
  };
}

// ---------- SB / AD review ----------
const COMP_SOURCES = [
  ["Van's service information (RV-7, all types)", 'https://www.vansaircraft.com/service-information-and-revisions/?aircraft=rv-7&doctype=all'],
  ['Superior Air Parts service bulletins', 'https://www.superiorairparts.com/tech-support/service-bulletins/'],
  ['MT-Propeller service bulletins', 'https://mt-propeller.com/en/entw/service.htm'],
  ['FAA Dynamic Regulatory System (ADs): search MT-Propeller, Artex ELT 345, Garmin G5 / GNX 375 / GMA 245, SL30, SL40, SureFly, starter, alternator', 'https://drs.faa.gov/browse/AD/doctypeDetails']
];
const COMP_STATUS = ['', 'Open', 'Complied', 'Complied - recurring', 'Not applicable', 'Information only', 'Superseded'];
async function viewCompliance() {
  const d = await get('compliance');
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const all = q.get('all') === '1';
  const last = d.last_review ? d.last_review.value : null;
  const isNew = c => !c.reviewed_at || c.status === 'Open' || !c.status;
  const due = c => c.recurring && (!c.date_complied || (Date.parse(today()) - Date.parse(c.date_complied)) / 864e5 > 300); // not done in the last ~10 months
  const rec = d.items.filter(c => c.recurring), nw = d.items.filter(c => !c.recurring && isNew(c));
  const row = c => `<a class="card" style="display:block;color:inherit;text-decoration:none" href="#/compliance-edit/${c.id}"><div class="spread"><b>${esc(c.doc_id)}</b><span class="chip ${c.recurring ? (due(c) ? 'SOON' : 'OK') : isNew(c) ? 'OVERDUE' : 'NONE'}">${c.recurring ? (due(c) ? 'Due this inspection' : 'Done this year') : esc(c.status || 'Not reviewed')}</span></div>
    <div class="small">${esc(c.subject || '')}</div>
    ${c.what_to_check ? `<div class="muted small">${esc(c.what_to_check)}</div>` : ''}
    <div class="muted small">${c.date_complied ? 'Last complied ' + fmtDate(c.date_complied) + (c.method ? ': ' + esc(c.method) : '') : ''}</div></a>`;
  app.innerHTML = `<h1>SB / AD review</h1>
  <div class="card"><b>Last review: ${last ? fmtDate(last) : 'never'}</b>
    <p class="small">Only two things are reviewed each inspection: the <b>recurring</b> inspections below, and any document <b>posted since the last review</b>. Everything else was settled before and stays in the record.</p>
    <ol class="small">${COMP_SOURCES.map(([t, u]) => `<li><a href="${u}" target="_blank" rel="noopener">${esc(t)}</a> — look for anything dated after ${last ? fmtDate(last) : 'the last review'}</li>`).join('')}</ol>
    <div class="row noprint"><a class="btn sec" href="#/compliance-edit/new">Add a new document</a><button id="finish">Finish review today</button></div></div>
  <h2>Recurring each inspection (${rec.length})</h2>${rec.map(row).join('')}
  <h2>New or not yet reviewed (${nw.length})</h2>${nw.map(row).join('') || '<p class="muted small">None. Add any new document you find at the sources above.</p>'}
  <div class="noprint" style="margin:12px 0"><a class="btn sec" href="#/compliance${all ? '' : '?all=1'}">${all ? 'Hide' : 'Show'} the full record (${d.items.length})</a></div>
  ${all ? `<h2>Full record</h2><table class="small"><tr><th>Document</th><th>Posted</th><th>Applies</th><th>Status</th><th>Complied</th></tr>${d.items.map(c => `<tr><td><a href="#/compliance-edit/${c.id}">${esc(c.doc_id)}</a><div class="muted">${esc(c.subject || '')}</div></td><td>${fmtDate(c.date_posted)}</td><td>${esc(c.applies || '')}</td><td>${esc(c.status || '')}</td><td>${fmtDate(c.date_complied)}</td></tr>`).join('')}</table>` : ''}`;
  $('#finish').onclick = async () => {
    const left = rec.filter(due).length + nw.length;
    if (left && !confirm(`${left} item(s) still not complied or reviewed. Finish anyway?`)) return;
    await send('POST', 'compliance/review', { date: today() }); route();
  };
}
async function viewComplianceEdit(id) {
  const isNewDoc = id === 'new';
  const c = isNewDoc ? { type: 'SB', source: "Van's" } : (await get('compliance')).items.find(x => String(x.id) === String(id));
  if (!c) { app.innerHTML = '<p>Not found.</p>'; return; }
  const f = (k, l, t = 'text') => `<label>${l}</label><input id="c_${k}" type="${t}" value="${esc(c[k] ?? '')}">`;
  const sel = (k, l, opts) => `<label>${l}</label><select id="c_${k}">${opts.map(o => `<option ${o === (c[k] || '') ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  app.innerHTML = `<h1>${isNewDoc ? 'New document' : esc(c.doc_id)}</h1>
  ${!isNewDoc && c.link ? `<p><a href="${esc(c.link)}" target="_blank" rel="noopener">Open the document ↗</a></p>` : ''}
  ${!isNewDoc && c.summary ? `<div class="card small">${esc(c.summary)}<div class="muted">Applies to: ${esc(c.applies_to || '')}</div></div>` : ''}
  <div class="card">
    ${isNewDoc ? `${sel('type', 'Type', ['SB', 'AD', 'Letter', 'Revision'])}${f('doc_id', 'Document ID')}${f('date_posted', 'Date posted', 'date')}${f('subject', 'Subject')}${f('applies_to', 'Applies to (models / S/Ns)')}${f('link', 'Link')}${sel('source', 'Source', ["Van's", 'Superior', 'MT', 'FAA', 'Other'])}` : ''}
    ${sel('applies', 'Applies to N262MR?', ['', 'Yes', 'No'])}
    ${sel('status', 'Status', COMP_STATUS)}
    <label style="color:var(--ink)"><input type="checkbox" id="c_recurring" style="width:auto" ${c.recurring ? 'checked' : ''}> Recurring (check at every inspection)</label>
    <div class="row"><div style="flex:1">${f('date_complied', 'Date complied', 'date')}</div><div style="flex:1">${f('tach', 'Tach', 'number')}</div></div>
    ${f('method', 'Method of compliance / finding')}${f('performed_by', 'Performed by (name, cert)')}${f('logbook_ref', 'Logbook reference')}
    <label>What to check</label><textarea id="c_what_to_check">${esc(c.what_to_check || '')}</textarea>
    <div class="row" style="margin-top:12px"><button id="save">Save as reviewed</button>${!isNewDoc && c.recurring ? '<button class="sec" id="today">Complied today, no defects</button>' : ''}<a class="btn sec" href="#/compliance">Cancel</a></div>
    ${c.reviewed_at ? `<p class="muted small">Reviewed ${fmtDate(c.reviewed_at)}${c.reviewed_by && c.reviewed_by !== 'import' ? ' by ' + esc(who(c.reviewed_by)) : ' (imported from the 2026 sheet)'}</p>` : ''}</div>`;
  const read = () => { const b = {}; app.querySelectorAll('[id^=c_]').forEach(el => { b[el.id.slice(2)] = el.type === 'checkbox' ? (el.checked ? 1 : 0) : el.value; }); b.reviewed = true; return b; };
  $('#save').onclick = async () => { const b = read(); if (isNewDoc && !b.doc_id) return alert('Enter the document ID.'); await send(isNewDoc ? 'POST' : 'PUT', isNewDoc ? 'compliance' : 'compliance/' + id, b); location.hash = '#/compliance'; };
  if ($('#today')) $('#today').onclick = async () => {
    const st = await get('status').catch(() => null);
    const b = read(); b.date_complied = today(); b.tach = st && st.tach ? Number(st.tach.value) : b.tach; b.status = 'Complied - recurring'; b.performed_by = who(ME.email);
    if (!b.method) b.method = 'Inspected, no defects';
    await send('PUT', 'compliance/' + id, b); location.hash = '#/compliance';
  };
}

// ---------- POH ----------
const POH = { file: '/poh/N262MR_POH_Rev2_DRAFT.pdf', title: "Pilot's Operating Handbook, Revision 2 (draft, Dec 2026)",
  sections: [['Front matter and log of revisions', 1], ['Chapter 1 · General', 8], ['Chapter 2 · Operating limitations (incl. 1 Dec 2026 FAA limitations)', 20], ['Chapter 3 · Emergency procedures', 39], ['Chapter 4 · Normal procedures', 67], ['Chapter 5 · Performance', 82], ['Chapter 7 · Airplane and systems description', 85]] };
function viewPOH() {
  app.innerHTML = `<h1>POH</h1><div class="card"><b>${esc(POH.title)}</b>
    <p class="muted small">As is: the Rev 2 draft, 104 pages. Chapters 6, 8 and 9 are not written yet. Opens in the iPhone/iPad PDF viewer; works offline once opened.</p>
    <div class="row"><a class="btn" href="${pdfLink(POH.file, 'POH Rev 2 (draft)')}">Open the POH</a><a class="btn sec" href="${pdfLink('/poh/N262MR_POH_original_2008.pdf', 'Original POH (Rangan, 2008)')}">Open the original POH</a></div>
    <p class="muted small">Original POH: Rangan's 1 July 2008 handbook, a later scan (23 pages, 2-up, some pages duplicated).</p></div>
    <h2>Aircraft data</h2><div class="card"><b>Data plate</b>
    <table class="small"><tr><td>Model</td><td>RANGAN SRIRANGAM RV7A</td></tr><tr><td>Serial no.</td><td>72759</td></tr><tr><td>Builder</td><td>Rangan Srirangam, Boulder City NV</td></tr><tr><td>Date of manufacture</td><td>2/2008</td></tr><tr><td>Engine</td><td>IO360B1EC3, 185 hp</td></tr><tr><td>Empty / gross (plate)</td><td>1109 / 1800 lb</td></tr></table>
    <p class="muted small">The plate's empty weight is the 2008 figure. The current empty weight (1162 lb, 10/3/2023 weighing) is in the POH. The plate model reads "RV7A"; the registration and POH say RV-7A.</p>
    <a href="/aircraft/IMG_0738.jpg"><img src="/aircraft/IMG_0738.jpg" alt="Data plate" style="width:100%;border-radius:8px"></a></div>
    <div class="card"><b>Touch-up paint sample</b>
    <p class="small">Bottle labelled by hand "Rangan … 50% quick binder". The colour code on the label is hard to read (it may be "3L009" or "SLOO9"). Check the bottle before ordering paint.</p>
    <a href="/aircraft/IMG_0722.jpg"><img src="/aircraft/IMG_0722.jpg" alt="Paint sample bottle" style="width:60%;border-radius:8px"></a></div>
    <h2>Go to a section</h2>${POH.sections.map(([t, p]) => `<a class="card" style="display:block;color:inherit;text-decoration:none" href="${pdfLink(POH.file, t, p)}"><b>${esc(t)}</b><div class="muted small">PDF page ${p}</div></a>`).join('')}`;
}

// ---------- flight checklists ----------
let CHK = null;
const chkKey = 'n262mr-checklist-state';
let EMG = null;
async function viewEmergency(listId) {
  if (!EMG) EMG = await (await fetch('/emergency.json')).json();
  const k = 'n262mr-emergency-state', st = JSON.parse(localStorage.getItem(k) || '{}');
  if (!listId) {
    app.innerHTML = `<h1 style="color:var(--over)">Emergency checklists</h1><p class="muted small">${esc(EMG.source)}. Full procedures: POH Chapter 3.</p>
      <div class="emgrid">${EMG.lists.map(l => `<a class="emcard" href="#/emergency/${l.id}">${esc(l.title)}</a>`).join('')}</div>
      <div class="card"><b>Speeds (KIAS)</b><div class="caution small">From the checklist file, with best glide set to 75 KIAS to match the POH. The POH Rev 2 draft also differs on Vne 200 and Vfe 87 KIAS.</div><table>${EMG.speeds.map(r => `<tr><td><b>${esc(r[0])}</b></td><td>${esc(r[1])}</td></tr>`).join('')}</table></div>
      <div class="row noprint"><a class="btn sec" href="${pdfLink(POH.file, 'POH Chapter 3: Emergency procedures', 39)}">POH Chapter 3</a><button class="sec" id="emReset">Reset all checks</button></div>`;
    $('#emReset').onclick = () => { localStorage.removeItem(k); route(); };
    return;
  }
  const l = EMG.lists.find(x => x.id === listId); if (!l) { app.innerHTML = '<p>Not found.</p>'; return; }
  app.innerHTML = `<div class="spread"><h1 style="color:var(--over)">${esc(l.title)}</h1><button class="sec sm" id="reset">Reset</button></div>
    <div class="card chk emchk">${l.items.map((it, n) => it.sub ? `<div class="chksub">${esc(it.sub)}</div>` : it.note ? `<div class="emnote">${esc(it.note)}</div>`
      : `<label class="chkrow ${st[l.id + ':' + n] ? 'on' : ''}"><input type="checkbox" data-k="${n}" ${st[l.id + ':' + n] ? 'checked' : ''}><span class="ci">${esc(it.item)}</span><span class="dots"></span><span class="ca">${esc(it.action)}</span></label>`).join('')}</div>
    <div class="row noprint" style="margin:12px 0"><a class="btn sec" href="#/emergency">All emergency checklists</a></div>`;
  app.querySelectorAll('[data-k]').forEach(cb => cb.onchange = () => { const s2 = JSON.parse(localStorage.getItem(k) || '{}'), key = l.id + ':' + cb.dataset.k; if (cb.checked) s2[key] = 1; else delete s2[key]; localStorage.setItem(k, JSON.stringify(s2)); cb.closest('label').classList.toggle('on', cb.checked); });
  $('#reset').onclick = () => { const s2 = JSON.parse(localStorage.getItem(k) || '{}'); Object.keys(s2).filter(x => x.startsWith(l.id + ':')).forEach(x => delete s2[x]); localStorage.setItem(k, JSON.stringify(s2)); route(); };
}
async function viewChecklists(listId) {
  if (!CHK) CHK = await (await fetch('/checklists.json')).json();
  const st = JSON.parse(localStorage.getItem(chkKey) || '{}');
  if (!listId) {
    app.innerHTML = `<div class="spread"><h1>Checklists</h1><button class="sec sm" id="resetAll">Reset all</button></div>
      <p class="muted small">${esc(CHK.source)}.</p>
      ${CHK.lists.map(l => { const items = l.items.filter(i => i.item); const n = items.filter((i, k) => st[l.id + ':' + l.items.indexOf(i)]).length;
        return `<a class="card" style="display:block;color:inherit;text-decoration:none" href="#/checklists/${l.id}"><div class="spread"><b>${esc(l.title)}</b><span class="chip ${n === items.length ? 'OK' : n ? 'SOON' : 'NONE'}">${n}/${items.length}</span></div></a>`; }).join('')}
      <div class="row noprint"><a class="btn sec" href="${pdfLink(POH.file, 'POH Chapter 3: Emergency procedures', 39)}">Emergency procedures (POH Ch. 3)</a></div>`;
    $('#resetAll').onclick = () => { localStorage.removeItem(chkKey); route(); };
    return;
  }
  const i = CHK.lists.findIndex(l => l.id === listId), l = CHK.lists[i];
  if (!l) { app.innerHTML = '<p>Not found.</p>'; return; }
  const next = CHK.lists[i + 1];
  app.innerHTML = `<div class="spread"><h1>${esc(l.title)}</h1><button class="sec sm" id="reset">Reset</button></div>
    <div class="card chk">${l.items.map((it, k) => it.sub ? `<div class="chksub">${esc(it.sub)}</div>` : it.note ? `<div class="muted small">${esc(it.note)}</div>`
      : `<label class="chkrow ${st[l.id + ':' + k] ? 'on' : ''}"><input type="checkbox" data-k="${k}" ${st[l.id + ':' + k] ? 'checked' : ''}><span class="ci">${esc(it.item)}</span><span class="dots"></span><span class="ca">${esc(it.action)}</span></label>`).join('')}</div>
    <div class="row noprint" style="margin:12px 0"><a class="btn sec" href="#/checklists">All checklists</a>${next ? `<a class="btn" href="#/checklists/${next.id}">Next: ${esc(next.title)} →</a>` : ''}</div>`;
  app.querySelectorAll('[data-k]').forEach(cb => cb.onchange = () => {
    const s2 = JSON.parse(localStorage.getItem(chkKey) || '{}'); const key = l.id + ':' + cb.dataset.k;
    if (cb.checked) s2[key] = 1; else delete s2[key]; localStorage.setItem(chkKey, JSON.stringify(s2)); cb.closest('label').classList.toggle('on', cb.checked);
  });
  $('#reset').onclick = () => { const s2 = JSON.parse(localStorage.getItem(chkKey) || '{}'); Object.keys(s2).filter(k => k.startsWith(l.id + ':')).forEach(k => delete s2[k]); localStorage.setItem(chkKey, JSON.stringify(s2)); route(); };
}

// ---------- LLC documents ----------
const DOC_CATS = ['LLC formation and agreements', 'Ownership and registration', 'Insurance', 'Airworthiness and FAA', 'Tax and finance', 'Other'];
async function viewLLC() {
  const docs = await get('docs').catch(() => []);
  const by = {}; docs.forEach(d => (by[d.category] = by[d.category] || []).push(d));
  app.innerHTML = `<div class="spread"><h1>N262MR, LLC</h1><a class="btn" href="#/llc-add">Add document</a></div>
    <div class="card small">Owner of N262MR (RV-7A, S/N 72759). Members: Ed Stratford and Joe Dale. Documents here are stored privately in the app's Cloudflare storage, visible only to the two of you.</div>
    ${DOC_CATS.filter(c => by[c]).map(c => `<h2>${esc(c)}</h2>${by[c].map(d => `<div class="card"><div class="spread"><a href="${/\.pdf$/i.test(d.filename || '') || /\.(jpe?g|png|gif|webp)$/i.test(d.filename || '') ? pdfLink('/api/docs/' + d.id, d.title) + (/\.pdf$/i.test(d.filename || '') ? '&kind=pdf' : '') : '/api/docs/' + d.id}"><b>${esc(d.title)}</b></a><span class="muted small">${d.doc_date ? fmtDate(d.doc_date) : ''}</span></div>
      ${d.notes ? `<div class="small">${esc(d.notes)}</div>` : ''}<div class="muted small">${esc(d.filename || '')} · ${Math.round((d.size || 0) / 1024)} KB · added ${fmtDate(d.created_at)} by ${esc(who(d.created_by))} · <a href="#" data-del="${d.id}">delete</a></div></div>`).join('')}`).join('')
      || '<p class="muted">No documents yet. Tap Add document to upload the operating agreement, bill of sale, EIN letter, registration and insurance.</p>'}`;
  app.querySelectorAll('[data-del]').forEach(a => a.onclick = async e => { e.preventDefault(); if (!confirm('Delete this document from the app?')) return; await send('DELETE', 'docs/' + a.dataset.del, {}, { queue: false }); route(); });
}
function viewLLCAdd() {
  app.innerHTML = `<h1>Add LLC document</h1><div class="card">
    <label>File(s)</label><input type="file" id="d_file" multiple>
    <label>Category</label><select id="d_cat">${DOC_CATS.map(c => `<option>${esc(c)}</option>`).join('')}</select>
    <label>Title (blank = file name)</label><input id="d_title">
    <label>Document date</label><input id="d_date" type="date">
    <label>Notes</label><input id="d_notes">
    <div class="row" style="margin-top:12px"><button id="up">Upload</button><a class="btn sec" href="#/llc">Cancel</a></div><div id="d_msg" class="muted small"></div></div>`;
  $('#up').onclick = async () => {
    const files = [...$('#d_file').files]; if (!files.length) return alert('Choose a file.');
    if (!navigator.onLine) return alert('Uploading needs a signal.');
    for (const [n, f] of files.entries()) {
      $('#d_msg').textContent = `Uploading ${n + 1} of ${files.length}: ${f.name}`;
      const title = files.length === 1 && $('#d_title').value.trim() ? $('#d_title').value.trim() : f.name.replace(/\.[a-z0-9]+$/i, '');
      const qs = new URLSearchParams({ title, category: $('#d_cat').value, filename: f.name }); if ($('#d_date').value) qs.set('date', $('#d_date').value); if ($('#d_notes').value) qs.set('notes', $('#d_notes').value);
      const r = await fetch('/api/docs?' + qs, { method: 'POST', headers: { 'content-type': f.type || 'application/octet-stream' }, body: f });
      if (!r.ok) return alert('Upload failed: ' + r.status + ' ' + f.name);
    }
    location.hash = '#/llc';
  };
}

// ---------- EFIS flight logs (GRT "GRT Flight Data Log.csv") ----------
const LIM = { cht: [400, 450], oilT: [245, 250], oilPmin: 25, oilPmax: 95, rpm: 2700 }; // POH Sec 2 engine limits (CHT desired 400 / max 450, oil 250 max, oil press 25 idle / 95 max)
function parseGRT(text) {
  const lines = text.split(/\r?\n/); let H = null; const rows = [];
  for (const ln of lines) {
    if (!ln.trim()) continue;
    const c = ln.split(',');
    if (c[0] === 'Version') { H = {}; c.forEach((h, i) => H[h.trim()] = i); continue; }
    if (!H) continue;
    const g = k => { const i = H[k]; if (i == null) return null; const v = c[i]; return v === '' || v == null ? null : Number(v); };
    const d = c[H['Date']], t = c[H['Time']]; if (!d || !t) continue;
    const ms = Date.parse(d + 'T' + t + 'Z'); if (!isFinite(ms)) continue;
    rows.push({ ms, lat: g('Latitude'), lon: g('Longitude'), gs: g('Ground Speed'), alt: g('Indicated Altitude') ?? g('GPS Altitude'), palt: g('Pressure Altitude'), da: g('Density Altitude'),
      ias: g('Indicated Airspeed'), tas: g('True Airspeed'), vs: g('Vertical Speed'), gz: g('Normal Acceleration'), oat: g('OAT'), rpm: g('RPM1/N1'),
      cht: [g('CHT1'), g('CHT2'), g('CHT3'), g('CHT4')], egt: [g('EGT1'), g('EGT2'), g('EGT3'), g('EGT4')],
      ff: g('Fuel Flow'), fuel: g('Fuel Total'), oilT: g('Oil Temp'), oilP: g('Oil Pressure'), hobbs: g('Hourmeter'), volts: g('EIS Volts') ?? g('Volts1'), map: g('Internal MAP') });
  }
  rows.sort((a, b) => a.ms - b.ms);
  const segs = []; let cur = [];
  for (const r of rows) { if (cur.length && r.ms - cur[cur.length - 1].ms > 5 * 60 * 1000) { segs.push(cur); cur = []; } cur.push(r); }
  if (cur.length) segs.push(cur);
  return segs.filter(s => s.length > 60 && s.some(r => (r.rpm || 0) > 500)).map(summarizeFlight);
}
function summarizeFlight(s) {
  const n = a => a.filter(v => v != null && isFinite(v));
  const mx = a => { a = n(a); return a.length ? Math.max(...a) : null; }, mn = a => { a = n(a); return a.length ? Math.min(...a) : null; };
  const run = s.filter(r => (r.rpm || 0) > 500);
  const air = s.filter(r => (r.ias || 0) > 50 || (r.gs || 0) > 50);
  const secsOver = (f) => { let t = 0; for (let i = 1; i < s.length; i++) if (f(s[i])) t += Math.min(10, (s[i].ms - s[i - 1].ms) / 1000); return Math.round(t); };
  const chtMax = [0, 1, 2, 3].map(i => mx(s.map(r => r.cht[i])));
  const egtMax = [0, 1, 2, 3].map(i => mx(s.map(r => r.egt[i])));
  const f0 = n(s.map(r => r.fuel)), h0 = n(s.map(r => r.hobbs));
  const iso = ms => new Date(ms).toISOString().slice(0, 19) + 'Z';
  const summary = {
    rows: s.length, cht_max: chtMax, egt_max: egtMax, oilT_max: mx(s.map(r => r.oilT)),
    oilP_min_run: mn(run.map(r => r.oilP)), oilP_max: mx(s.map(r => r.oilP)), rpm_max: mx(s.map(r => r.rpm)),
    alt_max: mx(s.map(r => r.alt)), da_max: mx(s.map(r => r.da)), ias_max: mx(s.map(r => r.ias)), tas_max: mx(s.map(r => r.tas)), gs_max: mx(s.map(r => r.gs)),
    g_max: mx(s.map(r => r.gz)), g_min: mn(s.map(r => r.gz)), oat_min: mn(s.map(r => r.oat)), oat_max: mx(s.map(r => r.oat)),
    volts_min_run: mn(run.map(r => r.volts)), volts_max: mx(s.map(r => r.volts)),
    fuel_start: f0[0] ?? null, fuel_end: f0.length ? f0[f0.length - 1] : null, fuel_used: f0.length > 1 ? +(f0[0] - f0[f0.length - 1]).toFixed(1) : null,
    over: { cht_desired_s: secsOver(r => r.cht.some(v => v > LIM.cht[0])), cht_max_s: secsOver(r => r.cht.some(v => v > LIM.cht[1])), oilT_s: secsOver(r => (r.oilT || 0) > LIM.oilT[1]),
      oilP_low_s: secsOver(r => (r.rpm || 0) > 500 && r.oilP != null && r.oilP < LIM.oilPmin), oilP_high_s: secsOver(r => (r.oilP || 0) > LIM.oilPmax), rpm_s: secsOver(r => (r.rpm || 0) > LIM.rpm) },
    first_lat: s.find(r => r.lat)?.lat ?? null, first_lon: s.find(r => r.lon)?.lon ?? null, last_lat: [...s].reverse().find(r => r.lat)?.lat ?? null, last_lon: [...s].reverse().find(r => r.lon)?.lon ?? null
  };
  // downsample to ~10 s for charts and map
  const step = Math.max(1, Math.round(s.length / Math.max(1, (s[s.length - 1].ms - s[0].ms) / 10000)));
  const pick = s.filter((r, i) => i % step === 0 || i === s.length - 1);
  const r1 = v => v == null ? null : Math.round(v * 10) / 10;
  const series = { t: pick.map(r => Math.round((r.ms - s[0].ms) / 1000)), alt: pick.map(r => r.alt), ias: pick.map(r => r1(r.ias)), rpm: pick.map(r => r.rpm),
    cht: [0, 1, 2, 3].map(i => pick.map(r => r.cht[i])), egt: [0, 1, 2, 3].map(i => pick.map(r => r.egt[i])), oilT: pick.map(r => r.oilT), oilP: pick.map(r => r.oilP), ff: pick.map(r => r1(r.ff)), volts: pick.map(r => r1(r.volts)) };
  const track = pick.filter(r => r.lat && r.lon).map(r => [+r.lat.toFixed(5), +r.lon.toFixed(5), r.alt]);
  return { start_utc: iso(s[0].ms), end_utc: iso(s[s.length - 1].ms), date: localDate(s[0].ms), duration_min: Math.round((s[s.length - 1].ms - s[0].ms) / 600) / 100,
    air_min: air.length ? Math.round((air[air.length - 1].ms - air[0].ms) / 600) / 100 : 0, hobbs_start: h0[0] ?? null, hobbs_end: h0.length ? h0[h0.length - 1] : null, summary, series, track };
}
// Only the most recent 2 flight hours of detailed flight data stay on the device; older flights load from Cloudflare when opened.
const KEEP_FLIGHT_MIN = 120;
async function keepRecentFlights(list, warm) {
  const keep = new Set(); let t = 0;
  for (const f of [...list].sort((a, b) => b.start_utc < a.start_utc ? -1 : 1)) { if (t >= KEEP_FLIGHT_MIN) break; keep.add(String(f.id)); t += f.duration_min || 0; }
  for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i); const m = k && k.match(/^n262mr-cache:flights\/(\d+)$/); if (m && !keep.has(m[1])) localStorage.removeItem(k); }
  if (warm) for (const id of keep) if (!localStorage.getItem(cacheKey('flights/' + id))) await get('flights/' + id).catch(() => { });
  return keep;
}
async function sha256hex(buf) { const h = await crypto.subtle.digest('SHA-256', buf); return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join(''); }
async function backupRaw(file) {
  const buf = await file.arrayBuffer(), sha = await sha256hex(buf);
  const queue = async () => { await fileStore('readwrite', st => st.put({ sha, name: file.name, buf, at: Date.now() })); await countFiles(); return 'queued'; };
  if (!navigator.onLine) return queue();
  try {
    const r = await apiFetch('/api/flightfiles?' + new URLSearchParams({ name: file.name, sha }), { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: buf }, 120000);
    if (!r.ok) throw new Error(r.status + ' ' + await r.text());
    return (await r.json()).existed ? 'existed' : 'saved';
  } catch (e) { if (e instanceof NetError) return queue(); throw e; }
}
function localDate(ms) { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
const fmtTime = iso => iso ? new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
const hm = min => min == null ? '—' : `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')}`;
function overText(o) {
  if (!o) return '';
  const p = [];
  if (o.cht_max_s) p.push(`CHT over 450°F ${o.cht_max_s}s`); else if (o.cht_desired_s) p.push(`CHT over 400°F ${o.cht_desired_s}s`);
  if (o.oilT_s) p.push(`oil temp over 250°F ${o.oilT_s}s`); if (o.oilP_low_s) p.push(`oil pressure under 25 psi ${o.oilP_low_s}s`);
  if (o.oilP_high_s) p.push(`oil pressure over 95 psi ${o.oilP_high_s}s`); if (o.rpm_s) p.push(`RPM over 2700 ${o.rpm_s}s`);
  return p.join(' · ');
}
async function viewFlights() {
  const list = await get('flights').catch(() => []);
  const keep = await keepRecentFlights(list, false);
  const fl = list.map(f => ({ ...f, s: typeof f.summary === 'string' ? JSON.parse(f.summary || '{}') : (f.summary || {}) }));
  const trend = [...fl].reverse().slice(-30);
  app.innerHTML = `<div class="spread"><h1>Flights (EFIS log)</h1><div class="row"><a class="btn sec" href="#/trends">Engine trends</a><a class="btn" href="#/flights-import">Import flight log</a></div></div>
    <p class="muted small">From the GRT Horizon's "GRT Flight Data Log.csv" on its USB stick. The most recent 2 flight hours are kept on this device for offline use; every flight and every original log file is stored in Cloudflare. <a href="#/flightfiles">Original log files</a>. Limits flagged from the POH: CHT 400°F desired / 450°F max, oil 250°F max, oil pressure 25–95 psi, 2700 RPM.</p>
    ${trend.length > 1 ? `<div class="card"><b>Engine trend, last ${trend.length} flights</b>${lineChart({ x: trend.map((f, i) => i), lines: [
      { name: 'Hottest CHT', v: trend.map(f => Math.max(...(f.s.cht_max || []).filter(v => v != null))), color: '#c0392b' },
      { name: 'Max oil temp', v: trend.map(f => f.s.oilT_max), color: '#e09f1f' }], refs: [[400, 'CHT 400'], [250, 'oil 250']], xlab: trend.map(f => fmtDate(f.date)), unit: '°F' })}</div>` : ''}
    ${fl.map(f => { const o = overText(f.s.over); return `<a class="card" style="display:block;color:inherit;text-decoration:none" href="#/flight/${f.id}">
      <div class="spread"><b>${fmtDate(f.date)} · ${fmtTime(f.start_utc)}</b><span class="muted small">${hm(f.air_min)} airborne · ${hm(f.duration_min)} engine${keep.has(String(f.id)) ? ' · 📱 on device' : ''}</span></div>
      <div class="small">Hobbs ${f.hobbs_start ?? '—'} → ${f.hobbs_end ?? '—'} · CHT max ${Math.max(...(f.s.cht_max || [0]).filter(v => v != null))}°F · oil ${f.s.oilT_max ?? '—'}°F · ${f.s.fuel_used != null ? f.s.fuel_used + ' gal used' : ''} · ${f.s.alt_max ?? '—'} ft max</div>
      ${o ? `<div class="small" style="color:var(--over);font-weight:700">⚠️ ${esc(o)}</div>` : ''}</a>`; }).join('') || '<p class="muted">No flights yet. Tap Import flight log.</p>'}`;
}
function viewFlightsImport() {
  app.innerHTML = `<h1>Import flight log</h1><div class="card">
    <ol class="small"><li>Pull the USB stick from the EFIS and plug it into the iPad or iPhone.</li><li>Tap Choose file and pick <b>GRT Flight Data Log.csv</b> on the stick.</li><li>The file keeps every flight since it was last cleared. Flights already in the app are skipped.</li><li>The original file is also backed up to Cloudflare storage at full resolution. GRT demo recordings (DEMO-*.LOG) are backed up too, but not read.</li></ol>
    <input type="file" id="f_csv" accept=".csv,.log,.LOG,text/csv,text/comma-separated-values,application/octet-stream">
    <p id="f_msg" class="small"></p><div id="f_prev"></div></div>
    <div class="card"><b>Connection test</b><p class="muted small">Checks your sign-in and how fast this device can upload to Cloudflare (sends 500 KB).</p><button class="sec" id="f_ping">Test connection</button><p id="f_pingmsg" class="small"></p></div>`;
  $('#f_ping').onclick = async () => {
    const o = $('#f_pingmsg'); o.textContent = 'Testing…';
    try {
      let t = performance.now(); let r = await apiFetch('/api/ping', {}, 20000); if (!r.ok) throw new Error(r.status + ' ' + await r.text());
      const who = (await r.json()).email, rt = Math.round(performance.now() - t);
      const body = new Uint8Array(500 * 1024); crypto.getRandomValues(body.subarray(0, 65536));
      t = performance.now(); r = await apiFetch('/api/ping', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body }, 120000); if (!r.ok) throw new Error(r.status + ' ' + await r.text());
      const sec = (performance.now() - t) / 1000, got = (await r.json()).bytes;
      o.innerHTML = `✅ Signed in as ${esc(who)}. Round trip ${rt} ms. Upload ${got} bytes in ${sec.toFixed(1)} s, about <b>${(got * 8 / sec / 1e6).toFixed(2)} Mbit/s</b>; a 933 KB log would take about ${Math.round(933e3 / (got / sec))} s.`;
    } catch (e) { o.textContent = (SIGNIN_NEEDED ? '⚠️ Your Cloudflare sign-in has expired. Tap "Sign in again" at the top. ' : '⚠️ ') + e.message; }
  };
  $('#f_csv').onchange = async () => {
    const file = $('#f_csv').files[0]; if (!file) return;
    $('#f_msg').textContent = 'Reading…';
    // Back up the original file in the background so a slow upload never holds up the import.
    let bk; try { const buf = await file.arrayBuffer(), sha = await sha256hex(buf); await fileStore('readwrite', st => st.put({ sha, name: file.name, buf, at: Date.now() })); await countFiles(); flush(); bk = 'background'; } catch (e) { bk = 'failed: ' + e.message; }
    const bkText = bk === 'background' ? '⏳ The original file is uploading to Cloudflare in the background; the badge at the top shows it until it is done.' : bk === 'saved' ? '✅ Original file backed up to Cloudflare.' : bk === 'existed' ? '✅ This exact file is already backed up.' : bk === 'queued' ? (SIGNIN_NEEDED ? '⚠️ Your sign-in has expired, so the original file is kept on this device and uploads after you sign in again (tap "Sign in again" at the top).' : '⏳ No usable signal: the original file is kept on this device and uploads by itself when the signal is back.') : '⚠️ Backup ' + bk;
    if (/\.log$/i.test(file.name)) { $('#f_msg').textContent = bkText + ' (Demo recordings are stored but not read.)'; return; }
    $('#f_msg').textContent = 'Reading…';
    let flights; try { flights = parseGRT(await file.text()); } catch (e) { $('#f_msg').textContent = 'Could not read this file: ' + e.message; return; }
    if (!flights.length) { $('#f_msg').textContent = bkText + ' No flights with the engine running were found in this file.'; return; }
    const have = new Set((await get('flights').catch(() => [])).map(f => f.start_utc));
    const fresh = flights.filter(f => !have.has(f.start_utc));
    $('#f_msg').innerHTML = `${bkText}<br>Found ${flights.length} flight${flights.length > 1 ? 's' : ''}; <b>${fresh.length} new</b>.`;
    $('#f_prev').innerHTML = fresh.map(f => `<div class="small">• ${fmtDate(f.date)} ${fmtTime(f.start_utc)}: ${hm(f.air_min)} airborne, Hobbs ${f.hobbs_start} → ${f.hobbs_end}</div>`).join('') +
      (fresh.length ? `<div class="row" style="margin-top:10px"><button id="f_go">Save ${fresh.length} flight${fresh.length > 1 ? 's' : ''}</button></div>` : '');
    if (!fresh.length) return;
    $('#f_go').onclick = async () => {
      $('#f_go').disabled = true; $('#f_go').textContent = 'Saving…';
      let added = 0, queued = 0;
      try { for (const f of fresh) { const r = await send('POST', 'flights', { flights: [f] }); if (r.queued) queued++; else added += r.added || 0; } }
      catch (e) { $('#f_go').disabled = false; $('#f_go').textContent = 'Try again'; $('#f_msg').insertAdjacentHTML('beforeend', `<br>⚠️ Saving failed: ${esc(e.message)}`); return; }
      if (queued) { $('#f_prev').innerHTML = `<p><b>⏳ ${queued} flight${queued === 1 ? '' : 's'} kept on this device.</b> ${SIGNIN_NEEDED ? 'Your sign-in has expired: tap "Sign in again" at the top, and they upload.' : 'They upload by themselves when the signal is back (the badge at the top shows how many are waiting).'}</p><a class="btn" href="#/flights">OK</a>`; return; }
      const lastH = Math.max(...flights.map(f => f.hobbs_end || 0));
      const st = await get('status').catch(() => null), tach = st && st.tach ? Number(st.tach.value) : null;
      $('#f_prev').innerHTML = `<p><b>Saved ${added} flight${added === 1 ? '' : 's'}.</b></p>` + (lastH && (tach == null || lastH > tach) ?
        `<div class="card">The EFIS hour meter now reads <b>${lastH}</b>; the app's tach is ${tach ?? 'not set'}.<div class="row" style="margin-top:8px"><button id="f_tach" class="tachbtn">Set tach to ${lastH}</button><a class="btn sec" href="#/flights">Not now</a></div></div>` :
        `<a class="btn" href="#/flights">See flights</a>`);
      if ($('#f_tach')) $('#f_tach').onclick = async () => { await send('PUT', 'tach', { value: lastH }); location.hash = '#/flights'; };
    };
  };
}
function lineChart({ x, lines, refs = [], xlab = null, unit = '', h = 170, xfmt = null }) {
  const W = 340, H = h, L = 36, R = 6, T = 8, B = 22;
  const vals = lines.flatMap(l => l.v).concat(refs.map(r => r[0])).filter(v => v != null && isFinite(v));
  if (!vals.length || !x.length) return '<p class="muted small">No data.</p>';
  let lo = Math.min(...vals), hi = Math.max(...vals); if (hi === lo) hi = lo + 1; const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
  const x0 = x[0], x1 = x[x.length - 1] === x0 ? x0 + 1 : x[x.length - 1];
  const X = v => L + (v - x0) / (x1 - x0) * (W - L - R), Y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const path = v => { let d = '', pen = false; v.forEach((y, i) => { if (y == null || !isFinite(y)) { pen = false; return; } d += (pen ? 'L' : 'M') + X(x[i]).toFixed(1) + ' ' + Y(y).toFixed(1); pen = true; }); return d; };
  const ticks = [lo + pad, (lo + hi) / 2, hi - pad].map(v => Math.round(v));
  const xt = [0, Math.floor((x.length - 1) / 2), x.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img">
    ${ticks.map(t => `<line x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}" stroke="#eee"/><text x="${L - 4}" y="${Y(t) + 4}" text-anchor="end" font-size="10" fill="#777">${t}</text>`).join('')}
    ${refs.map(([v, n]) => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="#c0392b" stroke-dasharray="4 3" stroke-width="1"/><text x="${W - R}" y="${Y(v) - 3}" text-anchor="end" font-size="9" fill="#c0392b">${esc(n)}</text>`).join('')}
    ${lines.map(l => `<path d="${path(l.v)}" fill="none" stroke="${l.color}" stroke-width="1.6"/>`).join('')}
    ${xt.map(i => `<text x="${X(x[i])}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : i === x.length - 1 ? 'end' : 'middle'}" font-size="10" fill="#777">${esc(xlab ? xlab[i] : xfmt ? xfmt(x[i]) : x[i])}</text>`).join('')}
  </svg><div class="legend small">${lines.map(l => `<span><i style="background:${l.color}"></i>${esc(l.name)}</span>`).join('')}${unit ? `<span class="muted">${esc(unit)}</span>` : ''}</div>`;
}
function trackMap(track) {
  if (!track || track.length < 2) return '<p class="muted small">No GPS track.</p>';
  const W = 340, H = 260, P = 10;
  const lat = track.map(p => p[0]), lon = track.map(p => p[1]);
  const la0 = Math.min(...lat), la1 = Math.max(...lat), lo0 = Math.min(...lon), lo1 = Math.max(...lon);
  const k = Math.cos((la0 + la1) / 2 * Math.PI / 180);
  const sx = (lo1 - lo0) * k || 1e-4, sy = (la1 - la0) || 1e-4, sc = Math.min((W - 2 * P) / sx, (H - 2 * P) / sy);
  const X = v => P + ((v - lo0) * k) * sc + ((W - 2 * P) - sx * sc) / 2, Y = v => H - P - (v - la0) * sc - ((H - 2 * P) - sy * sc) / 2;
  const nm = Math.max(sx, sy) * 60;
  const d = track.map((p, i) => (i ? 'L' : 'M') + X(p[1]).toFixed(1) + ' ' + Y(p[0]).toFixed(1)).join('');
  const a = track[0], z = track[track.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" style="background:#eef3f8;border-radius:8px"><path d="${d}" fill="none" stroke="#1d3557" stroke-width="2"/>
    <circle cx="${X(a[1])}" cy="${Y(a[0])}" r="5" fill="#2a9d5c"/><circle cx="${X(z[1])}" cy="${Y(z[0])}" r="5" fill="#c0392b"/>
    <text x="${W - 6}" y="${H - 6}" text-anchor="end" font-size="10" fill="#555">north up · about ${nm.toFixed(0)} NM across</text></svg>
    <div class="legend small"><span><i style="background:#2a9d5c"></i>start</span><span><i style="background:#c0392b"></i>end</span></div>`;
}
const LV = { alert: ['⛔', 'var(--over)', 'Alert'], watch: ['⚠️', 'var(--soon)', 'Watch'], info: ['ℹ️', '#6b7a90', 'Note'] };
async function viewTrends() {
  const d = await get('trends');
  const M = d.metrics || [], x = M.map((m, i) => i), xl = M.map(m => fmtDate(m.date)), C = ['#1d3557', '#2a9d5c', '#e09f1f', '#c0392b'];
  app.innerHTML = `<h1>Engine trends</h1>
    <p class="muted small">Worked out on the server from all ${d.flights} stored flight${d.flights === 1 ? '' : 's'}, comparing the latest flight with the ones before it. Checked ${new Date(d.computed_at).toLocaleString()}. This is a prompt to look, not a diagnosis.</p>
    ${(d.findings || []).map(f => `<div class="card" style="border-left:5px solid ${LV[f.level][1]}"><b>${LV[f.level][0]} ${esc(f.title)}</b><div class="small">${esc(f.detail)}</div>
      ${f.flight_id ? `<div class="small"><a href="#/flight/${f.flight_id}">Flight ${fmtDate(f.date)}</a></div>` : ''}</div>`).join('') || '<div class="card">✅ No problems found.</div>'}
    ${M.length ? `<h2>Per flight, in cruise</h2>
    <div class="card"><b>Oil</b>${lineChart({ x, xlab: xl, lines: [{ name: 'Oil pressure psi', v: M.map(m => m.cruise_oilP), color: C[0] }, { name: 'Idle oil pressure psi', v: M.map(m => m.idle_oilP), color: C[1] }, { name: 'Oil temp °F', v: M.map(m => m.cruise_oilT), color: C[2] }] })}</div>
    <div class="card"><b>CHT by cylinder</b>${lineChart({ x, xlab: xl, lines: [0, 1, 2, 3].map(c => ({ name: 'CHT' + (c + 1), v: M.map(m => m.cruise_cht[c]), color: C[c] })), unit: '°F' })}</div>
    <div class="card"><b>EGT by cylinder</b>${lineChart({ x, xlab: xl, lines: [0, 1, 2, 3].map(c => ({ name: 'EGT' + (c + 1), v: M.map(m => m.cruise_egt[c]), color: C[c] })), unit: '°F' })}</div>
    <div class="card"><b>Spread between cylinders</b>${lineChart({ x, xlab: xl, lines: [{ name: 'CHT spread', v: M.map(m => m.cht_spread), color: C[3] }, { name: 'EGT spread', v: M.map(m => m.egt_spread), color: C[0] }], unit: '°F' })}</div>
    <div class="card"><b>Bus voltage and fuel flow</b>${lineChart({ x, xlab: xl, lines: [{ name: 'Volts', v: M.map(m => m.cruise_volts), color: C[0] }, { name: 'Fuel flow gph', v: M.map(m => m.cruise_ff), color: C[2] }] })}</div>
    <div class="card small"><table><tr><th>Flight</th><th>Cruise</th><th>RPM</th><th>CHT 1–4</th><th>Oil °F / psi</th></tr>${[...M].reverse().map(m => `<tr><td><a href="#/flight/${m.id}">${fmtDate(m.date)}</a></td><td>${m.cruise_min} min</td><td>${m.cruise_rpm ?? '—'}</td><td>${m.cruise_cht.map(v => v == null ? '—' : Math.round(v)).join(' / ')}</td><td>${m.cruise_oilT ?? '—'} / ${m.cruise_oilP ?? '—'}</td></tr>`).join('')}</table></div>` : ''}`;
}
async function viewFlightFiles() {
  const l = await get('flightfiles').catch(() => []);
  app.innerHTML = `<h1>Original log files</h1><p class="muted small">Full-resolution EFIS files as imported, kept in the app's private Cloudflare storage for analysis. Not kept on this device.</p>
    ${l.sort((a, b) => a.uploaded < b.uploaded ? 1 : -1).map(o => `<div class="card"><div class="spread"><a href="/api/flightfiles/${encodeURIComponent(o.key.replace(/^flightlogs\//, ''))}"><b>${esc(o.name || o.key)}</b></a><span class="muted small">${(o.size / 1e6).toFixed(1)} MB</span></div><div class="muted small">uploaded ${fmtDate(o.uploaded)}${o.by ? ' by ' + esc(who(o.by)) : ''}</div></div>`).join('') || '<p class="muted">None yet.</p>'}`;
}
async function viewFlight(id) {
  const f = await get('flights/' + id);
  const s = JSON.parse(f.summary || '{}'), se = JSON.parse(f.series || '{}'), tr = JSON.parse(f.track || '[]');
  const o = overText(s.over), mins = t => `${Math.floor(t / 60)}m`;
  const C = ['#1d3557', '#2a9d5c', '#e09f1f', '#c0392b'];
  const row = (k, v) => `<tr><td class="muted">${k}</td><td>${v}</td></tr>`;
  app.innerHTML = `<h1>Flight ${fmtDate(f.date)} · ${fmtTime(f.start_utc)}</h1>
    ${o ? `<div class="caution"><b>Limit exceeded:</b> ${esc(o)}</div>` : ''}
    <div class="card"><table>
      ${row('Times', `${fmtTime(f.start_utc)} – ${fmtTime(f.end_utc)} · ${hm(f.air_min)} airborne · ${hm(f.duration_min)} engine running`)}
      ${row('EFIS hour meter', `${f.hobbs_start ?? '—'} → ${f.hobbs_end ?? '—'}${f.hobbs_end != null && f.hobbs_start != null ? ` (${(f.hobbs_end - f.hobbs_start).toFixed(1)} hr)` : ''}`)}
      ${row('CHT max (1–4)', (s.cht_max || []).map(v => v ?? '—').join(' / ') + ' °F')}
      ${row('EGT max (1–4)', (s.egt_max || []).map(v => v ?? '—').join(' / ') + ' °F')}
      ${row('Oil', `temp max ${s.oilT_max ?? '—'}°F · pressure ${s.oilP_min_run ?? '—'}–${s.oilP_max ?? '—'} psi (engine running)`)}
      ${row('RPM max', s.rpm_max ?? '—')}
      ${row('Fuel', s.fuel_used != null ? `${s.fuel_used} gal used (${s.fuel_start} → ${s.fuel_end})` : '—')}
      ${row('Altitude', `${s.alt_max ?? '—'} ft max · density altitude ${s.da_max ?? '—'} ft max`)}
      ${row('Speed', `IAS ${s.ias_max ?? '—'} · TAS ${s.tas_max ?? '—'} · GS ${s.gs_max ?? '—'} kt max`)}
      ${row('G', `${s.g_min ?? '—'} to ${s.g_max ?? '—'}`)}
      ${row('Volts', `${s.volts_min_run ?? '—'}–${s.volts_max ?? '—'}`)}
      ${row('OAT', `${s.oat_min ?? '—'} to ${s.oat_max ?? '—'} °F`)}
    </table></div>
    <div class="card"><b>Track</b>${trackMap(tr)}</div>
    <div class="card"><b>Altitude and airspeed</b>${lineChart({ x: se.t || [], lines: [{ name: 'Altitude ÷ 100 (ft)', v: (se.alt || []).map(v => v == null ? null : v / 100), color: C[0] }, { name: 'IAS (kt)', v: se.ias || [], color: C[1] }], xfmt: mins })}</div>
    <div class="card"><b>CHT</b>${lineChart({ x: se.t || [], lines: (se.cht || []).map((v, i) => ({ name: 'CHT' + (i + 1), v, color: C[i] })), refs: [[400, '400 desired'], [450, '450 max']], unit: '°F', xfmt: mins })}</div>
    <div class="card"><b>EGT</b>${lineChart({ x: se.t || [], lines: (se.egt || []).map((v, i) => ({ name: 'EGT' + (i + 1), v, color: C[i] })), unit: '°F', xfmt: mins })}</div>
    <div class="card"><b>Oil</b>${lineChart({ x: se.t || [], lines: [{ name: 'Oil temp °F', v: se.oilT || [], color: C[2] }, { name: 'Oil pressure psi', v: se.oilP || [], color: C[0] }], refs: [[250, 'oil 250°F']], xfmt: mins })}</div>
    <div class="card"><b>RPM and fuel flow</b>${lineChart({ x: se.t || [], lines: [{ name: 'RPM ÷ 100', v: (se.rpm || []).map(v => v == null ? null : v / 100), color: C[0] }, { name: 'Fuel flow gph', v: se.ff || [], color: C[2] }], xfmt: mins })}</div>
    <div class="card"><label>Notes</label><textarea id="fn">${esc(f.notes || '')}</textarea><div class="row" style="margin-top:8px"><button id="fsave">Save notes</button><button class="sec" id="fdel">Delete flight</button></div></div>`;
  { const c = localStorage.getItem(cacheKey('flights')); if (c) keepRecentFlights(JSON.parse(c), false); }
  $('#fsave').onclick = async () => { await send('PUT', 'flights/' + id, { notes: $('#fn').value }); route(); };
  $('#fdel').onclick = async () => { if (!confirm('Delete this flight from the app?')) return; await send('DELETE', 'flights/' + id, {}, { queue: false }); location.hash = '#/flights'; };
}

// ---------- big number pad for tach entry ----------
function numPad(title, current) {
  return new Promise(done => {
    const cur = current != null && current !== '' ? Number(current) : null;
    let v = '';
    const w = document.createElement('div'); w.className = 'numpad-wrap';
    w.innerHTML = `<div class="numpad"><div class="np-title">${esc(title)}</div>
      <div class="np-disp" id="npd"></div><div class="np-hint muted small" id="nph">${cur != null ? 'Now ' + cur : ''}</div>
      <div class="np-keys">${['1','2','3','4','5','6','7','8','9','.','0','⌫'].map(k => `<button type="button" data-k="${k}">${k}</button>`).join('')}</div>
      <div class="np-act"><button type="button" class="sec" data-a="cancel">Cancel</button><button type="button" data-a="ok">Save</button></div></div>`;
    document.body.appendChild(w);
    const show = () => { w.querySelector('#npd').textContent = v || '0'; };
    const end = r => { w.remove(); done(r); };
    w.querySelectorAll('[data-k]').forEach(b => b.onclick = () => {
      const k = b.dataset.k;
      if (k === '⌫') v = v.slice(0, -1);
      else if (k === '.') { if (!v.includes('.')) v = (v || '0') + '.'; }
      else if (v.replace('.', '').length < 7 && !(v.includes('.') && v.split('.')[1].length >= 2)) v = v === '0' ? k : v + k;
      show();
    });
    w.querySelector('[data-a=cancel]').onclick = () => end(null);
    w.querySelector('[data-a=ok]').onclick = () => {
      if (!v) return end(null);
      const n = Number(v);
      if (cur != null && n < cur && !confirm(`${n} is lower than the current tach (${cur}). Save anyway?`)) return;
      if (cur != null && n > cur + 50 && !confirm(`${n} is more than 50 hours above the current tach (${cur}). Save anyway?`)) return;
      end(n);
    };
    show();
  });
}
document.addEventListener('click', async e => {
  const f = e.target.closest && e.target.closest('input.tachfield'); if (!f) return;
  const v = await numPad('Tach at completion', f.value || null); if (v != null) f.value = v;
});

// ---------- in-app document viewer (PDFs stay inside the app, with a Back button) ----------
function pdfLink(src, title, page) { const q = new URLSearchParams({ src, t: title || '' }); if (page) q.set('page', page); return '#/view?' + q; }
let PDFJS = null;
async function viewDoc(q) {
  const src = q.get('src') || '', title = q.get('t') || 'Document', page = +(q.get('page') || 1);
  const isPdf = /\.pdf($|[?#])/i.test(src) || q.get('kind') === 'pdf';
  app.innerHTML = `<div class="spread"><h1 style="font-size:18px">${esc(title)}</h1><span class="muted small" id="pg"></span></div>
    <div id="pdfpages" class="pdfpages"><p class="muted">Opening…</p></div>
    <p class="small noprint"><a href="${esc(src)}" target="_blank" rel="noopener">Open in the system viewer ↗</a></p>`;
  if (!isPdf) { $('#pdfpages').innerHTML = `<img src="${esc(src)}" alt="" style="width:100%;background:#fff">`; return; }
  try {
    if (!PDFJS) { PDFJS = await import('/vendor/pdfjs/pdf.min.mjs'); PDFJS.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs'; }
    const doc = await PDFJS.getDocument({ url: src, isEvalSupported: false }).promise;
    if (!location.hash.startsWith('#/view')) return;
    const box = $('#pdfpages'); box.innerHTML = '';
    const first = await doc.getPage(1), vp1 = first.getViewport({ scale: 1 });
    const holders = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const d = document.createElement('div'); d.className = 'pdfpage'; d.dataset.n = i; d.style.aspectRatio = `${vp1.width} / ${vp1.height}`;
      d.innerHTML = `<span class="pn">${i}</span>`; box.appendChild(d); holders.push(d);
    }
    const draw = async d => {
      if (d.dataset.done) return; d.dataset.done = 1;
      const pg = await doc.getPage(+d.dataset.n), w = d.clientWidth || box.clientWidth, base = pg.getViewport({ scale: 1 });
      const scale = (w / base.width) * Math.min(devicePixelRatio || 1, 2), vp = pg.getViewport({ scale });
      const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; d.style.aspectRatio = `${base.width} / ${base.height}`;
      await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise; d.prepend(c);
    };
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) draw(e.target); }), { rootMargin: '600px 0px' });
    const mark = () => { const el = $('#pg'); if (!el) return removeEventListener('scroll', mark); const y = innerHeight / 3; const h = holders.find(d => d.getBoundingClientRect().bottom > y) || holders[0]; el.textContent = `page ${h.dataset.n} of ${doc.numPages}`; };
    addEventListener('scroll', mark, { passive: true }); setTimeout(mark, 300);
    holders.forEach(h => io.observe(h));
    const target = holders[Math.min(Math.max(page, 1), doc.numPages) - 1];
    if (page > 1) setTimeout(() => target.scrollIntoView(), 50);
  } catch (e) {
    $('#pdfpages').innerHTML = `<div class="card">Couldn't open this document here (${esc(e.message)}). ${navigator.onLine ? '' : 'You are offline; it may not be saved on this device yet. '}Use the link below.</div>`;
  }
}

// ---------- navigation: Back button in the header ----------
const TOP = ['', 'squawks', 'guides', 'jobs', 'logbook', 'flights', 'checklists', 'poh', 'llc'];
const PARENT = { squawk: '#/squawks', due: '#/', guide: '#/guides', job: '#/jobs', close: '#/jobs', report: '#/jobs', compliance: '#/logbook', 'compliance-edit': '#/compliance', 'logbook-new': '#/logbook', 'logbook-edit': '#/logbook', 'llc-add': '#/llc', view: '#/', 'flights-import': '#/flights', flight: '#/flights', flightfiles: '#/flights', trends: '#/flights', emergency: '#/' };
let NAV_DEPTH = 0;
function setBack(p, q) {
  const b = $('#back'); if (!b) return;
  const top = !p.length || (TOP.includes(p[0]) && !p[1] && !(p[0] === 'logbook' && q.toString()));
  b.hidden = top;
}
function goBack() {
  const p = (location.hash.slice(1).split('?')[0]).split('/').filter(Boolean);
  if (p[0] === 'view' && NAV_DEPTH > 0) { BACKING = true; history.back(); return; }
  if (p[0] === 'emergency' && p[1]) { location.hash = '#/emergency'; return; }
  location.hash = (p[0] === 'checklists' && p[1]) ? '#/checklists' : (p[0] === 'squawks' ? '#/squawks' : (PARENT[p[0]] || '#/'));
}

// ---------- router ----------
async function route() {
  const h = location.hash.slice(1) || '/';
  const [path, qs] = h.split('?'); const q = new URLSearchParams(qs || '');
  const p = path.split('/').filter(Boolean);
  setBack(p, q);
  { const eb = $('#emgbar'); if (eb) eb.classList.toggle('here', p[0] === 'emergency'); }
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#/' + (p[0] || '') || (p[0] === 'job' && a.getAttribute('href') === '#/jobs') || (p[0] === 'guide' && a.getAttribute('href') === '#/guides') || (p[0] && p[0].startsWith('logbook') && a.getAttribute('href') === '#/logbook') || (p[0] && (p[0].startsWith('flight') || p[0] === 'trends') && a.getAttribute('href') === '#/flights') || ((p[0] || '').startsWith('compliance') && a.getAttribute('href') === '#/logbook') || (p[0] === 'llc-add' && a.getAttribute('href') === '#/llc')));
  try {
    if (!p.length) await viewStatus();
    else if (p[0] === 'squawks' && p[1] === 'new') viewSquawkNew(q.get('job'));
    else if (p[0] === 'squawks') await viewSquawks();
    else if (p[0] === 'squawk') await viewSquawk(p[1]);
    else if (p[0] === 'due') await viewDueEdit(p[1]);
    else if (p[0] === 'guides') await viewGuides();
    else if (p[0] === 'guide') await viewGuide(p[1]);
    else if (p[0] === 'job') await viewJob(p[1]);
    else if (p[0] === 'close') await viewClose(p[1]);
    else if (p[0] === 'report') await viewReport(p[1]);
    else if (p[0] === 'jobs') await viewJobs();
    else if (p[0] === 'logbook') await viewLogbook();
    else if (p[0] === 'compliance') await viewCompliance();
    else if (p[0] === 'poh') viewPOH();
    else if (p[0] === 'view') await viewDoc(q);
    else if (p[0] === 'flights') await viewFlights();
    else if (p[0] === 'flights-import') viewFlightsImport();
    else if (p[0] === 'flight') await viewFlight(p[1]);
    else if (p[0] === 'flightfiles') await viewFlightFiles();
    else if (p[0] === 'trends') await viewTrends();
    else if (p[0] === 'emergency') await viewEmergency(p[1]);
    else if (p[0] === 'checklists') await viewChecklists(p[1]);
    else if (p[0] === 'llc') await viewLLC();
    else if (p[0] === 'llc-add') viewLLCAdd();
    else if (p[0] === 'compliance-edit') await viewComplianceEdit(p[1]);
    else if (p[0] === 'logbook-new') await viewLogEdit(null);
    else if (p[0] === 'logbook-edit') await viewLogEdit(p[1]);
    else app.innerHTML = '<p>Not found.</p>';
  } catch (e) {
    app.innerHTML = `<div class="card"><b>Couldn't load.</b><p class="muted">${esc(e.message)}</p><p class="muted small">If you were signed out, reload to sign in again.</p></div>`;
  }
  scrollTo(0, 0);
}
let BACKING = false;
addEventListener('hashchange', () => { $('#lightbox').hidden = true; if (BACKING) { NAV_DEPTH = Math.max(0, NAV_DEPTH - 1); BACKING = false; } else NAV_DEPTH++; route(); });
addEventListener('popstate', () => { });
(() => { // splash: photo of 2MR for ~1.5 s on open; tap to skip
  const sp = $('#splash'); if (!sp) return;
  const hide = () => { sp.classList.add('gone'); setTimeout(() => sp.remove(), 700); };
  sp.onclick = hide; setTimeout(hide, 1600);
})();
$('#back') && ($('#back').onclick = goBack);
(async () => {
  netBadge();
  try { ME = await get('me'); } catch { }
  await flush();
  route();
  if ('serviceWorker' in navigator) {
    const hadSW = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(reg => {
      const check = () => reg.update().catch(() => { });
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
      setInterval(check, 30 * 60 * 1000);
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => { // a new version was installed
      if (!hadSW) return;
      const p = location.hash.slice(1).split('?')[0].split('/').filter(Boolean);
      const safe = !p.length || (TOP.includes(p[0]) && !p[1]) || p[0] === 'view';
      if (safe && !document.querySelector('.numpad-wrap')) return location.reload();
      if (document.getElementById('upd')) return;
      const d = document.createElement('div'); d.id = 'upd'; d.className = 'upd'; d.textContent = 'App updated. Tap here to load the new version.';
      d.onclick = () => location.reload(); document.body.appendChild(d);
    });
    navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.type === 'offline-status') { OFFLINE = e.data; const el = $('#offline'); if (el) el.innerHTML = offlineText(); } });
  }
  setTimeout(warmOffline, 1500);
})();
