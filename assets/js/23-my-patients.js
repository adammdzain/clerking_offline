/* =======================================================
   MY PATIENTS (phase 2): signed-in doctors get a tab per patient, kept on their account
   (functions/api/patients) and opened on any device they sign in to.
   A patient = a snapshot of what ED Doc already saves for the open patient
   (17-session-restore.js fields, the clerking note, the serial chart of that RN).
   Opening a tab writes its snapshot into those same places and reloads through the
   "resume once" path the app update uses, so restoring is the code that already works.
   Autosave: every few seconds when something changed. Two devices editing one patient:
   the newest save wins, the replaced version is kept on the server (patient_history).
   localStorage ed_mp = { id, base, sent, at } for the tab open on this device (at = the account's last save).
   ======================================================= */
const MP_KEY = 'ed_mp';
const MP_PUSH_MS = 4000, MP_POLL_MS = 60000;
const MP_KEEP_DAYS = 5;   // the server deletes a patient this long after its last save (lib/session.js KEEP_MS)
const MP_WARN_DAYS = 4;   // tabs not saved for this long are listed under Patients > Deleted soon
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
  if (!res.ok) throw Object.assign(new Error((await res.json().catch(() => ({}))).error || 'server answered ' + res.status), { status: res.status });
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
// No fields and no note on the page, though the open patient's last save had some: the page was cleared
// (Start new patient, 12-hour expiry, wipe). Only its serial chart is left, and saving that alone would
// blank the patient on the account.
function mpPageCleared(st) {
  const snap = mpSnapshot();
  let sent = {};
  try { sent = JSON.parse(st.sent) || {}; } catch (e) {}
  return !snap.fields && !snap.note.trim() && !!(sent.fields || String(sent.note || '').trim());
}
function mpLabel(snap) {
  const v = (snap.fields && snap.fields.values) || {};
  return String(v.patientName || '').trim() || String(v.patientHospitalID || '').trim() || 'Unnamed patient';
}
function mpLd(snap) {
  // "LD 00123456" / "LD-00123456" are tracked too; the field itself keeps what was typed
  const id = String(((snap.fields && snap.fields.values) || {}).patientHospitalID || '').replace(/[\s-]+/g, '').toUpperCase();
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
  let gone = false;
  const id = st.id || Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
  try {
    mpSetStatus('Saving...');
    const r = await mpApi('/' + id, 'PUT', { label: mpLabel(snap), ld: mpLd(snap), data: snap, base: st.base || 0 });
    if ((mpState().id || '') !== (st.id || '')) return;   // switched or let go of the patient meanwhile: that page owns the state now
    mpSetState({ ...mpState(), id, base: r.version, sent: text });
    mpSetStatus('Saved');
    if (r.conflict) showToast('This patient was also changed on another device. Your version is saved; the other one is under Patients > Earlier versions.', 9000);
    if (!st.id) mpRefresh();
  } catch (e) {
    gone = e.status === 410;
    mpSetStatus(navigator.onLine ? 'Not saved: ' + e.message : 'Offline - saves when back online');
  } finally { mpBusy = false; }
  if (gone && !document.hidden) mpRefresh();   // discharged on another device: say so now, not at the next poll
}

// Another patient is about to go onto this page (Get from eHIS): save the open one, then let go of its
// tab, so it stays on the account as it was and the page is saved as a patient of its own.
async function mpLetGo() {
  if (!mpState().id && !mpBusy) return;
  for (let i = 0; mpBusy && i < 50; i++) await new Promise(r => setTimeout(r, 100));   // an autosave on its way
  await mpPush();
  mpSetState(null);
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

// Save the page first; true when nothing unsaved would be lost by leaving it (or the doctor agrees to lose it).
async function mpLeaveOk(what) {
  await mpPush();
  const st = mpState(), snap = mpSnapshot();
  return mpIsEmpty(snap) || (st.id && st.sent === mpText(snap)) ||
    confirm(`The patient on this page could not be saved to your account (offline?). ${what} anyway and lose the unsaved changes?`);
}

// Put a patient from the server on this page.
async function mpOpen(id, quiet, message) {
  if (!quiet && !(await mpLeaveOk('Switch'))) return;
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
  if (!(await mpLeaveOk('Start a new patient'))) return;
  mpClearLocal();
  mpReload(false);
}

// Start note in the Results tracker, for a patient the PC added from eHIS's ED list: their tab if they have one,
// else a new page filled from eHIS's details (after the reload, below).
async function mpStart(ld) {
  if (!(await mpLeaveOk('Start this note'))) return;
  await mpRefresh();
  const tab = mpList.find(p => p.ld === ld), item = rwState && rwState.items && rwState.items[ld];
  if (tab) return mpOpen(tab.id);
  if (!item) return;
  sessionStorage.setItem('ed_start_note', JSON.stringify({ ...item.demo, name: item.name || item.label || '', hospitalId: ld }));
  mpClearLocal();
  mpReload(false);
}

// Discharge: the tab goes at once and the toast offers Undo; the patient is deleted from the account
// 8 s later (or straight away if the page closes in between).
let mpPending = null;   // { id, label, timer }
function mpDelete(id) {
  const p = mpList.find(x => x.id === id);
  if (mpPending) mpFinishDischarge();
  const label = p ? p.label : 'this patient';
  mpPending = { id, label, timer: setTimeout(mpFinishDischarge, 8000) };
  mpRender();
  if (document.getElementById('mpModal')?.classList.contains('active')) mpRenderOld();
  showToast(`Discharged ${label}`, 8000, { label: 'Undo', run: () => {
    if (!mpPending || mpPending.id !== id) return;
    clearTimeout(mpPending.timer); mpPending = null;
    mpRender();
    if (document.getElementById('mpModal')?.classList.contains('active')) mpRenderOld();
    showToast(`Kept ${label}`, 2500);
  } });
}

function mpFinishDischarge() {
  if (!mpPending) return;
  const { id, timer } = mpPending;
  clearTimeout(timer); mpPending = null;
  mpDischargeNow(id);
}

async function mpDischargeNow(id) {
  mpBusy = true;   // no autosave of this patient while it is being deleted
  try { await mpApi('/' + id, 'DELETE'); } catch (e) { mpBusy = false; showToast('Could not remove: ' + e.message, 5000); mpRefresh(); return; }
  mpBusy = false;
  if (mpState().id === id) { mpClearLocal(); mpReload(false); return; }
  await mpRefresh();
  if (document.getElementById('mpModal')?.classList.contains('active')) mpRenderOld();
}

// Keep the tabs current; follow changes another device made to the open patient.
async function mpRefresh() {
  if (!mpSignedIn()) { mpList = []; mpRender(); return; }
  try { mpList = (await mpApi('')).patients; } catch (e) { mpRender(); return; }
  const st = mpState();
  const cur = st.id && mpList.find(x => x.id === st.id);
  if (st.id && !cur && !mpBusy) {
    // saved in the last 5 days = another device discharged it; else the server's 5-day deletion (KEEP_MS)
    const recent = st.at && Date.now() - st.at < MP_KEEP_DAYS * 86400000;
    const why = recent ? 'This patient was discharged on another device.'
      : `This patient is no longer on your account: deleted ${MP_KEEP_DAYS} days after its last save, or discharged on another device.`;
    const snap = mpSnapshot();
    if (!mpIsEmpty(snap) && mpText(snap) !== st.sent &&
        !confirm(`${why}\n\nThis page has changes that were not saved.\nOK: remove the patient from this page too.\nCancel: keep this page as a new patient.`)) {
      mpSetState(null); mpRender(); return;   // the next autosave gives it a tab of its own
    }
    showToast(why, 8000);
    mpClearLocal(); mpReload(false); return;
  }
  if (cur && cur.updatedAt !== st.at) mpSetState({ ...st, at: cur.updatedAt });   // the account's last save, for the message above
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
  if (bar.hidden) { document.querySelectorAll('[data-mp-dot]').forEach(d => { d.hidden = true; }); return; }
  const cur = mpState().id;
  const tabs = mpShown().map(p => `<span class="mp-tab${p.id === cur ? ' mp-cur' : ''}">
      <button type="button" role="tab" aria-selected="${p.id === cur}" data-on-click="mpOpen" data-args='${JSON.stringify([p.id])}' title="Last saved ${new Date(p.updatedAt).toLocaleString()} on ${rwEsc(p.device)}; deleted ${rwEsc(mpDate(mpDeletesAt(p)))} unless saved again"><span class="mp-dot ${mpColor(p.id)}" aria-hidden="true"></span>${rwEsc(p.label)}</button>
      <button type="button" class="mp-x" aria-label="Discharge ${rwEsc(p.label)}" data-on-click="mpDelete" data-args='${JSON.stringify([p.id])}'>&times;</button></span>`);
  // a page being written but not yet saved shows as its own tab
  const old = mpOld().length;
  const hist = document.getElementById('mpHistBtn'), oldBtn = document.getElementById('mpOldBtn');
  if (hist) hist.hidden = !cur;
  if (oldBtn) { oldBtn.hidden = !old; oldBtn.querySelector('span').textContent = `${old} deleted soon`; }
  if (!cur && !mpIsEmpty(mpSnapshot())) tabs.push(`<span class="mp-tab mp-cur"><button type="button" role="tab" aria-selected="true">${rwEsc(mpLabel(mpSnapshot()))} (saving)</button></span>`);
  // labels and device names are escaped (rwEsc); data-args only ever hold 32-hex ids
  document.getElementById('mpTabs').innerHTML = tabs.join('') || '<span class="mp-empty">No patients yet: start writing and this patient gets a tab.</span>';
  const curTab = document.querySelector('#mpTabs .mp-cur');
  if (curTab) document.getElementById('mpTabs').scrollLeft = curTab.offsetLeft - 12;   // the open patient's tab stays in view
  mpSetStatus(mpStatus);
  // the open patient's colour on the patient line too (header, phone strip)
  const curP = cur && mpShown().find(p => p.id === cur);
  document.querySelectorAll('[data-mp-dot]').forEach(d => { d.className = 'mp-dot' + (curP ? ' ' + mpColor(cur) : ''); d.hidden = !curP; });
}
// One of six colours per patient id (mp-c0..5 in index.html), the same on every device
const mpColor = (id) => 'mp-c' + (parseInt(String(id).slice(0, 6), 16) % 6 || 0);

// ---------- Patients window: earlier versions of the open patient + old tabs ----------
const mpShown = () => mpList.filter(p => !mpPending || p.id !== mpPending.id);   // a discharge waiting for Undo is hidden
const mpOld = () => mpShown().filter(p => Date.now() - p.updatedAt > MP_WARN_DAYS * 86400000);
const mpDeletesAt = (p) => p.updatedAt + MP_KEEP_DAYS * 86400000;
const mpDate = (ms) => new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

async function openMpModal(section) {
  const modal = document.getElementById('mpModal');
  modal.classList.add('active');
  openModalA11y(modal);
  document.getElementById('mpVersionView').hidden = true;
  mpRenderOld();
  await mpLoadVersions();
  if (section === 'old') document.getElementById('mpOldBox').scrollIntoView({ block: 'start' });
}

function closeMpModal() {
  const modal = document.getElementById('mpModal');
  modal.classList.remove('active');
  closeModalA11y(modal);
}

async function mpLoadVersions() {
  const box = document.getElementById('mpVersions'), id = mpState().id;
  document.getElementById('mpVersionsBox').hidden = !id;
  if (!id) return;
  box.textContent = 'Loading...';
  let v;
  try { v = (await mpApi('/' + id + '/history')).versions; } catch (e) { box.textContent = 'Could not load: ' + e.message; return; }
  // device names and note text are escaped (rwEsc); data-args hold numbers only
  box.innerHTML = v.length ? v.map(x => `<div class="mp-ver">
      <div style="flex:1; min-width:0;"><b>${rwEsc(mpDate(x.savedAt))}</b> - ${rwEsc(x.device)}<div class="mp-ver-note">${rwEsc(x.note || '(no note)')}</div></div>
      <button type="button" class="btn-secondary" data-on-click="mpViewVersion" data-args='${JSON.stringify([x.hid])}'><span>View</span></button>
      <button type="button" class="btn-secondary" data-on-click="mpRestoreVersion" data-args='${JSON.stringify([x.hid])}'><span>Restore</span></button></div>`).join('')
    : '<p style="font-size:13px; margin:0;">None. A version is kept here when another device saved over it, or when you restore an older one.</p>';
}

async function mpViewVersion(hid) {
  try {
    const v = await mpApi('/' + mpState().id + '/history/' + hid);
    document.getElementById('mpVersionTitle').textContent = `Note as saved ${mpDate(v.savedAt)} on ${v.device}`;
    document.getElementById('mpVersionNote').value = (v.data && v.data.note) || '';
    document.getElementById('mpVersionView').hidden = false;
    document.getElementById('mpVersionView').scrollIntoView({ block: 'nearest' });
  } catch (e) { showToast('Could not open that version: ' + e.message, 5000); }
}

function mpCopyVersionNote() {
  const t = document.getElementById('mpVersionNote');
  navigator.clipboard.writeText(t.value).then(() => showToast('Copied: paste it into the note where you need it.', 4000))
    .catch(() => { t.select(); document.execCommand('copy'); showToast('Copied.', 3000); });
}

// The current version is kept too, so a restore can itself be undone.
async function mpRestoreVersion(hid) {
  const id = mpState().id;
  if (!confirm('Put this earlier version back for this patient on every device?\n\nThe version on screen now is kept under Earlier versions.')) return;
  await mpPush();
  try {
    const v = await mpApi('/' + id + '/history/' + hid);
    const snap = v.data || {};
    await mpApi('/' + id, 'PUT', { label: mpLabel({ fields: snap.fields || null }), ld: mpLd({ fields: snap.fields || null }), data: snap, base: mpState().base || 0, keep: true });
    closeMpModal();
    mpOpen(id, true, `Restored the version saved ${mpDate(v.savedAt)}.`);
  } catch (e) { showToast('Could not restore: ' + e.message, 6000); }
}

function mpRenderOld() {
  const old = mpOld();
  document.getElementById('mpOldBox').hidden = !old.length;
  // labels escaped (rwEsc); data-args hold 32-hex ids only
  document.getElementById('mpOldList').innerHTML = old.map(p => `<div class="mp-ver">
      <div style="flex:1; min-width:0;"><b>${rwEsc(p.label)}</b> - last saved ${rwEsc(mpDate(p.updatedAt))}, deleted ${rwEsc(mpDate(mpDeletesAt(p)))}</div>
      <button type="button" class="btn-secondary" data-on-click="mpKeep" data-args='${JSON.stringify([p.id])}'><span>Keep ${MP_KEEP_DAYS} more days</span></button>
      <button type="button" class="btn-secondary" data-on-click="mpDelete" data-args='${JSON.stringify([p.id])}'><span>Discharge</span></button></div>`).join('');
}

// A patient staying longer (ward, handover): save it again unchanged, so the 5-day deletion starts over.
async function mpKeep(id) {
  try {
    const p = await mpApi('/' + id);
    const r = await mpApi('/' + id, 'PUT', { label: p.label, ld: p.ld, data: p.data, base: p.version });
    const st = mpState();
    if (st.id === id && st.base === p.version) mpSetState({ ...st, base: r.version });   // open here: its next save is not a conflict
    showToast(r.conflict ? 'Kept, but this patient was also changed on another device just now: check Patients > Earlier versions.'
      : `Kept ${p.label} until ${mpDate(Date.now() + MP_KEEP_DAYS * 86400000)}.`, r.conflict ? 9000 : 4000);
  } catch (e) { showToast('Could not keep the patient: ' + e.message, 5000); }
  await mpRefresh();
  mpRenderOld();
}

async function mpDischargeOld() {
  const old = mpOld();
  if (!old.length || !confirm(`Discharge all ${old.length} patients not saved for ${MP_WARN_DAYS} days now?\n\nThey are removed from your account on every device. This cannot be undone.`)) return;
  const cur = mpState().id;
  for (const p of old) { try { await mpApi('/' + p.id, 'DELETE'); } catch (e) { showToast('Could not remove ' + p.label + ': ' + e.message, 5000); } }
  if (old.some(p => p.id === cur)) { mpClearLocal(); mpReload(false); return; }
  await mpRefresh();
  mpRenderOld();
}

// Signed out (button, 30-minute rule, another tab): the account's patient leaves this device.
function mpSignedOut() {
  mpList = [];
  if (mpState().id) { mpClearLocal(); mpReload(false); } else mpRender();
}

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => {
  if (!document.getElementById('mpBar')) return;
  const modal = document.getElementById('mpModal');
  bindBackdropClose(modal, closeMpModal);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('active') && !isTypingInField()) closeMpModal();
  });
  // After the resume question: a blank page (Start new patient, 12-hour expiry, wipe) is not that tab any more.
  const settle = setInterval(() => {
    if (window.edDocRestorePending) return;
    clearInterval(settle);
    if (mpState().id && mpPageCleared(mpState())) mpSetState(null);   // before its serial chart is loaded below
    const st = mpState();
    // the opened patient's serial chart is the one the Serial Chart form shows, whatever RN Demographic has
    if (st.id && typeof st.serialRn === 'string' && !serialState) serialState = loadSerialChart(st.serialRn);
    if (st.id && mpIsEmpty(mpSnapshot())) mpSetState(null);
    let start = null;
    try { start = JSON.parse(sessionStorage.getItem('ed_start_note')); sessionStorage.removeItem('ed_start_note'); } catch (e) {}
    if (start && mpSignedIn() && mpIsEmpty(mpSnapshot())) fillEhisDemographics(start);   // mpStart
    mpRefresh();
  }, 300);
  setInterval(() => { if (mpSignedIn()) mpPush(); }, MP_PUSH_MS);
  setInterval(() => { if (!document.hidden && mpSignedIn()) mpRefresh(); }, MP_POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!mpSignedIn()) return; if (document.hidden) mpPush(); else mpRefresh(); });
  window.addEventListener('pagehide', () => {
    if (mpPending) {   // closing within the Undo seconds: the discharge still happens
      fetch('./api/patients/' + mpPending.id, { method: 'DELETE', keepalive: true, credentials: 'same-origin', headers: { 'x-eddoc': '1' } }).catch(() => {});
      clearTimeout(mpPending.timer); mpPending = null;
    }
    if (mpSignedIn()) mpPush();
  });
  window.addEventListener('online', () => { if (mpSignedIn()) mpPush(); });
  window.addEventListener('ed-account', (e) => { if (e.detail.signedIn) mpRefresh(); else mpSignedOut(); });
});
