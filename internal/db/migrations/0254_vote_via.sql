-- The same group link for a vote (G22): a vote given for a lid by someone
-- else through the link names who gave it (a lid's member id, or -1 for
-- someone who did not say: "via de groepslink"). NULL is the lid's own vote;
-- their own vote in the app sets it back to NULL. Provisional number: the
-- integrator renumbers it at landing.
ALTER TABLE conversation_votes ADD COLUMN voted_by INTEGER;
