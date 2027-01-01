// Orders (bloods, TTO = home medicines) from the doctor's phone. The phone asks, the linked work PC (pc-helper/ehis-watch.ps1 -Phone)
// places the order in eHIS under the doctor's own saved login.
// Doctor's own device (session cookie, "my own device" sign-ins only):
//   GET  /api/orders/status            -> { pc, alive, key, fresh, job }
//   POST /api/orders/key { }           -> { id, challenge, user }   new passkey (signed in within 10 min)
//   POST /api/orders/key-save { id, credentialId, publicKey, clientDataJSON, authenticatorData }
//   POST /api/orders/list { }          -> { id }   ask the PC for the ED list, its sets and tests
//   GET  /api/orders/job?id=           -> { status, result }
//   POST /api/orders/prepare { listId, enc, tests | drugs: [{ drug, dose, freq, days, nm, how }], weight } -> { id, challenge, credentialId, order }
//                                         weight (kg, TTO): the PC fills it in only when eHIS has none; how = the sum behind the dose, shown only
//                                         nm = marked "not by mouth"; the PC releases nothing when eHIS's route does not agree
//   POST /api/orders/confirm { id, credentialId, clientDataJSON, authenticatorData, signature }
// The linked PC (Authorization: Bearer token):
//   GET  /api/orders/next?pc=NAME      -> { job: { id, kind, data } | null }   + standby: the backup PC, not needed now
//   POST /api/orders/result { id, ok, result }
// An order can only name a visit and tests (or drugs) from a list the PC sent in the last 10 minutes; the passkey signs a
// challenge stored with that order, so what is confirmed cannot be changed afterwards. It is handed to the PC once,
// and never later than 2 minutes after it was confirmed.
import { json, getSession, accountAllowed, sha256, audit, randomToken, purgePhone, LIST_KEEP_MS } from '../../../lib/session.js';
import { linkOver, mainWorking, pcName } from '../../../lib/watcher.js';
import { newKeyOk, signedOk } from '../../../lib/passkey.js';

const WAIT_MS = 2 * 60 * 1000, RUN_MS = 10 * 60 * 1000, ALIVE_MS = 45 * 1000, FRESH_MS = 10 * 60 * 1000, MAX_RESULT = 400000;
// an order that is waiting, or that a PC took and has not answered for (it may still be running)
const ACTIVE = "kind = 'order' AND ((status = 'queued' AND queued_at >= ?) OR (status = 'taken' AND taken_at >= ?))";
const parse = (t, or) => { try { return JSON.parse(t); } catch (e) { return or; } };

async function linkedPc(request, env, now) {
  const m = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization') || '');
  if (!m) return null;
  const row = await env.DB.prepare('SELECT w.token_hash, w.user_id, w.created_at, w.last_seen, w.phone_at, w.backup, u.email, l.username FROM watchers w JOIN users u ON u.id = w.user_id LEFT JOIN logins l ON l.user_id = u.id WHERE w.token_hash = ?')
    .bind(await sha256(m[1])).first();
  // last_seen 0 = a link its PC has not accepted yet
  return row && row.last_seen && !linkOver(row, now) && accountAllowed(env, row) ? row : null;
}

export async function onRequest({ request, env, params }) {
  if (!env.DB) return json({ error: 'accounts are not set up on this site' }, 503);
  const route = (params.path || []).join('/'), method = request.method, url = new URL(request.url), now = Date.now();
  const b = method === 'POST' ? parse(await request.text(), null) || {} : {};
  const expire = (userId) => env.DB.prepare("UPDATE phone_jobs SET status = 'expired' WHERE user_id = ? AND status = 'queued' AND queued_at < ?").bind(userId, now - WAIT_MS).run();

  // ---- the work PC ----
  if ((route === 'next' && method === 'GET') || (route === 'result' && method === 'POST')) {
    const link = await linkedPc(request, env, now), userId = link && link.user_id;
    if (!link) return json({ error: 'this PC is not linked (Set up on this PC again)' }, 401);
    const pc = pcName(url.searchParams.get('pc'));
    if (route === 'next') {
      if (now - link.phone_at > 15000) await env.DB.prepare('UPDATE watchers SET phone_at = ? WHERE token_hash = ?').bind(now, link.token_hash).run();
      // an order a PC took keeps the backup waiting too: the main PC does not ask while it places one
      if (link.backup && (await mainWorking(env, userId, now, 'phone_at') || await env.DB.prepare("SELECT 1 FROM phone_jobs WHERE user_id = ? AND kind = 'order' AND status = 'taken' AND taken_at >= ?").bind(userId, now - RUN_MS).first()))
        return json({ job: null, standby: true });
      await purgePhone(env, now);
      await expire(userId);
      await env.DB.prepare('INSERT INTO phone_pc (user_id, pc, seen_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET pc = excluded.pc, seen_at = excluded.seen_at WHERE phone_pc.seen_at < ? OR phone_pc.pc != excluded.pc')
        .bind(userId, pc, now, now - 15000).run();
      // one statement: a job can be taken once only
      const job = await env.DB.prepare("UPDATE phone_jobs SET status = 'taken', taken_at = ? WHERE id = (SELECT id FROM phone_jobs WHERE user_id = ? AND status = 'queued' ORDER BY queued_at LIMIT 1) AND status = 'queued' RETURNING id, kind, data")
        .bind(now, userId).first();
      if (job && job.kind === 'order') await audit(env, userId, 'phone order ' + job.id.slice(0, 8) + ' taken by ' + pc, pc);
      return json({ job: job ? { id: job.id, kind: job.kind, data: parse(job.data, {}) } : null });
    }
    const result = JSON.stringify(b.result || {});
    if (result.length > MAX_RESULT) return json({ error: 'too long' }, 400);
    const done = await env.DB.prepare("UPDATE phone_jobs SET status = ?, result = ?, done_at = ? WHERE id = ? AND user_id = ? AND status = 'taken' RETURNING kind")
      .bind(b.ok === true ? 'done' : 'failed', result, now, String(b.id || ''), userId).first();
    if (done && done.kind === 'order') await audit(env, userId, 'phone order ' + String(b.id).slice(0, 8) + (b.ok === true ? ' done' : ' needs checking'), 'server');
    return done ? json({ ok: true }) : json({ error: 'no such job' }, 409);
  }

  // ---- the doctor's own device ----
  if (method === 'POST' && request.headers.get('x-eddoc') !== '1') return json({ error: 'bad request' }, 400);
  const s = await getSession(request, env, now);
  if (!s) return json({ error: 'signed out' }, 401);
  if (!s.trusted) return json({ error: 'Phone orders work only on your own device: sign in there with "This is my own device" ticked.' }, 403);
  const key = await env.DB.prepare('SELECT * FROM passkeys WHERE user_id = ?').bind(s.userId).first();
  const fresh = async () => now - (await env.DB.prepare('SELECT created_at FROM sessions WHERE token_hash = ?').bind(s.hash).first()).created_at < FRESH_MS;
  const busy = () => env.DB.prepare(`SELECT id FROM phone_jobs WHERE user_id = ? AND ${ACTIVE}`).bind(s.userId, now - WAIT_MS, now - RUN_MS).first();
  const add = async (kind, status, data = {}, challenge = '') => {
    const id = randomToken();
    await env.DB.prepare('INSERT INTO phone_jobs (id, user_id, kind, status, data, challenge, created_at, queued_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, s.userId, kind, status, JSON.stringify(data), challenge, now, status === 'queued' ? now : 0).run();
    return id;
  };
  const show = (j) => ({ id: j.id, kind: j.kind, status: j.status === 'taken' && now - j.taken_at > RUN_MS ? 'lost' : j.status, at: j.queued_at,
    order: j.kind === 'order' ? parse(j.data, {}) : undefined, result: parse(j.result, null) });

  if (route === 'status' && method === 'GET') {
    await expire(s.userId);
    const pc = await env.DB.prepare('SELECT pc, seen_at FROM phone_pc WHERE user_id = ?').bind(s.userId).first();
    const last = await env.DB.prepare("SELECT * FROM phone_jobs WHERE user_id = ? AND kind = 'order' AND status != 'confirm' AND queued_at > ? ORDER BY queued_at DESC LIMIT 1").bind(s.userId, now - 3600 * 1000).first();
    const running = await env.DB.prepare("SELECT id FROM phone_jobs WHERE user_id = ? AND status = 'taken' AND taken_at >= ?").bind(s.userId, now - RUN_MS).first();
    return json({ pc: pc ? pc.pc : '', alive: !!pc && (now - pc.seen_at < ALIVE_MS || !!running), key: !!key, keyDevice: key ? key.device : '', fresh: await fresh(), job: last ? show(last) : null });
  }
  if (route === 'job' && method === 'GET') {
    await expire(s.userId); await purgePhone(env, now);
    const j = await env.DB.prepare('SELECT * FROM phone_jobs WHERE id = ? AND user_id = ?').bind(url.searchParams.get('id') || '', s.userId).first();
    return j ? json(show(j)) : json({ error: 'That list is more than 10 minutes old. Load it again.' }, 404);
  }
  if (method !== 'POST') return json({ error: 'not found' }, 404);

  if (route === 'key' || route === 'key-save') {
    // a copied session cookie must not be able to add its own passkey
    if (!await fresh()) return json({ error: 'For safety, sign out of ED Doc and sign in again, then set up the fingerprint within 10 minutes.' }, 403);
    if (route === 'key') { const challenge = randomToken(); return json({ id: await add('key', 'confirm', {}, challenge), challenge, user: String(s.userId), name: s.name || s.email }); }
    const j = await env.DB.prepare("DELETE FROM phone_jobs WHERE id = ? AND user_id = ? AND kind = 'key' AND created_at >= ? RETURNING challenge").bind(String(b.id || ''), s.userId, now - WAIT_MS).first();
    if (!j || !await newKeyOk(b, j.challenge, url.origin)) return json({ error: 'The fingerprint could not be set up. Try again.' }, 400);
    await env.DB.prepare('INSERT INTO passkeys (user_id, cred_id, pub, device, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET cred_id = excluded.cred_id, pub = excluded.pub, device = excluded.device, created_at = excluded.created_at')
      .bind(s.userId, b.credentialId, b.publicKey, s.device, now).run();
    await audit(env, s.userId, 'phone orders: fingerprint set up' + (key ? ' (replaced the earlier one)' : ''), s.device);
    return json({ ok: true });
  }
  if (route === 'list') {
    await env.DB.prepare("DELETE FROM phone_jobs WHERE user_id = ? AND kind = 'list'").bind(s.userId).run();
    return json({ id: await add('list', 'queued') });
  }
  if (route === 'prepare') {
    if (!key) return json({ error: 'Set up your fingerprint first.' }, 403);
    const l = await env.DB.prepare("SELECT result FROM phone_jobs WHERE id = ? AND user_id = ? AND kind = 'list' AND status = 'done' AND created_at >= ?").bind(String(b.listId || ''), s.userId, now - LIST_KEEP_MS).first();
    if (!l) return json({ error: 'That list is more than 10 minutes old. Load it again.' }, 409);
    const list = parse(l.result, {}), tto = !!b.drugs;
    if (tto && !list.tto) return json({ error: 'The PC helper on that PC is too old for TTO from the phone. Update it, or send the TTO on the PC.' }, 409);
    const p = [...(list.rows || []), ...(tto && list.outRows || [])].find(r => r.enc === b.enc);   // checked-out patients: TTO only
    const tests = Array.isArray(b.tests) ? [...new Set(b.tests)] : [];
    if (!p || !/^LD\d{8}$/.test(p.id)) return json({ error: 'This patient cannot be ordered for from the phone. Use the PC.' }, 400);
    const text = (v) => String(v === undefined ? '' : v).trim();
    const drugs = tto && Array.isArray(b.drugs) ? b.drugs.map(d => { d = Object(d); return { drug: text(d.drug), dose: text(d.dose), freq: text(d.freq).toUpperCase(), days: text(d.days), nm: d.nm === true, ...(text(d.how) ? { how: text(d.how).slice(0, 160) } : {}) }; }) : [], weight = tto ? text(b.weight) : '';
    if (tto) {
      if (weight && !(/^\d{1,3}(\.\d{1,2})?$/.test(weight) && +weight >= 1 && +weight <= 200)) return json({ error: 'The weight must be in kg, 1 to 200.' }, 400);
      if (!drugs.length || drugs.length > 10) return json({ error: 'Choose 1 to 10 drugs.' }, 400);
      // same rules as ParseLine in pc-helper/ehis-tto-tab.ps1
      for (const d of drugs) {
        const bad = !(list.tto.drugs || []).includes(d.drug) ? "is not in the PC's drug list" : !/^\d+(\.\d+)?\s*[A-Za-z]+$/.test(d.dose) || !(parseFloat(d.dose) > 0) ? 'the dose must look like 1000 MG'
          : !/^[A-Z0-9]{2,6}$/.test(d.freq) ? 'choose a frequency' : !/^\d{1,2}$/.test(d.days) || +d.days < 1 ? 'days must be 1 to 99' : '';
        if (bad) return json({ error: d.drug.slice(0, 80) + ': ' + bad + '.' }, 400);
      }
    } else if (!tests.length || tests.length > 60 || tests.some(t => !(list.tests || []).includes(t))) return json({ error: 'Choose at least one test from the list.' }, 400);
    if (await busy()) return json({ error: 'Your last order is still running. Wait for its answer.' }, 409);
    await env.DB.prepare("DELETE FROM phone_jobs WHERE user_id = ? AND kind = 'order' AND status = 'confirm'").bind(s.userId).run();
    const order = { enc: p.enc, ld: p.id, name: p.name, age: p.age, sex: p.sex, at: p.at, by: list.by, ...(tto ? { outAt: p.outAt || '', ...(weight ? { weight } : {}), drugs } : { tests }) }, challenge = randomToken();
    return json({ id: await add('order', 'confirm', order, challenge), challenge, credentialId: key.cred_id, order });
  }
  if (route === 'confirm') {
    const j = await env.DB.prepare("SELECT id, challenge FROM phone_jobs WHERE id = ? AND user_id = ? AND kind = 'order' AND status = 'confirm' AND created_at >= ?").bind(String(b.id || ''), s.userId, now - WAIT_MS).first();
    if (!j) return json({ error: 'This order was not confirmed within 2 minutes. Nothing was sent: start again.' }, 409);
    if (!key || !await signedOk(b, key, j.challenge, url.origin)) {
      await audit(env, s.userId, 'phone order refused: fingerprint check failed', s.device);
      return json({ error: 'The fingerprint check failed. Nothing was sent.' }, 403);
    }
    const sent = await env.DB.prepare(`UPDATE phone_jobs SET status = 'queued', queued_at = ? WHERE id = ? AND status = 'confirm' AND NOT EXISTS (SELECT 1 FROM phone_jobs WHERE user_id = ? AND ${ACTIVE}) RETURNING id`)
      .bind(now, j.id, s.userId, now - WAIT_MS, now - RUN_MS).first();
    if (!sent) return json({ error: 'Your last order is still running. This one was not sent.' }, 409);
    await audit(env, s.userId, 'phone order ' + j.id.slice(0, 8) + ' confirmed', s.device);
    return json({ ok: true, id: j.id });
  }
  return json({ error: 'not found' }, 404);
}
