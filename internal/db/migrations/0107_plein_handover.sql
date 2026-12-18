-- Plein hand-over (DESIGN §10.4 "Without a moderator"). A plein is without a
-- moderator while its owner band is gone or read-only (resting, paused) or
-- none of its moderators is still a lid or invaller of that band. The state
-- itself is derived on read; these columns only remember what was done
-- about it.
--
-- orphan_since  unix ms: when the sweep first saw it without a moderator and
--               prompted the owner band's lids and the admins (once); NULL again
--               once a moderator is named
-- offer_member  a hand-over offered to a lid or invaller of another band: if
--               they accept, their band owns the plein and they moderate it
-- offer_by      who offered it ("Naam · Band"), for the one it is offered to
-- offer_at      unix ms
--
-- The notices CHECK gains 'plein' (db.go widens it in place).
ALTER TABLE pleinen ADD COLUMN orphan_since INTEGER;
ALTER TABLE pleinen ADD COLUMN offer_member INTEGER REFERENCES members(id) ON DELETE SET NULL;
ALTER TABLE pleinen ADD COLUMN offer_by TEXT NOT NULL DEFAULT '';
ALTER TABLE pleinen ADD COLUMN offer_at INTEGER;
