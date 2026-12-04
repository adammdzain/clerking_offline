-- Results tracker on the account (replaces the QR-paired relay).
-- One linked work PC per doctor: watchers.token_hash = SHA-256 of the token the PC keeps (DPAPI).
CREATE TABLE IF NOT EXISTS watchers (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL DEFAULT 0
);
-- The PC's latest check: { at, pc, err, new: [[ld, at, panel]], items: { LD: { label, ev } } }
CREATE TABLE IF NOT EXISTS watch_state (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  at INTEGER NOT NULL
);
-- Web Push endpoints of the doctor's devices (the push itself carries no data).
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS push_subs_user ON push_subs(user_id);
-- Site settings made on first use (the VAPID key pair for Web Push).
CREATE TABLE IF NOT EXISTS settings (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
