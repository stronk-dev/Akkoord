-- Invaller until a date (DESIGN §10.2c). A lid may give an invaller an end
-- date, on the invite or later on the member: the last day they play along,
-- in server time. The day after, they become aanhang or oud-lid (after).
-- Three days before, the invaller and the lids get a notice (kind
-- 'invaller', what "<member>:<date>", once per member and date; the kind is
-- widened in db.go). No end date (NULL) is the default: nothing changes for
-- existing bands.
ALTER TABLE members ADD COLUMN invaller_until TEXT
  CHECK (invaller_until IS NULL OR invaller_until GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');
ALTER TABLE members ADD COLUMN invaller_after TEXT NOT NULL DEFAULT 'aanhang'
  CHECK (invaller_after IN ('aanhang', 'oud-lid'));
ALTER TABLE invites ADD COLUMN invaller_until TEXT
  CHECK (invaller_until IS NULL OR invaller_until GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');
ALTER TABLE invites ADD COLUMN invaller_after TEXT NOT NULL DEFAULT 'aanhang'
  CHECK (invaller_after IN ('aanhang', 'oud-lid'));
CREATE INDEX members_invaller_until ON members(invaller_until) WHERE invaller_until IS NOT NULL;
CREATE UNIQUE INDEX notices_invaller ON notices(member_id, what) WHERE kind = 'invaller';

-- The end date belongs to the invaller tier (and to someone still waiting
-- to get in as one). Any other tier drops it, so lowering a lid to invaller
-- later never revives an old date.
CREATE TRIGGER invaller_until_clear AFTER UPDATE OF tier ON members
  WHEN NEW.tier NOT IN ('invaller', 'wacht') AND NEW.invaller_until IS NOT NULL
BEGIN
  UPDATE members SET invaller_until = NULL WHERE id = NEW.id;
END;
