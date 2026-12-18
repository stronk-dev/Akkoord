-- A notice when a lid puts songs on someone's Leerlijst (store/transitions.go,
-- NotifyLearn): notices.kind gains 'leerlijst' (db.go widens the CHECK in
-- place). what = how many songs, event_id/day = the gig the list is for.
-- One unread notice per lid and member: a later assignment by the same lid
-- adds to it instead of ringing again (this index finds it).
CREATE INDEX notices_learn ON notices(member_id, by_member) WHERE kind = 'leerlijst' AND read_at IS NULL;
