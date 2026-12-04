/* =======================================================
   MY PATIENTS (phase 2): signed-in doctors get a tab per patient, kept on their account
   (functions/api/patients) and opened on any device they sign in to.
   A patient = a snapshot of what ED Doc already saves for the open patient
   (17-session-restore.js fields, the clerking note, the serial chart of that RN).
   Opening a tab writes its snapshot into those same places and reloads through the
   "resume once" path the app update uses, so restoring is the code that already works.
   Autosave: every few seconds when something changed. Two devices editing one patient:
   the newest save wins, the replaced version is kept on the server (patient_history).
   localStorage ed_mp = { id, base, sent } for the tab open on this device.
   ======================================================= */
const MP_KEY = 'ed_mp';
const MP_PUSH_MS = 4000, MP_POLL_MS = 60000;
let mpList = [], mpBusy = false, mpStatus = '';

function mpState() { try { return JSON.parse(localStorage.getItem(MP_KEY)) || {}; } catch (e) { return {}; } }
function mpSetState(s) { if (s && s.id) localStorage.setItem(MP_KEY, JSON.stringify(s)); else localStorage.removeItem(MP_KEY); }
const mpSignedIn = () => typeof acctGet === 'function' && !!acctGet();

async function mpApi(path, method = 'GET', body) {
  const res = await fetch('./api/patients' + path, {
    method, cache: 'no-store', credentials: 'same-origin', keepalive: method === 'PUT' && !!body && JSON.stringify(body).length < 60000,
    headers: method === 'GET' ? {} : { 'x-eddoc': '1', 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) { if (typeof acctCheck === 'function') acctCheck(); throw new Error('signed out'); }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'server answered ' + res.status);
  return res.json();
}

// What this device holds for the open patient, read from where ED Doc saves it.
function mpSnapshot() {
  if (typeof saveSessionNow === 'function') saveSessionNow();
  let fields = null, serial = null;
  try { fields = (JSON.parse(localStorage.getItem('ed_doc_fields') || 'null') || {}).data || null; } catch (e) {}
  const note = localStorage.getItem('ed_doc_draft') || '';
  // the serial chart this page has open (its RN can differ from Patient Demographic's), else the one for that RN
  const rn = String((((fields && fields.values) || {}).patientHospitalID) || '').trim();
  const key = (serialState && serialState.storedAs) || (rn && serialStorageKey(rn));
  if (key) { try { serial = JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) {} }
  return { fields, note, serial };
}
const mpIsEmpty = (snap) => !snap.fields && !snap.note.trim() && !snap.serial;
function mpLabel(snap) {
  const v = (snap.fields && snap.fields.values) || {};
  return String(v.patientName || '').trim() || String(v.patientHospitalID || '').trim() || 'Unnamed patient';
}
function mpLd(snap) {
  const id = String(((snap.fields && snap.fields.values) || {}).patientHospitalID || '').trim().toUpperCase();
  return /^[A-Z]{2}\d{6,10}$/.test(id) ? id : '';
}
// stable text of a snapshot, without the serial chart's own save time
const mpText = (snap) => JSON.stringify({ ...snap, serial: snap.serial ? { ...snap.serial, savedAt: 0 } : null });

function mpSetStatus(text) { mpStatus = text; const el = document.getElementById('mpStatus'); if (el) el.textContent = text; }

// Save the open patient if it changed. A page with nothing on it is never saved (it would blank
// the patient on every device); the first save of a new page makes its tab.
async function mpPush() {
  if (!mpSignedIn() || mpBusy || window.edDocRestorePending || window.edDocPersistenceOff) return;
  const snap = mpSnapshot();
  const st = mpState();
  if (mpIsEmpty(snap)) return;
  const text = mpText(snap);
  if (st.id && text === st.sent) return;
  mpBusy = true;
  const id = st.id || Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  try {
    mpSetStatus('Saving...');
    const r = await mpApi('/' + id, 'PUT', { label: mpLabel(snap), ld: mpLd(snap), data: snap, base: st.base || 0 });
    if (mpState().id && mpState().id !== id) return;   // switched patient meanwhile: that page owns the state now
    mpSetState({ ...mpState(), id, base: r.version, sent: text });
    mpSetStatus('Saved');
    if (r.conflict) showToast('This patient was also changed on another device. Your version is saved; the other one is kept on the server.', 8000);
    if (!st.id) mpRefresh();
  } catch (e) {
    mpSetStatus(navigator.onLine ? 'Not saved: ' + e.message : 'Offline - saves when back online');
  } finally { mpBusy = false; }
}

function mpClearLocal() {
  if (typeof wipeDraftStorage === 'function') wipeDraftStorage();
  if (typeof wipeSessionStorage === 'function') wipeSessionStorage();
  if (typeof wipeSerialCharts === 'function') wipeSerialCharts();
  mpSetState(null);
}

function mpReload(resume) {
  window.edDocPersistenceOff = true;   // nothing may save the old page on its way out
  window.edDocSkipUnloadPrompt = true;
  if (resume) { try { sessionStorage.setItem('ed_doc_resume_once', '1'); } catch (e) {} }
  const area = document.getElementById('docArea');
  if (area && !resume) area.value = '';
  location.reload();
}

// Put a patient from the server on this page.
async function mpOpen(id, quiet, message) {
  if (!quiet) {
    await mpPush();
    const st = mpState(), snap = mpSnapshot();
    if (!mpIsEmpty(snap) && (!st.id || st.sent !== mpText(snap)) &&
      !confirm('The patient on this page could not be saved to your account (offline?). Switch anyway and lose the unsaved changes?')) return;
  }
  let p;
  try { mpSetStatus('Opening...'); p = await mpApi('/' + id); }
  catch (e) { mpSetStatus(''); showToast('Could not open the patient: ' + e.message, 5000); return; }
  const d = p.data || {}, now = Date.now();
  mpClearLocal();
  if (d.fields) localStorage.setItem('ed_doc_fields', JSON.stringify({ ts: now, data: d.fields }));
  if (d.note) { localStorage.setItem('ed_doc_draft', d.note); localStorage.setItem('ed_doc_draft_ts', String(now)); }
  const serialKey = d.serial ? serialStorageKey(d.serial.rn) : '';
  if (serialKey) localStorage.setItem(serialKey, JSON.stringify({ ...d.serial, savedAt: now, storedAs: serialKey }));
  mpSetState({ id, base: p.version, sent: mpText({ fields: d.fields || null, note: d.note || '', serial: d.serial ? { ...d.serial, storedAs: serialKey } : null }),
    serialRn: d.serial ? d.serial.rn || '' : null });
  try { sessionStorage.setItem('ed_doc_resume_msg', message || 'Opened ' + (p.label || 'patient') + '.'); } catch (e) {}
  mpReload(true);
}

async function mpNew() {
  await mpPush();
  mpClearLocal();
  mpReload(false);
}

async function mpDelete(id) {
  const p = mpList.find(x => x.id === id);
  if (!confirm(`Discharge ${p ? p.label : 'this patient'}?\n\nThe patient is removed from your account on every device. This cannot be undone.`)) return;
  try { await mpApi('/' + id, 'DELETE'); } catch (e) { showToast('Could not remove: ' + e.message, 5000); return; }
  if (mpState().id === id) { mpClearLocal(); mpReload(false); return; }
  mpRefresh();
}

// Keep the tabs current; follow changes another device made to the open patient.
async function mpRefresh() {
  if (!mpSignedIn()) { mpList = []; mpRender(); return; }
  try { mpList = (await mpApi('')).patients; } catch (e) { mpRender(); return; }
  const st = mpState();
  const cur = st.id && mpList.find(x => x.id === st.id);
  if (st.id && !cur && !mpBusy) {
    showToast('This patient was discharged on another device.', 6000);
    mpClearLocal(); mpReload(false); return;
  }
  if (cur && cur.version > (st.base || 0) && !mpBusy && !window.edDocRestorePending) {
    const unchanged = mpText(mpSnapshot()) === st.sent;
    if (unchanged) { mpOpen(cur.id, true, 'Updated with changes from ' + cur.device + '.'); return; }
    // both changed: this device's next save wins, the other version is kept on the server
  }
  mpRender();
}

function mpRender() {
  window.dispatchEvent(new Event('ed-mp-list'));   // the Results tracker lists the tabs with an eHIS ID
  const bar = document.getElementById('mpBar');
  if (!bar) return;
  bar.hidden = !mpSignedIn();
  if (bar.hidden) return;
  const cur = mpState().id;
  const tabs = mpList.map(p => `<span class="mp-tab${p.id === cur ? ' mp-cur' : ''}">
      <button type="button" role="tab" aria-selected="${p.id === cur}" data-on-click="mpOpen" data-args='${JSON.stringify([p.id])}' title="Last saved ${new Date(p.updatedAt).toLocaleString()} on ${rwEsc(p.device)}">${rwEsc(p.label)}</button>
      <button type="button" class="mp-x" aria-label="Discharge ${rwEsc(p.label)}" data-on-click="mpDelete" data-args='${JSON.stringify([p.id])}'>&times;</button></span>`);
  // a page being written but not yet saved shows as its own tab
  if (!cur && !mpIsEmpty(mpSnapshot())) tabs.push(`<span class="mp-tab mp-cur"><button type="button" role="tab" aria-selected="true">${rwEsc(mpLabel(mpSnapshot()))} (saving)</button></span>`);
  // labels and device names are escaped (rwEsc); data-args only ever hold 32-hex ids
  document.getElementById('mpTabs').innerHTML = tabs.join('') || '<span class="mp-empty">No patients yet: start writing and this patient gets a tab.</span>';
  mpSetStatus(mpStatus);
}

// Signed out (button, 30-minute rule, another tab): the account's patient leaves this device.
function mpSignedOut() {
  mpList = [];
  if (mpState().id) { mpClearLocal(); mpReload(false); } else mpRender();
}

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => {
  if (!document.getElementById('mpBar')) return;
  // After the resume question: a blank page (Start new patient, 12-hour expiry, wipe) is not that tab any more.
  const settle = setInterval(() => {
    if (window.edDocRestorePending) return;
    clearInterval(settle);
    const st = mpState();
    // the opened patient's serial chart is the one the Serial Chart form shows, whatever RN Demographic has
    if (st.id && typeof st.serialRn === 'string' && !serialState) serialState = loadSerialChart(st.serialRn);
    if (st.id && mpIsEmpty(mpSnapshot())) mpSetState(null);
    mpRefresh();
  }, 300);
  setInterval(() => { if (mpSignedIn()) mpPush(); }, MP_PUSH_MS);
  setInterval(() => { if (!document.hidden && mpSignedIn()) mpRefresh(); }, MP_POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!mpSignedIn()) return; if (document.hidden) mpPush(); else mpRefresh(); });
  window.addEventListener('pagehide', () => { if (mpSignedIn()) mpPush(); });
  window.addEventListener('online', () => { if (mpSignedIn()) mpPush(); });
  window.addEventListener('ed-account', (e) => { if (e.detail.signedIn) mpRefresh(); else mpSignedOut(); });
});
