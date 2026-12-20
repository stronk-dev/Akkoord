-- The line-up (UX §4as, K47 step 2): one answer to "who plays?".
--
-- band_lineup is the band's standing line-up: per part (zang, bas, ...) who
-- normally plays it (NULL: nobody yet). Without rows the band uses the
-- automatic line-up: every lid on their usual role (eventlineup.go).
--
-- event_lineup is one date's own copy, made when someone changes the
-- line-up of that rehearsal or gig (a part left out, another player, an
-- invaller of the band for that date). Without rows the date follows the
-- standing line-up. Answers never live here: "kan niet" makes a part open
-- when the line-up is read, so nothing goes stale.
CREATE TABLE band_lineup (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  pos          INTEGER NOT NULL DEFAULT 0,
  role         TEXT    NOT NULL DEFAULT '',
  member_id    INTEGER REFERENCES members(id) ON DELETE SET NULL
);
CREATE INDEX band_lineup_ws ON band_lineup(workspace_id, pos);

CREATE TABLE event_lineup (
  id           INTEGER PRIMARY KEY,
  workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  event_id     INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  pos          INTEGER NOT NULL DEFAULT 0,
  role         TEXT    NOT NULL DEFAULT '',
  member_id    INTEGER REFERENCES members(id) ON DELETE SET NULL
);
CREATE INDEX event_lineup_event ON event_lineup(event_id, pos);
CREATE INDEX event_lineup_ws ON event_lineup(workspace_id);

-- The planner's Vereist roles become the standing line-up: one part per
-- required role, played by the lid whose usual role it is (the first one),
-- else by anyone in the band who plays it, else open.
INSERT INTO band_lineup(workspace_id, pos, role, member_id)
SELECT r.workspace_id,
  (SELECT count(*) FROM required_roles x WHERE x.workspace_id = r.workspace_id AND x.role < r.role),
  r.role,
  coalesce(
    (SELECT m.id FROM members m JOIN member_roles mr ON mr.member_id = m.id
      WHERE m.workspace_id = r.workspace_id AND m.removed_at IS NULL AND m.tier = 'lid'
        AND mr.usual = 1 AND lower(mr.role) = lower(r.role) ORDER BY m.id LIMIT 1),
    (SELECT m.id FROM members m JOIN member_roles mr ON mr.member_id = m.id
      WHERE m.workspace_id = r.workspace_id AND m.removed_at IS NULL AND m.tier IN ('lid', 'invaller')
        AND lower(mr.role) = lower(r.role) ORDER BY m.tier = 'invaller', m.id LIMIT 1))
FROM required_roles r ORDER BY r.workspace_id, r.role;

DELETE FROM required_roles;
