-- Hoe werkt dit? per place (F17, I20 design §7). help_seen: the places whose
-- explanation already opened by itself for this account (once per person per
-- place, on every device). Only the place key and when: never content.
CREATE TABLE help_seen (
 account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 place TEXT NOT NULL,
 seen_at INTEGER NOT NULL,
 PRIMARY KEY (account_id, place)
) WITHOUT ROWID;

-- The setting "Uitleg bij het eerste bezoek". No row: the default, on. The
-- accounts that exist when this lands get an explicit off (leader, 22 Dec
-- 2026: the explanation opens by itself only for new accounts; existing
-- ones see the Hoe werkt dit? button and may switch it on).
CREATE TABLE help_pref (
 account_id INTEGER PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
 auto INTEGER NOT NULL,
 at INTEGER NOT NULL
);
INSERT INTO help_pref(account_id, auto, at) SELECT id, 0, unixepoch() * 1000 FROM accounts;
