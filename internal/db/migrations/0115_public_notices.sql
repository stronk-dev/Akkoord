-- Public releases and the signed-out notice form (DESIGN §7.0.5). A public
-- release needs no new column: releases.audience 'public' and download were
-- stored since 0102 and the server rechecks eigen werk on every request.
--
-- public_notices: a notice from someone without an account (DSA Art. 16),
-- sent through /melden from a public release or band page. It lands in
-- Beheer → Meldingen as an ordinary report (report_id) with the same
-- actions; this row keeps what only the notice has: the reference code the
-- notifier uses on /melden/{code}, the notifier's name and contact (never
-- shown to the owner, deleted 6 months after the decision), the work and
-- role for a copyright notice, and the decision with its reasons.
--
-- code          the reference, e.g. M7K2-QX4P (unique, not guessable)
-- target_kind   release | page | lesbrief
-- target_id     the release id, the band's id for its public page, or the
--               setlist id of a Lesbrief (reached by its report_id, 0117)
-- work          for auteursrecht: which work it is about
-- role          for auteursrecht: rechthebbende | namens (acts for one)
-- name, contact as typed; blanked by the purge 6 months after decided_at
-- good_faith_at when "Ik verklaar dit naar waarheid" was ticked (unix s)
-- state         open | decided
-- decision      the action (hide | readonly | freeze | dismiss | remove)
-- reasons       the admin's statement of reasons, shown on /melden/{code}
CREATE TABLE public_notices (
  id            INTEGER PRIMARY KEY,
  code          TEXT    NOT NULL UNIQUE,
  report_id     INTEGER REFERENCES reports(id) ON DELETE SET NULL,
  target_kind   TEXT    NOT NULL CHECK (target_kind IN ('release', 'page', 'lesbrief')),
  target_id     INTEGER NOT NULL,
  category      TEXT    NOT NULL,
  explanation   TEXT    NOT NULL DEFAULT '',
  work          TEXT    NOT NULL DEFAULT '',
  role          TEXT    NOT NULL DEFAULT '' CHECK (role IN ('', 'rechthebbende', 'namens')),
  name          TEXT    NOT NULL DEFAULT '',
  contact       TEXT    NOT NULL DEFAULT '',
  good_faith_at INTEGER NOT NULL,
  state         TEXT    NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'decided')),
  decision      TEXT    NOT NULL DEFAULT '',
  reasons       TEXT    NOT NULL DEFAULT '',
  decided_at    INTEGER,
  purged        INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL -- unix s
);
CREATE INDEX public_notices_report ON public_notices(report_id);
CREATE INDEX public_notices_created ON public_notices(created_at);
