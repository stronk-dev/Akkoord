-- Invalwerk (E92, UX §4ad): a dep's own ledger of jobs, fee and paid.
-- Private to the account: no band, lid or admin route reads it; it is in
-- the person's own export and never in a band's Pot.
--
-- invaller_spells records when a membership was an invaller (from_day to
-- to_day, both YYYY-MM-DD, local time; to_day NULL while it lasts), so a
-- gig stays a dep job after the one-gig membership ends or the person
-- becomes a lid. Kept by the triggers below; '' as from_day: an invaller
-- from before this was recorded.
CREATE TABLE invaller_spells (
  id        INTEGER PRIMARY KEY,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  from_day  TEXT    NOT NULL DEFAULT '',
  to_day    TEXT
);
CREATE INDEX invaller_spells_member ON invaller_spells(member_id);

INSERT INTO invaller_spells(member_id, from_day)
  SELECT id, '' FROM members WHERE tier = 'invaller' AND removed_at IS NULL;

CREATE TRIGGER invaller_spell_join AFTER INSERT ON members
  WHEN NEW.tier = 'invaller' AND NEW.removed_at IS NULL
BEGIN
  INSERT INTO invaller_spells(member_id, from_day) VALUES (NEW.id, date('now', 'localtime'));
END;

CREATE TRIGGER invaller_spell_start AFTER UPDATE OF tier, removed_at ON members
  WHEN NEW.tier = 'invaller' AND NEW.removed_at IS NULL AND NOT (OLD.tier = 'invaller' AND OLD.removed_at IS NULL)
BEGIN
  INSERT INTO invaller_spells(member_id, from_day) VALUES (NEW.id, date('now', 'localtime'));
END;

CREATE TRIGGER invaller_spell_end AFTER UPDATE OF tier, removed_at ON members
  WHEN OLD.tier = 'invaller' AND OLD.removed_at IS NULL AND NOT (NEW.tier = 'invaller' AND NEW.removed_at IS NULL)
BEGIN
  UPDATE invaller_spells SET to_day = date('now', 'localtime') WHERE member_id = NEW.id AND to_day IS NULL;
END;

-- One row per job. source 'band': derived from a gig of a band on this
-- server (event_id, member_id); day, band, part, place and band_fee are the
-- band's, refreshed while the gig still derives and kept after it no
-- longer does (place: the gig's place). source 'own': typed by the
-- person (a band off Akkoord).
-- fee: the person's own amount in cents (NULL: the band's); paid_at: when
-- the person marked it paid; hidden: a derived job the person removed, kept
-- so it does not come back.
CREATE TABLE dep_jobs (
  id         INTEGER PRIMARY KEY,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  source     TEXT    NOT NULL CHECK (source IN ('band', 'own')),
  member_id  INTEGER REFERENCES members(id) ON DELETE SET NULL,
  event_id   INTEGER REFERENCES events(id) ON DELETE SET NULL,
  day        TEXT    NOT NULL,
  band       TEXT    NOT NULL DEFAULT '' CHECK (length(band) <= 120),
  part       TEXT    NOT NULL DEFAULT '' CHECK (length(part) <= 60),
  place      TEXT    NOT NULL DEFAULT '' CHECK (length(place) <= 200),
  band_fee   INTEGER CHECK (band_fee IS NULL OR band_fee BETWEEN 0 AND 10000000),
  fee        INTEGER CHECK (fee IS NULL OR fee BETWEEN 0 AND 10000000),
  paid_at    INTEGER,
  note       TEXT    NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  hidden     INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX dep_jobs_account ON dep_jobs(account_id, day);
CREATE UNIQUE INDEX dep_jobs_event ON dep_jobs(account_id, event_id) WHERE event_id IS NOT NULL;
