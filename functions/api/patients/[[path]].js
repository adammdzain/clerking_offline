// My patients (signed-in doctors only; every query is limited to the doctor's own rows).
//   GET    /api/patients          -> { patients: [{ id, label, ld, version, createdAt, updatedAt, device }] }
//   GET    /api/patients/<id>     -> { id, label, ld, version, data }
//   PUT    /api/patients/<id>     { label, ld, data, base } -> { version, conflict }
//          base = the version this device started from. If the server has moved on (another
//          device saved), this save still wins and the replaced version goes to patient_history.
//          410 when base > 0 but the patient is gone (discharged): a save never brings it back
//   DELETE /api/patients/<id>     (discharge: the patient and its history are gone)
//   GET    /api/patients/<id>/history        -> { versions: [{ hid, version, savedAt, device, note }] } (note = first 120 chars)
//   GET    /api/patients/<id>/history/<hid>  -> { hid, version, savedAt, device, data }
//   PUT with keep: true (restoring an earlier version) also keeps the version it replaces.
// A patient not saved for 5 days (KEEP_MS) is deleted with its history (lib/session.js purgeOld)
// and is never served in the meantime.
import { json, getSession, deviceName, audit, KEEP_MS } from '../../../lib/session.js';
import { hideVisit } from '../../../lib/watcher.js';

const ID = /^[0-9a-f]{32}$/;
const MAX_DATA = 1000000;   // characters; a busy patient is ~50 kB
const MAX_HISTORY = 20;     // earlier versions kept per patient (oldest dropped)

async function keepVersion(env, id, row) {
  await env.DB.prepare('INSERT INTO patient_history (patient_id, version, data, saved_at, device) VALUES (?, ?, ?, ?, ?)')
    .bind(id, row.version, row.data, row.updated_at, row.updated_device).run();
  await env.DB.prepare('DELETE FROM patient_history WHERE patient_id = ? AND id NOT IN (SELECT id FROM patient_history WHERE patient_id = ? ORDER BY id DESC LIMIT ?)')
    .bind(id, id, MAX_HISTORY).run();
}

export async function onRequest({ request, env, params }) {
  if (!env.DB) return json({ error: 'accounts are not set up on this site' }, 503);
  const method = request.method;
  if (method !== 'GET' && request.headers.get('x-eddoc') !== '1') return json({ error: 'bad request' }, 400);
  const s = await getSession(request, env);
  if (!s) return json({ error: 'signed out' }, 401);
  const parts = params.path || [];
  const device = deviceName(request);
  const cutoff = Date.now() - KEEP_MS;

  if (!parts.length && method === 'GET') {
    const { results } = await env.DB.prepare(
      'SELECT id, label, ld, version, created_at, updated_at, updated_device FROM patients WHERE user_id = ? AND updated_at >= ? ORDER BY created_at'
    ).bind(s.userId, cutoff).all();
    return json({ patients: results.map(r => ({ id: r.id, label: r.label, ld: r.ld, version: r.version, createdAt: r.created_at, updatedAt: r.updated_at, device: r.updated_device })) });
  }

  const id = parts[0] || '';
  if (!ID.test(id) || parts.length > 3 || (parts.length > 1 && parts[1] !== 'history')) return json({ error: 'not found' }, 404);
  const row = await env.DB.prepare('SELECT id, label, ld, version, data, updated_at, updated_device FROM patients WHERE id = ? AND user_id = ? AND updated_at >= ?').bind(id, s.userId, cutoff).first();

  if (parts.length > 1) {   // earlier versions of one of this doctor's patients
    if (method !== 'GET' || !row) return json({ error: 'not found' }, 404);
    if (parts.length === 2) {
      const { results } = await env.DB.prepare("SELECT id, version, saved_at, device, substr(coalesce(json_extract(data, '$.note'), ''), 1, 120) AS note FROM patient_history WHERE patient_id = ? ORDER BY id DESC")
        .bind(id).all();
      return json({ versions: results.map(r => ({ hid: r.id, version: r.version, savedAt: r.saved_at, device: r.device, note: r.note })) });
    }
    const h = await env.DB.prepare('SELECT id, version, saved_at, device, data FROM patient_history WHERE id = ? AND patient_id = ?').bind(Number(parts[2]) || 0, id).first();
    if (!h) return json({ error: 'not found' }, 404);
    await audit(env, s.userId, 'open earlier version of patient ' + id, device);
    return json({ hid: h.id, version: h.version, savedAt: h.saved_at, device: h.device, data: JSON.parse(h.data) });
  }

  if (method === 'GET') {
    if (!row) return json({ error: 'not found' }, 404);
    await audit(env, s.userId, 'open patient ' + id, device);
    return json({ id, label: row.label, ld: row.ld, version: row.version, data: JSON.parse(row.data) });
  }

  if (method === 'PUT') {
    let body;
    try { body = await request.json(); } catch (e) { return json({ error: 'bad body' }, 400); }
    const data = JSON.stringify(body && body.data);
    if (!body || typeof body.data !== 'object' || body.data === null || data.length > MAX_DATA) return json({ error: 'bad body' }, 400);
    const label = String(body.label || '').slice(0, 100), ld = /^[A-Z]{2}\d{6,10}$/.test(body.ld) ? body.ld : '';
    const now = Date.now();
    if (!row) {
      // a new id: refuse one that belongs to another doctor rather than reveal or overwrite it.
      // This doctor's own copy past 5 days (not yet deleted) goes now; this save starts it again.
      const old = await env.DB.prepare('SELECT user_id FROM patients WHERE id = ?').bind(id).first();
      if (old && old.user_id !== s.userId) return json({ error: 'not found' }, 404);
      if (!old && Number(body.base) > 0) return json({ error: 'this patient was discharged' }, 410);
      if (old) {
        await env.DB.prepare('DELETE FROM patient_history WHERE patient_id = ?').bind(id).run();
        await env.DB.prepare('DELETE FROM patients WHERE id = ? AND user_id = ?').bind(id, s.userId).run();
      }
      await env.DB.prepare('INSERT INTO patients (id, user_id, label, ld, data, version, created_at, updated_at, updated_device) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)')
        .bind(id, s.userId, label, ld, data, now, now, device).run();
      await audit(env, s.userId, 'new patient ' + id, device);
      return json({ version: 1, conflict: false });
    }
    // Update only if nobody saved since we read the row; else re-read and go again, so a save
    // landing at the same moment ends up in patient_history instead of being overwritten.
    for (let cur = row, tries = 0; cur && tries < 5; tries++) {
      const conflict = Number(body.base) !== cur.version;
      if (conflict || body.keep === true) await keepVersion(env, id, cur);
      const version = cur.version + 1;
      const r = await env.DB.prepare('UPDATE patients SET label = ?, ld = ?, data = ?, version = ?, updated_at = ?, updated_device = ? WHERE id = ? AND user_id = ? AND version = ?')
        .bind(label, ld, data, version, now, device, id, s.userId, cur.version).run();
      if (r.meta && r.meta.changes === 1) {
        if (body.keep === true) await audit(env, s.userId, 'restore earlier version of patient ' + id, device);
        return json({ version, conflict });
      }
      cur = await env.DB.prepare('SELECT version, data, updated_at, updated_device FROM patients WHERE id = ? AND user_id = ?').bind(id, s.userId).first();
    }
    return json({ error: 'busy, try again' }, 409);
  }

  if (method === 'DELETE') {
    if (!row) return json({ error: 'not found' }, 404);
    if (row.ld) await hideVisit(env, s.userId, row.ld, Date.now());   // or the tracker PC would add them again from the ED list
    await env.DB.prepare('DELETE FROM patient_history WHERE patient_id = ?').bind(id).run();
    await env.DB.prepare('DELETE FROM patients WHERE id = ? AND user_id = ?').bind(id, s.userId).run();
    await audit(env, s.userId, 'delete patient ' + id, device);
    return json({ ok: true });
  }
  return json({ error: 'bad request' }, 400);
}
