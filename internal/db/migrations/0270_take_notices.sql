-- New takes in the bell (W31, A1 3D; provisional number, after W24's
-- 0269_notice_path). notices.kind gains 'take': one notice per member and
-- night while unread, moved to the night's newest take (store/notices.go,
-- noticeTakes), bell only, never pushed or mailed. db.go widens the CHECK in
-- place; nothing else changes.
SELECT 1;
