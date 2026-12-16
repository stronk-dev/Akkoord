-- Muzikantkaart: "Foto tonen" (16 Dec 2026, "why are we not showing
-- pictures on the pleinen???"). Off by default: the card was opt-in with
-- initials. On, others see the member picture of the first band shown on the
-- card (never an account-level picture).
ALTER TABLE musician_cards ADD COLUMN show_photo INTEGER NOT NULL DEFAULT 0;
