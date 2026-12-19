-- Public posts (DESIGN §7.0.5): a band's channel post with audience public
-- shows on /p/{slug}/bericht/{pid} and in the band's feed. A signed-out
-- notice about one is stored like the others: public_notices.target_kind
-- gains 'post' (target_id: the post's own message, which the report hides).
-- Nothing references public_notices, so the table is rebuilt.
CREATE TABLE public_notices_new (
  id            INTEGER PRIMARY KEY,
  code          TEXT    NOT NULL UNIQUE,
  report_id     INTEGER REFERENCES reports(id) ON DELETE SET NULL,
  target_kind   TEXT    NOT NULL CHECK (target_kind IN ('release', 'page', 'lesbrief', 'post')),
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
INSERT INTO public_notices_new SELECT id, code, report_id, target_kind, target_id, category, explanation, work, role, name, contact,
  good_faith_at, state, decision, reasons, decided_at, purged, created_at FROM public_notices;
DROP TABLE public_notices;
ALTER TABLE public_notices_new RENAME TO public_notices;
CREATE INDEX public_notices_report ON public_notices(report_id);
CREATE INDEX public_notices_created ON public_notices(created_at);
