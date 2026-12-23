-- A pupil sends a take to the teacher through the lesbrief (S98, W53).
-- The teacher switches it on per link (inbox_at, NULL = off). A pupil has no
-- account: lesson_pupils is the consent record of one pupil on one link
-- (label typed once, age as 16+ or under16, who consented and when, the
-- version of the text shown), found by the hash of a random receipt token
-- that lives in the pupil's cookie and receipt link. No IP address, device,
-- parent name or contact. A take is an ordinary recording of the link's
-- maker with a row here, which makes it visible to that maker only (the
-- privacy wall, server/lessoninbox.go and store.VisibleTo). Number
-- provisional: the integrator renumbers it.

ALTER TABLE lesson_brief_links ADD COLUMN inbox_at INTEGER;

CREATE TABLE lesson_pupils (
  id            INTEGER PRIMARY KEY,
  link_ref      TEXT    NOT NULL REFERENCES lesson_brief_links(ref) ON DELETE CASCADE,
  workspace_id  INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  receipt_hash  BLOB    NOT NULL UNIQUE,
  label         TEXT    NOT NULL CHECK(length(label) BETWEEN 1 AND 30),
  age           TEXT    NOT NULL CHECK(age IN ('16+', 'under16')),
  consent_by    TEXT    NOT NULL CHECK(consent_by IN ('self', 'parent')),
  consent_text  TEXT    NOT NULL,
  consent_at    INTEGER NOT NULL,
  blocked_at    INTEGER,
  last_sent_at  INTEGER NOT NULL DEFAULT 0,  -- the newest take sent (the record's own clock)
  created_at    INTEGER NOT NULL
);
CREATE INDEX lesson_pupils_link ON lesson_pupils(link_ref, created_at);

CREATE TABLE lesson_pupil_takes (
  recording_id  INTEGER PRIMARY KEY REFERENCES recordings(id) ON DELETE CASCADE,
  pupil_id      INTEGER NOT NULL REFERENCES lesson_pupils(id) ON DELETE CASCADE,
  link_ref      TEXT    NOT NULL,
  workspace_id  INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  n             INTEGER NOT NULL,           -- the pupil's own number for it (receipt addresses)
  task          INTEGER NOT NULL DEFAULT 0, -- the assignment (1-based) it answers, 0 for none
  delete_at     INTEGER NOT NULL,           -- min(sent + 4 months, the link's expiry)
  created_at    INTEGER NOT NULL,
  seen_at       INTEGER,                    -- the teacher opened it
  UNIQUE(pupil_id, n)
);
CREATE INDEX lesson_pupil_takes_due ON lesson_pupil_takes(delete_at);
CREATE INDEX lesson_pupil_takes_link ON lesson_pupil_takes(link_ref, created_at);

-- A pupil take never outlives its row: whatever removes the row (a revoked
-- link, a withdrawn consent, a deleted pupil) removes the recording, whose
-- own trigger queues its files for cleanup. Without this a cascade would
-- leave an ordinary private recording of the teacher behind.
CREATE TRIGGER lesson_pupil_take_gone AFTER DELETE ON lesson_pupil_takes BEGIN
  DELETE FROM recordings WHERE id = OLD.recording_id;
END;
