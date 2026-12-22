-- One brief link per outsider (DESIGN §13): a personal gig brief for one
-- invaller or quiet member, made from the gig's line-up. A link with a
-- person shows that person's part, the set with keys and tempos as scat
-- charts (never lyrics), the band's reference takes and that person's fee
-- only. member_id: the band member it is for (0/NULL: someone outside the
-- band, named by person); role: the part as tapped in the line-up; fee: the
-- offer typed on the link in cents (an invaller fee of the member for this
-- gig, event_invaller_fees, wins). Gone with the member.
ALTER TABLE event_brief_links ADD COLUMN member_id INTEGER REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE event_brief_links ADD COLUMN person TEXT NOT NULL DEFAULT '';
ALTER TABLE event_brief_links ADD COLUMN role TEXT NOT NULL DEFAULT '';
ALTER TABLE event_brief_links ADD COLUMN fee INTEGER NOT NULL DEFAULT 0 CHECK (fee BETWEEN 0 AND 10000000);
-- answer: the person's own reply on the page ("ja": Ik speel mee, "nee":
-- Toch niet, "": not yet). Someone outside the band who said ja fills the
-- open part the link was made for (store/asked.go), until the link is revoked.
ALTER TABLE event_brief_links ADD COLUMN answer TEXT NOT NULL DEFAULT '' CHECK (answer IN ('', 'ja', 'nee'));
