// ED Doc accounts: Google sign-in (OAuth code flow, done here on the server: no Google script in
// the app, the client secret never reaches a browser).
//   GET  /api/auth/start?trust=1|0  -> Google's account chooser (trust=1: "my own device")
//   GET  /api/auth/callback         -> back from Google: session cookie, then ED Doc
//   GET  /api/auth/me               -> { email, name, trusted } or 401
//   GET  /api/auth/sessions         -> this account's signed-in devices
//   POST /api/auth/logout           -> this device;  POST /api/auth/logout-all -> every device
//   POST /api/auth/login { username, password, trust, newPassword? }  ID + password sign-in;
//        403 { mustChange } until a temporary password is replaced; 5 wrong = locked 15 min
//   Admin (Google accounts in ADMIN_EMAILS): GET admin/users, POST admin/create { username, name },
//        POST admin/reset { username } and admin/remove { username } (its patients are deleted too)
// Settings (Pages env, never in the repo): GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (secret),
// ALLOWED_EMAILS (comma list: who may have an account), ADMIN_EMAILS (who makes ID + password accounts).
import { COOKIE, json, randomToken, sha256, readCookie, sessionCookie, clearCookie, deviceName, audit, getSession,
  listed, wipeUserData, TRUSTED_MS, SHARED_MAX_MS } from '../../../lib/session.js';
import { hashPassword, checkPassword, DUMMY_HASH, tempPassword, MIN_LENGTH, USERNAME } from '../../../lib/password.js';

const STATE_COOKIE = 'ed_oauth';
const back = (origin, hash, cookies = []) => {
  const h = new Headers({ location: origin + '/#' + hash, 'cache-control': 'no-store' });
  for (const c of cookies) h.append('set-cookie', c);
  return new Response(null, { status: 302, headers: h });
};
const allowed = (env, email) => listed(env.ALLOWED_EMAILS, email);
const LOCK_AFTER = 5, LOCK_MS = 15 * 60 * 1000;
async function startSession(env, userId, trusted, device, now) {
  const token = randomToken();
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, trusted, device, created_at, last_seen, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(await sha256(token), userId, trusted ? 1 : 0, device, now, now, now + (trusted ? TRUSTED_MS : SHARED_MAX_MS)).run();
  await audit(env, userId, trusted ? 'sign-in (own device)' : 'sign-in (shared PC)', device);
  return sessionCookie(token, trusted);
}
const body = async (request) => { try { return await request.json() || {}; } catch (e) { return {}; } };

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
    return back(origin, 'signin=ok', [done, await startSession(env, user.id, trust === '1', device, now)]);
  }

  // everything below needs a session; POSTs also need ED Doc's header (a cross-site form can't send it)
  if (method === 'POST' && request.headers.get('x-eddoc') !== '1') return json({ error: 'bad request' }, 400);
  if (route === 'login' && method === 'POST') {
    const b = await body(request), device = deviceName(request);
    const username = String(b.username || '').trim().toLowerCase(), password = String(b.password || '');
    const login = USERNAME.test(username) ? await env.DB.prepare('SELECT * FROM logins WHERE username = ?').bind(username).first() : null;
    const wrong = json({ error: 'Wrong ID or password.' }, 401);
    if (!login) { await checkPassword(password, DUMMY_HASH); return wrong; }
    // The try is counted BEFORE the password is checked, in one statement: guesses sent at the same moment
    // each use one of the 5 tries (counting afterwards let any number through together).
    const counted = await env.DB.prepare(`UPDATE logins SET fails = CASE WHEN fails + 1 >= ${LOCK_AFTER} THEN 0 ELSE fails + 1 END,
      locked_until = CASE WHEN fails + 1 >= ${LOCK_AFTER} THEN ? ELSE 0 END WHERE username = ? AND locked_until <= ? RETURNING locked_until`)
      .bind(now + LOCK_MS, username, now).first();
    if (!counted) {
      const until = login.locked_until > now ? login.locked_until : now + LOCK_MS;   // locked since we read the row
      return json({ error: `Too many wrong passwords. Try again in ${Math.ceil((until - now) / 60000)} min, or ask the admin to reset it.` }, 429);
    }
    if (!await checkPassword(password, login.pw)) {
      await audit(env, login.user_id, counted.locked_until ? 'wrong password: locked 15 min' : 'wrong password', device);
      return wrong;
    }
    await env.DB.prepare('UPDATE logins SET fails = 0, locked_until = 0 WHERE username = ?').bind(username).run();   // right password: not a wrong try
    let pw = login.pw;
    if (login.must_change) {
      const np = String(b.newPassword || '');
      if (!np) return json({ mustChange: true, error: 'Choose your own password.' }, 403);
      if (np.length < MIN_LENGTH || np.length > 200) return json({ mustChange: true, error: `The new password needs at least ${MIN_LENGTH} characters.` }, 400);
      if (np === password) return json({ mustChange: true, error: 'The new password must differ from the temporary one.' }, 400);
      pw = await hashPassword(np);
      await audit(env, login.user_id, 'password set', device);
    }
    await env.DB.prepare('UPDATE logins SET pw = ?, must_change = 0, last_login = ? WHERE username = ?').bind(pw, now, username).run();
    return json({ ok: true }, 200, { 'set-cookie': await startSession(env, login.user_id, b.trust === true, device, now) });
  }
  const s = await getSession(request, env, now);
  if (!s) return json({ error: 'signed out' }, 401, readCookie(request, COOKIE) ? { 'set-cookie': clearCookie() } : {});

  if (route === 'me' && method === 'GET') {
    // the own device's cookie is renewed with each visit, so it only lapses after 30 days unused
    const me = s.email.startsWith('user:') ? { email: '', username: s.email.slice(5), name: s.name, trusted: s.trusted } : { email: s.email, name: s.name, trusted: s.trusted };
    if (listed(env.ADMIN_EMAILS, s.email)) me.admin = true;
    return json(me, 200, s.trusted ? { 'set-cookie': sessionCookie(readCookie(request, COOKIE), true) } : {});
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
  if (route.startsWith('admin/')) {
    // password users' emails start with 'user:', so only a Google account can be the admin
    if (!listed(env.ADMIN_EMAILS, s.email)) return json({ error: 'admin only' }, 403);
    const device = deviceName(request);
    if (route === 'admin/users' && method === 'GET') {
      const { results } = await env.DB.prepare('SELECT l.username, u.name, l.created_at, l.last_login, l.locked_until, l.must_change FROM logins l JOIN users u ON u.id = l.user_id ORDER BY l.username').all();
      return json({ users: results.map(r => ({ username: r.username, name: r.name, createdAt: r.created_at, lastLogin: r.last_login, locked: r.locked_until > now, mustChange: !!r.must_change })) });
    }
    if (method !== 'POST') return json({ error: 'not found' }, 404);
    const b = await body(request), username = String(b.username || '').trim().toLowerCase();
    if (!USERNAME.test(username)) return json({ error: 'ID: 3-32 small letters, digits, dot, dash or underscore.' }, 400);
    const login = await env.DB.prepare('SELECT user_id FROM logins WHERE username = ?').bind(username).first();
    if (route === 'admin/create') {
      const name = String(b.name || '').trim().slice(0, 100);
      if (!name) return json({ error: 'Enter the doctor\'s name.' }, 400);
      if (login) return json({ error: 'That ID is taken.' }, 409);
      // an ID made again (it may now be a different doctor) starts empty: nothing of the old owner's comes back
      await env.DB.prepare('INSERT INTO users (email, name, created_at) VALUES (?, ?, ?) ON CONFLICT(email) DO UPDATE SET name = excluded.name').bind('user:' + username, name, now).run();
      const user = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind('user:' + username).first();
      await wipeUserData(env, user.id);
      const password = tempPassword();
      await env.DB.prepare('INSERT INTO logins (username, user_id, pw, must_change, created_at) VALUES (?, ?, ?, 1, ?)').bind(username, user.id, await hashPassword(password), now).run();
      await audit(env, s.userId, 'admin: made ID ' + username, device);
      return json({ username, password });
    }
    if (!login) return json({ error: 'No such ID.' }, 404);
    if (route === 'admin/reset') {
      const password = tempPassword();
      await env.DB.prepare('UPDATE logins SET pw = ?, must_change = 1, fails = 0, locked_until = 0 WHERE username = ?').bind(await hashPassword(password), username).run();
      await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(login.user_id).run();
      await audit(env, s.userId, 'admin: reset password of ' + username, device);
      return json({ username, password });
    }
    if (route === 'admin/remove') {
      await env.DB.prepare('DELETE FROM logins WHERE username = ?').bind(username).run();
      await wipeUserData(env, login.user_id);   // signed out everywhere; patients, tracker and notifications gone
      await audit(env, s.userId, 'admin: removed ID ' + username + ' and its patients', device);
      return json({ ok: true });
    }
  }
  return json({ error: 'not found' }, 404);
}
