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
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../assets/js/21-results-watch.js'), 'utf8') + ';this.api={rwNewEvents,rwFlag,rwNotifyText,rwNameCheck};', ctx);
  const { rwNewEvents, rwFlag, rwNotifyText, rwNameCheck } = ctx.api;
  const rp = ['2026-12-03 18:31', 'RP', [['Na+', '128 mmol/l (135~145) Abnormal'], ['K+', '4.1 mmol/l (3.5~5.1)'], ['Urea', '9.9 mmol/l (2.8~7.2) Abnormal']]];
  const lft = ['2026-12-03 17:55', 'LFT', [['ALT', '88 IU/L Abnormal'], ['Albumin', '38 g/l (35~50)']]];
  const state = { at: '2026-12-03T19:40:00+08:00', pc: 'PC1', err: '', new: [['LD00000001', '2026-12-03 18:31', 'RP']],
    items: { LD00000001: { label: 'Ahmad bin Ali', name: 'AHMAD BIN ALI', ev: [rp, lft] }, LD00000002: { label: '', name: 'ABU BIN BAKAR', ev: [] } } };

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
  const gas = { new: [['LD00000003', '2026-12-04 18:40', 'VBG']], items: { LD00000003: { label: 'Siti Aminah', name: 'SITI AMINAH BINTI YUSOF', ev: [['2026-12-04 18:40', 'VBG',
    [['GEMweb patient', 'LD00000003 SITI AMINAH'], ['pH', '7.21 (low) Abnormal'], ['pCO2', '52 mmHg (high) Abnormal'], ['Lactate', '1.2 mmol/L']]]] } } };
  assert.strictEqual(rwNotifyText(gas).body, 'Siti: VBG - 2 abnormal', 'gases count in the notification');

  let n = rwNotifyText(state);
  assert.strictEqual(n.title, 'New results'); assert.strictEqual(n.body, 'Ahmad: RP - 2 abnormal'); assert.strictEqual(n.ld, 'LD00000001');
  n = rwNotifyText({ new: [['LD00000001', '2026-12-03 17:55', 'LFT'], ['LD00000002', '2026-12-03 18:00', 'FBC']],
    items: { LD00000001: state.items.LD00000001, LD00000002: { label: 'Abu', name: 'ABU BIN BAKAR', ev: [['2026-12-03 18:00', 'FBC', [['Hb', '13 g/dl (12~16)']]]] } } });
  assert.strictEqual(n.title, 'New results for 2 patients'); assert.strictEqual(n.body, 'Ahmad: LFT - 1 abnormal\nAbu: FBC'); assert.strictEqual(n.ld, '');
  assert.ok(!/bin Ali|\d+ (mmol|IU|g)|LD0/.test(n.body), 'lock screen: first name only, no values, no full ID');
  assert.strictEqual(rwNotifyText({ new: [], items: {} }), null);

  // a hand-typed RN can be another patient's: results show only when the typed name is in eHIS's name for it
  const nc = (label, name) => rwNameCheck(name === undefined ? {} : { name }, label);
  assert.strictEqual(nc('Siti Aminah', 'SITI AMINAH BINTI YUSOF'), '', 'part of the name, any case');
  assert.strictEqual(nc('Mohd Faiz bin Ali', 'MUHAMMAD FAIZ BIN ALI'), '', 'MOHD = MUHAMMAD, BIN ignored');
  assert.strictEqual(nc('Raju a/l Muthu', 'RAJU A/L MUTHUSAMY'), "eHIS has RAJU A/L MUTHUSAMY for this RN - check the RN", 'every typed word must be there');
  assert.strictEqual(nc('Raju A/L Muthusamy', 'RAJU A/L MUTHUSAMY'), '');
  assert.strictEqual(nc("Nur'Ain", "NUR'AIN BINTI OMAR"), '', 'punctuation');
  assert.match(nc('Siti Aminah', 'NORAZLINA BINTI HASSAN'), /^eHIS has NORAZLINA BINTI HASSAN/, 'another patient');
  assert.match(nc('LD00123456', 'ALI BIN ABU'), /type the patient's full name/, 'no name typed (the tab shows its RN)');
  assert.match(nc('Muhammad', 'MUHAMMAD ALI'), /type the patient's full name/, 'a common name alone proves little');
  assert.match(nc('Ali', ''), /could not read the name/, 'eHIS name not read: hidden');
  assert.match(nc('Ali'), /PC helper is too old/, 'a helper that sends no name: hidden');
  const wrong = { new: [['LD00000004', '2026-12-03 18:31', 'RP']], items: { LD00000004: { label: 'Siti Aminah', name: 'NORAZLINA BINTI HASSAN', ev: [rp] } } };
  assert.strictEqual(rwNotifyText(wrong).body, 'Siti: check the RN', 'mismatch: no panels or counts on the lock screen');
  assert.strictEqual(rwNotifyText({ ...wrong, items: { LD00000004: { label: 'LD00000004', name: 'X', ev: [rp] } } }).body, 'Patient …0004: check the RN', 'no name: never the full RN');

  // main-screen chip: hidden until something is tracked; a stopped tracker is never shown as fine
  const chipCtx = { JSON, Set, Date, atob, btoa, Uint8Array, acctGet: () => ({ email: 'a@x' }) };
  vm.createContext(chipCtx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../assets/js/21-results-watch.js'), 'utf8') + ';this.api={rwChipInfo,set:s=>{rwState=s;}};', chipCtx);
  const chip = (st, tracked, fresh, t = Date.parse('2026-12-03T19:45:00+08:00'), bad = 0) => { chipCtx.api.set(st); return JSON.parse(JSON.stringify(chipCtx.api.rwChipInfo(tracked, fresh, t, bad))); };
  assert.strictEqual(chip(null, 0, 0), null, 'nothing tracked, no PC: no chip');
  assert.deepStrictEqual(chip(null, 2, 0), { text: 'Results tracker off', level: 'warn' });
  assert.strictEqual(chip({ ...state, linked: true }, 2, 1).level, 'alert');
  assert.match(chip({ ...state, linked: true }, 2, 0).text, /^Results: 5 min ago$/);
  assert.deepStrictEqual(chip({ ...state, linked: true }, 2, 0, Date.parse('2026-12-03T20:10:00+08:00')), { text: 'Results: PC stopped checking', level: 'alert' });
  assert.strictEqual(chip({ ...state, linked: true, err: 'eHIS login failed' }, 2, 0).level, 'alert');
  assert.strictEqual(chip({ ...state, linked: false }, 2, 0).text, 'Results tracker off');
  assert.deepStrictEqual(chip({ ...state, linked: true }, 2, 1, undefined, 1), { text: 'Results: check 1 RN', level: 'alert' }, 'hidden results: red chip, before new results');

  // ---- server ----
  const { onRequest } = await import(pathToFileURL(path.join(__dirname, '../functions/api/watch/[[path]].js')).href);
  const S = await import(pathToFileURL(path.join(__dirname, '../lib/session.js')).href);
  const DB = d1(), env = { DB, ALLOWED_EMAILS: 'a@x, b@x' }, now = Date.now(), tokens = {}, waits = [];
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
  // Account window status: which PC, last check; nothing for another doctor
  const tp = await J(await call('pc', { uid: 1 }));
  assert.strictEqual(tp.body.linked, true); assert.strictEqual(tp.body.pc, 'PC1'); assert.ok(tp.body.lastSeen > 0);
  assert.deepStrictEqual((await J(await call('pc', { uid: 2 }))).body, { linked: false });
  assert.strictEqual((await call('pc')).status, 401);

  // Seen is kept on the account: PC marks one result, phone marks another at the same moment
  const k1 = '2026-12-03 18:31|RP|3', k2 = '2026-12-03 17:55|LFT|2';
  assert.deepStrictEqual(r.body.seen, {}, 'nothing seen yet');
  assert.strictEqual((await call('seen', { method: 'POST', uid: 1, body: { ld: 'bad', keys: [k1] } })).status, 400);
  assert.strictEqual((await call('seen', { method: 'POST', uid: 1, body: { ld: 'LD00000001', keys: [] } })).status, 400);
  assert.strictEqual((await call('seen', { method: 'POST', body: { ld: 'LD00000001', keys: [k1] } })).status, 401);
  await Promise.all([call('seen', { method: 'POST', uid: 1, body: { ld: 'LD00000001', keys: [k1] } }),
    call('seen', { method: 'POST', uid: 1, body: { ld: 'LD00000001', keys: [k2, k1] } })]);
  assert.deepStrictEqual((await J(await call('state', { uid: 1 }))).body.seen.LD00000001.sort(), [k2, k1].sort(), 'both devices count, no duplicates');
  await call('seen', { method: 'POST', uid: 2, body: { ld: 'LD00000001', keys: ['x|y|1'] } });
  assert.ok(!(await J(await call('state', { uid: 1 }))).body.seen.LD00000001.includes('x|y|1'), "another doctor's Seen never mixes in");
  await call('seen', { method: 'POST', uid: 1, body: { ld: 'LD00000555', keys: [k1] } });
  assert.strictEqual((await J(await call('state', { uid: 1 }))).body.seen.LD00000555, undefined, 'untracked patients are dropped');

  // two devices, client side: Seen on the PC, then the phone's refresh shows nothing new
  const device = () => {
    const store = {}, posts = [];
    const c = { JSON, Set, Date, atob, btoa, Uint8Array, Promise, posts, mpList: [], localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); } } };
    vm.createContext(c);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../assets/js/21-results-watch.js'), 'utf8') +
      ';rwRender=()=>{};rwApi=async(p,m,b)=>{posts.push(b);};this.api={rwNewEvents,rwSeen,rwMergeSeen,rwSendSeen,setState:s=>{rwState=s;},markSeen:ld=>rwMarkSeen(ld)};', c);
    return { ...c.api, posts, ctx: c };
  };
  const pc = device(), phone = device();
  const st = JSON.parse(JSON.stringify(state));
  pc.setState({ ...st, seen: {} }); phone.setState({ ...st, seen: {} });
  assert.ok(phone.rwNewEvents(st, phone.rwSeen()).LD00000001, 'phone: new before');
  pc.markSeen('LD00000001');
  await new Promise(r => setImmediate(r));
  assert.deepStrictEqual(pc.posts.map(p => p.ld), ['LD00000001']); assert.strictEqual(pc.posts[0].keys.length, 2, 'PC sends the keys it marked');
  const server = { LD00000001: pc.posts[0].keys };   // what the phone's next refresh gets
  phone.setState({ ...st, seen: server });
  phone.rwSendSeen(phone.rwMergeSeen(server), server);
  assert.deepStrictEqual(Object.keys(phone.rwNewEvents(st, phone.rwSeen())), [], 'phone: nothing new after the refresh');
  assert.strictEqual(phone.posts.length, 0, 'phone sends nothing back that the account already has');
  // marked while offline: sent on the next refresh
  const off = device(); off.setState({ ...st, seen: {} });
  off.markSeen('LD00000001'); await new Promise(r => setImmediate(r)); off.posts.length = 0;
  off.rwSendSeen(off.rwMergeSeen({}), {});
  assert.strictEqual(off.posts.length, 1, 'unsent Seen goes with the next refresh');

  // Mark all seen skips a patient whose results are hidden: they show as new once the name is put right
  const doc = device(), two = JSON.parse(JSON.stringify(state));
  two.items.LD00000002 = { label: '', name: 'ABU BIN BAKAR', ev: [lft] };
  doc.ctx.mpList = [{ ld: 'LD00000001', label: 'Ahmad bin Ali' }, { ld: 'LD00000002', label: 'Siti' }];
  doc.setState({ ...two, seen: {} });
  doc.markSeen();
  assert.deepStrictEqual(Object.keys(doc.rwNewEvents(two, doc.rwSeen())), ['LD00000002'], 'hidden results stay unseen');
  doc.ctx.mpList[1].label = 'Abu';
  assert.ok(doc.rwNewEvents(two, doc.rwSeen()).LD00000002, 'name fixed: they are new');

  // patients the PC added from eHIS's ED list (auto = arrival time): no typed name to check, removable for this visit
  {
    const arrived = new Date(now - 3600000).toISOString(), A = 'LD00000007';
    const st7 = { ...JSON.parse(JSON.stringify(state)), new: [[A, '2026-12-03 18:31', 'RP'], ['LD00000001', '2026-12-03 18:31', 'RP']] };
    st7.items[A] = { label: 'NUR SITI', name: 'NUR SITI', auto: arrived, ev: [rp] };
    assert.strictEqual(rwNotifyText({ ...st7, new: [st7.new[0]] }).body, 'NUR: RP - 2 abnormal', 'eHIS gave the RN: a common name is enough');
    const dv = device(); dv.setState({ ...st7, seen: {} });
    vm.runInContext('this.bad = rwBad', dv.ctx);
    assert.strictEqual(dv.ctx.bad(A), '');
    dv.ctx.mpList = [{ ld: A, label: 'Raju' }];
    assert.match(dv.ctx.bad(A), /^eHIS has NUR SITI/, 'a tab typed under another name is still checked');
    const put = () => call('state', { method: 'PUT', bearer: t1, body: st7 });
    await put();
    await call('seen', { method: 'POST', uid: 1, body: { ld: A, keys: [k1] } });
    await call('seen', { method: 'POST', uid: 1, body: { ld: 'LD00000001', keys: [k1] } });
    let g = (await J(await call('state', { uid: 1 }))).body;
    assert.deepStrictEqual(g.seen[A], [k1], 'Seen is kept without a tab'); assert.ok(g.items[A]);
    assert.strictEqual((await call('hide', { method: 'POST', body: { ld: A } })).status, 401);
    assert.strictEqual((await call('hide', { method: 'POST', uid: 1, body: { ld: 'x' } })).status, 400);
    await call('hide', { method: 'POST', uid: 2, body: { ld: A } });
    assert.ok((await J(await call('state', { uid: 1 }))).body.items[A], "another doctor's Remove changes nothing");
    await call('hide', { method: 'POST', uid: 1, body: { ld: A } });
    await call('hide', { method: 'POST', uid: 1, body: { ld: 'LD00000001' } });
    g = (await J(await call('state', { uid: 1 }))).body;
    assert.strictEqual(g.items[A], undefined, 'removed on every device at once'); assert.deepStrictEqual(g.new.map(n => n[0]), ['LD00000001']);
    assert.ok(g.items.LD00000001, 'a tab is never hidden');
    const l = (await J(await call('list', { bearer: t1 }))).body;
    assert.strictEqual(l.account, 'a@x'); assert.deepStrictEqual(l.hidden.map(h => h.ld).sort(), ['LD00000001', A]); assert.ok(l.hidden[0].at >= now);
    st7.items[A].auto = new Date(Date.now() + 2 * 3600000).toISOString(); await put();
    assert.ok((await J(await call('state', { uid: 1 }))).body.items[A], 'they come back to ED later: shown again');
    await call('state', { method: 'PUT', bearer: t1, body: state });
  }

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
  // one push service down: the devices after it are still told
  const addSub = DB.raw.prepare('INSERT INTO push_subs (endpoint, user_id, created_at) VALUES (?, 1, ?)');
  addSub.run('https://web.push.apple.com/b', now); addSub.run('https://fcm.googleapis.com/fcm/send/c', now);
  sent.length = 0; waits.length = 0;
  const logErr = console.error; console.error = () => {};
  global.fetch = async (url) => { sent.push(url); if (url.includes('apple')) throw new Error('network'); return new Response('', { status: 201 }); };
  await call('state', { method: 'PUT', bearer: t1, body: state, query: '?notify=1' }); await Promise.all(waits);
  console.error = logErr;
  assert.strictEqual(sent.length, 3, 'all three tried'); assert.strictEqual(DB.raw.prepare('SELECT count(*) n FROM push_subs').get().n, 3, 'none dropped');
  global.fetch = async () => new Response('', { status: 410 });
  waits.length = 0; await call('state', { method: 'PUT', bearer: t1, body: state, query: '?notify=1' }); await Promise.all(waits);
  assert.strictEqual(DB.raw.prepare('SELECT count(*) n FROM push_subs').get().n, 0, 'a device that unsubscribed is dropped');

  // linking another PC: the old PC keeps checking until the new PC's first check; a No on the new PC changes nothing
  const t2 = (await J(await call('pc', { method: 'POST', uid: 1 }))).body.token;
  assert.strictEqual((await call('list', { bearer: t1 })).status, 200, 'old PC still checking while the new PC asks the doctor');
  assert.strictEqual((await call('who', { bearer: t2 })).status, 200, 'the new PC can ask whose link it is');
  assert.strictEqual((await J(await call('pc', { uid: 1 }))).body.pc, 'PC1', 'Account window still shows the PC that is checking');
  assert.strictEqual((await call('pc', { method: 'DELETE', uid: 1, body: { token: t2 } })).status, 200);
  assert.strictEqual((await call('list', { bearer: t2 })).status, 401, 'No on the new PC: its link is gone');
  assert.strictEqual((await call('list', { bearer: t1 })).status, 200, 'No on the new PC: the old PC goes on');
  const t2b = (await J(await call('pc', { method: 'POST', uid: 1 }))).body.token;
  await call('who', { bearer: t2b });
  assert.strictEqual((await call('list', { bearer: t1 })).status, 200, 'who is not a check: the old PC goes on');
  assert.strictEqual((await call('list', { bearer: t2b })).status, 200, "the new PC's first check");
  assert.strictEqual((await call('list', { bearer: t1 })).status, 401, 'old PC unlinked by the new PC\'s first check');
  assert.strictEqual((await J(await call('pc', { uid: 1 }))).body.pc, '', 'new PC not named after the old PC\'s check');
  const t2c = (await J(await call('pc', { method: 'POST', uid: 1 }))).body.token;
  await call('pc', { method: 'POST', uid: 1 });
  assert.strictEqual((await call('list', { bearer: t2c })).status, 401, 'Set up again: the earlier unused link goes');
  assert.strictEqual((await call('list', { bearer: t2b })).status, 200, 'and the PC checking stays');
  assert.strictEqual((await call('pc', { method: 'DELETE', uid: 1 })).status, 200);
  assert.strictEqual((await call('list', { bearer: t2b })).status, 401, 'Stop: every link of the account goes');
  assert.strictEqual((await J(await call('state', { uid: 1 }))).body.linked, false, 'devices see that no PC is checking');
  assert.deepStrictEqual((await J(await call('pc', { uid: 1 }))).body, { linked: false }, 'Account window: Off');

  // who: the helper shows whose account a link belongs to before saving it
  const t3 = (await J(await call('pc', { method: 'POST', uid: 1 }))).body.token;
  DB.raw.prepare("UPDATE users SET name = 'Dr A' WHERE id = 1").run();
  assert.deepStrictEqual((await J(await call('who', { bearer: t3 }))).body, { name: 'Dr A', account: 'a@x' });
  assert.strictEqual((await call('who', { bearer: 'B'.repeat(43) })).status, 401);
  DB.raw.prepare("INSERT INTO users (id, email, name, created_at) VALUES (3, 'user:siti', 'Dr Siti', ?)").run(now);
  DB.raw.prepare("INSERT INTO logins (username, user_id, pw, must_change, created_at) VALUES ('siti', 3, 'x', 0, ?)").run(now);
  DB.raw.prepare("INSERT INTO watchers (token_hash, user_id, created_at) VALUES (?, 3, ?)").run(await S.sha256('C'.repeat(43)), now);
  assert.strictEqual((await J(await call('who', { bearer: 'C'.repeat(43) }))).body.account, 'ID siti', 'ID accounts by their ID');
  // the account is removed: its linked PC is refused at its next request, and stays unlinked
  DB.raw.prepare("DELETE FROM logins WHERE username = 'siti'").run();
  assert.strictEqual((await call('list', { bearer: 'C'.repeat(43) })).status, 401, 'ID removed by the admin: its PC gets no patient list');
  DB.raw.prepare('INSERT INTO watchers (token_hash, user_id, created_at) VALUES (?, 2, ?)').run(await S.sha256('D'.repeat(43)), now);
  assert.strictEqual((await call('list', { bearer: 'D'.repeat(43) })).status, 200);
  env.ALLOWED_EMAILS = 'a@x';
  assert.strictEqual((await call('list', { bearer: 'D'.repeat(43) })).status, 401, 'Google account taken off the list: same');
  assert.strictEqual((await call('state', { method: 'PUT', bearer: 'D'.repeat(43), body: state })).status, 401);
  env.ALLOWED_EMAILS = 'a@x, b@x';
  assert.strictEqual((await call('list', { bearer: 'D'.repeat(43) })).status, 401, 'allowed again: the PC has to be linked again');

  // the link ends 30 days after linking, or after 7 days without a check
  const p1 = await J(await call('pc', { uid: 1 }));
  assert.ok(Math.abs(p1.body.expiresAt - (p1.body.linkedAt + 30 * 864e5)) < 1, 'Account window shows when the link ends');
  assert.ok((await J(await call('state', { uid: 1 }))).body.linkEnds > now, 'so does the Results tracker');
  DB.raw.prepare('UPDATE watchers SET created_at = ?, last_seen = ? WHERE user_id = 1').run(now - 31 * 864e5, now - 60000);
  assert.strictEqual((await call('list', { bearer: t3 })).status, 401, '30 days: ended even while checking');
  assert.deepStrictEqual((await J(await call('pc', { uid: 1 }))).body, { linked: false });
  const t4 = (await J(await call('pc', { method: 'POST', uid: 1 }))).body.token;
  DB.raw.prepare('UPDATE watchers SET created_at = ?, last_seen = ? WHERE user_id = 1').run(now - 10 * 864e5, now - 8 * 864e5);
  assert.strictEqual((await call('list', { bearer: t4 })).status, 401, '7 days without a check: ended');
  assert.strictEqual((await J(await call('state', { uid: 1 }))).body.linked, false);
  assert.ok(DB.raw.prepare('SELECT event FROM audit').all().some(e => e.event === 'results tracker: PC link ended'));

  // the PC only looks up patients saved in the last 5 days
  const t5 = (await J(await call('pc', { method: 'POST', uid: 1 }))).body.token;
  DB.raw.prepare("UPDATE patients SET updated_at = ? WHERE id = ?").run(now - 6 * 864e5, '1'.repeat(32));
  assert.deepStrictEqual((await J(await call('list', { bearer: t5 }))).body.items, [], 'a patient past 5 days is not checked');

  // a backup PC: waits while the main PC checks, takes over with what the main PC had, and waits again
  {
    const wat = (name, col, ms) => DB.raw.prepare(`UPDATE watchers SET ${col} = ${col} - ? WHERE pc = ?`).run(ms, name);
    await call('pc', { method: 'DELETE', uid: 1 });
    const link = async (body) => (await J(await call('pc', { method: 'POST', uid: 1, body }))).body.token;
    const list = async (bearer, pc) => (await J(await call('list', { bearer, query: '?pc=' + pc }))).body;
    const put = (bearer, pc, keep, query = '?notify=0') => call('state', { method: 'PUT', bearer, query, body: { ...state, pc, keep } }).then(J);
    const seen = async () => (await J(await call('state', { uid: 1 }))).body;
    const red2 = await link(); await list(red2, 'RED2');
    await put(red2, 'RED2', { keys: ['LD00000001|', 'k2'], mine: ['m'] });
    assert.strictEqual((await seen()).backup, null);
    const red1 = await link({ backup: true });
    assert.strictEqual((await seen()).backup, null, 'not shown before its first check');
    assert.deepStrictEqual(await list(red1, 'RED1'), { standby: true, main: 'RED2' }, 'no patients go to a backup that is not needed');
    assert.ok((await list(red2, 'RED2')).items, 'the main PC stays linked'); assert.strictEqual((await list(red2, 'RED2')).last, undefined, 'its own files are up to date');
    let a = (await J(await call('pc', { uid: 1 }))).body;
    assert.deepStrictEqual([a.pc, a.backup.pc, a.backup.checking], ['RED2', 'RED1', false]);
    assert.strictEqual((await put(red1, 'RED1', { keys: [] })).body.standby, true); assert.strictEqual((await seen()).pc, 'RED2', "a backup's late check never replaces the main PC's");
    wat('RED2', 'last_seen', 11 * 60000); assert.ok((await list(red1, 'RED1')).standby, 'one missed check is not enough');
    wat('RED2', 'last_seen', 2 * 60000);
    let l = await list(red1, 'RED1');
    assert.deepStrictEqual(l.last, { keys: ['LD00000001|', 'k2'], mine: ['m'] }, 'takes over with what was already announced'); assert.ok(l.items);
    await put(red1, 'RED1', { keys: ['k3'] }); l = await seen();
    assert.deepStrictEqual([l.pc, l.linked, l.backup.checking, l.keep], ['RED1', true, true, undefined]);
    a = (await J(await call('pc', { uid: 1 }))).body; assert.deepStrictEqual([a.pc, a.backup.pc], ['RED2', 'RED1'], 'Account window: the names stay apart');
    assert.deepStrictEqual((await list(red2, 'RED2')).last, { keys: ['k3'] }, 'the main PC is back and goes on from the backup');
    assert.ok((await list(red1, 'RED1')).standby, 'the backup waits again');
    // renewing one leaves the other; Stop on one PC too; the main PC gone = the backup works
    const red1b = await link({ backup: true }); await list(red1b, 'RED1');
    assert.strictEqual((await call('list', { bearer: red1 })).status, 401, 'the earlier backup link ends');
    const red2b = await link(); await list(red2b, 'RED2');
    assert.strictEqual((await call('list', { bearer: red2 })).status, 401); assert.ok((await list(red1b, 'RED1')).standby);
    await call('pc', { method: 'DELETE', uid: 1, body: { pc: 'RED2' } });
    assert.strictEqual((await call('list', { bearer: red2b })).status, 401); assert.ok((await list(red1b, 'RED1')).items, 'main PC stopped: the backup works at once');
    const red1c = await link(); await list(red1c, 'RED1');
    assert.strictEqual((await call('list', { bearer: red1b })).status, 401, 'made the main PC: its backup link ends');
    await link({ backup: true }); await call('pc', { method: 'DELETE', uid: 1 });
    assert.strictEqual(DB.raw.prepare('SELECT count(*) n FROM watchers WHERE user_id = 1').get().n, 0, 'Stop tracker: both');
    // in words
    vm.runInContext('this.bi = rwBackupInfo', chipCtx);
    const bi = (o) => { const r = chipCtx.bi({ pc: 'RED1', lastSeen: now, expiresAt: now + 20 * 864e5, checking: false, ...o }, now); return [r.bad, r.text]; };
    assert.match(bi({})[1], /RED1: ready/); assert.strictEqual(bi({})[0], false); assert.match(bi({ checking: true })[1], /has taken over/);
    assert.match(bi({ lastSeen: now - 20 * 60000 })[1], /not answering/); assert.match(bi({ expiresAt: now + 864e5 })[1], /link ends/); assert.strictEqual(chipCtx.bi(null).text, '');
  }

  // Get from eHIS on a phone: fills Patient Demographic from the tracker PC's reading of the typed RN
  {
    const src23 = fs.readFileSync(path.join(__dirname, '../assets/js/23-my-patients.js'), 'utf8');
    const mpLdSrc = /function mpLd\(snap\) \{[\s\S]*?\n\}/.exec(src23)[0];
    const el = { patientHospitalID: { value: 'ld 0012-3456' } };
    const c = {
      navigator: { userAgent: 'iPhone' }, toasts: [], filled: [], signedIn: true, next: [], timers: 0,
      document: { getElementById: id => el[id] || null, addEventListener() {}, hidden: false },
      setInterval: () => ++c.timers, clearInterval() {}, Date,
    };
    vm.createContext(c);
    vm.runInContext(mpLdSrc + fs.readFileSync(path.join(__dirname, '../assets/js/04-ehis-import.js'), 'utf8') + `;
      var rwState = null;
      showToast = (t) => toasts.push(t); fillEhisDemographics = (d) => filled.push(d);
      rwSignedIn = () => signedIn; mpPush = async () => {};
      rwRefresh = async () => { if (next.length) rwState = next.shift(); ehisTrackerFill(); };
      this.api = { getFromEhis, ehisTrackerFill, waiting: () => ehisWaitLd };`, c);
    const { api } = c, last = () => c.toasts[c.toasts.length - 1];
    const demo = { nric: '900101125555', altId: '', gender: 'Male', age: '36Y', dob: '01/01/1990' };
    c.signedIn = false; await api.getFromEhis(); assert.match(last(), /Sign in/);
    c.signedIn = true; el.patientHospitalID.value = 'LD12'; await api.getFromEhis(); assert.match(last(), /Type the Hospital RN/);
    el.patientHospitalID.value = 'ld 0012-3456';
    c.next = [null]; await api.getFromEhis(); assert.match(last(), /No results-tracker PC/); assert.strictEqual(api.waiting(), '');
    // already read: fills at once, with the RN cleaned up
    c.next = [{ at: '2026-12-14T21:42:02+08:00', pc: 'PC-ONE', items: { LD00123456: { label: 'x', name: 'ALI BIN ABU', demo, ev: [] } } }];
    await api.getFromEhis();
    assert.strictEqual(c.filled.length, 1); assert.strictEqual(c.filled[0].name, 'ALI BIN ABU'); assert.strictEqual(c.filled[0].hospitalId, 'LD00123456'); assert.strictEqual(c.filled[0].nric, demo.nric);
    // not read yet: waits, then fills on the refresh that brings it
    c.next = [{ at: '2026-12-14T21:42:02+08:00', pc: 'PC-ONE', items: {} }];
    await api.getFromEhis(); assert.match(last(), /PC-ONE, last check \d\d:\d\d/); assert.strictEqual(api.waiting(), 'LD00123456'); assert.strictEqual(c.filled.length, 1);
    c.next = [{ items: { LD00123456: { name: 'ALI BIN ABU', demo, ev: [] } } }]; await vm.runInContext('rwRefresh()', c);
    assert.strictEqual(c.filled.length, 2); assert.strictEqual(api.waiting(), '');
    // the page moved to another patient meanwhile: nothing fills
    c.next = [{ items: {} }]; await api.getFromEhis();
    el.patientHospitalID.value = 'LD99999999';
    c.next = [{ items: { LD00123456: { name: 'ALI BIN ABU', demo, ev: [] } } }]; await vm.runInContext('rwRefresh()', c);
    assert.strictEqual(c.filled.length, 2); assert.strictEqual(api.waiting(), '');
    // eHIS has no such RN / an old helper on the PC: says so, stops waiting
    c.next = [{ items: { LD99999999: { name: '', ev: [] } } }]; await api.getFromEhis(); assert.match(last(), /no patient details for LD99999999/); assert.strictEqual(api.waiting(), '');
    c.next = [{ items: { LD99999999: { label: 'x', ev: [] } } }]; await api.getFromEhis(); assert.match(last(), /old PC helper/);
    assert.strictEqual(c.filled.length, 2);
  }
  console.log('results tracker checks OK');
})().catch(err => { console.error(err); process.exit(1); });
