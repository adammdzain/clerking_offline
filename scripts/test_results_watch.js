// self-check: Results tracker (assets/js/21-results-watch.js + functions/api/relay.js)
// node scripts/test_results_watch.js
const fs = require('fs'), vm = require('vm'), assert = require('assert'), path = require('path');
const { webcrypto } = require('crypto');

(async () => {
  const store = {};
  const ctx = {
    crypto: webcrypto, TextEncoder, TextDecoder, btoa, atob, Uint8Array, JSON, Date, Set, Promise, setTimeout,
    localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } },
    document: { addEventListener() {}, getElementById: () => null }, location: { hash: '', pathname: '/', search: '' },
    history: { replaceState() {} }, showToast() {},
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../assets/js/21-results-watch.js'), 'utf8') +
    ';this.api={rwKeys,rwSeal,rwOpen,rwNewEvents,rwB64u,rwPairFromLink,RW_KEY};', ctx);
  const { rwKeys, rwSeal, rwOpen, rwNewEvents, rwB64u, rwPairFromLink, RW_KEY } = ctx.api;

  // key derivation is fixed (ehis-watch.ps1 must derive the same id): known-answer test
  const keyText = rwB64u(new Uint8Array(32).map((_, i) => i));
  assert.strictEqual(keyText.length, 43);
  const keys = await rwKeys(keyText);
  assert.match(keys.id, /^[0-9a-f]{32}$/);
  const h = require('crypto').createHmac('sha256', Buffer.from(new Uint8Array(32).map((_, i) => i))).update('eddoc-relay-id').digest('hex').slice(0, 32);
  assert.strictEqual(keys.id, h, 'id = first 16 bytes of HMAC(key, "eddoc-relay-id")');

  // seal/open round trip; the envelope passes the relay's strict check; tampering is caught
  const relaySrc = fs.readFileSync(path.join(__dirname, '../functions/api/relay.js'), 'utf8');
  const ENVELOPE = new RegExp(/const ENVELOPE = \/(.*)\/;/.exec(relaySrc)[1]);
  const state = { v: 1, at: '2026-12-03T19:40:00+08:00', pc: 'PC1', err: '', items: { LD00000001: { ev: [['2026-12-03 18:31', 'Chemical Path'], ['2026-12-03 17:55', 'LFT']] } } };
  const sealed = await rwSeal(state, keys);
  assert.ok(ENVELOPE.test(sealed), 'relay accepts the envelope: ' + sealed.slice(0, 60));
  assert.strictEqual(JSON.stringify(await rwOpen(sealed, keys)), JSON.stringify(state));
  const bad = JSON.parse(sealed); bad.ct = 'A' + bad.ct.slice(1);
  await assert.rejects(rwOpen(JSON.stringify(bad), keys), /failed its check/);
  const other = await rwKeys(rwB64u(new Uint8Array(32).fill(7)));
  await assert.rejects(rwOpen(sealed, other), /failed its check/, 'another key cannot read it');

  // new = not seen on this device; first sight = everything new
  let fresh = rwNewEvents(state, {});
  assert.strictEqual(fresh.LD00000001.length, 2);
  fresh = rwNewEvents(state, { LD00000001: ['2026-12-03 17:55|LFT'] });
  assert.strictEqual(fresh.LD00000001.map(e => e.join('|')).join(), '2026-12-03 18:31|Chemical Path');
  assert.strictEqual(Object.keys(rwNewEvents(state, { LD00000001: ['2026-12-03 18:31|Chemical Path', '2026-12-03 17:55|LFT'] })).length, 0);
  assert.strictEqual(Object.keys(rwNewEvents(null, {})).length, 0);

  // QR link pairs the phone; anything else in the hash is ignored
  ctx.location.hash = '#pair=' + keyText;
  assert.ok(rwPairFromLink()); assert.strictEqual(store[RW_KEY], keyText);
  delete store[RW_KEY]; ctx.location.hash = '#pair=short';
  assert.ok(!rwPairFromLink()); assert.strictEqual(store[RW_KEY], undefined);

  // relay function with an in-memory KV
  const { onRequest } = await import(path.join(__dirname, '../functions/api/relay.js'));
  const kv = new Map();
  const env = { RELAY: {
    get: async (k, type) => kv.has(k) ? (type === 'json' ? JSON.parse(kv.get(k)) : kv.get(k)) : null,
    put: async (k, v) => { kv.set(k, v); },
  } };
  const call = (q, method = 'GET', body) => onRequest({ request: new Request('https://x/api/relay?' + q, { method, body }), env, waitUntil() {} });
  assert.strictEqual((await call('k=state&id=' + keys.id)).status, 404);
  assert.strictEqual((await call('k=state&id=nothex', 'PUT', sealed)).status, 400, 'bad id refused');
  assert.strictEqual((await call('k=state&id=' + keys.id, 'PUT', '{"v":1,"x":"plain text"}')).status, 400, 'unencrypted body refused');
  assert.strictEqual((await call('k=state&id=' + keys.id, 'PUT', sealed)).status, 200);
  assert.strictEqual(await (await call('k=state&id=' + keys.id)).text(), sealed);
  assert.strictEqual((await call('k=sub&id=' + keys.id, 'POST', JSON.stringify({ endpoint: 'https://evil.example/x' }))).status, 400, 'only push services');
  assert.strictEqual((await call('k=sub&id=' + keys.id, 'POST', JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc' }))).status, 200);
  assert.deepStrictEqual(JSON.parse(kv.get('sub:' + keys.id)), ['https://fcm.googleapis.com/fcm/send/abc']);
  const vapid = await (await call('k=vapid')).json();
  assert.strictEqual(Buffer.from(vapid.key, 'base64url').length, 65, 'VAPID public key = raw P-256 point');
  assert.strictEqual((await (await call('k=vapid')).json()).key, vapid.key, 'made once, then reused');
  console.log('results tracker checks OK');
})().catch(err => { console.error(err); process.exit(1); });
