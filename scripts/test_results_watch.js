// self-check: Results tracker on the account - assets/js/21-results-watch.js (flags, new results,
// notification text) + functions/api/watch (PC link, list, state, push subscriptions) on
// node:sqlite with the D1 migrations applied. node scripts/test_results_watch.js
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { DatabaseSync } = require('node:sqlite');
const { pathToFileURL } = require('url');

function d1() {
  const db = new DatabaseSync(':memory:');
  for (const f of fs.readdirSync(path.join(__dirname, '../migrations')).sort()) db.exec(fs.readFileSync(path.join(__dirname, '../migrations', f), 'utf8'));
  return {
    raw: db,
    prepare(sql) {
      let args = [];
      const st = { bind(...a) { args = a; return st; }, async first() { return db.prepare(sql).get(...args) || null; },
        async all() { return { results: db.prepare(sql).all(...args) }; }, async run() { db.prepare(sql).run(...args); return { success: true }; } };
      return st;
    },
  };
}

(async () => {
  // ---- page/service-worker logic (loaded the way sw.js imports it: no document) ----
  const ctx = { JSON, Set, Date, atob, btoa, Uint8Array };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../assets/js/21-results-watch.js'), 'utf8') + ';this.api={rwNewEvents,rwFlag,rwNotifyText};', ctx);
  const { rwNewEvents, rwFlag, rwNotifyText } = ctx.api;
  const rp = ['2026-12-03 18:31', 'RP', [['Na+', '128 mmol/l (135~145) Abnormal'], ['K+', '4.1 mmol/l (3.5~5.1)'], ['Urea', '9.9 mmol/l (2.8~7.2) Abnormal']]];
  const lft = ['2026-12-03 17:55', 'LFT', [['ALT', '88 IU/L Abnormal'], ['Albumin', '38 g/l (35~50)']]];
  const state = { at: '2026-12-03T19:40:00+08:00', pc: 'PC1', err: '', new: [['LD00000001', '2026-12-03 18:31', 'RP']],
    items: { LD00000001: { label: 'Ahmad bin Ali', ev: [rp, lft] }, LD00000002: { label: '', ev: [] } } };

  let fresh = rwNewEvents(state, {});
  assert.strictEqual(fresh.LD00000001.length, 2, 'first sight = everything new');
  assert.strictEqual(rwNewEvents(state, { LD00000001: ['2026-12-03 17:55|LFT|2'] }).LD00000001.map(e => e[1]).join(), 'RP');
  assert.strictEqual(Object.keys(rwNewEvents(state, { LD00000001: ['2026-12-03 18:31|RP|3', '2026-12-03 17:55|LFT|2'] })).length, 0);
  assert.strictEqual(rwNewEvents(state, { LD00000001: ['2026-12-03 18:31|RP|2', '2026-12-03 17:55|LFT|2'] }).LD00000001.length, 1, 'rest of a panel = new again');
  assert.strictEqual(Object.keys(rwNewEvents(null, {})).length, 0);

  assert.strictEqual(rwFlag('128 mmol/l (135~145) Abnormal'), '↓');
  assert.strictEqual(rwFlag('9.9 mmol/l (2.8~7.2) Abnormal'), '↑');
  assert.strictEqual(rwFlag('88 IU/L Abnormal'), '!');
  assert.strictEqual(rwFlag('1.035 (1.005~1.03) Abnormal'), '↑');
  assert.strictEqual(rwFlag('4.1 mmol/l (3.5~5.1)'), '');
  assert.strictEqual(rwFlag('Negative'), '');
  // GEMweb's own flags (blood gases)
  assert.strictEqual(rwFlag('7.21 (low) Abnormal'), '↓');
  assert.strictEqual(rwFlag('52 mmHg (high) Abnormal'), '↑');
  assert.strictEqual(rwFlag('0.98 mmol/L (critical low) Abnormal'), '↓↓');
  assert.strictEqual(rwFlag('7.1 mmol/L (critical high) Abnormal'), '↑↑');
  assert.strictEqual(rwFlag('98.1 %'), '');
  const gas = { new: [['LD00000003', '2026-12-04 18:40', 'VBG']], items: { LD00000003: { label: 'Siti Aminah', ev: [['2026-12-04 18:40', 'VBG',
    [['GEMweb patient', 'LD00000003 SITI AMINAH'], ['pH', '7.21 (low) Abnormal'], ['pCO2', '52 mmHg (high) Abnormal'], ['Lactate', '1.2 mmol/L']]]] } } };
  assert.strictEqual(rwNotifyText(gas).body, 'Siti: VBG - 2 abnormal', 'gases count in the notification');

  let n = rwNotifyText(state);
  assert.strictEqual(n.title, 'New results'); assert.strictEqual(n.body, 'Ahmad: RP - 2 abnormal'); assert.strictEqual(n.ld, 'LD00000001');
  n = rwNotifyText({ new: [['LD00000001', '2026-12-03 17:55', 'LFT'], ['LD00000002', '2026-12-03 18:00', 'FBC']],
    items: { LD00000001: state.items.LD00000001, LD00000002: { label: '', ev: [['2026-12-03 18:00', 'FBC', [['Hb', '13 g/dl (12~16)']]]] } } });
  assert.strictEqual(n.title, 'New results for 2 patients'); assert.strictEqual(n.body, 'Ahmad: LFT - 1 abnormal\nPatient …0002: FBC'); assert.strictEqual(n.ld, '');
  assert.ok(!/bin Ali|\d+ (mmol|IU|g)|LD0/.test(n.body), 'lock screen: first name only, no values, no full ID');
  assert.strictEqual(rwNotifyText({ new: [], items: {} }), null);

  // ---- server ----
  const { onRequest } = await import(pathToFileURL(path.join(__dirname, '../functions/api/watch/[[path]].js')).href);
  const S = await import(pathToFileURL(path.join(__dirname, '../lib/session.js')).href);
  const DB = d1(), env = { DB }, now = Date.now(), tokens = {}, waits = [];
  for (const [uid, email] of [[1, 'a@x'], [2, 'b@x']]) {
    DB.raw.prepare('INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)').run(uid, email, now);
    tokens[uid] = S.randomToken();
    DB.raw.prepare('INSERT INTO sessions (token_hash, user_id, trusted, created_at, last_seen, expires_at) VALUES (?, ?, 1, ?, ?, ?)').run(await S.sha256(tokens[uid]), uid, now, now, now + 1e9);
  }
  const ins = DB.raw.prepare("INSERT INTO patients (id, user_id, label, ld, data, version, created_at, updated_at) VALUES (?, ?, ?, ?, '{}', 1, ?, ?)");
  ins.run('1'.repeat(32), 1, 'Ahmad bin Ali', 'LD00000001', now, now);
  ins.run('2'.repeat(32), 1, 'No ID yet', '', now + 1, now + 1);
  ins.run('3'.repeat(32), 2, 'Other doctor', 'LD00000009', now, now);
  const call = (p, { method = 'GET', uid, bearer, body, query = '' } = {}) => onRequest({
    request: new Request('https://x/api/watch/' + p + query, { method, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
      headers: { ...(uid ? { cookie: 'ed_session=' + tokens[uid] } : {}), ...(bearer ? { authorization: 'Bearer ' + bearer } : {}), ...(!bearer && method !== 'GET' ? { 'x-eddoc': '1' } : {}) } }),
    env, params: { path: p.split('/') }, waitUntil: (pr) => waits.push(pr) });
  const J = async (r) => ({ status: r.status, body: await r.json() });

  assert.strictEqual((await call('pc', { method: 'POST' })).status, 401, 'linking needs sign-in');
  const t1 = (await J(await call('pc', { method: 'POST', uid: 1 }))).body.token;
  assert.match(t1, /^[A-Za-z0-9_-]{43}$/, 'fits the helper link eddoc-ehis://watch/<nonce>/<43 chars>');
  assert.strictEqual((await call('list', { bearer: 'A'.repeat(43) })).status, 401);
  let r = await J(await call('list', { bearer: t1 }));
  assert.deepStrictEqual(r.body.items, [{ ld: 'LD00000001', label: 'Ahmad bin Ali' }], 'own tabs with an eHIS ID only');

  // PC posts a check; the doctor's devices read it; notify only when asked
  assert.strictEqual((await call('state', { method: 'PUT', bearer: t1, body: 'not json' })).status, 400);
  assert.strictEqual((await call('state', { method: 'PUT', bearer: t1, body: state })).status, 200);
  assert.strictEqual(waits.length, 0, 'no notify=1, no push');
  r = await J(await call('state', { uid: 1 }));
  assert.strictEqual(r.body.items.LD00000001.ev.length, 2); assert.strictEqual(r.body.linked, true);
  assert.strictEqual((await call('state', { uid: 2 })).status, 404, "another doctor never sees it");
  assert.strictEqual((await call('state')).status, 401);

  // push: subscribe, then a check with notify=1 posts an EMPTY push to each endpoint
  assert.strictEqual((await call('sub', { method: 'POST', uid: 1, body: { endpoint: 'https://evil.example/x' } })).status, 400, 'push services only');
  assert.strictEqual((await call('sub', { method: 'POST', uid: 1, body: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' } })).status, 200);
  await call('sub', { method: 'DELETE', uid: 2, body: { endpoint: 'https://fcm.googleapis.com/fcm/send/abc' } });
  assert.ok(DB.raw.prepare('SELECT 1 FROM push_subs WHERE user_id = 1').get(), "another doctor can't turn off this device's notifications");
  const vapid = (await J(await call('vapid'))).body.key;
  assert.strictEqual(Buffer.from(vapid, 'base64url').length, 65, 'VAPID public key = raw P-256 point');
  assert.strictEqual((await J(await call('vapid'))).body.key, vapid, 'made once, then reused');
  const sent = [];
  global.fetch = async (url, opt) => { sent.push({ url, body: opt.body, auth: opt.headers.Authorization }); return new Response('', { status: 201 }); };
  await call('state', { method: 'PUT', bearer: t1, body: state, query: '?notify=1' });
  await Promise.all(waits);
  assert.strictEqual(sent.length, 1); assert.strictEqual(sent[0].url, 'https://fcm.googleapis.com/fcm/send/abc');
  assert.strictEqual(sent[0].body, undefined, 'empty push'); assert.match(sent[0].auth, /^vapid t=.+, k=/);
  global.fetch = async () => new Response('', { status: 410 });
  waits.length = 0; await call('state', { method: 'PUT', bearer: t1, body: state, query: '?notify=1' }); await Promise.all(waits);
  assert.strictEqual(DB.raw.prepare('SELECT count(*) n FROM push_subs').get().n, 0, 'a device that unsubscribed is dropped');

  // linking another PC unlinks the first; Stop unlinks
  const t2 = (await J(await call('pc', { method: 'POST', uid: 1 }))).body.token;
  assert.strictEqual((await call('list', { bearer: t1 })).status, 401, 'old PC unlinked');
  assert.strictEqual((await call('list', { bearer: t2 })).status, 200);
  assert.strictEqual((await call('pc', { method: 'DELETE', uid: 1 })).status, 200);
  assert.strictEqual((await call('list', { bearer: t2 })).status, 401);
  assert.strictEqual((await J(await call('state', { uid: 1 }))).body.linked, false, 'devices see that no PC is checking');
  console.log('results tracker checks OK');
})().catch(err => { console.error(err); process.exit(1); });
