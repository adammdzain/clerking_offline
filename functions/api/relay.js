// Results tracker relay (Cloudflare Pages Function, KV binding RELAY).
// Stores encrypted blobs that the work-PC helper and the doctor's devices exchange: the tracking
// list (LD numbers) and the latest results summary. Everything is encrypted on the devices with a
// key that never reaches this server; the id is derived from that key (128 bits, unguessable).
// Also keeps Web Push endpoints per id and sends an EMPTY push when the PC reports new results,
// so nothing about patients passes through the push services either.
const TTL = { list: 86400, state: 86400 };          // gone 24 h after the last write
const ENVELOPE = /^\{"v":1,"iv":"[A-Za-z0-9+/]{22}==","ct":"[A-Za-z0-9+/=]{24,349528}","mac":"[A-Za-z0-9+/]{43}="\}$/;
const PUSH_HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com|web\.push\.apple\.com)$/;

const reply = (body, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
});

export async function onRequest({ request, env, waitUntil }) {
  const url = new URL(request.url);
  const kind = url.searchParams.get('k');
  const id = url.searchParams.get('id') || '';
  const method = request.method;
  if (kind === 'vapid' && method === 'GET') return reply({ key: (await vapidKeys(env)).pub });
  if (!/^[0-9a-f]{32}$/.test(id)) return reply({ error: 'bad id' }, 400);

  if (kind in TTL) {
    const key = kind + ':' + id;
    if (method === 'GET') {
      const value = await env.RELAY.get(key);
      return value ? reply(value) : reply({ error: 'none' }, 404);
    }
    if (method === 'PUT') {
      const body = await request.text();
      if (!ENVELOPE.test(body)) return reply({ error: 'bad body' }, 400);
      await env.RELAY.put(key, body, { expirationTtl: TTL[kind] });
      if (kind === 'state' && url.searchParams.get('notify') === '1') waitUntil(notify(env, id));
      return reply({ ok: true });
    }
  }
  if (kind === 'sub' && (method === 'POST' || method === 'DELETE')) {
    let endpoint = '';
    try { endpoint = String((await request.json()).endpoint || ''); } catch (err) { /* checked below */ }
    let host = '';
    try { const u = new URL(endpoint); if (u.protocol === 'https:') host = u.hostname; } catch (err) { /* not a URL */ }
    if (!PUSH_HOSTS.test(host) || endpoint.length > 1000) return reply({ error: 'bad endpoint' }, 400);
    const subs = (await env.RELAY.get('sub:' + id, 'json') || []).filter(e => e !== endpoint);
    if (method === 'POST') subs.unshift(endpoint);
    await env.RELAY.put('sub:' + id, JSON.stringify(subs.slice(0, 5)), { expirationTtl: 30 * 86400 });
    return reply({ ok: true });
  }
  return reply({ error: 'bad request' }, 400);
}

const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// One VAPID key pair for the site, made on first use and kept in KV (no secret to manage).
async function vapidKeys(env) {
  const saved = await env.RELAY.get('vapid', 'json');
  if (saved) return saved;
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const keys = {
    pub: b64u(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    jwk: await crypto.subtle.exportKey('jwk', pair.privateKey),
  };
  await env.RELAY.put('vapid', JSON.stringify(keys));
  return keys;
}

async function notify(env, id) {
  const subs = await env.RELAY.get('sub:' + id, 'json') || [];
  if (!subs.length) return;
  const keys = await vapidKeys(env);
  const priv = await crypto.subtle.importKey('jwk', keys.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const gone = [];
  for (const endpoint of subs) {
    const part = (o) => b64u(new TextEncoder().encode(JSON.stringify(o)));
    const data = part({ typ: 'JWT', alg: 'ES256' }) + '.' +
      part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://eddoc.pages.dev' });
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(data)));
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { TTL: '3600', Urgency: 'high', Authorization: `vapid t=${data}.${b64u(sig)}, k=${keys.pub}` },
    });
    if (res.status === 404 || res.status === 410) gone.push(endpoint);   // the phone unsubscribed
  }
  if (gone.length) await env.RELAY.put('sub:' + id, JSON.stringify(subs.filter(e => !gone.includes(e))), { expirationTtl: 30 * 86400 });
}
