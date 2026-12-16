-- One reusable row per subject and operation. Never recycle a lease id,
-- even when an upload with a deleted recording's id replaces it.
CREATE TABLE jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    recording_id INTEGER REFERENCES recordings(id) ON DELETE CASCADE,
    media_id INTEGER REFERENCES media(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    chapter TEXT NOT NULL DEFAULT '',
    spec_json TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','leased','done','failed')),
    attempt INTEGER NOT NULL DEFAULT 0,
    failures INTEGER NOT NULL DEFAULT 0,
    lease_until INTEGER NOT NULL DEFAULT 0,
    runner_id TEXT NOT NULL DEFAULT '',
    not_before INTEGER NOT NULL DEFAULT 0,
    served INTEGER NOT NULL DEFAULT 0,
    result INTEGER NOT NULL DEFAULT 0,
    error TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    CHECK ((recording_id IS NULL) != (media_id IS NULL)),
    UNIQUE(recording_id,kind,chapter),
    UNIQUE(media_id,kind)
);
CREATE INDEX jobs_ready ON jobs(state,not_before);
CREATE INDEX jobs_band ON jobs(workspace_id,served);
CREATE INDEX jobs_served ON jobs(served);
