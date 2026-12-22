// self-check: accounts (functions/api/auth/[[path]].js + lib/session.js) against a real SQLite
// with the D1 migrations applied. node scripts/test_auth.js
const assert = require('assert'), fs = require('fs'), path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { pathToFileURL } = require('url');

// minimal D1 on node:sqlite: prepare().bind().first()/all()/run()
function d1() {
  const db = new DatabaseSync(':memory:');
  for (const f of fs.readdirSync(path.join(__dirname, '../migrations')).sort()) db.exec(fs.readFileSync(path.join(__dirname, '../migrations', f), 'utf8'));
  return {
    raw: db,
    prepare(sql) {
      let args = [];
      const st = {
        bind(...a) { args = a; return st; },
        async first() { return db.prepare(sql).get(...args) || null; },
        async all() { return { results: db.prepare(sql).all(...args) }; },
        async run() { db.prepare(sql).run(...args); return { success: true }; },
      };
      return st;
    },
  };
}

(async () => {
  const { onRequest } = await import(pathToFileURL(path.join(__dirname, '../functions/api/auth/[[path]].js')).href);
  const S = await import(pathToFileURL(path.join(__dirname, '../lib/session.js')).href);
  const DB = d1();
  const env = { DB, GOOGLE_CLIENT_ID: 'cid.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'sec', ALLOWED_EMAILS: 'doc@example.com, other@example.com' };
  const O = 'https://eddoc.test';
  let idClaims = {};
  global.fetch = async (url, opt) => {
    assert.strictEqual(url, 'https://oauth2.googleapis.com/token');
    const body = new URLSearchParams(opt.body);
    assert.strictEqual(body.get('client_secret'), 'sec'); assert.strictEqual(body.get('redirect_uri'), O + '/api/auth/callback');
    if (body.get('code') !== 'good') return new Response('{}', { status: 400 });
    const c = { iss: 'https://accounts.google.com', aud: env.GOOGLE_CLIENT_ID, exp: Date.now() / 1000 + 600, email: 'Doc@Example.com', email_verified: true, name: 'Dr Doc', ...idClaims };
    return new Response(JSON.stringify({ id_token: 'h.' + Buffer.from(JSON.stringify(c)).toString('base64url') + '.s' }));
  };
  const UA = { 'user-agent': 'Mozilla/5.0 (Linux; Android 16) Chrome/140 Mobile Safari' };
  const call = (p, { method = 'GET', cookie = '', headers = {} } = {}) => {
    const [route, q = ''] = p.split('?');
    return onRequest({ request: new Request(O + '/api/auth/' + p, { method, headers: { cookie, ...UA, ...headers } }), env, params: { path: route.split('/') }, q });
  };
  const cookieOf = (res, name) => (res.headers.getSetCookie().find(c => c.startsWith(name + '=')) || '');
  const val = (c) => c.split(';')[0];

  async function signIn(trust, code = 'good') {
    const start = await call('start?trust=' + trust);
    assert.strictEqual(start.status, 302);
    const g = new URL(start.headers.get('location'));
    assert.strictEqual(g.origin + g.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.strictEqual(g.searchParams.get('redirect_uri'), O + '/api/auth/callback');
    const st = cookieOf(start, 'ed_oauth');
    assert.match(st, /HttpOnly; Secure; SameSite=Lax; Max-Age=600/);
    return call(`callback?code=${code}&state=${g.searchParams.get('state')}`, { cookie: val(st) });
  }

  // own device: persistent cookie; shared PC: browser-session cookie
  let res = await signIn('1');
  assert.strictEqual(res.headers.get('location'), O + '/#signin=ok');
  const own = cookieOf(res, 'ed_session');
  assert.match(own, /^ed_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000$/);
  res = await signIn('0');
  const shared = cookieOf(res, 'ed_session');
  assert.ok(shared && !/Max-Age/.test(shared), 'shared PC cookie ends with the browser');
  assert.strictEqual(DB.raw.prepare('SELECT count(*) n FROM users').get().n, 1, 'one account per email (case-insensitive)');
  assert.ok(!DB.raw.prepare('SELECT token_hash FROM sessions').all().some(r => own.includes(r.token_hash)), 'only hashes stored');

  // me / sessions
  let me = await (await call('me', { cookie: val(own) })).json();
  assert.deepStrictEqual(me, { email: 'doc@example.com', name: 'Dr Doc', trusted: true });
  assert.strictEqual((await call('me', { cookie: val(shared) }).then(r => r.json())).trusted, false);
  const list = (await (await call('sessions', { cookie: val(own) })).json()).sessions;
  assert.strictEqual(list.length, 2); assert.strictEqual(list.filter(s => s.current).length, 1); assert.strictEqual(list[0].device, 'Chrome on Android');

  // refusals
  assert.strictEqual((await call('me')).status, 401);
  assert.strictEqual((await call('me', { cookie: 'ed_session=' + 'A'.repeat(43) })).status, 401);
  const st0 = await call('start?trust=1');
  res = await call('callback?code=good&state=forged', { cookie: val(cookieOf(st0, 'ed_oauth')) });
  assert.strictEqual(res.headers.get('location'), O + '/#signin=expired', 'state must match the cookie');
  assert.strictEqual(cookieOf(res, 'ed_session'), '');
  res = await signIn('1', 'bad'); assert.strictEqual(res.headers.get('location'), O + '/#signin=failed');
  for (const bad of [{ aud: 'someone-else' }, { email_verified: false }, { iss: 'evil.example' }, { exp: Date.now() / 1000 - 5 }]) {
    idClaims = bad; res = await signIn('1');
    assert.strictEqual(res.headers.get('location'), O + '/#signin=failed', JSON.stringify(bad));
  }
  idClaims = { email: 'stranger@example.com' }; res = await signIn('1');
  assert.strictEqual(res.headers.get('location'), O + '/#signin=notallowed'); assert.strictEqual(cookieOf(res, 'ed_session'), '');
  idClaims = {};
  assert.strictEqual((await call('logout', { method: 'POST', cookie: val(own) })).status, 400, 'POST needs the x-eddoc header');

  // shared PC: 30 min idle on the server; own device: no idle limit
  const req = (c) => new Request(O + '/api/auth/me', { headers: { cookie: val(c) } });
  const t = Date.now();
  assert.ok(await S.getSession(req(shared), env, t + 29 * 60000), 'used within 30 min: still signed in');
  assert.ok(await S.getSession(req(shared), env, t + 58 * 60000), 'the use above restarted the 30 min');
  assert.strictEqual(await S.getSession(req(shared), env, t + 89 * 60000), null, '31 min idle: signed out');
  assert.strictEqual(await S.getSession(req(shared), env, t + 60 * 60000), null, 'and the session is gone for good');
  assert.ok(await S.getSession(req(own), env, t + 5 * 24 * 3600000), 'own device: 5 days idle is fine');
  res = await signIn('1'); const own2 = cookieOf(res, 'ed_session');
  assert.strictEqual(await S.getSession(req(own2), env, t + 31 * 24 * 3600000), null, 'own device: 31 days unused = signed out');

  // taken off ALLOWED_EMAILS: signed out on every device at the next request, not after 30 days
  idClaims = { email: 'other@example.com', name: 'Dr Other' };
  const oth1 = cookieOf(await signIn('1'), 'ed_session'), oth2 = cookieOf(await signIn('0'), 'ed_session');
  idClaims = {};
  assert.strictEqual((await call('me', { cookie: val(oth1) })).status, 200);
  env.ALLOWED_EMAILS = 'doc@example.com';
  assert.strictEqual((await call('me', { cookie: val(oth1) })).status, 401, 'removed from the list: signed out');
  assert.strictEqual(DB.raw.prepare("SELECT count(*) n FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email = 'other@example.com'").get().n, 0, 'every device of it');
  assert.strictEqual((await call('me', { cookie: val(oth2) })).status, 401);
  env.ALLOWED_EMAILS = 'doc@example.com, other@example.com';

  // sign out, sign out everywhere
  res = await signIn('0'); const s2 = cookieOf(res, 'ed_session');
  assert.strictEqual((await call('logout', { method: 'POST', cookie: val(s2), headers: { 'x-eddoc': '1' } })).status, 200);
  assert.strictEqual((await call('me', { cookie: val(s2) })).status, 401);
  res = await signIn('0'); const s3 = cookieOf(res, 'ed_session');
  assert.strictEqual((await call('logout-all', { method: 'POST', cookie: val(s3), headers: { 'x-eddoc': '1' } })).status, 200);
  assert.strictEqual((await call('me', { cookie: val(own) })).status, 401, 'everywhere includes the phone');
  const events = DB.raw.prepare('SELECT event FROM audit ORDER BY id').all().map(r => r.event);
  for (const e of ['sign-in (own device)', 'sign-in (shared PC)', 'refused stranger@example.com', 'idle sign-out', 'sign-out', 'sign-out everywhere']) assert.ok(events.includes(e), 'audit has ' + e);

  // ---- ID + password accounts, made by the admin ----
  const post = (p, body, cookie = '') => onRequest({ request: new Request(O + '/api/auth/' + p, { method: 'POST', body: JSON.stringify(body),
    headers: { cookie, 'x-eddoc': '1', ...UA } }), env, params: { path: p.split('/') } });
  const doc = val(cookieOf(await signIn('1'), 'ed_session'));
  assert.strictEqual((await post('admin/create', { username: 'ali', name: 'Dr Ali' }, doc)).status, 403, 'not an admin yet');
  env.ADMIN_EMAILS = 'doc@example.com';
  assert.strictEqual((await call('me', { cookie: doc }).then(r => r.json())).admin, true);
  assert.strictEqual((await post('admin/create', { username: 'Ali Baba', name: 'x' }, doc)).status, 400, 'ID format');
  assert.strictEqual((await post('admin/create', { username: 'ali', name: '' }, doc)).status, 400, 'name needed');
  let made = await (await post('admin/create', { username: 'Ali', name: 'Dr Ali' }, doc)).json();
  assert.strictEqual(made.username, 'ali'); assert.match(made.password, /^[a-z2-9]{12}$/);
  assert.strictEqual((await post('admin/create', { username: 'ali', name: 'Dr Ali 2' }, doc)).status, 409, 'ID taken');
  assert.ok(!DB.raw.prepare('SELECT pw FROM logins').get().pw.includes(made.password), 'only a hash is stored');
  assert.strictEqual((await onRequest({ request: new Request(O + '/api/auth/login', { method: 'POST', body: JSON.stringify({ username: 'ali', password: made.password }) }), env, params: { path: ['login'] } })).status, 400, 'login needs the x-eddoc header too');

  const login = (b) => onRequest({ request: new Request(O + '/api/auth/login', { method: 'POST', body: JSON.stringify(b), headers: { 'x-eddoc': '1', ...UA } }), env, params: { path: ['login'] } });
  assert.strictEqual((await login({ username: 'nobody', password: 'x' })).status, 401, 'unknown ID');
  assert.strictEqual((await login({ username: 'ali', password: 'wrong' })).status, 401, 'wrong password');
  res = await login({ username: 'ALI', password: made.password });
  assert.strictEqual(res.status, 403); assert.strictEqual((await res.json()).mustChange, true, 'temporary password must be replaced');
  assert.strictEqual(cookieOf(res, 'ed_session'), '', 'no session before that');
  assert.strictEqual((await login({ username: 'ali', password: made.password, newPassword: 'short' })).status, 400, 'min length');
  assert.strictEqual((await login({ username: 'ali', password: made.password, newPassword: made.password })).status, 400, 'must differ');
  res = await login({ username: 'ali', password: made.password, newPassword: 'my own long pw', trust: false });
  assert.strictEqual(res.status, 200);
  const ali = cookieOf(res, 'ed_session');
  assert.ok(ali && !/Max-Age/.test(ali), 'shared PC cookie');
  assert.deepStrictEqual(await call('me', { cookie: val(ali) }).then(r => r.json()), { email: '', username: 'ali', name: 'Dr Ali', trusted: false });
  assert.strictEqual((await login({ username: 'ali', password: made.password })).status, 401, 'the temporary password is gone');
  assert.match(cookieOf(await login({ username: 'ali', password: 'my own long pw', trust: true }), 'ed_session'), /Max-Age=2592000/, 'own device');
  assert.strictEqual((await call('admin/users', { cookie: val(ali) })).status, 403, 'a password account is never admin');

  // 5 wrong in a row: locked 15 min, even for the right password; the admin's reset unlocks
  for (let i = 0; i < 5; i++) assert.strictEqual((await login({ username: 'ali', password: 'guess' + i })).status, 401);
  assert.strictEqual((await login({ username: 'ali', password: 'my own long pw' })).status, 429, 'locked');
  let users = (await (await call('admin/users', { cookie: doc })).json()).users;
  assert.deepStrictEqual(users.map(u => [u.username, u.name, u.locked, u.mustChange]), [['ali', 'Dr Ali', true, false]]);
  made = await (await post('admin/reset', { username: 'ali' }, doc)).json();
  assert.strictEqual((await call('me', { cookie: val(ali) })).status, 401, 'reset signs the account out everywhere');
  assert.strictEqual((await login({ username: 'ali', password: made.password })).status, 403, 'unlocked, new temporary password');
  // the right temporary password while choosing a new one is never a wrong try
  for (let i = 0; i < 6; i++) assert.strictEqual((await login({ username: 'ali', password: made.password, newPassword: 'short' })).status, 400);
  // guesses sent all at once get the same 5 tries, not one each
  const burst = (await Promise.all(Array.from({ length: 30 }, (_, i) => login({ username: 'ali', password: 'burst' + i })))).map(r => r.status);
  assert.deepStrictEqual([burst.filter(s => s === 401).length, burst.filter(s => s === 429).length], [5, 25], 'at once: 5 checked, the rest refused');
  assert.strictEqual((await login({ username: 'ali', password: made.password })).status, 429, 'and the ID is locked');
  DB.raw.prepare("UPDATE logins SET locked_until = ? WHERE username = 'ali'").run(Date.now() - 1);
  assert.strictEqual((await login({ username: 'ali', password: 'guess' })).status, 401, '15 min later: tries again');
  assert.strictEqual((await login({ username: 'ali', password: made.password })).status, 403, 'and the right one works');
  const aliId = DB.raw.prepare("SELECT id FROM users WHERE email = 'user:ali'").get().id;
  // Ali's patients, tracker PC and notifications go with the ID; another doctor's stay
  const nowP = Date.now(), docId = DB.raw.prepare("SELECT id FROM users WHERE email = 'doc@example.com'").get().id;
  const insP = DB.raw.prepare("INSERT INTO patients (id, user_id, label, ld, data, version, created_at, updated_at) VALUES (?, ?, 'P', '', '{}', 1, ?, ?)");
  insP.run('a'.repeat(32), aliId, nowP, nowP); insP.run('d'.repeat(32), docId, nowP, nowP);
  DB.raw.prepare("INSERT INTO patient_history (patient_id, version, data, saved_at) VALUES (?, 1, '{}', ?)").run('a'.repeat(32), nowP);
  DB.raw.prepare('INSERT INTO watchers (token_hash, user_id, created_at) VALUES (?, ?, ?)').run('h', aliId, nowP);
  DB.raw.prepare("INSERT INTO push_subs (endpoint, user_id, created_at) VALUES ('https://fcm.googleapis.com/x', ?, ?)").run(aliId, nowP);
  assert.strictEqual((await post('admin/remove', { username: 'ali' }, doc)).status, 200);
  assert.strictEqual((await login({ username: 'ali', password: made.password })).status, 401, 'removed');
  for (const tbl of ['patients', 'watchers', 'push_subs']) assert.strictEqual(DB.raw.prepare(`SELECT count(*) n FROM ${tbl} WHERE user_id = ?`).get(aliId).n, 0, 'removed ID: no ' + tbl);
  assert.strictEqual(DB.raw.prepare('SELECT count(*) n FROM patient_history').get().n, 0, 'nor earlier versions');
  assert.ok(DB.raw.prepare('SELECT 1 FROM patients WHERE user_id = ?').get(docId), "another doctor's patient stays");
  assert.strictEqual((await post('admin/reset', { username: 'ali' }, doc)).status, 404);
  // an ID left over from before this rule, with patients still on it: made again, it starts empty
  insP.run('b'.repeat(32), aliId, nowP, nowP);
  made = await (await post('admin/create', { username: 'ali', name: 'Dr Ali' }, doc)).json();
  assert.strictEqual(DB.raw.prepare('SELECT count(*) n FROM patients WHERE user_id = ?').get(aliId).n, 0, 'the same ID made again starts with no patients');
  const ev2 = DB.raw.prepare('SELECT event FROM audit').all().map(r => r.event);
  for (const e of ['admin: made ID ali', 'password set', 'wrong password: locked 15 min', 'admin: reset password of ali', 'admin: removed ID ali and its patients',
    'signed out everywhere: account no longer allowed']) assert.ok(ev2.includes(e), 'audit has ' + e);

  // not configured = clear error, not a crash
  assert.strictEqual((await onRequest({ request: new Request(O + '/api/auth/me'), env: {}, params: { path: ['me'] } })).status, 503);
  console.log('account checks OK');
})().catch(err => { console.error(err); process.exit(1); });
