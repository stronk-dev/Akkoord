-- One list, one tick (UX §4d, §4ak): the Leerlijst becomes a group inside
-- the member's werklijst. learn_lists keeps what the band decided (who made
-- it, for which gig, whose parts, whether progress is shared); the songs on
-- it become work items with learn_list set, so a song is ticked off in one
-- place, work_items.done_at, and every count (Oefenen, the gig ring, Band →
-- Leden, Vandaag) reads that one column.
--
-- Deleting a list detaches its items (SET NULL); the store removes the open
-- ones first, so only ticked history stays, under Klaar.
ALTER TABLE work_items ADD COLUMN learn_list INTEGER REFERENCES learn_lists(id) ON DELETE SET NULL;

-- Every learn item moves over with its tick. learn_* times are unix ms,
-- work_items times unix seconds. A song the member also has on their own
-- werklijst keeps both rows: nothing is merged away.
INSERT INTO work_items(workspace_id, member_id, song_id, section, note, pos, created_at, done_at, learn_list)
  SELECT l.workspace_id, l.member_id, i.song_id, '', '', i.pos, l.created_at / 1000, i.done_at / 1000, l.id
  FROM learn_items i JOIN learn_lists l ON l.id = i.list_id;

DROP TABLE learn_items;

CREATE UNIQUE INDEX work_items_learn ON work_items(learn_list, song_id) WHERE learn_list IS NOT NULL;
