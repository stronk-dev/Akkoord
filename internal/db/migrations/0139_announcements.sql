-- A Mededeling for the band (DESIGN §10.8; band leader's decision, 20 Dec
-- 2026): a member marks a channel message as an announcement; it reaches
-- everyone who reads the channel as a notice, also those who muted the
-- channel or the band's talk. At most one per member per 24 hours: the
-- brake counts these rows, a deleted announcement included.
--
-- Before this file runs, db.go widens notices.kind with 'mededeling'.
ALTER TABLE messages ADD COLUMN announce INTEGER NOT NULL DEFAULT 0 CHECK (announce IN (0, 1));
CREATE INDEX messages_announce ON messages(author_id, created_at) WHERE announce = 1;

-- Muting a band's talk (Bandgesprekken stil, per membership): no notices
-- from the band's conversations and no chat rows on Vandaag; announcements
-- and one-on-ones still come through. Stil lets an @mention or a reply to
-- you through (like a chat app); quiet ("Ook vermeldingen stil") stops
-- those too, per channel (conversation_reads.quiet) and per band
-- (members.talk_quiet). A mute set before (a decision thread's) was total.
ALTER TABLE members ADD COLUMN talk_muted INTEGER NOT NULL DEFAULT 0 CHECK (talk_muted IN (0, 1));
ALTER TABLE members ADD COLUMN talk_quiet INTEGER NOT NULL DEFAULT 0 CHECK (talk_quiet IN (0, 1));
ALTER TABLE conversation_reads ADD COLUMN quiet INTEGER NOT NULL DEFAULT 0 CHECK (quiet IN (0, 1));
UPDATE conversation_reads SET quiet = 1 WHERE muted = 1;
