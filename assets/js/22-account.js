/* =======================================================
   ACCOUNT (phase 1 of "My patients"): optional Google sign-in. ED Doc works exactly the same
   without it. The server (functions/api/auth) keeps the session in an HttpOnly cookie; this file
   only shows the state, starts sign-in/out and runs the shared-PC idle rule:
   - own device (phone): stays signed in (30 days, renewed on use);
   - shared PC: signed out after 30 min without use (here AND on the server) and when Chrome closes.
   localStorage ed_account = { email, name, trusted } (no secret) so the header works offline.
   ======================================================= */
const ACCT_KEY = 'ed_account';
const ACCT_ACTIVE = 'ed_account_active';   // last keyboard/mouse/touch use, shared by this browser's tabs
const ACCT_IDLE_MS = 30 * 60 * 1000;
let acctLastPing = 0;

function acctGet() { try { return JSON.parse(localStorage.getItem(ACCT_KEY)) || null; } catch (e) { return null; } }
function acctSet(a) {
  const was = !!acctGet();
  if (a) localStorage.setItem(ACCT_KEY, JSON.stringify({ email: a.email || '', username: a.username || '', name: a.name || '', trusted: !!a.trusted, admin: !!a.admin }));
  else localStorage.removeItem(ACCT_KEY);
  acctRender();
  // My patients (23-my-patients.js) shows its tabs, or takes the account's patient off this device
  if (was !== !!a) window.dispatchEvent(new CustomEvent('ed-account', { detail: { signedIn: !!a } }));
}

async function acctApi(path, method = 'GET') {
  const res = await fetch('./api/auth/' + path, { method, cache: 'no-store', credentials: 'same-origin', headers: method === 'POST' ? { 'x-eddoc': '1' } : {} });
  if (res.status === 401) { acctSet(null); return null; }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'server answered ' + res.status);
  return res.json();
}

// Ask the server who is signed in. Offline: keep what we knew.
async function acctCheck() {
  try { const me = await acctApi('me'); if (me) acctSet(me); acctLastPing = Date.now(); }
  catch (e) { /* offline or server problem: header keeps the cached state */ }
}

function acctFirstName(a) { return (a.name || a.email || a.username).replace(/^dr\.?\s+/i, '').split(/[\s@]/)[0]; }
function acctId(a) { return a.email || 'ID ' + a.username; }

function acctRender() {
  const a = acctGet();
  const btn = document.getElementById('accountBtn');
  if (btn) {
    btn.querySelector('span').textContent = a ? acctFirstName(a) : 'Sign in';
    btn.title = a ? `Signed in as ${acctId(a)}` + (a.trusted ? '' : ' (shared PC: signs out after 30 min without use)') : 'Sign in (optional)';
  }
  const modal = document.getElementById('accountModal');
  if (!modal || !modal.classList.contains('active')) return;
  document.getElementById('acctOutBox').hidden = !!a;
  document.getElementById('acctPwBox').hidden = !!a;
  document.getElementById('acctAdminBox').hidden = !(a && a.admin);
  document.getElementById('acctInBox').hidden = !a;
  if (a) {
    document.getElementById('acctWho').textContent = `${a.name ? a.name + ' - ' : ''}${acctId(a)}`;
    document.getElementById('acctKind').textContent = a.trusted
      ? 'This is your own device: you stay signed in.'
      : 'Shared PC: you are signed out after 30 minutes without use, and when Chrome is closed.';
  }
}

function openAccountModal() {
  const modal = document.getElementById('accountModal');
  modal.classList.add('active');
  openModalA11y(modal);
  acctRender();
  if (acctGet()) acctCheck().then(() => { acctRender(); if (acctGet()) { acctLoadSessions(); acctLoadTracker(); } if ((acctGet() || {}).admin) acctAdminLoad(); });
}

// Results tracker status for this account: which work PC runs it and when it last checked in
async function acctLoadTracker() {
  const out = document.getElementById('acctTracker'), stop = document.getElementById('acctTrackerStop');
  stop.hidden = true;
  out.style.color = '';
  let t;
  try { t = await rwApi('pc'); } catch (e) { out.textContent = 'Results tracker: could not check (' + e.message + ').'; return; }
  if (!t || !t.linked) { out.textContent = 'Results tracker: Off.'; return; }
  const seen = t.lastSeen ? new Date(t.lastSeen) : null;
  const when = !seen ? 'no check yet'
    : 'last check ' + (seen.toDateString() === new Date().toDateString() ? '' : seen.toLocaleDateString('en-GB') + ' ') + seen.toTimeString().slice(0, 5);
  // the PC checks every 5 minutes; well over that means its task is not running (PC off, helper removed)
  const late = seen && Date.now() - t.lastSeen > 20 * 60 * 1000 ? ' - not checking now (PC off?)' : '';
  // the PC's link ends 30 days after Set up on this PC (functions/api/watch): say when, and warn near the end
  const ends = t.expiresAt ? new Date(t.expiresAt) : null, soon = ends && t.expiresAt - Date.now() < 3 * 86400000;
  const until = !ends ? '' : soon ? ` Link ends ${ends.toLocaleDateString('en-GB')}: press Set up on this PC on the work PC to renew it.`
    : ` Linked until ${ends.toLocaleDateString('en-GB')}.`;
  const spare = rwBackupInfo(t.backup);
  out.textContent = `Results tracker: On - ${t.pc || 'work PC'}, ${when}${late}.${until}${spare.text}`;
  out.style.color = soon || spare.bad ? 'var(--danger, #dc2626)' : '';
  stop.hidden = false;
}

// From any device: unlinks the account's PC on the server, so it stops checking and notifying at once.
// (That PC's task then exits on its next start without contacting eHIS.)
async function acctStopTracker() {
  if (!confirm('Stop the results tracker, on the backup PC too? You can start it again on a work PC: Results tracker > Set up on this PC.')) return;
  try { await rwApi('pc', 'DELETE'); showToast('Results tracker stopped.', 4000); }
  catch (e) { showToast('Could not stop: ' + e.message, 6000); }
  acctLoadTracker();
}

function closeAccountModal() {
  const modal = document.getElementById('accountModal');
  modal.classList.remove('active');
  closeModalA11y(modal);
}

function acctSignIn(trust) {
  if (!navigator.onLine) { showToast('Signing in needs the internet.', 4000); return; }
  location.href = './api/auth/start?trust=' + (trust ? '1' : '0');
}

// ID + password. A temporary password from the admin must be replaced first (the server answers
// 403 mustChange; the New password boxes then show and the next press sends them too).
async function acctPost(path, body) {
  const res = await fetch('./api/auth/' + path, { method: 'POST', cache: 'no-store', credentials: 'same-origin',
    headers: { 'x-eddoc': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function acctPwSignIn(trust) {
  if (!navigator.onLine) { showToast('Signing in needs the internet.', 4000); return; }
  const v = id => document.getElementById(id).value;
  const body = { username: v('acctUser').trim(), password: v('acctPw'), trust: !!trust };
  if (!body.username || !body.password) { showToast('Enter your ID and password.', 4000); return; }
  const changing = !document.getElementById('acctNewPw').hidden;
  if (changing) {
    if (v('acctNewPw') !== v('acctNewPw2')) { showToast('The two new passwords are not the same.', 5000); return; }
    body.newPassword = v('acctNewPw');
  }
  let r;
  try { r = await acctPost('login', body); } catch (e) { showToast('Could not reach ED Doc: ' + e.message, 5000); return; }
  if (r.data.mustChange) {
    document.querySelectorAll('#acctPwBox .acct-new').forEach(el => { el.hidden = false; });
    if (!changing) document.getElementById('acctNewPw').focus();
  }
  if (r.status !== 200) { showToast(r.data.error || 'Sign-in failed (' + r.status + ').', 7000); return; }
  document.querySelectorAll('#acctPwBox input').forEach(el => { el.value = ''; });
  document.querySelectorAll('#acctPwBox .acct-new').forEach(el => { el.hidden = true; });
  acctTouch();
  await acctCheck();
  const a = acctGet();
  if (a) { showToast(`Signed in as ${acctId(a)}.`, 4000); acctLoadSessions(); }
}

// Admin: make, reset and remove ID + password accounts. A temporary password is shown once.
async function acctAdminLoad() {
  const box = document.getElementById('acctAdminList');
  try {
    const r = await acctApi('admin/users');
    if (!r) return;
    box.innerHTML = r.users.map(u => `<li><b>${rwEsc(u.username)}</b> - ${rwEsc(u.name)}, ${u.locked ? 'locked, ' : ''}${u.mustChange ? 'not signed in yet' : u.lastLogin ? 'last sign-in ' + acctAgo(u.lastLogin) : ''}
      <button type="button" class="btn-secondary" style="padding:2px 8px; font-size:12px;" data-on-click="acctAdminReset" data-args='${rwEsc(JSON.stringify([u.username]))}'>Reset password</button>
      <button type="button" class="btn-secondary" style="padding:2px 8px; font-size:12px;" data-on-click="acctAdminRemove" data-args='${rwEsc(JSON.stringify([u.username]))}'>Remove</button></li>`).join('') || '<li>No ID accounts yet.</li>';
  } catch (e) { box.textContent = 'Could not load the accounts: ' + e.message; }
}

function acctAdminShow(text) { const el = document.getElementById('acctAdminOut'); el.textContent = text; el.hidden = !text; }

async function acctAdminCreate() {
  const user = document.getElementById('acctMkUser'), name = document.getElementById('acctMkName');
  const r = await acctPost('admin/create', { username: user.value, name: name.value });
  if (r.status !== 200) { showToast(r.data.error || 'Could not make the account (' + r.status + ').', 6000); return; }
  user.value = ''; name.value = '';
  acctAdminShow(`ID: ${r.data.username}\nTemporary password: ${r.data.password}\nGive both to the doctor. They choose their own password at first sign-in. This is shown only once.`);
  acctAdminLoad();
}

async function acctAdminReset(username) {
  if (!confirm(`Reset the password of ${username}? They are signed out everywhere and get a new temporary password.`)) return;
  const r = await acctPost('admin/reset', { username });
  if (r.status !== 200) { showToast(r.data.error || 'Could not reset (' + r.status + ').', 6000); return; }
  acctAdminShow(`ID: ${r.data.username}\nNew temporary password: ${r.data.password}\nShown only once.`);
  acctAdminLoad();
}

async function acctAdminRemove(username) {
  if (!confirm(`Remove the ID ${username}? They are signed out and can no longer sign in. Their patients, results tracker and notifications are deleted too. This cannot be undone.`)) return;
  const r = await acctPost('admin/remove', { username });
  if (r.status !== 200) { showToast(r.data.error || 'Could not remove (' + r.status + ').', 6000); return; }
  acctAdminShow('');
  acctAdminLoad();
}

async function acctSignOut(quiet) {
  if (typeof mpPush === 'function') await mpPush();   // the open patient's last changes go to the account first
  try { await acctApi('logout', 'POST'); } catch (e) { /* offline: the server's own 30-min rule ends it */ }
  acctSet(null);
  if (!quiet) showToast('Signed out.', 3000);
}

async function acctSignOutAll() {
  if (!confirm('Sign out on every device, including your phone?')) return;
  try { await acctApi('logout-all', 'POST'); acctSet(null); showToast('Signed out on every device.', 4000); }
  catch (e) { showToast('Could not sign out everywhere: ' + e.message, 5000); }
}

function acctAgo(ms) {
  const min = Math.round((Date.now() - ms) / 60000);
  return min < 1 ? 'now' : min < 60 ? `${min} min ago` : min < 48 * 60 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} days ago`;
}

async function acctLoadSessions() {
  const box = document.getElementById('acctSessions');
  try {
    const r = await acctApi('sessions');
    if (!r) return;
    // device names come from our server but are escaped anyway (rwEsc, 21-results-watch.js)
    box.innerHTML = r.sessions.map(s => `<li>${rwEsc(s.device)} - ${s.trusted ? 'own device' : 'shared PC'}, last used ${acctAgo(s.lastSeen)}${s.current ? ' <b>(this one)</b>' : ''}</li>`).join('');
  } catch (e) { box.textContent = 'Could not load the list: ' + e.message; }
}

// Shared PC idle rule. Activity is stamped (at most every 15 s) by any tab of this browser.
function acctTouch() {
  const now = Date.now();
  if (now - (+localStorage.getItem(ACCT_ACTIVE) || 0) > 15000) localStorage.setItem(ACCT_ACTIVE, String(now));
}
function acctIdleTick() {
  const a = acctGet();
  if (!a || a.trusted) return;
  const idle = Date.now() - (+localStorage.getItem(ACCT_ACTIVE) || 0);
  if (idle > ACCT_IDLE_MS) { acctSignOut(true); showToast('Signed out after 30 minutes without use.', 8000); return; }
  // in use: keep the server's 30-min clock from running out while the doctor types offline-only screens
  if (idle < 5 * 60000 && Date.now() - acctLastPing > 5 * 60000) acctCheck();
}

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', () => {
  const modal = document.getElementById('accountModal');
  if (!modal) return;
  bindBackdropClose(modal, closeAccountModal);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('active') && !isTypingInField()) closeAccountModal();
  });
  // back from Google
  const m = /^#signin=(ok|cancelled|expired|failed|notallowed)$/.exec(location.hash);
  if (m) {
    history.replaceState(null, '', location.pathname + location.search);
    const msg = { ok: '', cancelled: 'Sign-in cancelled.', expired: 'Sign-in took too long - please try again.',
      failed: 'Google sign-in failed - please try again.', notallowed: 'This Google account is not allowed to use ED Doc accounts.' }[m[1]];
    if (m[1] === 'ok') { acctTouch(); acctCheck().then(() => { const a = acctGet(); if (a) showToast(`Signed in as ${a.email}.`, 4000); }); }
    else showToast(msg, 6000);
  } else if (acctGet()) acctCheck();
  acctRender();
  for (const ev of ['pointerdown', 'keydown', 'touchstart', 'wheel']) document.addEventListener(ev, acctTouch, { passive: true, capture: true });
  acctIdleTick();
  setInterval(acctIdleTick, 60000);
  window.addEventListener('storage', (e) => {   // signed in/out in another tab
    if (e.key !== ACCT_KEY) return;
    acctRender();
    if (!!e.oldValue !== !!e.newValue) window.dispatchEvent(new CustomEvent('ed-account', { detail: { signedIn: !!e.newValue } }));
  });
});
