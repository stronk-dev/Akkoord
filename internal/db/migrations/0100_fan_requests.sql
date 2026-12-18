-- Aanhang worden from the public band page (DESIGN §10.2): a visitor asks to
-- join as aanhang and waits (tier 'wacht') until a lid approves, through the
-- same tier request as an invite that waits for a second lid.
--
-- tier_requests.tier  now also 'aanhang' (only from the page)
-- tier_requests.via   '' (an invite or a tier change) | 'page' (asked on the public band page)
-- tier_requests.note  what the visitor wrote for the lids (at most 300 characters)
--
-- SQLite cannot change a CHECK in place: the table is rebuilt. Dropping it
-- cascades to the approval notices, so they are kept aside and put back.
CREATE TEMP TABLE keep_approval_notices AS SELECT * FROM notices WHERE tier_request_id IS NOT NULL;

CREATE TABLE tier_requests_new (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL UNIQUE REFERENCES members(id) ON DELETE CASCADE,
  tier         TEXT    NOT NULL CHECK (tier IN ('lid', 'invaller', 'aanhang')),
  asked_by     INTEGER REFERENCES members(id) ON DELETE SET NULL,
  joining      INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL, -- unix ms
  kind         TEXT    NOT NULL DEFAULT 'tier' CHECK (kind IN ('tier', 'one_lid')),
  via          TEXT    NOT NULL DEFAULT '' CHECK (via IN ('', 'page')),
  note         TEXT    NOT NULL DEFAULT ''
);
INSERT INTO tier_requests_new(id, workspace_id, member_id, tier, asked_by, joining, created_at, kind)
  SELECT id, workspace_id, member_id, tier, asked_by, joining, created_at, kind FROM tier_requests;
DROP TABLE tier_requests;
ALTER TABLE tier_requests_new RENAME TO tier_requests;
CREATE INDEX tier_requests_ws ON tier_requests(workspace_id);

INSERT INTO notices SELECT * FROM keep_approval_notices;
DROP TABLE keep_approval_notices;
