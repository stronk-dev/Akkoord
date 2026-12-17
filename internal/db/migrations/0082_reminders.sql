-- Band-specific opt-out. The device's push subscription is separate.
ALTER TABLE members ADD COLUMN reminders_muted INTEGER NOT NULL DEFAULT 0 CHECK (reminders_muted IN (0,1));

-- A single claim per question for the entire band, not per sender or
-- event. Several events can ask for the same availability slot.
CREATE TABLE reminder_days (
    workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    question TEXT NOT NULL,
    day TEXT NOT NULL,
    PRIMARY KEY (workspace_id, question)
) WITHOUT ROWID;

CREATE INDEX notices_pending_actions ON notices(member_id,id)
    WHERE kind IN ('crew','reminder') AND read_at IS NULL;
