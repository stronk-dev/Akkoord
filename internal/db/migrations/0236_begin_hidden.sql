-- Begin hier per role (UX §4ad): a short list per membership that ticks
-- itself off from the band's own state and stays until it is done. The rows
-- are derived on every start page; only what cannot be derived is kept here,
-- as times, never content.
--
-- begin_hidden: one row per membership.
--   hidden_at  Niet meer tonen (NULL: shown); Hulp sets it back to NULL
--   shown_at   the first start page that showed the list with an open row;
--              a membership whose list was done before it was ever shown
--              never gets the day Klaar
--   done_at    the first start page on which every row was done: the tile
--              says Klaar for one day and then goes for good
--   learn_at   an invaller opened the leerlijst (Oefenen)
--   page_at    the member opened the page of the band's gig (Draaiboek)
CREATE TABLE begin_hidden (
  member_id INTEGER PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
  hidden_at INTEGER,
  shown_at  INTEGER,
  done_at   INTEGER,
  learn_at  INTEGER,
  page_at   INTEGER
);

-- The lists without a band, per account: an organiser's evening (host), the
-- account without a band (noband) and the admin's Basis in Server inrichten
-- (basis). share_at: the night's link shared or copied; list_at: the
-- Avondlijst opened; scene_at: Scene → Voor jou opened.
CREATE TABLE begin_hidden_account (
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  kind       TEXT    NOT NULL CHECK (kind IN ('host', 'noband', 'basis')),
  hidden_at  INTEGER,
  shown_at   INTEGER,
  done_at    INTEGER,
  share_at   INTEGER,
  list_at    INTEGER,
  scene_at   INTEGER,
  PRIMARY KEY (account_id, kind)
) WITHOUT ROWID;
