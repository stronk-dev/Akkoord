-- The coach label (DESIGN §10.2 "Coach"; band leader's decision C25, 22 Dec
-- 2026): a coach across bands, adults only, is an invaller who reads the
-- band's songs, sets and shared recordings and comments, but never votes,
-- sees no money and changes no line-up. A label on the invaller tier, not a
-- tier of its own: members.coach counts only while members.tier is
-- 'invaller' (or 'wacht', waiting to come in as one), and is cleared for
-- any other tier. invites.coach: an invaller invite "als coach".
-- tier_requests.coach: a request (a join or a raise) to become the tier as
-- a coach; approving it sets both.
ALTER TABLE members ADD COLUMN coach INTEGER NOT NULL DEFAULT 0 CHECK (coach IN (0, 1));
ALTER TABLE invites ADD COLUMN coach INTEGER NOT NULL DEFAULT 0 CHECK (coach IN (0, 1));
ALTER TABLE tier_requests ADD COLUMN coach INTEGER NOT NULL DEFAULT 0 CHECK (coach IN (0, 1));
CREATE TRIGGER coach_clear AFTER UPDATE OF tier ON members
WHEN NEW.coach = 1 AND NEW.tier NOT IN ('invaller', 'wacht')
BEGIN
  UPDATE members SET coach = 0 WHERE id = NEW.id;
END;
