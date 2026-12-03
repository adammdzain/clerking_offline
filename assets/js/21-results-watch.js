/* =======================================================
   RESULTS TRACKER: the doctor lists patients (eHIS LD numbers); a task on one work PC
   (pc-helper/ehis-watch.ps1, set up from here) checks their eHIS results every 5 min and
   posts a summary (result time + panel name, no values) to /api/relay. ED Doc on the PC
   and on the doctor's phone shows a badge for results not seen yet, and the phone can get
   a push notification.
   Everything sent to the relay is encrypted here or on the PC with a key that only the
   paired devices hold (localStorage ed_relay_key; the phone gets it from a QR code whose
   #pair= link never reaches the server). The relay id is derived from the key.
   Envelope (same in ehis-watch.ps1): AES-256-CBC + HMAC-SHA256 over iv||ct,
   keys = HMAC-SHA256(key, 'eddoc-relay-id' | 'eddoc-relay-enc' | 'eddoc-relay-mac').
   ======================================================= */
const RW_KEY = 'ed_relay_key';           // 32 random bytes, base64url
const RW_SEEN = 'ed_results_seen';       // { LD: [event keys already looked at] }
const RW_STALE_MIN = 15;                 // the PC posts every 5 min; older than this = warn
let rwState = null, rwList = null, rwKeysCache = null, rwBusy = false;

const rwUtf8 = (s) => new TextEncoder().encode(s);
const rwB64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const rwUnB64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const rwB64u = (bytes) => rwB64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const rwEsc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function rwKeyText() {
  const k = localStorage.getItem(RW_KEY) || '';
  return /^[A-Za-z0-9_-]{43}$/.test(k) ? k : '';
}

async function rwHmac(keyBytes, data) {
  const k = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

async function rwKeys(keyText) {
  if (rwKeysCache && rwKeysCache.text === keyText) return rwKeysCache;
  const raw = rwUnB64(keyText);
  const id = Array.from((await rwHmac(raw, rwUtf8('eddoc-relay-id'))).slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
  rwKeysCache = { text: keyText, id, enc: await rwHmac(raw, rwUtf8('eddoc-relay-enc')), mac: await rwHmac(raw, rwUtf8('eddoc-relay-mac')) };
  return rwKeysCache;
}

async function rwSeal(obj, keys) {
  const iv = crypto.getRandomValues(new Uint8Array(16));
  const aes = await crypto.subtle.importKey('raw', keys.enc, 'AES-CBC', false, ['encrypt']);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, aes, rwUtf8(JSON.stringify(obj))));
  const both = new Uint8Array(iv.length + ct.length); both.set(iv); both.set(ct, iv.length);
  return JSON.stringify({ v: 1, iv: rwB64(iv), ct: rwB64(ct), mac: rwB64(await rwHmac(keys.mac, both)) });
}

async function rwOpen(text, keys) {
  const env = JSON.parse(text);
  const iv = rwUnB64(env.iv), ct = rwUnB64(env.ct);
  const both = new Uint8Array(iv.length + ct.length); both.set(iv); both.set(ct, iv.length);
  const mac = await rwHmac(keys.mac, both), got = rwUnB64(env.mac);
  if (got.length !== mac.length || mac.some((b, i) => b !== got[i])) throw new Error('relay data failed its check (wrong key?)');
  const aes = await crypto.subtle.importKey('raw', keys.enc, 'AES-CBC', false, ['decrypt']);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, aes, ct)));
}

async function rwRelay(kind, method, body) {
  const keys = await rwKeys(rwKeyText());
  const res = await fetch(`./api/relay?k=${kind}&id=${keys.id}`, {
    method, cache: 'no-store', body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  if (method === 'GET' && res.status === 404) return null;
  if (!res.ok) throw new Error('relay answered ' + res.status);
  return method === 'GET' ? rwOpen(await res.text(), keys) : null;
}

// Results a device has not looked at yet, per LD. An event key = "yyyy-MM-dd HH:mm|panel".
function rwNewEvents(state, seen) {
  const out = {};
  const items = (state && state.items) || {};
  for (const ld of Object.keys(items)) {
    const had = new Set(seen[ld] || []);
    const fresh = (items[ld].ev || []).filter(e => !had.has(e[0] + '|' + e[1]));
    if (fresh.length) out[ld] = fresh;
  }
  return out;
}

function rwSeen() { try { return JSON.parse(localStorage.getItem(RW_SEEN)) || {}; } catch (e) { return {}; } }

function rwMarkSeen(ld) {
  const seen = rwSeen();
  const items = (rwState && rwState.items) || {};
  for (const id of ld ? [ld] : Object.keys(items)) seen[id] = (items[id] && items[id].ev || []).map(e => e[0] + '|' + e[1]);
  // forget patients no longer tracked
  const tracked = new Set(((rwList && rwList.items) || []).map(i => i.ld));
  if (rwList) Object.keys(seen).forEach(id => { if (!tracked.has(id)) delete seen[id]; });
  localStorage.setItem(RW_SEEN, JSON.stringify(seen));
  rwRender();
}

async function rwRefresh(withList) {
  if (!rwKeyText() || rwBusy) return;
  rwBusy = true;
  try {
    rwState = await rwRelay('state', 'GET');
    if (withList || !rwList) rwList = await rwRelay('list', 'GET') || { v: 1, items: [] };
    rwSetStatus('');
  } catch (err) {
    rwSetStatus('Could not load results: ' + err.message);
  } finally {
    rwBusy = false;
    rwRender();
  }
}

// Edits re-read the list first, so a patient added on the phone survives an edit on the PC.
async function rwEditList(change) {
  const list = await rwRelay('list', 'GET') || { v: 1, items: [] };
  change(list.items);
  list.at = new Date().toISOString();
  await rwRelay('list', 'PUT', await rwSeal(list, await rwKeys(rwKeyText())));
  rwList = list;
  rwRender();
}

async function rwAdd(ld, label) {
  ld = String(ld || '').trim().toUpperCase();
  if (!/^[A-Z]{2}\d{6,10}$/.test(ld)) { showToast('Enter an eHIS ID such as LD00123456.', 4000); return; }
  if (!rwKeyText()) { showToast('Set up the tracker on a work PC first (Set up on this PC).', 5000); return; }
  try {
    await rwEditList(items => {
      const old = items.find(i => i.ld === ld);
      if (old) old.label = label || old.label;
      else if (items.length >= 40) throw new Error('the list is full (40 patients)');
      else items.push({ ld, label: String(label || '').trim().slice(0, 60) });
    });
    showToast(`Tracking ${ld}. The PC checks every 5 min.`, 4000);
  } catch (err) { showToast('Could not add: ' + err.message, 5000); }
}

function rwAddTyped() {
  const ld = document.getElementById('rwLd'), label = document.getElementById('rwLabel');
  rwAdd(ld.value, label.value).then(() => { ld.value = ''; label.value = ''; });
}

function rwAddCurrent() {
  rwAdd(document.getElementById('patientHospitalID')?.value, document.getElementById('patientName')?.value);
}

async function rwRemove(ld) {
  try { await rwEditList(items => { const i = items.findIndex(x => x.ld === ld); if (i >= 0) items.splice(i, 1); }); }
  catch (err) { showToast('Could not remove: ' + err.message, 5000); }
}

function rwAgo(iso) {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
}

function rwSetStatus(text) {
  const el = document.getElementById('rwStatus');
  if (el) el.textContent = text;
}

function rwRender() {
  const fresh = rwNewEvents(rwState, rwSeen());
  const tracked = ((rwList && rwList.items) || []);
  const count = tracked.filter(i => fresh[i.ld]).length;
  for (const id of ['rwBadge', 'rwMenuBadge']) {
    const b = document.getElementById(id);
    if (b) { b.textContent = count; b.hidden = !count; }
  }
  const modal = document.getElementById('resultsWatchModal');
  if (!modal || !modal.classList.contains('active')) return;
  const paired = !!rwKeyText();
  document.getElementById('rwPairedBox').hidden = !paired;
  document.getElementById('rwUnpairedBox').hidden = paired;
  const push = document.getElementById('rwPushBtn');
  push.hidden = !paired || !('PushManager' in window) || (window.Notification && Notification.permission === 'denied');
  const pc = document.getElementById('rwPcLine');
  if (rwState && rwState.at) {
    const old = Date.now() - new Date(rwState.at).getTime() > RW_STALE_MIN * 60000;
    pc.textContent = `Last check by ${rwState.pc || 'the PC'}: ${rwAgo(rwState.at)}` +
      (rwState.err ? ` - problem: ${rwState.err}` : '') + (old ? ' - the PC has stopped checking (is it on, with Windows logged in?)' : '');
    pc.style.color = old || rwState.err ? 'var(--danger, #dc2626)' : '';
  } else pc.textContent = paired ? 'No check from a PC yet (Set up on this PC on a work PC).' : '';
  const rows = tracked.map(i => {
    const item = (rwState && rwState.items && rwState.items[i.ld]) || null;
    const ev = (item && item.ev) || [];
    const news = fresh[i.ld] || [];
    const last = ev.reduce((a, e) => (!a || e[0] > a[0] ? e : a), null);   // eHIS lists newest first; don't rely on it
    const what = news.length
      ? `<b style="color:var(--danger, #dc2626)">${news.length} new:</b> ` + rwEsc(news.map(e => e[0].slice(11) + ' ' + e[1]).join(', '))
      : item && item.err ? 'Problem: ' + rwEsc(item.err)
      : last ? 'Latest ' + rwEsc(last[0].slice(11) + ' ' + last[1]) : item ? 'No results in the last 24 h' : 'Waiting for the next check';
    return `<div class="rw-row">
      <div style="flex:1; min-width:0;"><div><b>${rwEsc(i.ld)}</b> ${rwEsc(i.label || '')}</div><div style="font-size:13px;">${what}</div></div>
      ${news.length ? `<button type="button" class="btn-secondary" data-on-click="rwMarkSeen" data-args='${JSON.stringify([i.ld])}'><span>Seen</span></button>` : ''}
      <button type="button" class="btn-secondary" aria-label="Stop tracking ${rwEsc(i.ld)}" data-on-click="rwRemove" data-args='${JSON.stringify([i.ld])}'><span>&times;</span></button></div>`;
  });
  document.getElementById('rwList').innerHTML = rows.join('') || '<p style="font-size:13px;">No patients tracked yet.</p>';
}

function openResultsWatchModal() {
  const modal = document.getElementById('resultsWatchModal');
  modal.classList.add('active');
  openModalA11y(modal);
  rwRender();
  rwRefresh(true);
}

function closeResultsWatchModal() {
  const modal = document.getElementById('resultsWatchModal');
  modal.classList.remove('active');
  closeModalA11y(modal);
}

// On a work PC: make the key if needed, hand it to the PC helper, which saves it (encrypted
// for this Windows user) and starts the 5-minute task.
function rwSetUpPc(btn) {
  if (!rwKeyText()) localStorage.setItem(RW_KEY, rwB64u(crypto.getRandomValues(new Uint8Array(32))));
  return ehisRequest('watch', btn, 'Set up on this PC', (d) => {
    showToast(d.ok ? `Tracker running on ${d.pc}.` + (d.ehisLogin ? '' : ' No eHIS login is saved on this PC: open eHIS > PC helper > Setup first.') : 'Setup failed: ' + (d.error || '?'), 8000);
    setTimeout(() => rwRefresh(true), 20000);
  }, null, '/' + rwKeyText());
}

function rwStopPc(btn) {
  if (!confirm('Stop the results check on this PC?')) return;
  return ehisRequest('watch', btn, 'Stop on this PC', (d) => showToast(d.ok ? 'Stopped on ' + d.pc + '.' : 'Could not stop: ' + (d.error || '?'), 6000), null, '/off');
}

async function rwShowQr() {
  const box = document.getElementById('rwQr');
  if (!box.hidden) { box.hidden = true; box.innerHTML = ''; return; }
  await loadScript('./assets/qrcode.js');
  const qr = qrcode(0, 'M');
  qr.addData(new URL('./', location.href).href + '#pair=' + rwKeyText());
  qr.make();
  box.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 4 }) +
    '<p style="font-size:12px;">Scan with the phone camera and open the link in Chrome. Anyone with this code can see your tracked patients\' result times - do not share it.</p>';
  box.hidden = false;
}

function rwUnpair() {
  if (!confirm('Forget the tracker on this device? (Results stop showing here; the PC keeps checking until you press Stop on that PC.)')) return;
  localStorage.removeItem(RW_KEY);
  localStorage.removeItem(RW_SEEN);
  rwState = rwList = null;
  rwRender();
}

async function rwEnablePush() {
  try {
    if ((await Notification.requestPermission()) !== 'granted') { showToast('Notifications are blocked for ED Doc in this browser.', 5000); return; }
    const reg = await navigator.serviceWorker.ready;
    const { key } = await (await fetch('./api/relay?k=vapid', { cache: 'no-store' })).json();
    const sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: rwUnB64(key) });
    const keys = await rwKeys(rwKeyText());
    const res = await fetch(`./api/relay?k=sub&id=${keys.id}`, { method: 'POST', body: JSON.stringify({ endpoint: sub.endpoint }) });
    if (!res.ok) throw new Error('relay answered ' + res.status);
    showToast('Notifications on: this device buzzes when new results arrive.', 5000);
  } catch (err) { showToast('Could not turn on notifications: ' + err.message, 6000); }
}

// Wipe Patient Data: empty the tracking list too (the PC's summary ages out in 24 h).
async function wipeResultsTracker() {
  localStorage.removeItem(RW_SEEN);
  if (!rwKeyText()) return;
  try { await rwEditList(items => items.splice(0)); } catch (err) { /* offline: the list expires in 24 h */ }
}

// A phone opens ED Doc from the QR link: keep the key, drop it from the address bar.
function rwPairFromLink() {
  const m = /^#pair=([A-Za-z0-9_-]{43})$/.exec(location.hash);
  if (!m) return false;
  localStorage.setItem(RW_KEY, m[1]);
  history.replaceState(null, '', location.pathname + location.search);
  showToast('Paired: results from the work PC will show here.', 5000);
  return true;
}

document.addEventListener('DOMContentLoaded', () => {
  const modal = document.getElementById('resultsWatchModal');
  if (!modal) return;
  bindBackdropClose(modal, closeResultsWatchModal);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('active') && !isTypingInField()) closeResultsWatchModal();
  });
  if (rwPairFromLink() || location.hash === '#results') {
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    openResultsWatchModal();
  } else rwRefresh(true);
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data && e.data.type === 'OPEN_RESULTS') openResultsWatchModal();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) rwRefresh(); });
  setInterval(() => { if (!document.hidden) rwRefresh(); }, 2 * 60000);
});
