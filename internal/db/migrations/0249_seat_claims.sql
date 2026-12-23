-- Claiming a seat (V12): an imported band's people are seats, members
-- with no account. A seat claim is a single-use invite bound to one seat
-- (invites.seat_id): redeeming it binds the signed-in or new account to
-- that member row instead of adding a member, so tier, roles, ink layer
-- and revisions stay with it. Nothing ever matches a seat by name or
-- e-mail. members.claimed_at marks a seat bound by such a claim, so Toch
-- weigeren and a rejected second-lid wait give the seat back (account
-- NULL again) instead of removing it. Provisional number: allocated at
-- integration.
ALTER TABLE invites ADD COLUMN seat_id INTEGER REFERENCES members(id) ON DELETE CASCADE;
CREATE INDEX invites_seat ON invites(seat_id) WHERE seat_id IS NOT NULL;
ALTER TABLE members ADD COLUMN claimed_at INTEGER;
