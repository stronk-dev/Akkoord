-- Membership tiers (docs/DESIGN.md §10, docs/BANDS.md §17).
--
-- members.tier   lid       full member (every existing member)
--                invaller  fill-in: lyrics, setlists, planner, practice; no "Alleen leden" talk
--                aanhang   groupies, partners, crew: the Aanhang channel, gigs with setlist
--                          titles, takes marked for aanhang; never lyrics
--                wacht     joined with a lid/invaller invite that still waits for a second
--                          lid's OK: sees nothing of the band until then
-- invites.tier   the tier a band invite grants (aanhang directly; invaller and lid need a
--                second lid's OK unless the approver of the join already is that other lid).
-- tier_requests  a raise to invaller or lid waiting for another lid: one per member.
--                joining = the member came in through an invite and is 'wacht' until decided
--                (afwijzen removes them again).
-- recordings.for_aanhang  a published take the uploader or a lid marked "Voor aanhang".
-- notices        rebuilt to allow kind 'approval' (a tier request to decide; tier_request_id).

ALTER TABLE members ADD COLUMN tier TEXT NOT NULL DEFAULT 'lid' CHECK (tier IN ('lid', 'invaller', 'aanhang', 'wacht'));
ALTER TABLE invites ADD COLUMN tier TEXT NOT NULL DEFAULT 'lid' CHECK (tier IN ('lid', 'invaller', 'aanhang'));

CREATE TABLE tier_requests (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL UNIQUE REFERENCES members(id) ON DELETE CASCADE,
  tier         TEXT    NOT NULL CHECK (tier IN ('lid', 'invaller')),
  asked_by     INTEGER REFERENCES members(id) ON DELETE SET NULL,
  joining      INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL -- unix ms
);
CREATE INDEX tier_requests_ws ON tier_requests(workspace_id);

ALTER TABLE recordings ADD COLUMN for_aanhang INTEGER NOT NULL DEFAULT 0;

CREATE TABLE notices_new (
  id              INTEGER PRIMARY KEY,
  member_id       INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind            TEXT    NOT NULL CHECK (kind IN ('mention', 'reply', 'share', 'connect', 'space', 'takes', 'comment', 'approval')),
  conversation_id INTEGER REFERENCES conversations(id) ON DELETE CASCADE,
  message_id      INTEGER REFERENCES messages(id) ON DELETE CASCADE,
  connection_id   INTEGER REFERENCES band_connections(id) ON DELETE CASCADE,
  space_id        INTEGER REFERENCES spaces(id) ON DELETE CASCADE,
  batch_id        INTEGER REFERENCES publish_batches(id) ON DELETE CASCADE,
  recording_id    INTEGER REFERENCES recordings(id) ON DELETE CASCADE,
  tier_request_id INTEGER REFERENCES tier_requests(id) ON DELETE CASCADE,
  by_member       INTEGER REFERENCES members(id) ON DELETE SET NULL,
  created_at      INTEGER NOT NULL, -- unix ms
  read_at         INTEGER
);
INSERT INTO notices_new(id, member_id, kind, conversation_id, message_id, connection_id, space_id, batch_id, recording_id, by_member, created_at, read_at)
  SELECT id, member_id, kind, conversation_id, message_id, connection_id, space_id, batch_id, recording_id, by_member, created_at, read_at FROM notices;
DROP TABLE notices;
ALTER TABLE notices_new RENAME TO notices;
CREATE INDEX notices_member ON notices(member_id, id);
