-- Answer from the notice (DESIGN §10.15): the date ask mailed to a member
-- carries two links, Kan and Kan niet. Each link is bound to that member,
-- that appointment's day part and that one answer, works once and expires
-- at the appointment. Only the SHA-256 of a token is kept. A link never
-- signs anyone in. The rows go with the member.
CREATE TABLE answer_links (
  hash       BLOB    PRIMARY KEY,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  event_id   INTEGER NOT NULL,
  day        TEXT    NOT NULL,
  part       TEXT    NOT NULL,
  answer     TEXT    NOT NULL CHECK (answer IN ('kan', 'niet')),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);
CREATE INDEX answer_links_member ON answer_links(member_id);
CREATE INDEX answer_links_expiry ON answer_links(expires_at);
