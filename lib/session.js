// ED Doc accounts: sessions shared by every /api route that needs a signed-in doctor.
// Cookie ed_session = 32 random bytes (base64url); D1 keeps only its SHA-256.
export const COOKIE = 'ed_session';
export const IDLE_MS = 30 * 60 * 1000;               // shared PC: signed out after 30 min without use
export const TRUSTED_MS = 180 * 24 * 3600 * 1000;    // own device: 180 days, renewed on use
export const SHARED_MAX_MS = 12 * 3600 * 1000;       // shared PC: a shift at most, even if kept busy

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

export const audit = (env, userId, event, device) =>
  env.DB.prepare('INSERT INTO audit (user_id, at, event, device) VALUES (?, ?, ?, ?)').bind(userId, Date.now(), event, device).run();

// The signed-in doctor for this request, or null. Expired/idle sessions are deleted here, so the
// server enforces the 30-minute rule even when the page's own timer never ran (PC switched off).
export async function getSession(request, env, now = Date.now()) {
  const token = readCookie(request, COOKIE);
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const hash = await sha256(token);
  const row = await env.DB.prepare(
    'SELECT s.token_hash, s.user_id, s.trusted, s.device, s.last_seen, s.expires_at, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?'
  ).bind(hash).first();
  if (!row) return null;
  if (now > row.expires_at || (!row.trusted && now - row.last_seen > IDLE_MS)) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(hash).run();
    await audit(env, row.user_id, row.trusted ? 'expired' : 'idle sign-out', row.device);
    return null;
  }
  if (now - row.last_seen > 60 * 1000) {   // at most one write a minute per session
    const expires = row.trusted ? now + TRUSTED_MS : row.expires_at;
    await env.DB.prepare('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE token_hash = ?').bind(now, expires, hash).run();
  }
  return { hash, userId: row.user_id, email: row.email, name: row.name, trusted: !!row.trusted, device: row.device, lastSeen: row.last_seen };
}
