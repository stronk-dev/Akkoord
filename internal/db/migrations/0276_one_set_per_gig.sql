-- One set per gig (A2 R1-1, M18). A set is the order of one evening: what
-- changes for tonight (keys, Alleen vanavond, swaps, Later, insert on the
-- Podium) stays with tonight. Linking a set that another appointment holds
-- makes a copy (store.ownSet); this migration splits the sets that several
-- appointments share today.
--
-- Per shared set the earliest appointment (day, then day part, start, id)
-- keeps the original; every later one gets a copy of the set as it stands,
-- with what belongs to that appointment: its Gespeeld entries, takes,
-- conversations, share intents, the songs skipped on its day, the part
-- substitutions made for it, and the set's own substitutions (copied). Share
-- links and lesbrieven stay with the original. Who opened the original has
-- opened the copy. Nothing about the gig changed, so the brief's "Gewijzigd"
-- stamp and the gig's substitutions are left as they were.
--
-- set_splits keeps one row per copy, read once by Sinds je laatste keer as a
-- single quiet line ("Elk optreden heeft nu een eigen set").
CREATE TABLE set_splits (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  setlist_id   INTEGER NOT NULL REFERENCES setlists(id) ON DELETE CASCADE,
  event_id     INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  from_set     INTEGER NOT NULL,
  at           INTEGER NOT NULL DEFAULT (unixepoch()),
  catchup_seq  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX set_splits_seq ON set_splits(workspace_id, catchup_seq);
CREATE TRIGGER catchup_set_split AFTER INSERT ON set_splits BEGIN
  UPDATE workspaces SET catchup_seq=catchup_seq+1 WHERE id=NEW.workspace_id;
  UPDATE set_splits SET catchup_seq=(SELECT catchup_seq FROM workspaces WHERE id=NEW.workspace_id) WHERE id=NEW.id;
END;

CREATE TEMP TABLE set_split (n INTEGER PRIMARY KEY, ws INTEGER, ev INTEGER, day TEXT, old INTEGER, new INTEGER);
INSERT INTO set_split(ws, ev, day, old)
  SELECT workspace_id, id, day, setlist_id FROM (
    SELECT workspace_id, id, day, setlist_id,
      row_number() OVER (PARTITION BY setlist_id ORDER BY day, part = 'avond', coalesce(start, ''), id) AS k
    FROM events WHERE setlist_id IS NOT NULL)
  WHERE k > 1 ORDER BY setlist_id, k;
UPDATE set_split SET new = n + (SELECT coalesce(max(id), 0) FROM setlists);

INSERT INTO setlists(id, workspace_id, name, body_json, rev, created_at, updated_at)
  SELECT x.new, l.workspace_id, l.name, l.body_json, 1, l.created_at, l.updated_at
  FROM set_split x JOIN setlists l ON l.id = x.old ORDER BY x.n;

-- The link moves without counting as a change of the gig's set.
DROP TRIGGER events_set_changed;
DROP TRIGGER song_role_event;
UPDATE events SET setlist_id = (SELECT new FROM set_split WHERE ev = events.id)
  WHERE id IN (SELECT ev FROM set_split);
CREATE TRIGGER events_set_changed AFTER UPDATE OF setlist_id ON events
WHEN NEW.setlist_id IS NOT OLD.setlist_id BEGIN
 UPDATE events SET set_changed_at=unixepoch() WHERE id=NEW.id;
END;
CREATE TRIGGER song_role_event AFTER UPDATE OF setlist_id ON events WHEN NEW.setlist_id IS NOT OLD.setlist_id BEGIN
  UPDATE song_role_revisions SET retired=1 WHERE event_id=NEW.id AND retired=0;
END;

UPDATE played SET setlist_id = (SELECT new FROM set_split WHERE ev = played.event_id)
  WHERE EXISTS (SELECT 1 FROM set_split WHERE ev = played.event_id AND old = played.setlist_id);
UPDATE recordings SET setlist_id = (SELECT new FROM set_split WHERE ev = recordings.event_id)
  WHERE EXISTS (SELECT 1 FROM set_split WHERE ev = recordings.event_id AND old = recordings.setlist_id);
UPDATE conversations SET setlist_id = (SELECT new FROM set_split WHERE ev = conversations.event_id)
  WHERE EXISTS (SELECT 1 FROM set_split WHERE ev = conversations.event_id AND old = conversations.setlist_id);
UPDATE share_intents SET setlist_id = (SELECT new FROM set_split WHERE ev = share_intents.event_id)
  WHERE EXISTS (SELECT 1 FROM set_split WHERE ev = share_intents.event_id AND old = share_intents.setlist_id);
UPDATE song_role_revisions SET setlist_id = (SELECT new FROM set_split WHERE ev = song_role_revisions.event_id)
  WHERE EXISTS (SELECT 1 FROM set_split WHERE ev = song_role_revisions.event_id AND old = song_role_revisions.setlist_id);
UPDATE OR IGNORE set_skips SET setlist_id = (SELECT new FROM set_split WHERE old = set_skips.setlist_id AND day = set_skips.day)
  WHERE EXISTS (SELECT 1 FROM set_split WHERE old = set_skips.setlist_id AND day = set_skips.day);
INSERT OR IGNORE INTO setlist_seen(member_id, setlist_id, seen_at)
  SELECT v.member_id, x.new, v.seen_at FROM set_split x JOIN setlist_seen v ON v.setlist_id = x.old;

-- The set's own substitutions hold for the copy too, as old news.
DROP TRIGGER catchup_role;
INSERT INTO song_role_revisions(workspace_id, song_id, version_id, setlist_id, event_id, author_id, base, part_key, body, retired, created_at, catchup_seq)
  SELECT v.workspace_id, v.song_id, v.version_id, x.new, NULL, v.author_id, v.base, v.part_key, v.body, v.retired, v.created_at, v.catchup_seq
  FROM set_split x JOIN song_role_revisions v ON v.setlist_id = x.old AND v.event_id IS NULL ORDER BY x.n, v.id;
CREATE TRIGGER catchup_role AFTER INSERT ON song_role_revisions BEGIN
  UPDATE workspaces SET catchup_seq=catchup_seq+1 WHERE id=NEW.workspace_id;
  UPDATE song_role_revisions SET catchup_seq=(SELECT catchup_seq FROM workspaces WHERE id=NEW.workspace_id) WHERE id=NEW.id;
END;

INSERT INTO set_splits(workspace_id, setlist_id, event_id, from_set)
  SELECT ws, new, ev, old FROM set_split ORDER BY n;
DROP TABLE set_split;

CREATE UNIQUE INDEX events_one_set ON events(setlist_id) WHERE setlist_id IS NOT NULL;
