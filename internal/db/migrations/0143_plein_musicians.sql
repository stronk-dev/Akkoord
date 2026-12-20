-- The forum is for musicians only (Scene, Pleinen): no plein is open to
-- aanhang any more. A plein that was for everyone becomes a musicians'
-- plein; the CHECK on pleinen.audience stays as it is (no rebuild), and the
-- server accepts only 'muzikanten' from now on.
UPDATE pleinen SET audience = 'muzikanten' WHERE audience = 'iedereen';
