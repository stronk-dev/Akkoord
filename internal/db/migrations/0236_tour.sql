-- The tour (I20, UX §8 *Optional first visit*): progress in the account, so a chapter
-- paused on one device resumes on another. Only keys and times: never the
-- content of an example, which exists only in the browser during a chapter.
-- Provisional number: allocated at integration.
--
-- tour_progress: one row per chapter the person opened. step: where they
-- paused (Later verder), the index in the chapter, NULL when not paused; one
-- paused chapter per account. shown: that step's number as the card counted
-- it (steps without their control are not counted). done_at: Klaar or Nu
-- echt (unix ms); a chapter done again keeps it.
CREATE TABLE tour_progress (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  chapter    TEXT    NOT NULL,
  step       INTEGER,
  shown      INTEGER,
  done_at    INTEGER,
  updated_at INTEGER NOT NULL, -- unix ms
  PRIMARY KEY (account_id, chapter)
) WITHOUT ROWID;

-- help_seen: the place whose Hoe werkt dit? opened by itself once (§7.2).
CREATE TABLE help_seen (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  place      TEXT    NOT NULL,
  seen_at    INTEGER NOT NULL, -- unix ms
  PRIMARY KEY (account_id, place)
) WITHOUT ROWID;
