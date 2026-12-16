-- Band tools: credits and splits per song, the registration checklist, and
-- the Buma setlist of a played gig (DESIGN §9c). Band-internal only: none of
-- this is ever public, in share links, scat, spaces or for aanhang.

-- Per song: own work or a cover (NULL: not said; the app guesses from the
-- song's Artist line), and its Buma/Stemra registration (work number and the
-- day it was registered; NULL: not registered).
CREATE TABLE song_rights (
  song_id    INTEGER PRIMARY KEY REFERENCES songs(id) ON DELETE CASCADE,
  own        INTEGER CHECK (own IN (0, 1)),
  buma_work  TEXT    NOT NULL DEFAULT '',
  buma_at    TEXT,                  -- YYYY-MM-DD
  updated_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  updated_at INTEGER NOT NULL       -- unix s
);

-- A set of credits for a song is a proposal ('voorstel') until every member
-- it names has accepted it ('akkoord'). A newer proposal retires an open one
-- ('vervallen'). The newest 'akkoord' set is the song's credits.
CREATE TABLE credit_sets (
  id          INTEGER PRIMARY KEY,
  song_id     INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
  state       TEXT    NOT NULL CHECK (state IN ('voorstel', 'akkoord', 'vervallen')),
  proposed_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
  note        TEXT    NOT NULL DEFAULT '',
  origin_band TEXT    NOT NULL DEFAULT '', -- copied with the song from this band (BANDS §14)
  created_at  INTEGER NOT NULL,             -- unix s
  decided_at  INTEGER                       -- unix s: became akkoord or vervallen
);
CREATE INDEX credit_sets_song ON credit_sets(song_id, id);

-- One line of a set: a role, a member of the band or a free name, and the
-- share of that role in basis points (the shares of a role sum to 10000).
CREATE TABLE credit_lines (
  set_id    INTEGER NOT NULL REFERENCES credit_sets(id) ON DELETE CASCADE,
  pos       INTEGER NOT NULL,
  role      TEXT    NOT NULL CHECK (role IN ('componist', 'tekst', 'arrangement')),
  member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  name      TEXT    NOT NULL,       -- a member's name as it was, or the free name
  share     INTEGER NOT NULL CHECK (share BETWEEN 1 AND 10000),
  PRIMARY KEY (set_id, pos)
);
CREATE INDEX credit_lines_member ON credit_lines(member_id) WHERE member_id IS NOT NULL;

CREATE TABLE credit_accepts (
  set_id    INTEGER NOT NULL REFERENCES credit_sets(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  at        INTEGER NOT NULL,       -- unix s
  PRIMARY KEY (set_id, member_id)
);

-- Per published take: its ISRC and the day its recording was registered
-- with Sena (NULL: not yet).
CREATE TABLE take_rights (
  recording_id INTEGER PRIMARY KEY REFERENCES recordings(id) ON DELETE CASCADE,
  isrc         TEXT    NOT NULL DEFAULT '',
  sena_at      TEXT,                -- YYYY-MM-DD
  updated_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  updated_at   INTEGER NOT NULL
);

-- A gig's Buma setlist: filed in MijnBumaStemra by hand ('ingediend') or not
-- needed (a venue without a Buma licence, a private party). Either stops the
-- reminder.
CREATE TABLE played_buma (
  played_id INTEGER PRIMARY KEY REFERENCES played(id) ON DELETE CASCADE,
  state     TEXT    NOT NULL CHECK (state IN ('ingediend', 'niet_nodig')),
  by_member INTEGER REFERENCES members(id) ON DELETE SET NULL,
  at        INTEGER NOT NULL        -- unix s
);
