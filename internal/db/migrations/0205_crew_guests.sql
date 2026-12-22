-- One gig link for crew (DESIGN §13): a task's invite link opens the gig
-- page at /optreden/{token}, where the person it was sent to can take the
-- task by name, without an account. One name per task; it fills the task
-- like a confirmed helper. The name is all that is kept; the link itself
-- (crew_jobs.invite_hash) is the person's access and stops working when
-- the band frees the task, replaces or revokes the link, or the day after
-- the gig. Gone with the task.
CREATE TABLE crew_guests (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id     INTEGER NOT NULL UNIQUE REFERENCES crew_jobs(id) ON DELETE CASCADE,
  name       TEXT    NOT NULL CHECK (length(name) BETWEEN 1 AND 240),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
