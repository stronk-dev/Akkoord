-- Moment cards (DESIGN §10.12, docs/DISCOVERY.md §2 item 5, Decision 4): a
-- calm in-app card at the top of Liedjes that suggests the right discovery
-- tool a day after a moment calls for it. In-app only, never a push.
--
-- The cards themselves are not stored: the server derives them each time
-- from what the person may already see (store/moments.go). Stored is only
-- what the rules need, per person:
--
-- moment_cards: a card that was shown, per kind and subject (the member who
-- left, the event, the jam, the band, or "lijst"). shown_at: first shown
-- (the one-per-kind-per-week rule counts from it). done_at/how: the person
-- acted on it (act), closed it (dismiss) or said Niet nu (mute); a subject
-- that is done never comes back. Rows of the repeating kinds are dropped 60
-- days after they were shown; the once-only kinds (be_found, sub_list) stay
-- until the account goes.
CREATE TABLE moment_cards (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL CHECK (kind IN ('member_left', 'gig_gap', 'after_jam', 'be_found', 'sub_list')),
  subject    TEXT    NOT NULL,
  shown_at   INTEGER NOT NULL, -- unix ms
  done_at    INTEGER,          -- unix ms
  how        TEXT    NOT NULL DEFAULT '' CHECK (how IN ('', 'act', 'dismiss', 'mute')),
  PRIMARY KEY (account_id, kind, subject)
) WITHOUT ROWID;

-- moment_mutes: Niet nu on a kind mutes it until (unix ms, 30 days).
CREATE TABLE moment_mutes (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL,
  until      INTEGER NOT NULL, -- unix ms
  PRIMARY KEY (account_id, kind)
) WITHOUT ROWID;

-- moment_off: the global switch Ik → Instellingen → "Tips op het juiste
-- moment" is off for this account (no row: on, the default).
CREATE TABLE moment_off (
  account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  at         INTEGER NOT NULL -- unix ms
);
