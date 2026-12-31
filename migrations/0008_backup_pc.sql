-- A second linked work PC per doctor: backup = 1 works only while the main PC (backup = 0) is silent (lib/watcher.js).
-- pc = the PC's name as it reports it; phone_at = its last question for phone orders (last_seen = its last results check).
ALTER TABLE watchers ADD COLUMN backup INTEGER NOT NULL DEFAULT 0;
ALTER TABLE watchers ADD COLUMN pc TEXT NOT NULL DEFAULT '';
ALTER TABLE watchers ADD COLUMN phone_at INTEGER NOT NULL DEFAULT 0;
