-- An optional own account number (DESIGN §10.6, Verrekenen): the person
-- types it under Ik → Instellingen → Jij; only whoever owes them sees it,
-- next to that transfer (Band → Pot, Ik → Wie betaalde wat). Never public,
-- never in a band export or another person's export. iban is stored
-- normalised (upper case, no spaces) and mod-97 checked; iban_name is the
-- optional "ten name van". Cleared when the account is deleted.
ALTER TABLE accounts ADD COLUMN iban TEXT;
ALTER TABLE accounts ADD COLUMN iban_name TEXT NOT NULL DEFAULT '';
ALTER TABLE accounts ADD COLUMN iban_at INTEGER;
