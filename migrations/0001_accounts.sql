-- ED Doc accounts (D1 binding DB). Apply: wrangler d1 migrations apply eddoc --remote
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- token_hash = SHA-256 of the cookie value (a leaked table cannot be used to sign in).
-- trusted = 1: the doctor's own device (persistent cookie, no idle limit);
-- 0: shared PC (cookie ends with the browser, 30 min idle limit).
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  trusted INTEGER NOT NULL,
  device TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

-- Who signed in/out, when, from what kind of device (patient access is added in phase 2).
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY,
  user_id INTEGER,
  at INTEGER NOT NULL,
  event TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS audit_user ON audit(user_id, at);
