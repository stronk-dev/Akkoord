-- Up to three chat moderators picked before the show, in the night's Live
-- settings. They moderate every stream of that event from its first second,
-- next to the streamer, the organiser and anyone appointed from a chat line.
-- The pick names a membership (a band member or the person's RSVP), so a
-- removed membership drops the pick; eligibility is checked again on use.
CREATE TABLE live_event_moderators (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
 member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
 account INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 UNIQUE(event_id,account)
);
