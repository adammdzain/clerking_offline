// ED Doc accounts: sessions shared by every /api route that needs a signed-in doctor.
// Cookie ed_session = 32 random bytes (base64url); D1 keeps only its SHA-256.
export const COOKIE = 'ed_session';
export const IDLE_MS = 30 * 60 * 1000;               // shared PC: signed out after 30 min without use
export const TRUSTED_MS = 30 * 24 * 3600 * 1000;     // own device: 30 days, renewed on use
export const SHARED_MAX_MS = 12 * 3600 * 1000;       // shared PC: a shift at most, even if kept busy

export const KEEP_MS = 5 * 24 * 3600 * 1000;         // a patient is deleted 5 days after its last save

export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
});

export const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const randomToken = () => b64u(crypto.getRandomValues(new Uint8Array(32)));
export async function sha256(text) {
  return b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}

export function readCookie(request, name) {
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

// Max-Age only for the doctor's own device: a shared PC's cookie dies with the browser.
export function sessionCookie(token, trusted) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax` + (trusted ? `; Max-Age=${TRUSTED_MS / 1000}` : '');
}
export const clearCookie = (name = COOKIE, path = '/') => `${name}=; Path=${path}; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export function deviceName(request) {
  const ua = request.headers.get('user-agent') || '';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Windows NT 6\.1/.test(ua) ? 'Windows 7'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Unknown';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'browser';
  return `${browser} on ${os}`;
}

// Who may hold an account: comma list in a Pages setting (ALLOWED_EMAILS, ADMIN_EMAILS).
export const listed = (list, email) => String(list || '').toLowerCase().split(/[\s,]+/).filter(Boolean).includes(email);

// May this account still be used? row: { email, username (its logins row, null when the admin removed the ID) }.
// Asked on every request, of the doctor's devices and of the linked PC.
export const accountAllowed = (env, row) => (row.email.startsWith('user:') ? !!row.username : listed(env.ALLOWED_EMAILS, row.email));

export const audit = (env, userId, event, device) =>
  env.DB.prepare('INSERT INTO audit (user_id, at, event, device) VALUES (?, ?, ?, ?)').bind(userId, Date.now(), event, device).run();

// The signed-in doctor for this request, or null. Expired/idle sessions are deleted here, so the
// server enforces the 30-minute rule even when the page's own timer never ran (PC switched off).
// A Google account taken off ALLOWED_EMAILS, or an ID the admin removed, is signed out everywhere
// on its next request instead of keeping its sessions until they expire.
export async function getSession(request, env, now = Date.now()) {
  const token = readCookie(request, COOKIE);
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const hash = await sha256(token);
  const row = await env.DB.prepare(
    'SELECT s.token_hash, s.user_id, s.trusted, s.device, s.last_seen, s.expires_at, u.email, u.name, l.username FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN logins l ON l.user_id = u.id WHERE s.token_hash = ?'
  ).bind(hash).first();
  if (!row) return null;
  if (!accountAllowed(env, row)) {
    await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(row.user_id).run();
    await audit(env, row.user_id, 'signed out everywhere: account no longer allowed', row.device);
    return null;
  }
  if (now > row.expires_at || (!row.trusted && now - row.last_seen > IDLE_MS)) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(hash).run();
    await audit(env, row.user_id, row.trusted ? 'expired' : 'idle sign-out', row.device);
    return null;
  }
  if (now - row.last_seen > 60 * 1000) {   // at most one write a minute per session
    const expires = row.trusted ? now + TRUSTED_MS : row.expires_at;
    await env.DB.prepare('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE token_hash = ?').bind(now, expires, hash).run();
  }
  await purgeOld(env, now);
  return { hash, userId: row.user_id, email: row.email, name: row.name, trusted: !!row.trusted, device: row.device, lastSeen: row.last_seen };
}

// Patients are deleted KEEP_MS after their last save, with their earlier versions; so are
// results-tracker checks that old and expired sessions. Pages has no timer, so this runs from
// requests (any signed-in page, and the work PC's 5-minute check), at most every 5 minutes per
// server instance. Reads also skip anything past KEEP_MS, so nothing older is ever served.
let lastPurge = 0;
export async function purgeOld(env, now = Date.now(), force = false) {
  if (!force && now - lastPurge < 5 * 60 * 1000) return;
  lastPurge = now;
  const cutoff = now - KEEP_MS;
  try {
    const { results } = await env.DB.prepare('SELECT id, user_id FROM patients WHERE updated_at < ? LIMIT 200').bind(cutoff).all();
    for (const p of results) {
      await env.DB.prepare('DELETE FROM patient_history WHERE patient_id = ?').bind(p.id).run();
      await env.DB.prepare('DELETE FROM patients WHERE id = ? AND updated_at < ?').bind(p.id, cutoff).run();
      await audit(env, p.user_id, 'patient ' + p.id + ' deleted: 5 days since its last save', 'server');
    }
    await env.DB.prepare('DELETE FROM watch_state WHERE at < ?').bind(cutoff).run();
    await env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now).run();
    await purgePhone(env, now);
  } catch (e) { lastPurge = 0; }   // try again on the next request
}

// Phone orders: an ED list is dropped 10 minutes after it was asked for, an order's record after a day.
export const LIST_KEEP_MS = 10 * 60 * 1000;
export const purgePhone = (env, now) => env.DB.prepare("DELETE FROM phone_jobs WHERE (kind != 'order' AND created_at < ?) OR created_at < ?")
  .bind(now - LIST_KEEP_MS, now - 24 * 3600 * 1000).run();

// Everything an account holds except its sign-in and audit rows (used when the admin removes an ID).
export async function wipeUserData(env, userId) {
  for (const sql of [
    'DELETE FROM patient_history WHERE patient_id IN (SELECT id FROM patients WHERE user_id = ?)',
    'DELETE FROM patients WHERE user_id = ?', 'DELETE FROM watchers WHERE user_id = ?', 'DELETE FROM watch_state WHERE user_id = ?',
    'DELETE FROM watch_seen WHERE user_id = ?', 'DELETE FROM watch_hidden WHERE user_id = ?', 'DELETE FROM push_subs WHERE user_id = ?',
    'DELETE FROM passkeys WHERE user_id = ?', 'DELETE FROM phone_jobs WHERE user_id = ?', 'DELETE FROM phone_pc WHERE user_id = ?', 'DELETE FROM sessions WHERE user_id = ?',
  ]) await env.DB.prepare(sql).bind(userId).run();
}
