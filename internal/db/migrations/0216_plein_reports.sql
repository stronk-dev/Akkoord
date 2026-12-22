-- Moderation a place can delegate (E63): a report about something said in a
-- plein (the Café included) names that plein, so its moderators see and
-- handle it there. Beheer keeps seeing every report. The Café's moderators
-- live in forum_moderators like any plein's; only an admin chooses them.
ALTER TABLE reports ADD COLUMN plein_id INTEGER REFERENCES pleinen(id) ON DELETE SET NULL;
UPDATE reports SET plein_id = (SELECT p.id FROM messages m JOIN conversations c ON c.id = m.conversation_id
  JOIN pleinen p ON p.space_id = c.space_id WHERE m.id = reports.target_id)
  WHERE kind = 'message';
CREATE INDEX reports_plein ON reports(plein_id, state) WHERE plein_id IS NOT NULL;
