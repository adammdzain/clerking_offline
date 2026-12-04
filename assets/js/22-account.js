/* =======================================================
   ACCOUNT (phase 1 of "My patients"): optional Google sign-in. ED Doc works exactly the same
   without it. The server (functions/api/auth) keeps the session in an HttpOnly cookie; this file
   only shows the state, starts sign-in/out and runs the shared-PC idle rule:
   - own device (phone): stays signed in (180 days, renewed on use);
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
  if (a) localStorage.setItem(ACCT_KEY, JSON.stringify({ email: a.email, name: a.name || '', trusted: !!a.trusted }));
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

function acctFirstName(a) { return (a.name || a.email).split(/[\s@]/)[0]; }

function acctRender() {
  const a = acctGet();
  const btn = document.getElementById('accountBtn');
  if (btn) {
    btn.querySelector('span').textContent = a ? acctFirstName(a) : 'Sign in';
    btn.title = a ? `Signed in as ${a.email}` + (a.trusted ? '' : ' (shared PC: signs out after 30 min without use)') : 'Sign in with Google (optional)';
  }
  const modal = document.getElementById('accountModal');
  if (!modal || !modal.classList.contains('active')) return;
  document.getElementById('acctOutBox').hidden = !!a;
  document.getElementById('acctInBox').hidden = !a;
  if (a) {
    document.getElementById('acctWho').textContent = `${a.name ? a.name + ' - ' : ''}${a.email}`;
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
  if (acctGet()) acctCheck().then(() => { acctRender(); if (acctGet()) acctLoadSessions(); });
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
