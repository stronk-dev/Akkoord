-- Verhuizen in the app (V15, product/V09/design.md §10, DESIGN §9f "Moving
-- a band"). A lid asks to move the band to another server, a second lid
-- confirms (when the band has one), and the server's admin approves; at the
-- chosen moment the band is fenced and packed by the same code as
-- `akkoord move-band offer`. Provisional number: allocated at integration.
--
-- band_move_requests  one row per request, global like band_moves: it is
--                     read and updated while the band is fenced (a lid asks
--                     to stop, the admin releases), so the fence must not
--                     guard it. State asked → agreed → approved → fenced →
--                     done, or cancelled. wipe_now: the lids ticked
--                     "Meteen wissen na de verhuizing". target_key: the key
--                     id the admin's key check pinned (§9.1), carried into
--                     the offer. Members are referenced by id; the row goes
--                     with its band.
CREATE TABLE band_move_requests (
  id              INTEGER PRIMARY KEY,
  workspace_id    INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  state           TEXT    NOT NULL CHECK (state IN ('asked', 'agreed', 'approved', 'fenced', 'done', 'cancelled')),
  target          TEXT    NOT NULL,
  at              INTEGER NOT NULL, -- unix s: when the band is fenced (after the admin approved)
  public_redirect INTEGER NOT NULL DEFAULT 0 CHECK (public_redirect IN (0, 1)),
  wipe_now        INTEGER NOT NULL DEFAULT 0 CHECK (wipe_now IN (0, 1)),
  asked_by        INTEGER REFERENCES members(id) ON DELETE SET NULL,
  agreed_by       INTEGER REFERENCES members(id) ON DELETE SET NULL,
  lids_agreed     INTEGER NOT NULL DEFAULT 1,
  approved_at     INTEGER,
  target_key      TEXT    NOT NULL DEFAULT '',
  stop_asked_by   INTEGER REFERENCES members(id) ON DELETE SET NULL,
  move            TEXT,
  error           TEXT    NOT NULL DEFAULT '',
  created_at      INTEGER NOT NULL,
  done_at         INTEGER
);
CREATE UNIQUE INDEX band_move_requests_open ON band_move_requests(workspace_id) WHERE state IN ('asked', 'agreed', 'approved', 'fenced');

-- The lids ticked "Meteen wissen": the source deletes the band's rows at the
-- release instead of 30 days later.
ALTER TABLE band_moves ADD COLUMN wipe_now INTEGER NOT NULL DEFAULT 0 CHECK (wipe_now IN (0, 1));
