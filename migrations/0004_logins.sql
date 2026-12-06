-- ID + password sign-in (made by the admin; Google sign-in stays). A password-only doctor's
-- users row has email 'user:<username>', which no Google account can match.
-- pw = 'pbkdf2$<iterations>$<salt b64url>$<hash b64url>' (never the password itself).
CREATE TABLE IF NOT EXISTS logins (
  username TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  pw TEXT NOT NULL,
  must_change INTEGER NOT NULL DEFAULT 1,   -- 1 = temporary password from the admin
  fails INTEGER NOT NULL DEFAULT 0,         -- wrong passwords in a row
  locked_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  last_login INTEGER
);
