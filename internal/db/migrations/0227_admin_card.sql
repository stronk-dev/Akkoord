-- The second admin's card (DESIGN §6.4, "Beheerderskaart"): what lives
-- outside the database, typed by an admin for whoever takes the server
-- over. Each value keeps who wrote it and when; a machine's owner and host
-- access are kept per machine (`machine:<id>:owner`, `machine:<id>:access`).
-- Never a secret: the server refuses values that look like one.
CREATE TABLE admin_card (
 field TEXT PRIMARY KEY,
 value TEXT NOT NULL,
 updated_at INTEGER NOT NULL,
 updated_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
 updated_name TEXT NOT NULL DEFAULT ''
);
-- Each "Klopt, gecontroleerd": who, when, and the admins and active
-- machines at that moment, so a later change makes the card unchecked.
CREATE TABLE admin_card_checks (
 id INTEGER PRIMARY KEY,
 checked_at INTEGER NOT NULL,
 checked_by INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
 checked_name TEXT NOT NULL DEFAULT '',
 admins TEXT NOT NULL DEFAULT '',
 machines TEXT NOT NULL DEFAULT ''
);
