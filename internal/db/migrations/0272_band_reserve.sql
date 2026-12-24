-- Achter de hand (W74, I15; DESIGN §4 "Achter de hand"; provisional number,
-- after 0271). The band's one reserve list: songs it can play when an
-- evening needs them (the set runs short, a request, a warm-up) that are not
-- on the set. Band data beside the song, like its labels, never in the song
-- text, so marking one makes no revision. Who put it there and when are
-- shown, as for a manual status; there is no silent vote. The list shows
-- under every set; a set's own adds and leave-outs for its evening live in
-- the set body ("reserve": {"add", "skip"}) and follow the set's revisions.
CREATE TABLE band_reserve (
 song_id INTEGER PRIMARY KEY REFERENCES songs(id) ON DELETE CASCADE,
 member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
 created_at INTEGER NOT NULL
);
