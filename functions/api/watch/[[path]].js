// Results tracker on the doctor's account.
// Doctor's devices (session cookie):
//   POST   /api/watch/pc     -> { token }  link a work PC (the page hands the token to the PC helper);
//                                          one PC per doctor: the new PC's first check unlinks the old one
//   DELETE /api/watch/pc [{ token }]       unlink every PC (Stop), or only that unused link (its PC said No)
//   GET    /api/watch/state  -> the PC's latest check (+ linked, lastSeen) or 404
//   GET    /api/watch/pc     -> { linked, pc, lastSeen, linkedAt, expiresAt }  tracker status for the Account window
//   POST|DELETE /api/watch/sub { endpoint } notifications for this device
//   GET    /api/watch/vapid  -> { key }    public key for subscribing
//   POST   /api/watch/seen { ld, keys }    results marked Seen (state GET returns them as seen: { LD: [keys] })
//   POST   /api/watch/hide { ld }          take a patient the PC added (items[LD].auto = arrival time) off, for this visit
// The linked PC (Authorization: Bearer <token>):
//   GET    /api/watch/who    -> { name, account }  whose link this is: the helper asks the doctor before saving it
//   GET    /api/watch/list   -> { items: [{ ld, label }], hidden: [{ ld, at }], account }  = My patients tabs with an
//                               eHIS ID; removed visits + whose link it is, for the patients the PC adds from the ED list
//   PUT    /api/watch/state[?notify=1]  { at, pc, err, new, items }
import { json, getSession, accountAllowed, sha256, audit, deviceName, randomToken, purgeOld, KEEP_MS } from '../../../lib/session.js';
import { vapidKeys, notifyUser, PUSH_HOSTS } from '../../../lib/push.js';
import { linkEnds, linkOver, hideVisit, hiddenVisits, visitHidden } from '../../../lib/watcher.js';

const MAX_STATE = 2000000;
const LD = /^[A-Z]{2}\d{6,10}$/, SEEN_KEEP_MS = 3 * 24 * 3600 * 1000;

// The account's linked PC, or null; ended links are removed here. A link no PC has used yet (Set up on
// this PC pressed, the PC still asking the doctor) waits behind the PC that is checking.
async function linkedPc(env, userId, now) {
  const { results } = await env.DB.prepare('SELECT token_hash, created_at, last_seen FROM watchers WHERE user_id = ? ORDER BY last_seen DESC, created_at DESC').bind(userId).all();
  for (const w of results.filter(w => linkOver(w, now))) {
    await env.DB.prepare('DELETE FROM watchers WHERE token_hash = ?').bind(w.token_hash).run();
    await audit(env, userId, 'results tracker: PC link ended', 'server');
  }
  return results.find(w => !linkOver(w, now)) || null;
}

async function watcher(request, env, now, route) {
  const m = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization') || '');
  if (!m) return null;
  const hash = await sha256(m[1]);
  const row = await env.DB.prepare('SELECT w.user_id, w.created_at, w.last_seen, u.email, l.username FROM watchers w JOIN users u ON u.id = w.user_id LEFT JOIN logins l ON l.user_id = u.id WHERE w.token_hash = ?').bind(hash).first();
  if (!row || linkOver(row, now)) return null;
  if (!accountAllowed(env, row)) {   // the account was removed: its PC stops too, not only its devices
    await env.DB.prepare('DELETE FROM watchers WHERE user_id = ?').bind(row.user_id).run();
    await audit(env, row.user_id, 'results tracker: PC unlinked, account no longer allowed', 'server');
    return null;
  }
  if (route !== 'who') {   // who = the helper asking the doctor before it keeps the link: not a check
    await env.DB.prepare('UPDATE watchers SET last_seen = ? WHERE token_hash = ?').bind(now, hash).run();
    // this PC's first check: the account's previous PC stops (one PC per doctor)
    if (!row.last_seen) await env.DB.prepare('DELETE FROM watchers WHERE user_id = ? AND token_hash != ?').bind(row.user_id, hash).run();
  }
  await purgeOld(env, now);
  return row.user_id;
}

export async function onRequest({ request, env, params, waitUntil }) {
  if (!env.DB) return json({ error: 'accounts are not set up on this site' }, 503);
  const route = (params.path || []).join('/');
  const method = request.method;
  const url = new URL(request.url);
  const now = Date.now();

  if (route === 'vapid' && method === 'GET') return json({ key: (await vapidKeys(env)).pub });

  // ---- the work PC ----
  if (route === 'list' || route === 'who' || (route === 'state' && method === 'PUT')) {
    const userId = await watcher(request, env, now, route);
    if (!userId) return json({ error: 'this PC is not linked (Set up on this PC again)' }, 401);
    const u = await env.DB.prepare('SELECT email, name FROM users WHERE id = ?').bind(userId).first();
    const account = u.email.startsWith('user:') ? 'ID ' + u.email.slice(5) : u.email;
    if (route === 'who' && method === 'GET') return json({ name: u.name, account });
    if (route === 'list' && method === 'GET') {
      const { results } = await env.DB.prepare("SELECT ld, label FROM patients WHERE user_id = ? AND ld != '' AND updated_at >= ? ORDER BY created_at")
        .bind(userId, now - KEEP_MS).all();
      return json({ items: results, hidden: await hiddenVisits(env, userId), account });
    }
    if (route === 'state') {
      const text = await request.text();
      let state;
      try { state = JSON.parse(text); } catch (e) { return json({ error: 'bad body' }, 400); }
      if (!state || typeof state.items !== 'object' || text.length > MAX_STATE) return json({ error: 'bad body' }, 400);
      await env.DB.prepare('INSERT INTO watch_state (user_id, data, at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, at = excluded.at')
        .bind(userId, text, Date.now()).run();
      if (url.searchParams.get('notify') === '1') waitUntil(notifyUser(env, userId));
      return json({ ok: true });
    }
    return json({ error: 'bad request' }, 400);
  }

  // ---- the doctor's devices ----
  if (method !== 'GET' && request.headers.get('x-eddoc') !== '1') return json({ error: 'bad request' }, 400);
  const s = await getSession(request, env);
  if (!s) return json({ error: 'signed out' }, 401);

  if (route === 'pc' && method === 'POST') {
    const token = randomToken();
    // a PC that is checking keeps its link until this one's first check (the helper asks first: No changes nothing)
    await env.DB.prepare('DELETE FROM watchers WHERE user_id = ? AND last_seen = 0').bind(s.userId).run();   // an earlier link no PC used
    await env.DB.prepare('INSERT INTO watchers (token_hash, user_id, created_at) VALUES (?, ?, ?)').bind(await sha256(token), s.userId, Date.now()).run();
    await audit(env, s.userId, 'results tracker: PC linked', deviceName(request));
    return json({ token });
  }
  if (route === 'pc' && method === 'GET') {
    const w = await linkedPc(env, s.userId, now);
    if (!w) return json({ linked: false });
    const st = await env.DB.prepare("SELECT json_extract(data, '$.pc') AS pc, at FROM watch_state WHERE user_id = ?").bind(s.userId).first();
    // the stored check may be from the PC linked before this one: name it only once the new PC has reported
    return json({ linked: true, pc: st && st.at > w.created_at ? st.pc || '' : '', lastSeen: w.last_seen || 0, linkedAt: w.created_at, expiresAt: linkEnds(w) });
  }
  if (route === 'pc' && method === 'DELETE') {
    let token = '';
    try { token = String((await request.json()).token || ''); } catch (e) { /* no body: Stop */ }
    if (token) {   // the new link only: its PC said No, so the PC checking now goes on
      await env.DB.prepare('DELETE FROM watchers WHERE user_id = ? AND token_hash = ?').bind(s.userId, await sha256(token)).run();
      await audit(env, s.userId, 'results tracker: PC link refused', deviceName(request));
      return json({ ok: true });
    }
    await env.DB.prepare('DELETE FROM watchers WHERE user_id = ?').bind(s.userId).run();
    await audit(env, s.userId, 'results tracker: PC unlinked', deviceName(request));
    return json({ ok: true });
  }
  if (route === 'state' && method === 'GET') {
    const row = await env.DB.prepare('SELECT data FROM watch_state WHERE user_id = ?').bind(s.userId).first();
    const w = await linkedPc(env, s.userId, now);
    if (!row) return json({ error: 'none', linked: !!w }, 404);
    const { results } = await env.DB.prepare('SELECT ld, key FROM watch_seen WHERE user_id = ?').bind(s.userId).all();
    const seen = {};
    for (const r of results) (seen[r.ld] = seen[r.ld] || []).push(r.key);
    const data = JSON.parse(row.data), hidden = await hiddenVisits(env, s.userId);
    // removed since the PC's last check: gone on every device now, not in 5 minutes
    for (const ld of Object.keys(data.items)) if (data.items[ld].auto && visitHidden(hidden, ld, data.items[ld].auto)) {
      delete data.items[ld];
      data.new = (data.new || []).filter(n => n[0] !== ld);
    }
    return json({ ...data, linked: !!w, linkEnds: w ? linkEnds(w) : 0, seen });
  }
  if (route === 'hide' && method === 'POST') {
    let ld = '';
    try { ld = String((await request.json()).ld || ''); } catch (e) { /* checked below */ }
    if (!LD.test(ld)) return json({ error: 'bad body' }, 400);
    await hideVisit(env, s.userId, ld, now);
    return json({ ok: true });
  }
  if (route === 'seen' && method === 'POST') {
    let b = {};
    try { b = await request.json() || {}; } catch (e) { /* checked below */ }
    const keys = Array.isArray(b.keys) ? b.keys.filter(k => typeof k === 'string' && k.length <= 200) : [];
    if (!LD.test(b.ld) || !keys.length || keys.length > 500) return json({ error: 'bad body' }, 400);
    const now = Date.now();
    // one statement, so two devices marking at once both land (rows are only added)
    await env.DB.prepare('INSERT OR IGNORE INTO watch_seen (user_id, ld, key, at) SELECT ?, ?, value, ? FROM json_each(?)')
      .bind(s.userId, b.ld, now, JSON.stringify(keys)).run();
    await env.DB.prepare("DELETE FROM watch_seen WHERE user_id = ? AND (at < ? OR ld NOT IN (SELECT ld FROM patients WHERE user_id = ? AND ld != '') AND ld NOT IN (SELECT key FROM json_each((SELECT data FROM watch_state WHERE user_id = ?), '$.items')))")
      .bind(s.userId, now - SEEN_KEEP_MS, s.userId, s.userId).run();
    return json({ ok: true });
  }
  if (route === 'sub' && (method === 'POST' || method === 'DELETE')) {
    let endpoint = '';
    try { endpoint = String((await request.json()).endpoint || ''); } catch (e) { /* checked below */ }
    let host = '';
    try { const u = new URL(endpoint); if (u.protocol === 'https:') host = u.hostname; } catch (e) { /* not a URL */ }
    if (!PUSH_HOSTS.test(host) || endpoint.length > 1000) return json({ error: 'bad endpoint' }, 400);
    // POST takes the endpoint over (this device now signs in as this doctor); DELETE only removes one's own
    if (method === 'POST') await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(endpoint).run();
    else await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ? AND user_id = ?').bind(endpoint, s.userId).run();
    if (method === 'POST') await env.DB.prepare('INSERT INTO push_subs (endpoint, user_id, created_at) VALUES (?, ?, ?)').bind(endpoint, s.userId, Date.now()).run();
    return json({ ok: true });
  }
  return json({ error: 'not found' }, 404);
}
