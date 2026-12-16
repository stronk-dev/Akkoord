-- Gesprekken: a 1-on-1 conversation across bands (DESIGN §10.10). After a
-- mutual match (prikbord, samen spelen) or an accepted contact request, the
-- person who takes the step picks "Alleen wij tweeën" (this) or "Met onze
-- bands" (a space between the two bands, as before).
--
-- Like a plein (0035), the conversation is a scope 'space' conversation in a
-- spaces row of its own that no band is in (so the conversations table and
-- its CHECKs stay as they are); the store reads it as scope "direct" and
-- lets only the two accounts below in. No band member can read it.
--
-- One per pair of accounts (a_account < b_account): a later match reuses it.
-- a_member / b_member: the hat each person speaks as ("Naam · Band", the
-- profile they met with). Authorship, reads and notices hang on that member,
-- so they are the same in every band the person is in. When that member
-- leaves its band, the store moves the person to another of their bands'
-- members (the label stays, so the other never learns that band).
-- a_label / b_label: "Naam · Band" at the start, the header the other sees.
-- band_space: the space opened later with "Met onze bands verder".
CREATE TABLE direct_pairs (
  space_id        INTEGER PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
  conversation_id INTEGER NOT NULL UNIQUE REFERENCES conversations(id) ON DELETE CASCADE,
  a_account       INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  a_member        INTEGER REFERENCES members(id) ON DELETE SET NULL,
  a_label         TEXT    NOT NULL,
  b_account       INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  b_member        INTEGER REFERENCES members(id) ON DELETE SET NULL,
  b_label         TEXT    NOT NULL,
  band_space      INTEGER REFERENCES spaces(id) ON DELETE SET NULL,
  created_at      INTEGER NOT NULL, -- unix ms
  UNIQUE (a_account, b_account),
  CHECK (a_account < b_account)
);
CREATE INDEX direct_pairs_b ON direct_pairs(b_account);

-- Where an accepted first contact went: the 1-on-1 (conv_id) or the space
-- (space_id, as before). The requester and the band see which one.
ALTER TABLE contact_requests ADD COLUMN conv_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL;
ALTER TABLE prikbord_reactions ADD COLUMN conv_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL;
ALTER TABLE prikbord_interest ADD COLUMN conv_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL;
ALTER TABLE samen_matches ADD COLUMN conv_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL;
