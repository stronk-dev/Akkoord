-- One night, one identity (DESIGN §9 "A session is a night"). Every dagdeel
-- the band did something in gets one row in nights; every row that carries
-- the soft key "n<day>_<part>_<event>" (store.NightKey) gets its night_id.
-- An afspraak (events) is the plan of a night, linked 1:1 by
-- nights.event_id; a night without one is a losse opname. A losse opname
-- added to an afspraak's night points at it with merged_into (one hop,
-- never a chain); clearing it is Loshalen. While event_id is set, day and
-- part follow the event (store.UpdateEvent). Deleting the afspraak turns the
-- night back into a losse opname (ON DELETE SET NULL); its content is never
-- lost. Every change of a night is a revision (night_revisions). night_keys
-- keeps every text address a night ever had, so old links resolve forever.
--
-- This step only adds. The legacy columns (day, part, event_id, the night
-- text of the public, archive and judging tables, night_links) stay and are
-- still written, so the previous binary keeps working on them. notices.what
-- of kind judge keeps its text key; its key is in night_keys.

CREATE TABLE nights (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  day          TEXT    NOT NULL, -- YYYY-MM-DD, the session day
  part         TEXT    NOT NULL DEFAULT '' CHECK (part IN ('', 'middag', 'avond')),
  event_id     INTEGER UNIQUE REFERENCES events(id) ON DELETE SET NULL,
  merged_into  INTEGER REFERENCES nights(id) ON DELETE SET NULL,
  archived_at  INTEGER, -- unix ms
  archived_by  INTEGER REFERENCES members(id) ON DELETE SET NULL,
  rev          INTEGER NOT NULL DEFAULT 1,
  created_at   INTEGER NOT NULL, -- unix ms
  CHECK (merged_into IS NULL OR event_id IS NULL),
  CHECK (merged_into IS NULL OR merged_into != id)
);
CREATE INDEX nights_day ON nights(workspace_id, day, part);
CREATE INDEX nights_merged ON nights(merged_into) WHERE merged_into IS NOT NULL;

CREATE TABLE night_revisions (
  night_id    INTEGER NOT NULL REFERENCES nights(id) ON DELETE CASCADE,
  rev         INTEGER NOT NULL,
  event_id    INTEGER,
  merged_into INTEGER,
  day         TEXT    NOT NULL,
  part        TEXT    NOT NULL,
  archived    INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  by_member   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  at          INTEGER NOT NULL, -- unix ms
  PRIMARY KEY (night_id, rev)
) WITHOUT ROWID;

CREATE TABLE night_keys (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  key          TEXT    NOT NULL,
  night_id     INTEGER NOT NULL REFERENCES nights(id) ON DELETE CASCADE,
  PRIMARY KEY (workspace_id, key)
) WITHOUT ROWID;
CREATE INDEX night_keys_night ON night_keys(night_id);

-- An afspraak deleted: its night is a losse opname again, findable under the
-- loose address of its day part (a fresh upload that already owns that
-- address keeps it), and the change is a revision.
CREATE TRIGGER nights_event_gone AFTER UPDATE OF event_id ON nights
WHEN OLD.event_id IS NOT NULL AND NEW.event_id IS NULL BEGIN
  UPDATE nights SET rev = rev + 1 WHERE id = NEW.id;
  INSERT INTO night_revisions(night_id, rev, event_id, merged_into, day, part, archived, by_member, at)
    SELECT id, rev, NULL, merged_into, day, part, archived_at IS NOT NULL, NULL, CAST(unixepoch() AS INTEGER) * 1000
    FROM nights WHERE id = NEW.id;
  -- Not OR IGNORE: the outer statement (the foreign key action) decides
  -- the conflict policy inside a trigger.
  INSERT INTO night_keys(workspace_id, key, night_id)
    SELECT NEW.workspace_id, 'n' || NEW.day || '_' || NEW.part || '_0', NEW.id
    WHERE NOT EXISTS (SELECT 1 FROM night_keys WHERE workspace_id = NEW.workspace_id
      AND key = 'n' || NEW.day || '_' || NEW.part || '_0');
END;

ALTER TABLE recordings     ADD COLUMN night_id INTEGER REFERENCES nights(id) ON DELETE SET NULL;
ALTER TABLE media          ADD COLUMN night_id INTEGER REFERENCES nights(id) ON DELETE SET NULL;
ALTER TABLE pad_lines      ADD COLUMN night_id INTEGER REFERENCES nights(id) ON DELETE SET NULL;
ALTER TABLE media_nights   ADD COLUMN night_id INTEGER REFERENCES nights(id) ON DELETE SET NULL;
ALTER TABLE public_nights  ADD COLUMN night_id INTEGER REFERENCES nights(id) ON DELETE SET NULL;
ALTER TABLE media_public   ADD COLUMN night_id INTEGER REFERENCES nights(id) ON DELETE SET NULL;
ALTER TABLE photo_asks     ADD COLUMN night_id INTEGER REFERENCES nights(id) ON DELETE SET NULL;
ALTER TABLE judge_progress ADD COLUMN night_id INTEGER REFERENCES nights(id) ON DELETE SET NULL;
ALTER TABLE played         ADD COLUMN night_id INTEGER REFERENCES nights(id) ON DELETE SET NULL;
CREATE INDEX recordings_night_id ON recordings(night_id) WHERE night_id IS NOT NULL;
CREATE INDEX media_night_id ON media(night_id) WHERE night_id IS NOT NULL;
CREATE INDEX pad_lines_night_id ON pad_lines(night_id) WHERE night_id IS NOT NULL;
CREATE INDEX media_nights_night_id ON media_nights(night_id) WHERE night_id IS NOT NULL;
CREATE INDEX public_nights_night_id ON public_nights(night_id) WHERE night_id IS NOT NULL;
CREATE INDEX media_public_night_id ON media_public(night_id) WHERE night_id IS NOT NULL;
CREATE INDEX photo_asks_night_id ON photo_asks(night_id) WHERE night_id IS NOT NULL;
CREATE INDEX judge_progress_night_id ON judge_progress(night_id) WHERE night_id IS NOT NULL;
CREATE INDEX played_night_id ON played(night_id) WHERE night_id IS NOT NULL;

-- ---------- Backfill ----------
-- Content: every (band, day, part, event) a content row sits at. "No
-- afspraak" is 0 or NULL and "no dagdeel" is '' or NULL in the old columns;
-- both become 0 and '' here. A Gespeeld row has no part.
CREATE TEMP TABLE night_src (ws INTEGER, day TEXT, part TEXT, ev INTEGER);
INSERT INTO night_src
  SELECT workspace_id, day, coalesce(part, ''), coalesce(event_id, 0) FROM recordings WHERE workspace_id IS NOT NULL AND kind = 'session'
  UNION SELECT workspace_id, day, part, event_id FROM media WHERE workspace_id IS NOT NULL AND day != ''
  UNION SELECT workspace_id, day, part, coalesce(event_id, 0) FROM pad_lines
  UNION SELECT workspace_id, day, part, event_id FROM media_nights
  UNION SELECT workspace_id, day, '', coalesce(event_id, 0) FROM played;

-- Text keys of the archive, public photos, consent links and judging,
-- parsed with the NightKey grammar (as the 0078 trigger does). Old
-- addresses in night_links are handled in their own step.
CREATE TEMP TABLE night_txt (ws INTEGER, key TEXT, day TEXT, part TEXT, ev INTEGER);
INSERT INTO night_txt(ws, key)
  SELECT workspace_id, night FROM archived_nights
  UNION SELECT workspace_id, night FROM public_nights
  UNION SELECT workspace_id, night FROM media_public
  UNION SELECT workspace_id, night FROM photo_asks
  UNION SELECT m.workspace_id, j.night FROM judge_progress j JOIN members m ON m.id = j.member_id
  UNION SELECT m.workspace_id, n.what FROM notices n JOIN members m ON m.id = n.member_id WHERE n.kind = 'judge' AND m.workspace_id IS NOT NULL;
DELETE FROM night_txt WHERE ws IS NULL OR NOT (key GLOB 'n[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]_*_[0-9]*');
UPDATE night_txt SET day = substr(key, 2, 10),
  part = substr(key, 13, instr(substr(key, 13), '_') - 1),
  ev = CAST(substr(substr(key, 13), instr(substr(key, 13), '_') + 1) AS INTEGER);
DELETE FROM night_txt WHERE part NOT IN ('', 'middag', 'avond')
  OR substr(substr(key, 13), instr(substr(key, 13), '_') + 1) GLOB '*[^0-9]*';

-- Step 2: one night per afspraak that has content or a key, at the
-- afspraak's current day and part (content moved off its day joins it: the
-- event id wins).
INSERT INTO nights(workspace_id, day, part, event_id, created_at)
  SELECT e.workspace_id, e.day, e.part, e.id, CAST(unixepoch() AS INTEGER) * 1000 FROM events e
  WHERE e.workspace_id IS NOT NULL AND (
    EXISTS (SELECT 1 FROM night_src s WHERE s.ev = e.id AND s.ws = e.workspace_id)
    OR EXISTS (SELECT 1 FROM night_txt t WHERE t.ev = e.id AND t.ws = e.workspace_id)
    OR EXISTS (SELECT 1 FROM night_links l WHERE l.event_id = e.id AND l.workspace_id = e.workspace_id))
  ORDER BY e.workspace_id, e.day, e.id;

-- Step 3: one losse opname per day part with content or a key and no
-- afspraak (also content or a key whose afspraak is gone). A key that
-- night_links sends to an afspraak (public photos and consent links that
-- Afspraak van maken left behind, M6) gets no empty night of its own: it
-- joins that afspraak's night in step 5, unless content still sits there.
INSERT INTO nights(workspace_id, day, part, created_at)
  SELECT ws, day, part, CAST(unixepoch() AS INTEGER) * 1000 FROM (
    SELECT ws, day, part, ev FROM night_src
    UNION SELECT ws, day, part, ev FROM night_txt t
      WHERE NOT EXISTS (SELECT 1 FROM night_links l WHERE l.workspace_id = t.ws AND l.old_key = t.key)
  ) x WHERE NOT EXISTS (SELECT 1 FROM nights n WHERE n.event_id = x.ev AND n.workspace_id = x.ws)
  GROUP BY ws, day, part ORDER BY ws, day, part;

-- Step 4: keep today's grouping. A losse opname with shared band audio on
-- a day whose only afspraak (for that part) is confirmed is shown on that
-- afspraak today (store.matchedRounds); it is now added to its night.
CREATE TEMP TABLE night_match (loose INTEGER PRIMARY KEY, ev INTEGER);
INSERT OR IGNORE INTO night_match
  SELECT DISTINCT l.id, e.id FROM nights l
  JOIN events e ON e.workspace_id = l.workspace_id AND e.day = l.day AND e.state = 'bevestigd'
    AND (l.part = e.part OR l.part = '')
  WHERE l.event_id IS NULL
    AND EXISTS (SELECT 1 FROM recordings r WHERE r.workspace_id = l.workspace_id AND r.day = l.day
      AND coalesce(r.part, '') = l.part AND r.event_id IS NULL AND r.kind = 'session' AND r.parent_id IS NULL
      AND r.state != 'uploading' AND r.visibility = 'band')
    AND NOT EXISTS (SELECT 1 FROM events o WHERE o.workspace_id = e.workspace_id AND o.day = e.day
      AND o.id != e.id AND (l.part = '' OR o.part = l.part));
INSERT INTO nights(workspace_id, day, part, event_id, created_at)
  SELECT e.workspace_id, e.day, e.part, e.id, CAST(unixepoch() AS INTEGER) * 1000 FROM events e
  WHERE e.id IN (SELECT ev FROM night_match) AND NOT EXISTS (SELECT 1 FROM nights n WHERE n.event_id = e.id)
  ORDER BY e.id;
UPDATE nights SET merged_into = (SELECT n.id FROM night_match x JOIN nights n ON n.event_id = x.ev WHERE x.loose = nights.id)
  WHERE id IN (SELECT loose FROM night_match);

-- Step 5: addresses. First every night's own key, then the keys content
-- and the text tables use, then the old addresses of night_links; an
-- address already taken keeps its night (a fresh upload at an old address
-- is its own night, as visibleTarget decides today).
INSERT OR IGNORE INTO night_keys(workspace_id, key, night_id)
  SELECT workspace_id, 'n' || day || '_' || part || '_' || coalesce(event_id, 0), id FROM nights;
INSERT OR IGNORE INTO night_keys(workspace_id, key, night_id)
  SELECT s.ws, 'n' || s.day || '_' || s.part || '_' || s.ev,
    coalesce((SELECT n.id FROM nights n WHERE n.event_id = s.ev AND n.workspace_id = s.ws),
             (SELECT n.id FROM nights n WHERE n.workspace_id = s.ws AND n.event_id IS NULL AND n.day = s.day AND n.part = s.part ORDER BY n.id LIMIT 1)) night
  FROM night_src s WHERE night IS NOT NULL;
INSERT OR IGNORE INTO night_keys(workspace_id, key, night_id)
  SELECT t.ws, t.key,
    coalesce((SELECT n.id FROM nights n WHERE n.event_id = t.ev AND n.workspace_id = t.ws),
             (SELECT n.id FROM nights n WHERE n.workspace_id = t.ws AND n.event_id IS NULL AND n.day = t.day AND n.part = t.part ORDER BY n.id LIMIT 1)) night
  FROM night_txt t WHERE night IS NOT NULL;
INSERT OR IGNORE INTO night_keys(workspace_id, key, night_id)
  SELECT l.workspace_id, k.key, n.id FROM night_links l
  JOIN nights n ON n.event_id = l.event_id AND n.workspace_id = l.workspace_id
  JOIN (SELECT event_id, old_key AS key FROM night_links UNION ALL SELECT event_id, new_key FROM night_links) k ON k.event_id = l.event_id
  ORDER BY l.event_id DESC;

-- Step 6: every content row and every keyed row points at its night.
UPDATE recordings SET night_id = (SELECT k.night_id FROM night_keys k WHERE k.workspace_id = recordings.workspace_id
    AND k.key = 'n' || recordings.day || '_' || coalesce(recordings.part, '') || '_' || coalesce(recordings.event_id, 0))
  WHERE workspace_id IS NOT NULL AND kind = 'session';
UPDATE media SET night_id = (SELECT k.night_id FROM night_keys k WHERE k.workspace_id = media.workspace_id
    AND k.key = 'n' || media.day || '_' || media.part || '_' || media.event_id)
  WHERE workspace_id IS NOT NULL AND day != '';
UPDATE pad_lines SET night_id = (SELECT k.night_id FROM night_keys k WHERE k.workspace_id = pad_lines.workspace_id
    AND k.key = 'n' || pad_lines.day || '_' || pad_lines.part || '_' || coalesce(pad_lines.event_id, 0));
UPDATE media_nights SET night_id = (SELECT k.night_id FROM night_keys k WHERE k.workspace_id = media_nights.workspace_id
    AND k.key = 'n' || media_nights.day || '_' || media_nights.part || '_' || media_nights.event_id);
UPDATE played SET night_id = (SELECT k.night_id FROM night_keys k WHERE k.workspace_id = played.workspace_id
    AND k.key = 'n' || played.day || '__' || coalesce(played.event_id, 0));
UPDATE public_nights SET night_id = (SELECT k.night_id FROM night_keys k WHERE k.workspace_id = public_nights.workspace_id AND k.key = public_nights.night);
UPDATE media_public SET night_id = (SELECT k.night_id FROM night_keys k WHERE k.workspace_id = media_public.workspace_id AND k.key = media_public.night);
UPDATE photo_asks SET night_id = (SELECT k.night_id FROM night_keys k WHERE k.workspace_id = photo_asks.workspace_id AND k.key = photo_asks.night);
UPDATE judge_progress SET night_id = (SELECT k.night_id FROM night_keys k JOIN members m ON m.workspace_id = k.workspace_id
    WHERE m.id = judge_progress.member_id AND k.key = judge_progress.night);
UPDATE nights SET
  archived_at = (SELECT max(a.archived_at) FROM archived_nights a JOIN night_keys k ON k.workspace_id = a.workspace_id AND k.key = a.night WHERE k.night_id = nights.id),
  archived_by = (SELECT a.archived_by FROM archived_nights a JOIN night_keys k ON k.workspace_id = a.workspace_id AND k.key = a.night WHERE k.night_id = nights.id ORDER BY a.archived_at DESC LIMIT 1);
INSERT INTO night_revisions(night_id, rev, event_id, merged_into, day, part, archived, by_member, at)
  SELECT id, rev, event_id, merged_into, day, part, archived_at IS NOT NULL, NULL, created_at FROM nights;

DROP TABLE night_src;
DROP TABLE night_txt;
DROP TABLE night_match;
