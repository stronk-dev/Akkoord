-- Chord charts a band turned down for one of its songs ("Klopt niet" or
-- "Niet deze" on a suggested chart, P28). Shared by the whole band: every
-- member sees the chart as "Eerder afgewezen" and it ranks last. Only the
-- open-dataset chart id is kept, never chords or song text.
--
-- chart       the suggested chart's id (Chordonomicon row or ChoCo id)
-- created_by  the member who turned it down; NULL once they are gone
CREATE TABLE chart_rejections (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  song_id      INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  chart        TEXT NOT NULL CHECK(length(chart) BETWEEN 1 AND 100),
  created_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY(workspace_id, song_id, chart)
) WITHOUT ROWID;
