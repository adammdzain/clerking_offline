// Passwords for ID + password sign-in. PBKDF2-SHA256 with a random salt per password.
import { b64u } from './session.js';

const ITER = 100000;   // the most PBKDF2 iterations Cloudflare Workers allow
export const MIN_LENGTH = 10;
export const USERNAME = /^[a-z0-9._-]{3,32}$/;

const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

async function derive(password, salt, iter) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return b64u(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256)));
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITER}$${b64u(salt)}$${await derive(password, salt, ITER)}`;
}

export async function checkPassword(password, stored) {
  const [kind, iter, salt, hash] = String(stored).split('$');
  if (kind !== 'pbkdf2' || !hash) return false;
  const got = await derive(String(password), unb64u(salt), Number(iter));
  let diff = got.length ^ hash.length;   // compare without stopping at the first difference
  for (let i = 0; i < got.length && i < hash.length; i++) diff |= got.charCodeAt(i) ^ hash.charCodeAt(i);
  return diff === 0;
}

// A wrong ID costs the same time as a wrong password, so IDs cannot be found by timing.
export const DUMMY_HASH = 'pbkdf2$100000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

// Temporary password from the admin: 12 letters/digits, no look-alikes (0/o, 1/l/i).
export function tempPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), b => abc[b % abc.length]).join('');
}
