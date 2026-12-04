// ED Doc accounts: Google sign-in (OAuth code flow, done here on the server: no Google script in
// the app, the client secret never reaches a browser).
//   GET  /api/auth/start?trust=1|0  -> Google's account chooser (trust=1: "my own device")
//   GET  /api/auth/callback         -> back from Google: session cookie, then ED Doc
//   GET  /api/auth/me               -> { email, name, trusted } or 401
//   GET  /api/auth/sessions         -> this account's signed-in devices
//   POST /api/auth/logout           -> this device;  POST /api/auth/logout-all -> every device
// Settings (Pages env, never in the repo): GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (secret),
// ALLOWED_EMAILS (comma list: who may have an account).
import { COOKIE, json, randomToken, sha256, readCookie, sessionCookie, clearCookie, deviceName, audit, getSession,
  TRUSTED_MS, SHARED_MAX_MS } from '../../../lib/session.js';

const STATE_COOKIE = 'ed_oauth';
const back = (origin, hash, cookies = []) => {
  const h = new Headers({ location: origin + '/#' + hash, 'cache-control': 'no-store' });
  for (const c of cookies) h.append('set-cookie', c);
  return new Response(null, { status: 302, headers: h });
};
const allowed = (env, email) => String(env.ALLOWED_EMAILS || '').toLowerCase().split(/[\s,]+/).filter(Boolean).includes(email);

// Google's id_token, received straight from Google's token endpoint over TLS, needs no signature
// check (OpenID Connect Core 3.1.3.7); its claims are still checked.
function idClaims(idToken, env, now) {
  let c;
  try { c = JSON.parse(atob(String(idToken).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch (e) { return null; }
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(c.iss)) return null;
  if (c.aud !== env.GOOGLE_CLIENT_ID || !(c.exp * 1000 > now)) return null;
  if (c.email_verified !== true || typeof c.email !== 'string') return null;
  return { email: c.email.toLowerCase(), name: String(c.name || '').slice(0, 100) };
}

export async function onRequest({ request, env, params }) {
  const url = new URL(request.url);
  const origin = url.origin;
  const route = (params.path || []).join('/');
  const method = request.method;
  const now = Date.now();
  if (!env.DB || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return json({ error: 'accounts are not set up on this site' }, 503);

  if (route === 'start' && method === 'GET') {
    const state = randomToken();
    const trust = url.searchParams.get('trust') === '1' ? '1' : '0';
    const google = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    google.search = new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID, redirect_uri: origin + '/api/auth/callback', response_type: 'code',
      scope: 'openid email profile', state, prompt: 'select_account',
    });
    return new Response(null, { status: 302, headers: {
      location: google.href, 'cache-control': 'no-store',
      'set-cookie': `${STATE_COOKIE}=${state}.${trust}; Path=/api/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
    } });
  }

  if (route === 'callback' && method === 'GET') {
    const [state, trust] = readCookie(request, STATE_COOKIE).split('.');
    const done = clearCookie(STATE_COOKIE, '/api/auth');
    if (url.searchParams.get('error')) return back(origin, 'signin=cancelled', [done]);
    if (!state || state !== url.searchParams.get('state')) return back(origin, 'signin=expired', [done]);
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code: url.searchParams.get('code') || '', client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET, redirect_uri: origin + '/api/auth/callback', grant_type: 'authorization_code' }),
    });
    const claims = res.ok ? idClaims((await res.json()).id_token, env, now) : null;
    if (!claims) return back(origin, 'signin=failed', [done]);
    const device = deviceName(request);
    if (!allowed(env, claims.email)) {
      await audit(env, null, 'refused ' + claims.email, device);
      return back(origin, 'signin=notallowed', [done]);
    }
    await env.DB.prepare('INSERT INTO users (email, name, created_at) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET name = excluded.name')
      .bind(claims.email, claims.name, now).run();
    const user = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(claims.email).first();
    const token = randomToken(), trusted = trust === '1';
    await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, trusted, device, created_at, last_seen, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(await sha256(token), user.id, trusted ? 1 : 0, device, now, now, now + (trusted ? TRUSTED_MS : SHARED_MAX_MS)).run();
    await audit(env, user.id, trusted ? 'sign-in (own device)' : 'sign-in (shared PC)', device);
    return back(origin, 'signin=ok', [done, sessionCookie(token, trusted)]);
  }

  // everything below needs a session; POSTs also need ED Doc's header (a cross-site form can't send it)
  if (method === 'POST' && request.headers.get('x-eddoc') !== '1') return json({ error: 'bad request' }, 400);
  const s = await getSession(request, env, now);
  if (!s) return json({ error: 'signed out' }, 401, readCookie(request, COOKIE) ? { 'set-cookie': clearCookie() } : {});

  if (route === 'me' && method === 'GET') {
    // the own device's cookie is renewed with each visit, so it only lapses after 180 days unused
    return json({ email: s.email, name: s.name, trusted: s.trusted }, 200, s.trusted ? { 'set-cookie': sessionCookie(readCookie(request, COOKIE), true) } : {});
  }
  if (route === 'sessions' && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT token_hash, trusted, device, created_at, last_seen FROM sessions WHERE user_id = ? ORDER BY last_seen DESC')
      .bind(s.userId).all();
    return json({ sessions: results.map(r => ({ device: r.device, trusted: !!r.trusted, since: r.created_at, lastSeen: r.last_seen, current: r.token_hash === s.hash })) });
  }
  if (route === 'logout' && method === 'POST') {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(s.hash).run();
    await audit(env, s.userId, 'sign-out', s.device);
    return json({ ok: true }, 200, { 'set-cookie': clearCookie() });
  }
  if (route === 'logout-all' && method === 'POST') {
    await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(s.userId).run();
    await audit(env, s.userId, 'sign-out everywhere', s.device);
    return json({ ok: true }, 200, { 'set-cookie': clearCookie() });
  }
  return json({ error: 'not found' }, 404);
}
