-- "Nee" to *Kom je kijken?* (A2 BC-27): a fan of the band (aanhang) who
-- says they are not coming to a gig the band shared with its aanhang. It
-- was kept on one device only, so the question came back on the next one.
-- The row only keeps the question away; nobody else sees it, it holds no
-- seat and no count. Saying Ja (an RSVP) deletes it; the event or account
-- going deletes it.
CREATE TABLE event_rsvp_declines (
  event_id   INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  at         INTEGER NOT NULL, -- unix ms
  PRIMARY KEY (event_id, account_id)
) WITHOUT ROWID;
CREATE INDEX event_rsvp_declines_account ON event_rsvp_declines(account_id);
