-- Results tracker: a visit the doctor removed (Remove in the tracker, or the patient's tab discharged). The PC adds
-- patients under the doctor's name on eHIS's ED list by itself; one hidden here stays off unless they arrive again
-- after `at`.
CREATE TABLE IF NOT EXISTS watch_hidden (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ld TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (user_id, ld)
);
