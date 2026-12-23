-- Personal material by the owner's consent (V14, DESIGN §9f). Provisional
-- number: allocated at integration (the brief reserves 0253 or higher).
--
-- members.carry_own_at: the member themselves ticked *Mijn eigen opnames,
--   grepen en pen meenemen* (Ik → Instellingen, PUT /api/me/carry), unix s.
--   Only then does export-band take their private recordings, personal grip
--   collecties and private pen of this band. Nobody else can set it.
-- seat_carry: what a bundle brought for one seat of an imported band, held
--   until that seat's claim is settled (an account, not waiting for a second
--   lid, and no lid can still refuse it). A held recording is a private row
--   with no uploader and no owner account (recording_id), so no member's
--   list, search, player or count reaches it; held grips and pen keep their
--   JSON here (body), apart from the band's tables. Settling moves each item
--   to its seat and deletes the row; a seat that is never claimed keeps it
--   hidden until the band is deleted.
ALTER TABLE members ADD COLUMN carry_own_at INTEGER;
CREATE TABLE seat_carry (
  id           INTEGER PRIMARY KEY,
  member_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('recording', 'grips', 'ink')),
  recording_id INTEGER UNIQUE REFERENCES recordings(id) ON DELETE CASCADE,
  song_id      INTEGER REFERENCES songs(id) ON DELETE CASCADE,
  name         TEXT NOT NULL DEFAULT '',
  body         TEXT NOT NULL DEFAULT '' CHECK (body = '' OR json_valid(body)),
  at           INTEGER NOT NULL,
  CHECK ((kind = 'recording') = (recording_id IS NOT NULL)),
  CHECK (kind != 'ink' OR song_id IS NOT NULL)
);
CREATE INDEX seat_carry_member ON seat_carry(member_id);
