-- PROVISIONAL NUMBER (claude/join2, A2 M39): renumber on landing if taken.
-- A refused seat claim (Toch weigeren on a claimed seat, V12) gives the seat
-- back, so members.account_id is cleared. The account whose claim was
-- refused stays signed in and is told once, as after a personal invite or the
-- founding group link (M20; band leader's decision 25 Dec 2026):
-- refused_account keeps who that was, for RecentRefusal only.
ALTER TABLE members ADD COLUMN refused_account INTEGER;
