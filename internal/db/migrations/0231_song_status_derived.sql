-- A song's status works itself out (DESIGN §4e, *Derived status*): Klaar
-- once the band played it at a gig, Instuderen while it is on a set and not
-- yet played, Uitzoeken otherwise; Suggestie and Niet meer stay what the
-- band decided. A member's own choice on the status chip overrides that and
-- shows as manual: status_manual is when (unix ms), status_manual_by who.
-- NULL: derived. A gig played after the choice ends it.
ALTER TABLE songs ADD COLUMN status_manual INTEGER;
ALTER TABLE songs ADD COLUMN status_manual_by INTEGER REFERENCES members(id) ON DELETE SET NULL;
-- What bands set by hand before keeps holding (Oefenen and Klaar were picked
-- on the chip; Uitzoeken is the default), until the facts agree or a gig
-- after today ends it.
UPDATE songs SET status_manual = unixepoch() * 1000
  WHERE status IN ('oefenen', 'klaar') AND version_of IS NULL AND deleted_at IS NULL;
