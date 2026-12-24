-- One night, one identity, step 2 (S96 B2). From this binary on every
-- writer sets night_id (store.syncNights); readers read it. This migration
-- gives the rows written between 0263 and now (by the binary that only had
-- the table) their night, with the same rules as 0263: an afspraak's row
-- goes to the afspraak's night (the event id wins), a loose row to the
-- loose night of its day part (the night its address was given to, else
-- the newest one), and a text-keyed row to the night its key names. Nights
-- it creates get revision 1 and their own address. It only adds: no legacy
-- column changes.

-- Every row of a band that has no night yet, at its address.
CREATE TEMP TABLE night_gap (ws INTEGER, day TEXT, part TEXT, ev INTEGER);
INSERT INTO night_gap
  SELECT workspace_id, day, coalesce(part, ''), coalesce(event_id, 0) FROM recordings WHERE night_id IS NULL AND workspace_id IS NOT NULL AND kind = 'session'
  UNION SELECT workspace_id, day, part, event_id FROM media WHERE night_id IS NULL AND workspace_id IS NOT NULL AND day != ''
  UNION SELECT workspace_id, day, part, coalesce(event_id, 0) FROM pad_lines WHERE night_id IS NULL
  UNION SELECT workspace_id, day, part, event_id FROM media_nights WHERE night_id IS NULL
  UNION SELECT workspace_id, day, '', coalesce(event_id, 0) FROM played WHERE night_id IS NULL;
-- An afspraak of another band, or one that is gone, counts as none.
UPDATE night_gap SET ev = 0 WHERE ev != 0 AND NOT EXISTS (SELECT 1 FROM events e WHERE e.id = night_gap.ev AND e.workspace_id = night_gap.ws);

CREATE TEMP TABLE night_gap_txt (ws INTEGER, key TEXT, day TEXT, part TEXT, ev INTEGER);
INSERT INTO night_gap_txt(ws, key)
  SELECT workspace_id, night FROM public_nights WHERE night_id IS NULL
  UNION SELECT workspace_id, night FROM media_public WHERE night_id IS NULL
  UNION SELECT workspace_id, night FROM photo_asks WHERE night_id IS NULL
  UNION SELECT m.workspace_id, j.night FROM judge_progress j JOIN members m ON m.id = j.member_id WHERE j.night_id IS NULL;
DELETE FROM night_gap_txt WHERE ws IS NULL OR NOT (key GLOB 'n[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]_*_[0-9]*')
  OR EXISTS (SELECT 1 FROM night_keys k WHERE k.workspace_id = night_gap_txt.ws AND k.key = night_gap_txt.key);
UPDATE night_gap_txt SET day = substr(key, 2, 10),
  part = substr(key, 13, instr(substr(key, 13), '_') - 1),
  ev = CAST(substr(substr(key, 13), instr(substr(key, 13), '_') + 1) AS INTEGER);
DELETE FROM night_gap_txt WHERE part NOT IN ('', 'middag', 'avond')
  OR substr(substr(key, 13), instr(substr(key, 13), '_') + 1) GLOB '*[^0-9]*';
UPDATE night_gap_txt SET ev = 0 WHERE ev != 0 AND NOT EXISTS (SELECT 1 FROM events e WHERE e.id = night_gap_txt.ev AND e.workspace_id = night_gap_txt.ws);

CREATE TEMP TABLE night_new (id INTEGER PRIMARY KEY);

-- An afspraak's night, at the afspraak's current day and part.
INSERT INTO nights(workspace_id, day, part, event_id, created_at)
  SELECT e.workspace_id, e.day, e.part, e.id, CAST(unixepoch() AS INTEGER) * 1000 FROM events e
  WHERE e.id IN (SELECT ev FROM night_gap WHERE ev != 0 UNION SELECT ev FROM night_gap_txt WHERE ev != 0)
    AND NOT EXISTS (SELECT 1 FROM nights n WHERE n.event_id = e.id)
  ORDER BY e.workspace_id, e.day, e.id;
INSERT INTO night_new SELECT id FROM nights WHERE event_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM night_revisions r WHERE r.night_id = nights.id);

-- A loose night per day part that has none.
INSERT INTO nights(workspace_id, day, part, created_at)
  SELECT ws, day, part, CAST(unixepoch() AS INTEGER) * 1000 FROM (
    SELECT ws, day, part FROM night_gap WHERE ev = 0
    UNION SELECT ws, day, part FROM night_gap_txt WHERE ev = 0
  ) x WHERE NOT EXISTS (SELECT 1 FROM nights n WHERE n.workspace_id = x.ws AND n.event_id IS NULL AND n.day = x.day AND n.part = x.part)
  GROUP BY ws, day, part ORDER BY ws, day, part;
INSERT OR IGNORE INTO night_new SELECT id FROM nights WHERE NOT EXISTS (SELECT 1 FROM night_revisions r WHERE r.night_id = nights.id);

INSERT INTO night_revisions(night_id, rev, event_id, merged_into, day, part, archived, by_member, at)
  SELECT id, rev, event_id, merged_into, day, part, archived_at IS NOT NULL, NULL, created_at FROM nights WHERE id IN (SELECT id FROM night_new);
INSERT OR IGNORE INTO night_keys(workspace_id, key, night_id)
  SELECT workspace_id, 'n' || day || '_' || part || '_' || coalesce(event_id, 0), id FROM nights WHERE id IN (SELECT id FROM night_new);

-- The night of a loose address: the one the address was given to while
-- still loose, else the newest loose night of that day part.
CREATE TEMP TABLE night_loose (ws INTEGER, day TEXT, part TEXT, night INTEGER, PRIMARY KEY (ws, day, part));
INSERT INTO night_loose
  SELECT ws, day, part, coalesce(
    (SELECT k.night_id FROM night_keys k JOIN nights n ON n.id = k.night_id AND n.event_id IS NULL
      WHERE k.workspace_id = x.ws AND k.key = 'n' || x.day || '_' || x.part || '_0'),
    (SELECT n.id FROM nights n WHERE n.workspace_id = x.ws AND n.event_id IS NULL AND n.day = x.day AND n.part = x.part ORDER BY n.id DESC LIMIT 1))
  FROM (SELECT ws, day, part FROM night_gap WHERE ev = 0 UNION SELECT ws, day, part FROM night_gap_txt WHERE ev = 0) x;

-- Text keys get their address.
INSERT OR IGNORE INTO night_keys(workspace_id, key, night_id)
  SELECT t.ws, t.key, CASE WHEN t.ev != 0 THEN (SELECT n.id FROM nights n WHERE n.event_id = t.ev)
    ELSE (SELECT l.night FROM night_loose l WHERE l.ws = t.ws AND l.day = t.day AND l.part = t.part) END night
  FROM night_gap_txt t WHERE night IS NOT NULL;

-- Every row without a night gets one.
UPDATE recordings SET night_id = coalesce(
    (SELECT n.id FROM nights n JOIN events e ON e.id = n.event_id AND e.workspace_id = recordings.workspace_id WHERE n.event_id = recordings.event_id),
    (SELECT l.night FROM night_loose l WHERE l.ws = recordings.workspace_id AND l.day = recordings.day AND l.part = coalesce(recordings.part, '')))
  WHERE night_id IS NULL AND workspace_id IS NOT NULL AND kind = 'session';
UPDATE media SET night_id = coalesce(
    (SELECT n.id FROM nights n JOIN events e ON e.id = n.event_id AND e.workspace_id = media.workspace_id WHERE n.event_id = media.event_id),
    (SELECT l.night FROM night_loose l WHERE l.ws = media.workspace_id AND l.day = media.day AND l.part = media.part))
  WHERE night_id IS NULL AND workspace_id IS NOT NULL AND day != '';
UPDATE pad_lines SET night_id = coalesce(
    (SELECT n.id FROM nights n JOIN events e ON e.id = n.event_id AND e.workspace_id = pad_lines.workspace_id WHERE n.event_id = pad_lines.event_id),
    (SELECT l.night FROM night_loose l WHERE l.ws = pad_lines.workspace_id AND l.day = pad_lines.day AND l.part = pad_lines.part))
  WHERE night_id IS NULL;
UPDATE media_nights SET night_id = coalesce(
    (SELECT n.id FROM nights n JOIN events e ON e.id = n.event_id AND e.workspace_id = media_nights.workspace_id WHERE n.event_id = media_nights.event_id),
    (SELECT l.night FROM night_loose l WHERE l.ws = media_nights.workspace_id AND l.day = media_nights.day AND l.part = media_nights.part))
  WHERE night_id IS NULL;
UPDATE played SET night_id = coalesce(
    (SELECT n.id FROM nights n JOIN events e ON e.id = n.event_id AND e.workspace_id = played.workspace_id WHERE n.event_id = played.event_id),
    (SELECT l.night FROM night_loose l WHERE l.ws = played.workspace_id AND l.day = played.day AND l.part = ''))
  WHERE night_id IS NULL;
UPDATE public_nights SET night_id = (SELECT k.night_id FROM night_keys k WHERE k.workspace_id = public_nights.workspace_id AND k.key = public_nights.night) WHERE night_id IS NULL;
UPDATE media_public SET night_id = coalesce((SELECT i.night_id FROM media i WHERE i.id = media_public.media_id),
    (SELECT k.night_id FROM night_keys k WHERE k.workspace_id = media_public.workspace_id AND k.key = media_public.night)) WHERE night_id IS NULL;
UPDATE photo_asks SET night_id = (SELECT k.night_id FROM night_keys k WHERE k.workspace_id = photo_asks.workspace_id AND k.key = photo_asks.night) WHERE night_id IS NULL;
UPDATE judge_progress SET night_id = (SELECT k.night_id FROM night_keys k JOIN members m ON m.workspace_id = k.workspace_id
    WHERE m.id = judge_progress.member_id AND k.key = judge_progress.night) WHERE night_id IS NULL;

DROP TABLE night_gap;
DROP TABLE night_gap_txt;
DROP TABLE night_new;
DROP TABLE night_loose;

-- A public photo follows its photo's night, as its text key follows its
-- photo's address (media_public_night).
CREATE TRIGGER media_public_night_id AFTER UPDATE OF night_id ON media
WHEN new.night_id IS NOT NULL AND new.night_id IS NOT old.night_id BEGIN
  UPDATE media_public SET night_id = new.night_id WHERE media_id = new.id;
END;

-- Any writer that moves a row to another address (another afspraak, or a
-- loose row to another day part) drops its night, also a writer that
-- knows nothing of nights; readers then read the row's own address and the
-- next syncNights gives it the right night. A row on an afspraak keeps the
-- afspraak's night whatever day it says, and a row whose afspraak is
-- deleted keeps its night (it becomes a losse opname, nights_event_gone);
-- a writer that takes a row off its afspraak unpins it (store.unpinNight).
CREATE TRIGGER recordings_night_moved AFTER UPDATE OF day, part, event_id ON recordings
WHEN new.night_id IS NOT NULL AND NOT (coalesce(old.event_id, 0) != 0 AND coalesce(new.event_id, 0) = 0) AND NOT EXISTS (SELECT 1 FROM nights g WHERE g.id = new.night_id AND g.workspace_id IS new.workspace_id
  AND CASE WHEN coalesce(new.event_id,0) != 0 THEN g.event_id = coalesce(new.event_id,0) ELSE g.event_id IS NULL AND g.day = new.day AND g.part = coalesce(new.part,'') END) BEGIN
  UPDATE recordings SET night_id = NULL WHERE id = new.id;
END;
CREATE TRIGGER media_night_moved AFTER UPDATE OF day, part, event_id ON media
WHEN new.night_id IS NOT NULL AND NOT (coalesce(old.event_id, 0) != 0 AND coalesce(new.event_id, 0) = 0) AND NOT EXISTS (SELECT 1 FROM nights g WHERE g.id = new.night_id AND g.workspace_id IS new.workspace_id
  AND CASE WHEN new.event_id != 0 THEN g.event_id = new.event_id ELSE g.event_id IS NULL AND g.day = new.day AND g.part = new.part END) BEGIN
  UPDATE media SET night_id = NULL WHERE id = new.id;
END;
CREATE TRIGGER pad_lines_night_moved AFTER UPDATE OF day, part, event_id ON pad_lines
WHEN new.night_id IS NOT NULL AND NOT (coalesce(old.event_id, 0) != 0 AND coalesce(new.event_id, 0) = 0) AND NOT EXISTS (SELECT 1 FROM nights g WHERE g.id = new.night_id AND g.workspace_id IS new.workspace_id
  AND CASE WHEN coalesce(new.event_id,0) != 0 THEN g.event_id = coalesce(new.event_id,0) ELSE g.event_id IS NULL AND g.day = new.day AND g.part = new.part END) BEGIN
  UPDATE pad_lines SET night_id = NULL WHERE id = new.id;
END;
CREATE TRIGGER played_night_moved AFTER UPDATE OF day, event_id ON played
WHEN new.night_id IS NOT NULL AND NOT (coalesce(old.event_id, 0) != 0 AND coalesce(new.event_id, 0) = 0) AND NOT EXISTS (SELECT 1 FROM nights g WHERE g.id = new.night_id AND g.workspace_id IS new.workspace_id
  AND CASE WHEN coalesce(new.event_id,0) != 0 THEN g.event_id = coalesce(new.event_id,0) ELSE g.event_id IS NULL AND g.day = new.day AND g.part = '' END) BEGIN
  UPDATE played SET night_id = NULL WHERE id = new.id;
END;

-- Writers look for rows of a band without a night (store.syncNights).
CREATE INDEX recordings_night_gap ON recordings(workspace_id) WHERE night_id IS NULL AND kind = 'session';
CREATE INDEX media_night_gap ON media(workspace_id) WHERE night_id IS NULL AND day != '';
CREATE INDEX pad_lines_night_gap ON pad_lines(workspace_id) WHERE night_id IS NULL;
CREATE INDEX media_nights_night_gap ON media_nights(workspace_id) WHERE night_id IS NULL;
CREATE INDEX played_night_gap ON played(workspace_id) WHERE night_id IS NULL;
