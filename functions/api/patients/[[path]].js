// My patients (signed-in doctors only; every query is limited to the doctor's own rows).
//   GET    /api/patients          -> { patients: [{ id, label, ld, version, createdAt, updatedAt, device }] }
//   GET    /api/patients/<id>     -> { id, label, ld, version, data }
//   PUT    /api/patients/<id>     { label, ld, data, base } -> { version, conflict }
//          base = the version this device started from. If the server has moved on (another
//          device saved), this save still wins and the replaced version goes to patient_history.
//   DELETE /api/patients/<id>     (discharge: the patient and its history are gone)
import { json, getSession, deviceName, audit } from '../../../lib/session.js';

const ID = /^[0-9a-f]{32}$/;
const MAX_DATA = 1000000;   // characters; a busy patient is ~50 kB

export async function onRequest({ request, env, params }) {
  if (!env.DB) return json({ error: 'accounts are not set up on this site' }, 503);
  const method = request.method;
  if (method !== 'GET' && request.headers.get('x-eddoc') !== '1') return json({ error: 'bad request' }, 400);
  const s = await getSession(request, env);
  if (!s) return json({ error: 'signed out' }, 401);
  const parts = params.path || [];
  const device = deviceName(request);

  if (!parts.length && method === 'GET') {
    const { results } = await env.DB.prepare(
      'SELECT id, label, ld, version, created_at, updated_at, updated_device FROM patients WHERE user_id = ? ORDER BY created_at'
    ).bind(s.userId).all();
    return json({ patients: results.map(r => ({ id: r.id, label: r.label, ld: r.ld, version: r.version, createdAt: r.created_at, updatedAt: r.updated_at, device: r.updated_device })) });
  }

  const id = parts.length === 1 ? parts[0] : '';
  if (!ID.test(id)) return json({ error: 'not found' }, 404);
  const row = await env.DB.prepare('SELECT id, label, ld, version, data, updated_at, updated_device FROM patients WHERE id = ? AND user_id = ?').bind(id, s.userId).first();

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
      // a new id: refuse one that belongs to another doctor rather than reveal or overwrite it
      if (await env.DB.prepare('SELECT 1 FROM patients WHERE id = ?').bind(id).first()) return json({ error: 'not found' }, 404);
      await env.DB.prepare('INSERT INTO patients (id, user_id, label, ld, data, version, created_at, updated_at, updated_device) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)')
        .bind(id, s.userId, label, ld, data, now, now, device).run();
      await audit(env, s.userId, 'new patient ' + id, device);
      return json({ version: 1, conflict: false });
    }
    const conflict = Number(body.base) !== row.version;
    if (conflict) {
      await env.DB.prepare('INSERT INTO patient_history (patient_id, version, data, saved_at, device) VALUES (?, ?, ?, ?, ?)')
        .bind(id, row.version, row.data, row.updated_at, row.updated_device).run();
    }
    const version = row.version + 1;
    await env.DB.prepare('UPDATE patients SET label = ?, ld = ?, data = ?, version = ?, updated_at = ?, updated_device = ? WHERE id = ? AND user_id = ?')
      .bind(label, ld, data, version, now, device, id, s.userId).run();
    return json({ version, conflict });
  }

  if (method === 'DELETE') {
    if (!row) return json({ error: 'not found' }, 404);
    await env.DB.prepare('DELETE FROM patient_history WHERE patient_id = ?').bind(id).run();
    await env.DB.prepare('DELETE FROM patients WHERE id = ? AND user_id = ?').bind(id, s.userId).run();
    await audit(env, s.userId, 'delete patient ' + id, device);
    return json({ ok: true });
  }
  return json({ error: 'bad request' }, 400);
}
