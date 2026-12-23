-- An admin answers a problem report (S86, DESIGN §6.4 *The server calls its
-- admins*): one short line that reaches the reporter's bell. The latest
-- answer is kept with the report so the reporter can read it again in Hulp
-- (Jouw meldingen). scene_notices.kind gains 'problem' (db.go widens the
-- CHECK in place); its detail is the report's id. notices.kind gains 'lid'
-- (Lid aanwijzen tells the member they are lid now, also widened in db.go).
ALTER TABLE problem_reports ADD COLUMN reply    TEXT    NOT NULL DEFAULT '';
ALTER TABLE problem_reports ADD COLUMN reply_by TEXT    NOT NULL DEFAULT '';
ALTER TABLE problem_reports ADD COLUMN reply_at INTEGER;
CREATE INDEX problem_reports_account ON problem_reports(account_id, created_at);
