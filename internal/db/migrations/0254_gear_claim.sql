-- Claiming a seat keeps its gear (S42). 0086's gear_leave fired on any
-- change of members.account_id, so binding an account to an unclaimed seat
-- (V12's claim, a band imported by V13 or moved by V10) cleared the keeper
-- of band gear that seat held, archived the seat's own gear and cancelled
-- its open loans: the person lost their gear the moment they arrived.
--
-- A lid leaves the gear when the membership ends: removal (and erasure,
-- which removes), a tier other than lid, or an account detached from the
-- member. These do not end it, the member row and its person stay:
--   - an account bound to a seat (NULL -> set), including the four-eyes
--     wait of a claim (tier lid -> wacht while claimed_at is set);
--   - a claim given back (refusal, rejection: account set -> NULL while
--     claimed_at goes set -> NULL); the seat keeps its gear for the right
--     person's claim, as it keeps its roles, ink and revisions;
--   - the same person's member row moving to another account (band
--     reclaim, account merge: set -> other).
DROP TRIGGER gear_leave;
CREATE TRIGGER gear_leave AFTER UPDATE OF tier,removed_at,account_id ON members
WHEN OLD.tier='lid' AND (
  NEW.removed_at IS NOT NULL
  OR (NEW.tier!='lid' AND NOT (NEW.tier='wacht' AND NEW.claimed_at IS NOT NULL))
  OR (OLD.account_id IS NOT NULL AND NEW.account_id IS NULL AND NOT (OLD.claimed_at IS NOT NULL AND NEW.claimed_at IS NULL))
)
BEGIN
 UPDATE gear_loans SET state='cancelled',actor=NULL,changed_at=unixepoch()
 WHERE state IN ('asked','reserved') AND (borrower=OLD.id OR item_id IN
  (SELECT id FROM gear_items WHERE keeper=OLD.id AND band_owned=0));
 UPDATE gear_items SET keeper=NULL,archived=1-band_owned,actor=NULL WHERE keeper=OLD.id AND archived=0;
END;
