-- Band opheffen (docs/DESIGN.md §10.2e). Every lid agrees after the band
-- export was downloaded; then 30 days in which a lid or the server admin can
-- undo it; after that everything of the band is deleted through the normal
-- paths (the workspace cascade, recording and part cleanup, media removal).
--
-- workspaces.status_reason gains 'opheffen' (read-only during the 30 days)
-- and notices.kind gains 'opheffen' (a proposal in a lid's bell, what = the
-- proposal's started_at); db.go widens both CHECKs in place.
--
-- band_closures      one open proposal or closure per band. agreed_at and
--                    wipe_at stay NULL while lids are still agreeing.
-- band_closure_votes the lids who agreed.
-- band_exports       the latest download of the band export (by a lid).
CREATE TABLE band_closures (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  started_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  started_name TEXT    NOT NULL DEFAULT '',
  started_at   INTEGER NOT NULL, -- unix s
  agreed_at    INTEGER,          -- unix s: every lid agreed, the 30 days run
  wipe_at      INTEGER           -- unix s: from here the band is deleted
);
CREATE INDEX band_closures_due ON band_closures(wipe_at) WHERE wipe_at IS NOT NULL;

CREATE TABLE band_closure_votes (
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  at           INTEGER NOT NULL, -- unix s
  PRIMARY KEY (workspace_id, member_id)
) WITHOUT ROWID;

CREATE TABLE band_exports (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  member_id    INTEGER REFERENCES members(id) ON DELETE SET NULL,
  at           INTEGER NOT NULL -- unix s
);
