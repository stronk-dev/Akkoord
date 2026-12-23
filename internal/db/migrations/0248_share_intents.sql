-- What a band had shared on the server it came from (V13): a song, grips or
-- set shared by link, a lesbrief, a gig brief, a stage plan, a kijklink. A
-- band bundle carries the intent, never the token, so the old link grants
-- nothing here; a lid shares it again with one tap (V15), which makes a new
-- link and removes the intent. Only the settings a lid would pick again are
-- kept (detail); no name of an outsider, fee, hash, reference or key.
-- Provisional number: 0248 here so the chain stays contiguous; reserved as
-- 0252 at integration (0248-0251 may go to E98, V12 and V10).
CREATE TABLE share_intents (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind         TEXT    NOT NULL CHECK (kind IN ('song', 'grips', 'setlist', 'lesbrief', 'gigbrief', 'podiumplan', 'kijklink')),
  song_id      INTEGER REFERENCES songs(id) ON DELETE CASCADE,
  version_id   INTEGER REFERENCES songs(id) ON DELETE CASCADE,
  setlist_id   INTEGER REFERENCES setlists(id) ON DELETE CASCADE,
  sheet_id     INTEGER REFERENCES voicing_sheets(id) ON DELETE CASCADE,
  event_id     INTEGER REFERENCES events(id) ON DELETE CASCADE,
  audience     TEXT    NOT NULL DEFAULT '',
  until_at     INTEGER, -- unix s; past it the intent is not offered
  made_by      INTEGER REFERENCES members(id) ON DELETE SET NULL,
  made_at      INTEGER NOT NULL, -- unix s, when it was shared at the source
  detail       TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(detail))
);
CREATE INDEX share_intents_band ON share_intents(workspace_id);
