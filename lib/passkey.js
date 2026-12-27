// Passkey checks for phone orders (WebAuthn, ES256 only), with WebCrypto and no library.
// The phone's fingerprint or screen lock must have been used (UV flag) for this very challenge.
const bytes = (s) => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const sha = async (b) => new Uint8Array(await crypto.subtle.digest('SHA-256', b));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// DER SEQUENCE { INTEGER r, INTEGER s } -> 64 bytes, as WebCrypto wants it
function rawSignature(der) {
  if (der[0] !== 0x30 || der[1] !== der.length - 2) throw new Error('signature');
  const out = new Uint8Array(64);
  let at = 2;
  for (const end of [32, 64]) {
    if (der[at] !== 2) throw new Error('signature');
    const n = der.subarray(at + 2, at + 2 + der[at + 1]), v = n.subarray(Math.max(0, n.length - 32));
    if (n.length > 33 || (n.length === 33 && n[0] !== 0)) throw new Error('signature');
    out.set(v, end - v.length);
    at += 2 + der[at + 1];
  }
  return out;
}

async function clientOk(clientData, type, challenge, origin) {
  const c = JSON.parse(new TextDecoder().decode(clientData));
  return c.type === type && c.challenge === challenge && c.origin === origin && !c.crossOrigin;
}
const authOk = async (auth, origin) => auth.length >= 37 && same(auth.subarray(0, 32), await sha(new TextEncoder().encode(new URL(origin).hostname))) && (auth[32] & 5) === 5;
const importKey = (spki) => crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);

// false = refused; anything malformed is refused too
export async function newKeyOk(b, challenge, origin) {
  try {
    await importKey(bytes(b.publicKey));
    return typeof b.credentialId === 'string' && /^[A-Za-z0-9_-]{16,700}$/.test(b.credentialId) &&
      await clientOk(bytes(b.clientDataJSON), 'webauthn.create', challenge, origin) && await authOk(bytes(b.authenticatorData), origin);
  } catch (e) { return false; }
}
export async function signedOk(b, key, challenge, origin) {
  try {
    const client = bytes(b.clientDataJSON), auth = bytes(b.authenticatorData);
    if (b.credentialId !== key.cred_id || !await clientOk(client, 'webauthn.get', challenge, origin) || !await authOk(auth, origin)) return false;
    const signed = new Uint8Array(auth.length + 32);
    signed.set(auth); signed.set(await sha(client), auth.length);
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await importKey(bytes(key.pub)), rawSignature(bytes(b.signature)), signed);
  } catch (e) { return false; }
}
