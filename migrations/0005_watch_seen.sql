-- Results tracker: which results the doctor has marked Seen, kept on the account so every
-- device agrees. key = the client's event key (time|panel|test count), no result values.
-- Rows are only ever added (a key once seen stays seen); untracked patients and rows older
-- than 3 days (eHIS lists 24 h) are dropped when the doctor marks more.
CREATE TABLE IF NOT EXISTS watch_seen (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ld TEXT NOT NULL,
  key TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (user_id, ld, key)
);
