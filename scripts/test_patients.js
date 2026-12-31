// self-check: My patients API (functions/api/patients/[[path]].js) on node:sqlite with the
// D1 migrations applied. node scripts/test_patients.js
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
      const st = { bind(...a) { args = a; return st; }, async first() { const row = db.prepare(sql).get(...args) || null; await new Promise(r => setImmediate(r)); return row; },
        async all() { return { results: db.prepare(sql).all(...args) }; }, async run() { const i = db.prepare(sql).run(...args); return { success: true, meta: { changes: i.changes } }; } };
      return st;
    },
  };
}

(async () => {
  const { onRequest } = await import(pathToFileURL(path.join(__dirname, '../functions/api/patients/[[path]].js')).href);
  const S = await import(pathToFileURL(path.join(__dirname, '../lib/session.js')).href);
  const DB = d1(), env = { DB, ALLOWED_EMAILS: 'a@x, b@x' };
  const now = Date.now();
  // two doctors, one session each
  const tokens = {};
  for (const [uid, email] of [[1, 'a@x'], [2, 'b@x']]) {
    DB.raw.prepare('INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)').run(uid, email, now);
    tokens[uid] = S.randomToken();
    DB.raw.prepare('INSERT INTO sessions (token_hash, user_id, trusted, created_at, last_seen, expires_at) VALUES (?, ?, 1, ?, ?, ?)').run(await S.sha256(tokens[uid]), uid, now, now, now + 1e9);
  }
  const call = (uid, p = '', method = 'GET', body, hdr = true) => onRequest({
    request: new Request('https://x/api/patients' + p, { method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { cookie: uid ? 'ed_session=' + tokens[uid] : '', ...(hdr && method !== 'GET' ? { 'x-eddoc': '1' } : {}), 'user-agent': 'Chrome/1 Android' } }),
    env, params: { path: p ? p.slice(1).split('/') : [] } });
  const J = async (r) => ({ status: r.status, body: await r.json() });
  const id = 'a'.repeat(32), snap = { fields: { values: { patientName: 'Ali' } }, note: 'Hx: fever', serial: null };

  assert.strictEqual((await call(0)).status, 401, 'signed out');
  assert.deepStrictEqual((await J(await call(1))).body, { patients: [] });
  assert.strictEqual((await call(1, '/' + id, 'PUT', { label: 'Ali', data: snap, base: 0 }, false)).status, 400, 'needs x-eddoc');
  let r = await J(await call(1, '/' + id, 'PUT', { label: 'Ali', ld: 'LD00123456', data: snap, base: 0 }));
  assert.deepStrictEqual(r.body, { version: 1, conflict: false });
  r = await J(await call(1, '/' + id));
  assert.strictEqual(r.body.data.note, 'Hx: fever'); assert.strictEqual(r.body.ld, 'LD00123456');

  // another doctor cannot see, overwrite or delete it, nor learn it exists
  assert.strictEqual((await call(2, '/' + id)).status, 404);
  assert.strictEqual((await call(2, '/' + id, 'PUT', { label: 'x', data: snap, base: 0 })).status, 404);
  assert.strictEqual((await call(2, '/' + id, 'DELETE')).status, 404);
  assert.strictEqual((await J(await call(2))).body.patients.length, 0);
  assert.strictEqual(DB.raw.prepare('SELECT label FROM patients WHERE id = ?').get(id).label, 'Ali', 'untouched');

  // phone and PC both start from version 1: the later save wins, the replaced one is kept
  r = await J(await call(1, '/' + id, 'PUT', { label: 'Ali', data: { ...snap, note: 'PC edit' }, base: 1 }));
  assert.deepStrictEqual(r.body, { version: 2, conflict: false });
  r = await J(await call(1, '/' + id, 'PUT', { label: 'Ali', data: { ...snap, note: 'phone edit' }, base: 1 }));
  assert.deepStrictEqual(r.body, { version: 3, conflict: true });
  assert.strictEqual((await J(await call(1, '/' + id))).body.data.note, 'phone edit');
  assert.strictEqual(JSON.parse(DB.raw.prepare('SELECT data FROM patient_history WHERE patient_id = ?').get(id).data).note, 'PC edit', 'nothing typed is lost');

  // earlier versions: listed (newest first), opened, restored (the replaced one is kept), owner only
  let vs = (await J(await call(1, '/' + id + '/history'))).body.versions;
  assert.strictEqual(vs.length, 1); assert.strictEqual(vs[0].note, 'PC edit'); assert.strictEqual(vs[0].version, 2);
  assert.strictEqual((await call(2, '/' + id + '/history')).status, 404, "another doctor can't list them");
  assert.strictEqual((await call(2, '/' + id + '/history/' + vs[0].hid)).status, 404, "or open one");
  assert.strictEqual((await call(1, '/' + id + '/history/999')).status, 404);
  assert.strictEqual((await call(1, '/' + id + '/other')).status, 404);
  const old = (await J(await call(1, '/' + id + '/history/' + vs[0].hid))).body;
  assert.strictEqual(old.data.note, 'PC edit');
  r = await J(await call(1, '/' + id, 'PUT', { label: 'Ali', data: old.data, base: 3, keep: true }));
  assert.deepStrictEqual(r.body, { version: 4, conflict: false });
  assert.strictEqual((await J(await call(1, '/' + id))).body.data.note, 'PC edit', 'restored');
  vs = (await J(await call(1, '/' + id + '/history'))).body.versions;
  assert.deepStrictEqual(vs.map(v => v.note), ['phone edit', 'PC edit'], 'the version it replaced is kept, newest first');
  for (let i = 0; i < 25; i++) await call(1, '/' + id, 'PUT', { label: 'Ali', data: { ...snap, note: 'n' + i }, base: 0 });   // 25 conflicts
  assert.strictEqual(DB.raw.prepare('SELECT count(*) n FROM patient_history WHERE patient_id = ?').get(id).n, 20, 'at most 20 kept');
  assert.strictEqual((await J(await call(1, '/' + id + '/history'))).body.versions[0].note, 'n23', 'the newest are the ones kept');

  // PC and phone save at the same moment from the same version: both texts survive
  const base = (await J(await call(1, '/' + id))).body.version;
  const both = await Promise.all(['PC same time', 'phone same time'].map(note =>
    call(1, '/' + id, 'PUT', { label: 'Ali', data: { ...snap, note }, base }).then(J)));
  assert.deepStrictEqual(both.map(b => b.body.version).sort((a, b) => a - b), [base + 1, base + 2], 'one save each, no shared version');
  const cur = (await J(await call(1, '/' + id))).body.data.note;
  const kept = DB.raw.prepare('SELECT data FROM patient_history WHERE patient_id = ? ORDER BY id DESC LIMIT 1').get(id);
  assert.deepStrictEqual([cur, JSON.parse(kept.data).note].sort(), ['PC same time', 'phone same time'], 'the other one is in history');

  // bad input
  assert.strictEqual((await call(1, '/nothex', 'PUT', { data: snap })).status, 404);
  assert.strictEqual((await call(1, '/' + 'b'.repeat(32), 'PUT', { data: 'text' })).status, 400);
  assert.strictEqual((await call(1, '/' + 'b'.repeat(32), 'PUT', { data: { note: 'x'.repeat(1000001) } })).status, 400, 'size limit');
  r = await J(await call(1, '/' + 'c'.repeat(32), 'PUT', { label: '<img onerror=x>', ld: 'not an id', data: snap, base: 0 }));
  assert.strictEqual(r.status, 200);
  const list = (await J(await call(1))).body.patients;
  assert.deepStrictEqual(list.map(p => p.id), [id, 'c'.repeat(32)], 'tabs in the order they were made');
  assert.strictEqual(list[1].ld, '', 'ld must look like an eHIS ID');
  assert.strictEqual(list[0].device, 'Chrome on Android');

  // discharge
  DB.raw.prepare("UPDATE patients SET ld = 'LD00123456' WHERE id = ?").run(id);
  assert.strictEqual((await call(1, '/' + id, 'DELETE')).status, 200);
  assert.strictEqual(DB.raw.prepare('SELECT ld FROM watch_hidden WHERE user_id = 1').get().ld, 'LD00123456', 'the tracker PC does not add them again from the ED list');
  assert.strictEqual((await call(1, '/' + id)).status, 404);
  assert.strictEqual((await call(1, '/' + id, 'PUT', { label: 'Ali', data: snap, base: 5 })).status, 410, "another device's autosave does not bring it back");
  assert.strictEqual((await call(1, '/' + id)).status, 404, 'still gone');
  assert.strictEqual(DB.raw.prepare('SELECT count(*) n FROM patient_history').get().n, 0, 'history goes with it');
  const events = DB.raw.prepare('SELECT event FROM audit').all().map(e => e.event.replace(/[0-9a-f]{32}/, 'ID'));
  for (const e of ['new patient ID', 'open patient ID', 'delete patient ID']) assert.ok(events.includes(e), 'audit: ' + e);

  // 5 days after the last save a patient is gone: hidden at once, deleted (with its history) by the purge
  const DAY = 24 * 3600 * 1000, stale = 'e'.repeat(32), fresh = 'f'.repeat(32), t0 = Date.now();
  const insP = DB.raw.prepare("INSERT INTO patients (id, user_id, label, ld, data, version, created_at, updated_at) VALUES (?, 1, ?, '', ?, 1, ?, ?)");
  insP.run(stale, 'Old', JSON.stringify({ note: 'old' }), t0 - 9 * DAY, t0 - 5 * DAY - 60000);
  insP.run(fresh, 'Recent', JSON.stringify({ note: 'new' }), t0 - 9 * DAY, t0 - 4 * DAY);   // made long ago, saved 4 days ago: stays
  DB.raw.prepare("INSERT INTO patient_history (patient_id, version, data, saved_at) VALUES (?, 1, '{}', ?)").run(stale, t0 - 6 * DAY);
  let ids = (await J(await call(1))).body.patients.map(p => p.id);
  assert.ok(!ids.includes(stale) && ids.includes(fresh), 'past 5 days: not listed even before the purge runs');
  assert.strictEqual((await call(1, '/' + stale)).status, 404, 'nor opened');
  assert.strictEqual((await call(1, '/' + stale + '/history')).status, 404, 'nor its earlier versions');
  await S.purgeOld(env, Date.now(), true);
  assert.strictEqual(DB.raw.prepare('SELECT count(*) n FROM patients WHERE id = ?').get(stale).n, 0, 'deleted');
  assert.strictEqual(DB.raw.prepare('SELECT count(*) n FROM patient_history WHERE patient_id = ?').get(stale).n, 0, 'history too');
  assert.ok(DB.raw.prepare('SELECT 1 FROM patients WHERE id = ?').get(fresh), 'saved within 5 days: kept');
  assert.ok(DB.raw.prepare('SELECT event FROM audit').all().some(e => e.event === 'patient ' + stale + ' deleted: 5 days since its last save'), 'audited');
  // a device still holding a stale patient that saves it again (before the purge) starts it afresh, no error
  insP.run('9'.repeat(32), 'Offline', '{}', t0 - 9 * DAY, t0 - 6 * DAY);
  r = await J(await call(1, '/' + '9'.repeat(32), 'PUT', { label: 'Offline', data: snap, base: 1 }));
  assert.deepStrictEqual(r.body, { version: 1, conflict: false });
  assert.strictEqual((await J(await call(2, '/' + '9'.repeat(32), 'PUT', { label: 'x', data: snap, base: 0 }))).status, 404, "still never another doctor's");

  // page side: the open patient gone from the account = discharged on another device when the account
  // saved it in the last 5 days, else the 5-day deletion (23-my-patients.js mpRefresh)
  const toasts = [], store = {}, served = { patients: [] };
  const c = { JSON, Date, toasts, served, serialState: null, acctGet: () => ({}), showToast: (m) => toasts.push(m),
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } } };
  vm.createContext(c);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../assets/js/23-my-patients.js'), 'utf8') +
    ';mpApi=async()=>served;mpReload=()=>{};mpRender=()=>{};this.refresh=mpRefresh;', c);
  store.ed_mp = JSON.stringify({ id, base: 3, sent: 'x' });
  served.patients = [{ id, version: 3, updatedAt: Date.now() - DAY, device: 'PC' }];
  await c.refresh();
  served.patients = [];
  await c.refresh();
  assert.deepStrictEqual(toasts.splice(0), ['This patient was discharged on another device.'], 'saved yesterday: a discharge');
  assert.strictEqual(store.ed_mp, undefined, "this device's copy goes");
  store.ed_mp = JSON.stringify({ id, base: 3, sent: 'x', at: Date.now() - 6 * DAY });
  await c.refresh();
  assert.match(toasts.splice(0)[0], /deleted 5 days after its last save/, 'last saved 6 days ago: the 5-day deletion');

  // discharged elsewhere while this page has unsaved typing: asked first; Cancel keeps it as a new patient
  const asks = []; c.confirm = (m) => { asks.push(m); return false; };
  store.ed_doc_draft = 'typed since'; store.ed_mp = JSON.stringify({ id, base: 3, sent: 'x', at: Date.now() });
  await c.refresh();
  assert.strictEqual(asks.length, 1); assert.strictEqual(store.ed_doc_draft, 'typed since', 'Cancel: nothing typed is lost');
  assert.strictEqual(store.ed_mp, undefined, 'no longer the discharged patient'); assert.strictEqual(toasts.length, 0);

  // RN typed with a space or dash is still tracked; the field keeps what was typed
  const page = (api) => {
    const st = {}, calls = [], toasts = [], reloads = [], asked = [];
    const x = { JSON, Date, serve: api, calls, toasts, reloads, asked, acctGet: () => ({}), serialState: null, serialStorageKey: (rn) => 'ed_serial_' + rn, showToast: (m) => toasts.push(m), confirm: (m) => { asked.push(m); return x.answer; },
      localStorage: { getItem: k => st[k] ?? null, setItem: (k, v) => { st[k] = String(v); }, removeItem: k => { delete st[k]; } } };
    vm.createContext(x);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../assets/js/23-my-patients.js'), 'utf8') +
      ';mpApi=async(p,m,b)=>{calls.push([p,m||"GET",b]);return serve(p,m,b);};mpReload=()=>{reloads.push(1);};mpRender=()=>{};mpRenderOld=()=>{};mpPush=async()=>{};' +
      'this.api={mpLd,mpNew,mpKeep,mpPageCleared,mpLetGo,state:mpState};', x);
    return { ...x.api, x, st };
  };
  const pg = page(async () => ({ patients: [] }));
  assert.strictEqual(pg.mpLd({ fields: { values: { patientHospitalID: 'ld 0012-3456' } } }), 'LD00123456');
  assert.strictEqual(pg.mpLd({ fields: { values: { patientHospitalID: 'RN 123/26' } } }), '', 'not an eHIS ID: not tracked');

  // Start new patient / 12-hour expiry leave only the serial chart: the page is not that patient's any more
  const sent = (o) => ({ id, base: 3, sent: JSON.stringify({ fields: null, note: '', serial: { cols: [] }, ...o }) });
  assert.strictEqual(pg.mpPageCleared(sent({ note: 'Hx: fever' })), true, 'the last save had a note, the page has none');
  assert.strictEqual(pg.mpPageCleared(sent({ fields: { values: {} } })), true, 'or fields');
  assert.strictEqual(pg.mpPageCleared(sent({})), false, 'a patient with only a serial chart stays open');
  pg.st.ed_doc_draft = 'Hx'; assert.strictEqual(pg.mpPageCleared(sent({ note: 'Hx: fever' })), false, 'note on the page'); delete pg.st.ed_doc_draft;
  pg.st.ed_mp = JSON.stringify(sent({})); await pg.mpLetGo(); assert.strictEqual(pg.st.ed_mp, undefined, 'let go: the next save is a new patient');

  // + New patient while the open patient is not saved (offline): asks first, like opening a tab
  pg.st.ed_doc_fields = JSON.stringify({ data: { values: { patientName: 'Ali', patientHospitalID: 'LD00123456' } } });
  pg.st.ed_mp = JSON.stringify({ id, base: 3, sent: 'older text' });
  pg.x.answer = false;
  await pg.mpNew();
  assert.strictEqual(pg.x.asked.length, 1); assert.strictEqual(pg.x.reloads.length, 0, 'No: the page stays');
  assert.ok(pg.st.ed_doc_fields, 'No: nothing wiped');
  pg.x.answer = true;
  await pg.mpNew();
  assert.strictEqual(pg.x.reloads.length, 1); assert.strictEqual(pg.st.ed_mp, undefined, 'Yes: new patient');
  const s2 = page(async () => ({ patients: [] }));   // everything saved: no question
  s2.st.ed_doc_fields = JSON.stringify({ data: { values: { patientName: 'Ali' } } });
  s2.st.ed_mp = JSON.stringify({ id, base: 3, sent: JSON.stringify({ fields: { values: { patientName: 'Ali' } }, note: '', serial: null }) });
  await s2.mpNew();
  assert.strictEqual(s2.x.asked.length, 0, 'saved: no question'); assert.strictEqual(s2.x.reloads.length, 1);

  // Keep 5 more days: the same data saved again from the version on the server; the open tab's base follows
  const data = { fields: { values: { patientName: 'Ward Patient' } }, note: 'n', serial: null };
  const kp = page(async (p, m) => m === 'PUT' ? { version: 8, conflict: false } : p === '' ? { patients: [{ id, version: 8, updatedAt: Date.now(), device: 'phone' }] } : { label: 'Ward Patient', ld: 'LD00000077', version: 7, data });
  kp.st.ed_mp = JSON.stringify({ id, base: 7, sent: 'x' });
  await kp.mpKeep(id);
  const put = kp.x.calls.find(c => c[1] === 'PUT');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(put[2])), { label: 'Ward Patient', ld: 'LD00000077', data, base: 7 }, 'unchanged data, current version as base');
  assert.strictEqual(kp.state().base, 8, 'open here: next autosave is not a conflict');
  assert.match(kp.x.toasts[0], /^Kept Ward Patient until /);
  console.log('my patients checks OK');
})().catch(err => { console.error(err); process.exit(1); });
