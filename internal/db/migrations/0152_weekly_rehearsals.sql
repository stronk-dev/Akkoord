-- Reuse event_series for weekly rehearsals (checks widened in db.go).
-- A standing answer is private. Only real rehearsal slots get a dated
-- answer, shared with the usual day-part grid, reminders and open asks.
CREATE TABLE weekly_answers (
    workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    weekday INTEGER NOT NULL CHECK(weekday BETWEEN 0 AND 6),
    part TEXT NOT NULL CHECK(part IN ('middag','avond')),
    answer TEXT NOT NULL CHECK(answer IN ('kan','misschien','niet')),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY(member_id,weekday,part)
) WITHOUT ROWID;
CREATE INDEX weekly_band ON weekly_answers(workspace_id,weekday,part);
ALTER TABLE availability ADD COLUMN weekly INTEGER NOT NULL DEFAULT 0;

CREATE VIEW rehearsal_defaults AS
SELECT e.workspace_id, w.member_id, e.day, e.part, w.answer, w.updated_at, w.weekday
FROM events e JOIN weekly_answers w ON w.workspace_id=e.workspace_id
    AND w.weekday=CAST(strftime('%w',e.day) AS INTEGER) AND w.part=e.part
JOIN members m ON m.id=w.member_id AND m.workspace_id=w.workspace_id
WHERE e.kind='repetitie' AND e.state<>'geschrapt' AND e.day>=date('now','localtime')
    AND m.removed_at IS NULL AND m.tier IN ('lid','invaller');

-- The same slot may have multiple rehearsals. Never replace a hand answer
-- and only retire generated answers after the last rehearsal has gone.
CREATE TRIGGER rehearsal_add AFTER INSERT ON events WHEN NEW.kind='repetitie'
BEGIN
    INSERT INTO availability(workspace_id, member_id, day, part, answer, updated_at, confirmed_at, weekly)
        SELECT workspace_id, member_id, day, part, answer, updated_at, updated_at, 1 FROM rehearsal_defaults
        WHERE workspace_id=NEW.workspace_id AND day=NEW.day AND part=NEW.part
        ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER rehearsal_move AFTER UPDATE OF day,part,kind,state ON events
WHEN OLD.kind='repetitie' OR NEW.kind='repetitie'
BEGIN
    DELETE FROM availability WHERE workspace_id=OLD.workspace_id AND day=OLD.day AND part=OLD.part
        AND weekly=1 AND day>=date('now','localtime') AND NOT EXISTS
        (SELECT 1 FROM events WHERE workspace_id=OLD.workspace_id AND day=OLD.day AND part=OLD.part
            AND kind='repetitie' AND state<>'geschrapt');
    INSERT INTO availability(workspace_id, member_id, day, part, answer, updated_at, confirmed_at, weekly)
        SELECT workspace_id, member_id, day, part, answer, updated_at, updated_at, 1 FROM rehearsal_defaults
        WHERE workspace_id=NEW.workspace_id AND day=NEW.day AND part=NEW.part
        ON CONFLICT DO NOTHING;
END;
CREATE TRIGGER rehearsal_remove AFTER DELETE ON events WHEN OLD.kind='repetitie'
BEGIN
    DELETE FROM availability WHERE workspace_id=OLD.workspace_id AND day=OLD.day AND part=OLD.part
        AND weekly=1 AND day>=date('now','localtime') AND NOT EXISTS
        (SELECT 1 FROM events WHERE workspace_id=OLD.workspace_id AND day=OLD.day AND part=OLD.part
            AND kind='repetitie' AND state<>'geschrapt');
END;
