-- Event brief links (DESIGN §13): a read-only page for one confirmed gig, for
-- crew or an organiser without an account. The page shows the times and the
-- public part of the place; the contact person, the catering, the stage plot
-- and the setlist titles only when the band ticked them. Only the hash of the token
-- is stored; ref names a link for revoking. A link stops working the day
-- after the gig, when the gig is no longer confirmed, or when revoked.
CREATE TABLE event_brief_links (
  token_hash   BLOB    PRIMARY KEY,
  ref          TEXT    NOT NULL UNIQUE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  event_id     INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  show_contact INTEGER NOT NULL DEFAULT 0 CHECK (show_contact IN (0, 1)),
  show_plot    INTEGER NOT NULL DEFAULT 0 CHECK (show_plot IN (0, 1)),
  show_setlist INTEGER NOT NULL DEFAULT 0 CHECK (show_setlist IN (0, 1)),
  show_catering INTEGER NOT NULL DEFAULT 0 CHECK (show_catering IN (0, 1)),
  created_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at   INTEGER NOT NULL DEFAULT (unixepoch())
) WITHOUT ROWID;
CREATE INDEX event_brief_links_event ON event_brief_links(workspace_id, event_id);
