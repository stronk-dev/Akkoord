-- Leader decisions of 20 Dec 2026 (DESIGN §6.3, §7.0.1).
--
-- 1. A join request made with a band invite stays until a lid decides or
--    the requester withdraws it (store/invites.go). expires_at 0 means "no
--    end"; a device pairing request keeps its 15 minutes. asked_at is when
--    it was made (the requester's "gevraagd op", the lids' list) and
--    reminded_at when the lids got the one reminder after a day (notice
--    kind 'aanvraag', what = the request id; the kind is widened in db.go).
ALTER TABLE join_requests ADD COLUMN asked_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE join_requests ADD COLUMN reminded_at INTEGER;
UPDATE join_requests SET asked_at = max(0, expires_at - 900);
UPDATE join_requests SET expires_at = 0 WHERE invite_hash IN (SELECT token_hash FROM invites WHERE member_id IS NULL);
CREATE INDEX join_waiting ON join_requests(asked_at) WHERE approved_by IS NULL AND reminded_at IS NULL;
CREATE UNIQUE INDEX notices_aanvraag ON notices(member_id, what) WHERE kind = 'aanvraag';

-- 2. Another band sees only "bezet" for a date taken in this band, unless
--    the musician lets it show this band's name (Ik → Instellingen →
--    Privacy, per band; off by default).
ALTER TABLE members ADD COLUMN busy_named INTEGER NOT NULL DEFAULT 0;
