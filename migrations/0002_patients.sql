-- My patients: one row per patient tab, owned by one doctor. data = JSON snapshot
-- { fields: <17-session-restore.js collectSession()>, note: <clerking note text>, serial: <serial chart> }.
CREATE TABLE IF NOT EXISTS patients (
  id TEXT PRIMARY KEY,                -- 32 hex, made by the device that started the tab
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL DEFAULT '',     -- shown on the tab (patient name or ID)
  ld TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_device TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS patients_user ON patients(user_id, created_at);

-- When two devices edit the same patient, the newest save wins and the version it replaced
-- is kept here, so nothing typed is lost.
CREATE TABLE IF NOT EXISTS patient_history (
  id INTEGER PRIMARY KEY,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  data TEXT NOT NULL,
  saved_at INTEGER NOT NULL,
  device TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS patient_history_patient ON patient_history(patient_id);
