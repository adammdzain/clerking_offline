-- Blood orders sent from the doctor's phone and placed by the linked work PC (functions/api/orders).
-- The doctor's one passkey (fingerprint / screen lock): pub = SPKI, base64url. Every order is signed with it.
CREATE TABLE IF NOT EXISTS passkeys (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  cred_id TEXT NOT NULL,
  pub TEXT NOT NULL,
  device TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
-- kind: key | list | order. status: confirm -> queued -> taken -> done | failed, or expired.
CREATE TABLE IF NOT EXISTS phone_jobs (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  result TEXT NOT NULL DEFAULT '',
  challenge TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  queued_at INTEGER NOT NULL DEFAULT 0,
  taken_at INTEGER NOT NULL DEFAULT 0,
  done_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS phone_jobs_user ON phone_jobs(user_id, status);
-- The work PC that is waiting for phone orders.
CREATE TABLE IF NOT EXISTS phone_pc (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  pc TEXT NOT NULL,
  seen_at INTEGER NOT NULL
);
