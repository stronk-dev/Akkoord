-- The founding group link (M20; band leader's decision 25 Dec 2026, "Eerste
-- week meteen binnen"): in the first week of a band founded in the app
-- (Band aanvragen or Band beginnen: workspaces.created_by_account), a group
-- invite admits at once, without the number comparison. The lids get one
-- notice and may refuse the newcomer for 24 hours, as after a personal
-- invite (0206): refuse_until, refused_by and refused_at serve both.
-- group_join marks a member who came in that way, so the notice and the
-- trail can say "via de groepslink" after the window.
ALTER TABLE members ADD COLUMN group_join INTEGER NOT NULL DEFAULT 0;
