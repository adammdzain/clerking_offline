/* =======================================================
   RESULTS TRACKER (on the doctor's account): every My patients tab with an eHIS ID is
   tracked, and so are the patients the PC adds itself (items[LD].auto = arrival time): those under the
   doctor's name on eHIS's ED list, until 24 h after check-out.
   One linked work PC (pc-helper/ehis-watch.ps1, set up from here) reads their
   eHIS results every 5 min and posts them to /api/watch (functions/api/watch). ED Doc shows
   a badge for results this device has not looked at, with the values (abnormal ones marked),
   and signed-in devices can get a push notification. sw.js imports this file for
   rwNotifyText, so the code outside DOMContentLoaded must not touch the page.
   ======================================================= */
const RW_SEEN = 'ed_results_seen';       // { LD: [event keys already looked at] } - this device's copy; the account keeps them too
const RW_STALE_MIN = 15;                 // the PC posts every 5 min; older than this = warn
let rwState = null, rwBusy = false, rwOpenLd = '';

const rwUnB64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const rwEsc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

async function rwApi(path, method = 'GET', body) {
  const res = await fetch('./api/watch/' + path, {
    method, cache: 'no-store', credentials: 'same-origin',
    headers: method === 'GET' ? {} : { 'x-eddoc': '1', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (method === 'GET' && res.status === 404) {
    // state: no check yet; the answer still says whether a PC is linked (then the PC's first check is on its way)
    const b = path === 'state' ? await res.json().catch(() => null) : null;
    return b && b.error === 'none' && b.linked ? { linked: true } : null;
  }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'server answered ' + res.status);
  return res.json();
}

// An event = [at "yyyy-MM-dd HH:mm", panel, [[test, "value unit (lo~hi) Abnormal"], ...]].
// Its key carries the test count: a panel released in parts is new again when the rest arrives.
const rwEvKey = (e) => e[0] + '|' + e[1] + '|' + (e[2] || []).length;

// eHIS marks out-of-range values with a trailing "Abnormal"; the arrow comes from the (lo~hi) range.
// GEMweb blood gases carry their own flag instead: "7.21 (low) Abnormal", "1.9 mmol/L (critical high) Abnormal".
function rwFlag(value) {
  const v = String(value || '');
  if (!/\bAbnormal\s*$/i.test(v)) return '';
  const g = /\((critical )?(low|high)\)\s*Abnormal\s*$/i.exec(v);
  if (g) return (g[2].toLowerCase() === 'low' ? '↓' : '↑').repeat(g[1] ? 2 : 1);
  const n = /^([<>]=?)?\s*(-?\d+(?:\.\d+)?)/.exec(v), r = /\((-?[\d.]+)~(-?[\d.]+)\)/.exec(v);
  if (n && r) { if (+n[2] > +r[2]) return '↑'; if (+n[2] < +r[1]) return '↓'; }
  return '!';
}
const rwAbnormal = (events) => events.reduce((n, e) => n + (e[2] || []).filter(t => rwFlag(t[1])).length, 0);
// lock screen: first name only (labels are the patient's full name from My patients; a tab without a name is labelled with its RN)
const rwWho = (ld, label) => { const w = String(label || '').trim().split(/\s+/)[0]; return w && !/\d/.test(w) ? w : 'Patient …' + String(ld).slice(-4); };

// The RN is typed by hand, so it can be another patient's. The PC reads eHIS's name for the RN (item.name)
// and results show only when every word of the name typed in ED Doc is in it.
// Returns '' when they match, else why the results are hidden.
const RW_SAME = /^(MOHD|MOHAMAD|MOHAMMAD|MOHAMED|MOHAMMED|MUHAMAD|MUHAMMAD|MUHAMED|MUHAMMED|MD|MHD)$/;
const RW_SKIP = /^(BIN|BINTI|BINTE|BT|BTE|BN|AL|AP|[A-Z])$/;   // A/L, A/P, initials
const RW_COMMON = /^(MUHAMMAD|NUR|NURUL|NOR|NOOR|SITI|ABDUL|ABD|AHMAD)$/;   // alone they prove little
const rwNameWords = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().split(' ')
  .filter(w => w && !RW_SKIP.test(w) && !/\d/.test(w)).map(w => RW_SAME.test(w) ? 'MUHAMMAD' : w);
function rwNameCheck(item, label) {
  if (!('name' in item)) return 'the PC helper is too old to check the name (update it: eHIS > PC helper)';
  if (!item.name) return 'could not read the name for this RN from eHIS';
  const typed = rwNameWords(label), ehis = new Set(rwNameWords(item.name));
  if (!typed.some(w => !RW_COMMON.test(w))) return "type the patient's full name in Patient Demographic, so the RN can be checked";
  return typed.every(w => ehis.has(w)) ? '' : `eHIS has ${item.name} for this RN - check the RN`;
}
// Why a tracked patient's results are hidden ('' = shown), against the tab's name as typed now.
function rwBad(ld) {
  const item = rwState && rwState.items && rwState.items[ld], tab = (typeof mpList !== 'undefined' ? mpList : []).find(p => p.ld === ld);
  if (!item || item.err || (item.auto && !tab)) return '';   // auto: the RN came from eHIS, nobody typed it
  return rwNameCheck(item, tab ? tab.label : item.label);
}

// Notification text from the PC's "new" list (sw.js). Panels + abnormal count, no values.
function rwNotifyText(state) {
  const byLd = {};
  for (const [ld, at, panel] of (state && state.new) || []) (byLd[ld] = byLd[ld] || []).push(at + '|' + panel);
  const lds = Object.keys(byLd);
  if (!lds.length) return null;
  const lines = lds.map(ld => {
    const item = (state.items && state.items[ld]) || {};
    // results that may be another patient's: no panels or counts, only the warning
    if (!item.auto && rwNameCheck(item, item.label)) return rwWho(ld, item.label) + ': check the RN';
    const evs = (item.ev || []).filter(e => byLd[ld].includes(e[0] + '|' + e[1]));
    const abn = rwAbnormal(evs);
    return rwWho(ld, item.label) + ': ' + [...new Set(evs.map(e => e[1]))].join(', ') + (abn ? ` - ${abn} abnormal` : '');
  });
  return { title: lds.length === 1 ? 'New results' : `New results for ${lds.length} patients`, body: lines.join('\n'), ld: lds.length === 1 ? lds[0] : '' };
}

// Results a device has not looked at yet, per LD.
function rwNewEvents(state, seen) {
  const out = {};
  const items = (state && state.items) || {};
  for (const ld of Object.keys(items)) {
    const had = new Set(seen[ld] || []);
    const fresh = (items[ld].ev || []).filter(e => !had.has(rwEvKey(e)));
    if (fresh.length) out[ld] = fresh;
  }
  return out;
}

function rwSeen() { try { return JSON.parse(localStorage.getItem(RW_SEEN)) || {}; } catch (e) { return {}; } }

function rwMarkSeen(ld) {
  const seen = {}, old = rwSeen();
  const items = (rwState && rwState.items) || {};
  // hidden results (name does not match) stay unseen, so they show as new once the name or RN is put right
  for (const id of Object.keys(items)) seen[id] = (!ld || id === ld) && !rwBad(id) ? (items[id].ev || []).map(rwEvKey) : (old[id] || []);
  localStorage.setItem(RW_SEEN, JSON.stringify(seen));   // patients no longer tracked are forgotten
  rwRender();
  rwSendSeen(seen, rwState && rwState.seen, ld);
}

// Tell the account what this device has seen and the account has not (Seen pressed here, or
// pressed while offline). Offline: it goes on the next refresh.
function rwSendSeen(local, server, only) {
  const items = (rwState && rwState.items) || {};
  for (const ld of Object.keys(items)) {
    if (only && ld !== only) continue;
    const have = new Set((server || {})[ld] || []), now = new Set((items[ld].ev || []).map(rwEvKey));
    const keys = (local[ld] || []).filter(k => now.has(k) && !have.has(k));   // results still listed only
    if (keys.length) rwApi('seen', 'POST', { ld, keys }).then(() => { if (rwState) rwState.seen = { ...rwState.seen, [ld]: [...have, ...keys] }; }).catch(() => {});
  }
}

// What any of the account's devices marked Seen also counts as seen here.
function rwMergeSeen(server) {
  const local = rwSeen();
  for (const ld of Object.keys(server || {})) local[ld] = [...new Set([...(local[ld] || []), ...server[ld]])];
  localStorage.setItem(RW_SEEN, JSON.stringify(local));
  return local;
}

const rwSignedIn = () => typeof acctGet === 'function' && !!acctGet();

async function rwRefresh() {
  if (!rwSignedIn()) { rwState = null; rwRender(); return; }
  if (rwBusy) return;
  rwBusy = true;
  try {
    rwState = await rwApi('state'); rwSetStatus('');
    if (rwState) rwSendSeen(rwMergeSeen(rwState.seen), rwState.seen);
  }
  catch (err) { rwSetStatus('Could not load results: ' + err.message); }
  finally { rwBusy = false; rwRender(); if (typeof ehisTrackerFill === 'function') ehisTrackerFill(); }
}

// "07:06" today, "3/12 18:31" on another day (eHIS keeps 24 h, so two dates can show)
function rwWhen(at) {
  const d = new Date(), today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return at.slice(0, 10) === today ? at.slice(11, 16) : `${+at.slice(8, 10)}/${+at.slice(5, 7)} ${at.slice(11, 16)}`;
}

function rwAgo(iso, now = Date.now()) {
  const min = Math.round((now - new Date(iso).getTime()) / 60000);
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
}

// The backup PC in words, for this window and the Account window; bad = the doctor should do something.
function rwBackupInfo(b, now = Date.now()) {
  if (!b) return { text: '', bad: false };
  const name = b.pc || 'Backup PC', ends = new Date(b.expiresAt).toLocaleDateString('en-GB');
  if (now - b.lastSeen > RW_STALE_MIN * 60000) return { text: ` Backup ${name} is not answering (is it on, with Windows logged in?).`, bad: true };
  if (b.expiresAt - now < 3 * 86400000) return { text: ` Backup ${name}: its link ends ${ends}, press Set up as backup PC there to renew it.`, bad: true };
  return b.checking ? { text: ` The main PC is not checking: backup ${name} has taken over.`, bad: true } : { text: ` Backup ${name}: ready, linked until ${ends}.`, bad: false };
}

function rwSetStatus(text) {
  const el = document.getElementById('rwStatus');
  if (el) el.textContent = text;
}

function rwRender() {
  const fresh = rwNewEvents(rwState, rwSeen());
  // the tracked list = My patients' tabs with an eHIS ID (23-my-patients.js); the PC's check fills in results
  const tracked = (typeof mpList !== 'undefined' ? mpList : []).filter(p => p.ld).map(p => ({ ld: p.ld, label: p.label, bad: rwBad(p.ld) }));
  const tabbed = new Set(tracked.map(i => i.ld)), items = (rwState && rwState.items) || {};
  for (const ld of Object.keys(items)) if (items[ld].auto && !tabbed.has(ld)) tracked.push({ ld, label: items[ld].name || items[ld].label, bad: '', auto: true });
  const count = tracked.filter(i => fresh[i.ld] && !i.bad).length;
  for (const id of ['rwBadge', 'rwMenuBadge']) {
    const b = document.getElementById(id);
    if (b) { b.textContent = count; b.hidden = !count; }
  }
  rwRenderChip(tracked.length, count, tracked.filter(i => i.bad).length);
  const modal = document.getElementById('resultsWatchModal');
  if (!modal || !modal.classList.contains('active')) return;
  const signedIn = rwSignedIn();
  document.getElementById('rwSignedInBox').hidden = !signedIn;
  document.getElementById('rwSignedOutBox').hidden = signedIn;
  if (!signedIn) return;
  document.getElementById('rwPushBtn').hidden = !('PushManager' in window) || (window.Notification && Notification.permission === 'denied');
  const pc = document.getElementById('rwPcLine'), spare = rwBackupInfo(rwState && rwState.backup);
  if (rwState && rwState.at) {
    const old = Date.now() - new Date(rwState.at).getTime() > RW_STALE_MIN * 60000;
    const linkSoon = rwState.linked && rwState.linkEnds && rwState.linkEnds - Date.now() < 3 * 86400000;   // 30-day link (functions/api/watch)
    pc.textContent = !rwState.linked ? 'No work PC is checking (Set up on this PC on a work PC).'
      : `Last check by ${rwState.pc || 'the PC'}: ${rwAgo(rwState.at)}` + (rwState.err ? ` - problem: ${rwState.err}` : '') +
        (rwState.gasErr ? ` - blood gases: ${rwState.gasErr}` : '') +
        (rwState.mineErr ? ` - your ED patients: ${rwState.mineErr}` : '') +
        (old ? ' - the PC has stopped checking (is it on, with Windows logged in?)' : '') + (linkSoon ?
        ` - the link ends ${new Date(rwState.linkEnds).toLocaleDateString('en-GB')}: press Set up on this PC on the work PC to renew it` : '') + (spare.text && '.' + spare.text);
    pc.style.color = spare.bad || !rwState.linked || old || linkSoon || rwState.err || rwState.gasErr || rwState.mineErr ? 'var(--danger, #dc2626)' : '';
  } else {
    pc.textContent = rwState && rwState.linked ? 'A work PC is linked: its first check comes within 5 minutes.' : 'No check from a work PC yet (Set up on this PC on a work PC).';
    pc.style.color = '';
  }
  const firstAuto = tracked.find(i => i.auto);
  const rows = tracked.map(i => {
    const head = i === firstAuto ? '<p style="font-size:13px; margin:12px 0 6px;"><b>Under your name in eHIS ED</b> (added by the PC, until 24 h after check-out)</p>' : '';
    const item = (rwState && rwState.items && rwState.items[i.ld]) || null;
    if (i.bad) return `<div class="rw-item" id="rw-${rwEsc(i.ld)}"><div class="rw-row"><div style="flex:1; min-width:0;"><div><b>${rwEsc(i.label || '')}</b> ${rwEsc(i.ld)}</div>
      <div style="font-size:13px; color:var(--danger, #dc2626);"><b>Results hidden:</b> ${rwEsc(i.bad)}</div></div></div></div>`;
    const ev = ((item && item.ev) || []).slice().sort((a, b) => b[0].localeCompare(a[0]));   // newest first
    const news = fresh[i.ld] || [];
    const isNew = new Set(news.map(rwEvKey));
    const abn = rwAbnormal(news);
    const panels = [...new Set(news.map(e => e[1]))];
    const what = news.length
      ? `<b style="color:var(--danger, #dc2626)">${news.length} new:</b> ` + rwEsc(panels.slice(0, 4).join(', ') + (panels.length > 4 ? ` +${panels.length - 4} more` : '')) + (abn ? ` - <b style="color:var(--danger, #dc2626)">${abn} abnormal</b>` : '')
      : item && item.err ? 'Problem: ' + rwEsc(item.err)
      : ev.length ? 'Latest ' + rwEsc(rwWhen(ev[0][0]) + ' ' + ev[0][1]) : item ? 'No results in the last 24 h' : 'Waiting for the next check';
    const open = rwOpenLd === i.ld && ev.length;
    const detail = open ? '<div class="rw-detail">' + ev.map(e => `<div class="rw-ev"><b>${rwEsc(rwWhen(e[0]))} ${rwEsc(e[1])}</b>${isNew.has(rwEvKey(e)) ? ' <span class="rw-badge">NEW</span>' : ''}
      <table>${(e[2] || []).map(t => { const f = rwFlag(t[1]); return `<tr${f ? ' class="rw-abn"' : ''}><td>${rwEsc(t[0])}</td><td>${rwEsc(String(t[1]).replace(/\s*(\((critical )?(low|high)\)\s*)?Abnormal\s*$/i, ''))}${f ? ' ' + f : ''}</td></tr>`; }).join('')}</table></div>`).join('') + '</div>' : '';
    const own = i.auto ? `<div class="rw-row" style="padding-top:0;"><button type="button" class="btn-secondary" data-on-click="mpStart" data-args='${JSON.stringify([i.ld])}'><span>Start note</span></button>
      <button type="button" class="btn-secondary" data-on-click="rwHide" data-args='${JSON.stringify([i.ld])}'><span>Remove</span></button></div>` : '';
    return head + `<div class="rw-item" id="rw-${rwEsc(i.ld)}"><div class="rw-row">
      <div style="flex:1; min-width:0;"><div><b>${rwEsc(i.label || '')}</b> ${rwEsc(i.ld)}</div><div style="font-size:13px;">${what}</div></div>
      ${ev.length ? `<button type="button" class="btn-secondary" aria-expanded="${open ? 'true' : 'false'}" data-on-click="rwToggle" data-args='${JSON.stringify([i.ld])}'><span>${open ? 'Hide' : 'Results'}</span></button>` : ''}
      ${news.length ? `<button type="button" class="btn-secondary" data-on-click="rwMarkSeen" data-args='${JSON.stringify([i.ld])}'><span>Seen</span></button>` : ''}</div>${own}${detail}</div>`;
  });
  // everything from the server or eHIS is escaped (rwEsc); data-args only hold LD numbers checked by the server
  document.getElementById('rwList').innerHTML = rows.join('') ||
    '<p style="font-size:13px;">No tracked patients: My patients tabs with an eHIS ID (LD...) in Patient Demographic show here.</p>';
}

function rwToggle(ld) {
  rwOpenLd = rwOpenLd === ld ? '' : ld;
  rwRender();
}

// Take a patient the PC added off the list, on every device, for this visit.
async function rwHide(ld) {
  const item = rwState && rwState.items && rwState.items[ld];
  if (!item || !confirm(`Stop following ${item.name || item.label || ld} for this visit?\n\nTo follow them again, type their RN in Patient Demographic.`)) return;
  try { await rwApi('hide', 'POST', { ld }); } catch (err) { showToast('Could not remove: ' + err.message, 5000); return; }
  if (rwState && rwState.items) delete rwState.items[ld];
  rwRender();
}

// ld (from a notification about one patient): open that patient's results.
async function openResultsWatchModal(ld) {
  const modal = document.getElementById('resultsWatchModal');
  if (typeof ld === 'string' && /^[A-Z]{2}\d{6,10}$/.test(ld)) rwOpenLd = ld;
  modal.classList.add('active');
  openModalA11y(modal);
  rwRender();
  await rwRefresh();
  if (rwOpenLd) document.getElementById('rw-' + rwOpenLd)?.scrollIntoView({ block: 'start' });
}

function closeResultsWatchModal() {
  const modal = document.getElementById('resultsWatchModal');
  modal.classList.remove('active');
  closeModalA11y(modal);
}

// On a work PC: the server makes a token for this account; the PC helper asks the doctor, keeps it (DPAPI)
// and starts the 5-minute task. The account's previous PC keeps checking until this PC's first check.
// backup: this PC works only while the main PC is silent; both stay linked.
async function rwSetUpPc(btn, backup) {
  let token;
  try { token = (await rwApi('pc', 'POST', { backup: !!backup })).token; }
  catch (err) { showToast('Could not set up: ' + err.message, 6000); return; }
  return ehisRequest('watch', btn, backup ? 'Set up as backup PC' : 'Set up on this PC', (d) => {
    // No on the PC (or any failure): drop only the new, unused link; a PC already checking goes on
    if (!d.ok) rwApi('pc', 'DELETE', { token }).catch(() => {});
    showToast(d.ok ? (backup ? `${d.pc} is the backup PC.` : `Tracker running on ${d.pc}.`) + (d.ehisLogin ? '' : ' No eHIS login is saved on this PC: open eHIS > PC helper > Setup first.') : 'Setup failed: ' + (d.error || '?'), 8000);
    setTimeout(rwRefresh, 20000);
  }, null, '/' + token);
}

function rwStopPc(btn) {
  if (!confirm('Stop the results check on this PC?\n\nYour other PC (main or backup), if you set one up, goes on. To stop both: Account > Stop tracker.')) return;
  return ehisRequest('watch', btn, 'Stop on this PC', (d) => {
    if (d.ok) rwApi('pc', 'DELETE', { pc: d.pc }).then(rwRefresh, () => {});   // this PC's link only; its task is already gone
    showToast(d.ok ? 'Stopped on ' + d.pc + '.' : 'Could not stop: ' + (d.error || '?'), 6000);
  }, null, '/off');
}

// The tracker's state on the main screen (My patients bar; the patient strip on a phone), so a stopped
// tracker is noticed without opening the window. Hidden until the account tracks someone or links a PC.
function rwChipInfo(trackedCount, newCount, now = Date.now(), badCount = 0) {
  if (!rwSignedIn()) return null;
  const s = rwState;
  if (!trackedCount && !(s && s.linked)) return null;
  if (badCount) return { text: badCount === 1 ? 'Results: check 1 RN' : `Results: check ${badCount} RNs`, level: 'alert' };   // results hidden
  if (newCount) return { text: newCount === 1 ? '1 patient: new results' : `${newCount} patients: new results`, level: 'alert' };
  if (!s || !s.linked) return { text: 'Results tracker off', level: 'warn' };
  if (!s.at) return { text: 'Results: waiting for the first check', level: 'warn' };
  if (now - new Date(s.at).getTime() > RW_STALE_MIN * 60000) return { text: 'Results: PC stopped checking', level: 'alert' };
  if (s.err || s.gasErr || s.mineErr) return { text: 'Results: problem checking', level: 'alert' };
  if (s.linkEnds && s.linkEnds - now < 3 * 86400000) return { text: 'Results: link ends ' + new Date(s.linkEnds).toLocaleDateString('en-GB'), level: 'warn' };
  return { text: 'Results: ' + rwAgo(s.at, now), level: 'ok' };   // time of the PC's last check
}

function rwRenderChip(trackedCount, newCount, badCount) {
  if (typeof document === 'undefined') return;
  const info = rwChipInfo(trackedCount, newCount, Date.now(), badCount);
  document.querySelectorAll('[data-rw-chip]').forEach(chip => {
    chip.hidden = !info;
    if (!info) return;
    chip.textContent = info.text;
    chip.className = 'rw-chip' + (info.level === 'ok' ? '' : ' is-' + info.level);
    chip.title = 'Results tracker: open it';
  });
}

async function rwEnablePush() {
  try {
    if ((await Notification.requestPermission()) !== 'granted') { showToast('Notifications are blocked for ED Doc in this browser.', 5000); return; }
    const reg = await navigator.serviceWorker.ready;
    const { key } = await rwApi('vapid');
    const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: rwUnB64(key) });
    await rwApi('sub', 'POST', { endpoint: sub.endpoint });
    showToast('Notifications on: this device buzzes when new results arrive.', 5000);
  } catch (err) { showToast('Could not turn on notifications: ' + err.message, 6000); }
}

// Wipe Patient Data: forget what this device has seen (the tracked list is My patients).
function wipeResultsTracker() { localStorage.removeItem(RW_SEEN); }

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => {
  const modal = document.getElementById('resultsWatchModal');
  if (!modal) return;
  bindBackdropClose(modal, closeResultsWatchModal);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('active') && !isTypingInField()) closeResultsWatchModal();
  });
  const hash = /^#results(?:=([A-Z]{2}\d{6,10}))?$/.exec(location.hash);
  if (hash) {
    history.replaceState(null, '', location.pathname + location.search);
    openResultsWatchModal(hash[1]);
  } else rwRefresh();
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'OPEN_RESULTS') openResultsWatchModal(e.data.ld);
  });
  window.addEventListener('ed-account', rwRefresh);
  window.addEventListener('ed-mp-list', rwRender);   // My patients' tab list changed
  document.addEventListener('visibilitychange', () => { if (!document.hidden) rwRefresh(); });
  setInterval(() => { if (!document.hidden) rwRefresh(); }, 2 * 60000);
});
