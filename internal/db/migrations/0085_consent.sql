-- An internal topic carries a fixed change. No new audience or vote table.
ALTER TABLE conversations ADD COLUMN decision_json TEXT CHECK (decision_json IS NULL OR (json_valid(decision_json) AND scope='internal' AND kind='topic'));
ALTER TABLE conversations ADD COLUMN decision_due INTEGER;
ALTER TABLE conversations ADD COLUMN decision_at INTEGER;
ALTER TABLE conversations ADD COLUMN decision_state TEXT CHECK (decision_state IN ('pending','withdrawn','blocked','stale','applied','undone'));
CREATE INDEX decision_due ON conversations(decision_due) WHERE decision_state='pending';
ALTER TABLE conversation_reads ADD COLUMN muted INTEGER NOT NULL DEFAULT 0 CHECK(muted IN (0,1));
