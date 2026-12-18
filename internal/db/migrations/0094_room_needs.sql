-- What the band needs from a rehearsal room (DESIGN §10.6b). The list for
-- an evening is derived from who comes and what they play; only the band
-- profile, what each member brings and the evening's changes are stored.
-- None of it is part of events.details, place or note, so it never reaches
-- the calendar feed, a public page or another band.

-- Band profile: the equipment each role needs, plus fixed extras.
CREATE TABLE band_needs (
  workspace_id INTEGER PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  body_json    TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(body_json)),
  rev          INTEGER NOT NULL DEFAULT 1,
  updated_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
);

-- What a member always brings for one of their roles in this band.
CREATE TABLE member_brings (
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  role      TEXT    NOT NULL,
  kind      TEXT    NOT NULL,
  PRIMARY KEY (member_id, role, kind)
) WITHOUT ROWID;

-- Per rehearsal: only the changes to the derived list, and what was asked.
CREATE TABLE event_needs (
  event_id     INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  body_json    TEXT    NOT NULL DEFAULT '{}' CHECK (json_valid(body_json)),
  asked_json   TEXT    CHECK (asked_json IS NULL OR json_valid(asked_json)),
  rev          INTEGER NOT NULL DEFAULT 1,
  updated_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  updated_at   INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX event_needs_ws ON event_needs(workspace_id);

-- What stands in a shared room: room data every band in it sees and edits.
-- Never who brings what, attendance or band names.
ALTER TABLE rooms ADD COLUMN gear_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(gear_json));
ALTER TABLE rooms ADD COLUMN gear_rev INTEGER NOT NULL DEFAULT 1;
