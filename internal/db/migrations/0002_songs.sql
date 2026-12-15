-- Song bookkeeping: soft delete (history is kept) and last-change info for lists.
ALTER TABLE songs ADD COLUMN artist     TEXT    NOT NULL DEFAULT '';
ALTER TABLE songs ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE songs ADD COLUMN deleted_at INTEGER;
