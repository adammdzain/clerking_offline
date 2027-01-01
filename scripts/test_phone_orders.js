// self-check: phone orders (functions/api/orders, lib/passkey.js) on node:sqlite with the D1 migrations and a
// software passkey. node scripts/test_phone_orders.js
const assert = require('assert'), fs = require('fs'), path = require('path'), nc = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { pathToFileURL } = require('url');
const root = path.join(__dirname, '..');
const db = new DatabaseSync(':memory:');
for (const f of fs.readdirSync(root + '/migrations').sort()) db.exec(fs.readFileSync(root + '/migrations/' + f, 'utf8'));
const DB = { prepare(sql) { let a = []; const st = { bind(...x) { a = x; return st; }, async first() { return db.prepare(sql).get(...a) || null; },
  async all() { return { results: db.prepare(sql).all(...a) }; }, async run() { db.prepare(sql).run(...a); return { success: true }; } }; return st; } };
const O = 'https://x.example';
// software authenticator
function passkey() {
  const { publicKey, privateKey } = nc.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const id = nc.randomBytes(20).toString('base64url');
  const auth = (host, flags) => Buffer.concat([nc.createHash('sha256').update(host).digest(), Buffer.from([flags]), Buffer.alloc(4)]);
  const client = (type, challenge, origin) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  return {
    make: (ch, { flags = 0x45, origin = O } = {}) => ({ credentialId: id, publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
      clientDataJSON: client('webauthn.create', ch, origin).toString('base64url'), authenticatorData: auth('x.example', flags).toString('base64url') }),
    sign: (ch, { flags = 5, origin = O, host = 'x.example', type = 'webauthn.get' } = {}) => {
      const a = auth(host, flags), c = client(type, ch, origin);
      return { credentialId: id, clientDataJSON: c.toString('base64url'), authenticatorData: a.toString('base64url'),
        signature: nc.sign('sha256', Buffer.concat([a, nc.createHash('sha256').update(c).digest()]), privateKey).toString('base64url') };
    },
  };
}
(async () => {
  const { onRequest } = await import(pathToFileURL(root + '/functions/api/orders/[[path]].js').href);
  const S = await import(pathToFileURL(root + '/lib/session.js').href);
  const env = { DB, ALLOWED_EMAILS: 'a@x, b@x' }, cookies = {}, bearer = {};
  const session = async (name, uid, trusted, age = 0) => { const t = S.randomToken(), n = Date.now(); cookies[name] = t;
    db.prepare('INSERT INTO sessions (token_hash, user_id, trusted, created_at, last_seen, expires_at) VALUES (?, ?, ?, ?, ?, ?)').run(await S.sha256(t), uid, trusted, n - age, n, n + 1e9); };
  for (const [uid, email] of [[1, 'a@x'], [2, 'b@x']]) {
    db.prepare('INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)').run(uid, email, 'Dr ' + uid, Date.now());
    bearer[uid] = S.randomToken();
    db.prepare('INSERT INTO watchers (token_hash, user_id, created_at, last_seen) VALUES (?, ?, ?, ?)').run(await S.sha256(bearer[uid]), uid, Date.now(), Date.now());
    await session('p' + uid, uid, 1);
  }
  await session('shared', 1, 0); await session('old', 1, 1, 11 * 60000);
  const call = async (as, p, body, headers = {}) => { const r = await onRequest({ env, params: { path: p.split('?')[0].split('/') }, request: new Request(O + '/api/orders/' + p, {
    method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body),
    headers: { ...(typeof as === 'number' ? { authorization: 'Bearer ' + bearer[as] } : as ? { cookie: 'ed_session=' + cookies[as], 'x-eddoc': '1' } : {}), ...headers } }) });
    return { status: r.status, ...(await r.json()) }; };
  const age = (id, ms, col = 'queued_at') => db.prepare(`UPDATE phone_jobs SET ${col} = ${col} - ? WHERE id = ?`).run(ms, id);

  // who may use it
  assert.strictEqual((await call('', 'status')).status, 401);
  assert.strictEqual((await call('shared', 'status')).status, 403, 'a shared PC sign-in cannot order');
  assert.strictEqual((await call('p1', 'list', {}, { 'x-eddoc': '' })).status, 400, 'a cross-site form is refused');
  assert.strictEqual((await call('', 'next', undefined, { authorization: 'Bearer ' + 'A'.repeat(43) })).status, 401);
  let r = await call('p1', 'status'); assert.deepStrictEqual([r.alive, r.key, r.job], [false, false, null]);

  // fingerprint: fresh sign-in only, UV needed, right site, one use
  assert.strictEqual((await call('old', 'key', {})).status, 403, 'an 11-minute-old sign-in cannot add a passkey');
  const k = passkey(), k2 = passkey();
  r = await call('p1', 'key', {});
  assert.strictEqual((await call('p1', 'key-save', { id: r.id, ...k.make(r.challenge, { flags: 0x41 }) })).status, 400, 'no fingerprint used');
  assert.strictEqual((await call('p1', 'key-save', { id: r.id, ...k.make(r.challenge) })).status, 400, 'that try is used up');
  r = await call('p1', 'key', {}); assert.strictEqual((await call('p1', 'key-save', { id: r.id, ...k.make(r.challenge, { origin: 'https://evil.example' }) })).status, 400);
  r = await call('p1', 'key', {}); assert.strictEqual((await call('p1', 'key-save', { id: r.id, ...k.make(r.challenge) })).status, 200);

  // list: PC takes it once, only its own doctor's
  const list = async () => { const q = await call('p1', 'list', {}); const n = await call(1, 'next?pc=PC1'); assert.strictEqual(n.job.id, q.id);
    assert.strictEqual((await call(1, 'result', { id: q.id, ok: true, result: { by: 'DRA', rows: [{ enc: '111', id: 'LD00000011', name: 'SITI', age: '40Y', sex: 'Female', at: 'x' }, { enc: '222', id: 'TM00000022', name: 'NEW' }], sets: [], tests: ['RP', 'LFT'] } })).status, 200); return q.id; };
  const q = await call('p1', 'list', {});
  assert.strictEqual((await call(2, 'next?pc=PC2')).job, null, "another doctor's PC gets nothing");
  assert.strictEqual((await call(1, 'next?pc=PC1')).job.kind, 'list'); assert.strictEqual((await call(1, 'next?pc=PC1')).job, null, 'taken once');
  assert.strictEqual((await call(2, 'result', { id: q.id, ok: true, result: {} })).status, 409);
  let L = await list();
  r = await call('p1', 'job?id=' + L); assert.strictEqual(r.status === 'done' || r.result.rows.length === 2, true);
  assert.strictEqual((await call('p2', 'job?id=' + L)).status, 404, "another doctor cannot read the list");
  assert.strictEqual((await call('p1', 'status')).alive, true);

  // order: only a visit and tests from that list
  const prep = (o = {}) => call('p1', 'prepare', { listId: L, enc: '111', tests: ['RP'], ...o });
  assert.strictEqual((await prep({ enc: '999' })).status, 400); assert.strictEqual((await prep({ enc: '222' })).status, 400, 'temporary ID');
  assert.strictEqual((await prep({ tests: ['RP', 'x" -DryRun'] })).status, 400, 'a test that is not on the list'); assert.strictEqual((await prep({ tests: [] })).status, 400);
  assert.strictEqual((await call('p2', 'prepare', { listId: L, enc: '111', tests: ['RP'] })).status, 403, 'no passkey');
  let o = await prep(); assert.deepStrictEqual([o.order.ld, o.order.name, o.order.tests], ['LD00000011', 'SITI', ['RP']]);
  assert.strictEqual((await call(1, 'next?pc=PC1')).job, null, 'not confirmed: the PC never sees it');
  for (const [bad, why] of [[k.sign('AAAA'), 'other challenge'], [k.sign(o.challenge, { flags: 1 }), 'no fingerprint'], [k.sign(o.challenge, { origin: 'https://evil.example' }), 'other site'],
    [k.sign(o.challenge, { host: 'evil.example' }), 'other rpId'], [k.sign(o.challenge, { type: 'webauthn.create' }), 'other type'], [k2.sign(o.challenge), 'other key'],
    [{ ...k2.sign(o.challenge), credentialId: k.sign('a').credentialId }, 'forged signature'], [{}, 'nothing']])
    assert.strictEqual((await call('p1', 'confirm', { id: o.id, ...bad })).status, 403, why);
  assert.strictEqual((await call(1, 'next?pc=PC1')).job, null, 'still not sent');
  assert.strictEqual((await call('p1', 'confirm', { id: o.id, ...k.sign(o.challenge) })).status, 200);
  assert.strictEqual((await call('p1', 'confirm', { id: o.id, ...k.sign(o.challenge) })).status, 409, 'replay');
  assert.strictEqual((await prep()).status, 409, 'one order at a time');
  let n = await call(1, 'next?pc=PC1'); assert.deepStrictEqual([n.job.id, n.job.data.enc, n.job.data.tests], [o.id, '111', ['RP']]);
  assert.strictEqual((await call(1, 'next?pc=PC1')).job, null, 'an order runs once'); assert.strictEqual((await prep()).status, 409, 'still running');
  assert.strictEqual((await call(1, 'result', { id: o.id, ok: true, result: { text: 'ordered' } })).status, 200);
  assert.strictEqual((await call(1, 'result', { id: o.id, ok: false, result: {} })).status, 409, 'answered once');
  r = await call('p1', 'status'); assert.deepStrictEqual([r.job.status, r.job.result.text], ['done', 'ordered']);

  // TTO: drugs of the PC's own list only, each with a dose, frequency and days; checked-out patients for TTO only
  {
    const q = await call('p1', 'list', {}); await call(1, 'next?pc=PC1');
    await call(1, 'result', { id: q.id, ok: true, result: { by: 'DRA', rows: [{ enc: '111', id: 'LD00000011', name: 'SITI' }], outRows: [{ enc: '333', id: 'LD00000033', name: 'ALI', outAt: '31/12/2026 10:00' }], sets: [], tests: ['RP'],
      tto: { sets: [], drugs: ['Paracetamol 500mg Tab', 'Calamine Lotion BPC'], freqs: ['QID'] } } });
    const D = { drug: 'Paracetamol 500mg Tab', dose: ' 1000 MG ', freq: 'qid', days: '3' };
    const tto = (d, o = {}) => call('p1', 'prepare', { listId: q.id, enc: '333', drugs: d === undefined ? [D] : d, ...o });
    assert.strictEqual((await call('p1', 'prepare', { listId: q.id, enc: '333', tests: ['RP'] })).status, 400, 'no bloods for a checked-out patient');
    assert.strictEqual((await tto([D], { listId: L })).status, 409); assert.match((await tto([D], { listId: L })).error, /more than 10|too old/);
    for (const [bad, why] of [[[], 'no drug'], [Array(11).fill(D), '11 drugs'], ['x', 'not a list'], [[null], 'null'], [[{ ...D, drug: 'Morphine' }], 'a drug that is not on the list'], [[{ ...D, dose: '0 MG' }], 'dose 0'], [[{ ...D, dose: '1000' }], 'no unit'],
      [[{ ...D, dose: '1,5 G' }], 'comma'], [[{ ...D, dose: '1 MG" -x' }], 'quote'], [[{ ...D, freq: '' }], 'no frequency'], [[{ ...D, freq: 'Q;D' }], 'bad frequency'], [[{ ...D, days: '0' }], 'no days'], [[{ ...D, days: '100' }], '100 days'], [[D, { ...D, days: '' }], 'second line']])
      assert.strictEqual((await tto(bad)).status, 400, why);
    const pw = await tto([{ ...D, how: '15 mg/kg x 11.3 kg' + 'x'.repeat(300) }], { weight: ' 11.3 ' }); assert.deepStrictEqual([pw.order.weight, pw.order.drugs[0].how.length], ['11.3', 160], 'weight and sum are kept for the confirm screen and the PC');
    const p = await tto([{ ...D, dose: '7.5 mL' }, { drug: 'Calamine Lotion BPC', dose: '1 APP', freq: 'BD', days: 7, nm: true, extra: 'x' }]);
    assert.deepStrictEqual(p.order.drugs, [{ drug: 'Paracetamol 500mg Tab', dose: '7.5 mL', freq: 'QID', days: '3', nm: false }, { drug: 'Calamine Lotion BPC', dose: '1 APP', freq: 'BD', days: '7', nm: true }]);
    assert.strictEqual('weight' in p.order || 'how' in p.order.drugs[0], false, 'no weight given: nothing about it');
    for (const w of ['0', '201', '3200', '11,3', "1';x", 'abc']) assert.strictEqual((await tto(undefined, { weight: w })).status, 400, 'not a weight: ' + w);
    assert.deepStrictEqual([p.order.ld, p.order.outAt, p.order.tests], ['LD00000033', '31/12/2026 10:00', undefined]);
    assert.strictEqual((await call('p1', 'confirm', { id: p.id, ...k2.sign(p.challenge) })).status, 403); assert.strictEqual((await call(1, 'next?pc=PC1')).job, null, 'TTO not confirmed: the PC never sees it');
    assert.strictEqual((await call('p1', 'confirm', { id: p.id, ...k.sign(p.challenge) })).status, 200); assert.strictEqual((await prep()).status, 409, 'bloods wait for the TTO');
    n = await call(1, 'next?pc=PC1'); assert.deepStrictEqual([n.job.id, n.job.data], [p.id, p.order]); assert.strictEqual((await call(1, 'next?pc=PC1')).job, null, 'a TTO runs once');
    assert.strictEqual((await call(1, 'result', { id: p.id, ok: true, result: { text: 'released' } })).status, 200);
  }
  L = await list();

  // 2 minutes: not confirmed in time, or no PC in time = never runs
  o = await prep(); age(o.id, 121000, 'created_at'); assert.strictEqual((await call('p1', 'confirm', { id: o.id, ...k.sign(o.challenge) })).status, 409);
  o = await prep(); await call('p1', 'confirm', { id: o.id, ...k.sign(o.challenge) }); age(o.id, 121000);
  assert.strictEqual((await call(1, 'next?pc=PC1')).job, null, 'too late for the PC'); assert.strictEqual((await call('p1', 'job?id=' + o.id)).status, 'expired');
  // PC took it and went silent: said so, never run again
  o = await prep(); await call('p1', 'confirm', { id: o.id, ...k.sign(o.challenge) }); await call(1, 'next?pc=PC1'); age(o.id, 601000, 'taken_at');
  assert.strictEqual((await call('p1', 'job?id=' + o.id)).status, 'lost'); assert.strictEqual((await call(1, 'next?pc=PC1')).job, null);
  // the list is gone after 10 minutes; link removed = PC stops
  age(L, 601000, 'created_at'); assert.strictEqual((await prep()).status, 409); await call(1, 'next?pc=PC1');
  assert.strictEqual(db.prepare("SELECT count(*) n FROM phone_jobs WHERE kind = 'list'").get().n, 0, 'ED list deleted');
  assert.ok(!db.prepare('SELECT event FROM audit').all().some(e => /SITI|LD0/.test(e.event)), 'no patient in the audit');

  // backup PC: gets nothing while the main PC asks, nor while an order is out; then exactly one of the two gets it
  {
    bearer[3] = S.randomToken(); const N = Date.now();
    db.prepare('INSERT INTO watchers (token_hash, user_id, created_at, last_seen, backup) VALUES (?, 1, ?, ?, 1)').run(await S.sha256(bearer[3]), N, N);
    db.prepare("DELETE FROM phone_jobs WHERE kind = 'order'").run();
    const quiet = () => db.prepare('UPDATE watchers SET phone_at = phone_at - 91000 WHERE user_id = 1 AND backup = 0').run();
    const main = () => call(1, 'next?pc=PC1'), spare = () => call(3, 'next?pc=PC3');
    await main(); const L2 = await list(), order = async () => { const p = await call('p1', 'prepare', { listId: L2, enc: '111', tests: ['RP'] }); assert.strictEqual((await call('p1', 'confirm', { id: p.id, ...k.sign(p.challenge) })).status, 200); return p.id; };
    let id = await order();
    r = await spare(); assert.deepStrictEqual([r.job, r.standby], [null, true]);
    assert.strictEqual((await call('p1', 'status')).pc, 'PC1', 'a waiting backup is not shown as the PC');
    assert.strictEqual((await main()).job.id, id); quiet();
    r = await spare(); assert.deepStrictEqual([r.job, r.standby], [null, true], 'the main PC is silent because it is placing the order');
    age(id, 601000, 'taken_at'); r = await spare(); assert.deepStrictEqual([r.job, r.standby], [null, undefined], 'main PC died with the order: the backup listens, that order never runs again');
    db.prepare("DELETE FROM phone_jobs WHERE kind = 'order'").run(); id = await order();
    r = await spare(); assert.strictEqual(r.job.id, id, 'main PC off: the backup takes it'); assert.strictEqual(r.job.data.by, 'DRA', 'with the eHIS login it was confirmed for');
    assert.strictEqual((await main()).job, null, 'the main PC is back: not a second time');
    assert.strictEqual((await call(3, 'result', { id, ok: true, result: { text: 'ordered' } })).status, 200);
    assert.strictEqual((await spare()).standby, true, 'and the backup waits again');
  }
  db.prepare('DELETE FROM watchers WHERE user_id = 1').run(); assert.strictEqual((await call(1, 'next?pc=PC1')).status, 401);
  await S.wipeUserData(env, 1); assert.strictEqual(db.prepare('SELECT (SELECT count(*) FROM passkeys) + (SELECT count(*) FROM phone_jobs) n').get().n, 0);
  console.log('phone orders checks OK');
})().catch(e => { console.error(e); process.exit(1); });
