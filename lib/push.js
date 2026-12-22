// Web Push for ED Doc: an EMPTY push (no payload, so nothing about patients passes through
// Google/Mozilla/Apple); the service worker fetches what to show. VAPID key pair made on first
// use and kept in D1 settings (no secret to manage).
import { b64u } from './session.js';

export const PUSH_HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com|web\.push\.apple\.com)$/;

export async function vapidKeys(env) {
  const saved = await env.DB.prepare("SELECT value FROM settings WHERE name = 'vapid'").first();
  if (saved) return JSON.parse(saved.value);
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const keys = {
    pub: b64u(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    jwk: await crypto.subtle.exportKey('jwk', pair.privateKey),
  };
  // two first requests at once: the first write wins and both use it
  await env.DB.prepare("INSERT OR IGNORE INTO settings (name, value) VALUES ('vapid', ?)").bind(JSON.stringify(keys)).run();
  return JSON.parse((await env.DB.prepare("SELECT value FROM settings WHERE name = 'vapid'").first()).value);
}

export async function notifyUser(env, userId) {
  const { results } = await env.DB.prepare('SELECT endpoint FROM push_subs WHERE user_id = ?').bind(userId).all();
  if (!results.length) return;
  const keys = await vapidKeys(env);
  const priv = await crypto.subtle.importKey('jwk', keys.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = (o) => b64u(new TextEncoder().encode(JSON.stringify(o)));
  for (const { endpoint } of results) {
    try {   // one failing push service must not cost the doctor's other devices theirs
      const data = part({ typ: 'JWT', alg: 'ES256' }) + '.' +
        part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://eddoc.pages.dev' });
      const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data)));
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { TTL: '3600', Urgency: 'high', Authorization: `vapid t=${data}.${b64u(sig)}, k=${keys.pub}` },
      });
      if (res.status === 404 || res.status === 410) {   // the device unsubscribed
        await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(endpoint).run();
      }
    } catch (e) { console.error('push failed for one device:', e.message); }
  }
}
