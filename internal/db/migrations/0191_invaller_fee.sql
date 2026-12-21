-- The offer is per player, in cents. Zero is no offer, not a zero share.
ALTER TABLE invaller_requests ADD COLUMN fee INTEGER NOT NULL DEFAULT 0 CHECK(fee BETWEEN 0 AND 10000000);

ALTER TABLE invaller_requests ADD COLUMN board_post INTEGER REFERENCES prikbord_posts(id) ON DELETE SET NULL;

-- Keep a proposed fee after questions expire and the guest leaves. No
-- ledger entry exists until a lid explicitly saves the gig's distribution.
CREATE TABLE event_invaller_fees (
    event_id  INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    fee       INTEGER NOT NULL CHECK(fee BETWEEN 1 AND 10000000),
    PRIMARY KEY(event_id, member_id)
);
