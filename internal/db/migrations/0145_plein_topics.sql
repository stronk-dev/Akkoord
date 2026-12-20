-- Topic conversations use the same musician-only space as their plein.
-- archived_at is the existing write lock. Keep old message IDs and links.
ALTER TABLE conversations ADD COLUMN plein_id INTEGER REFERENCES pleinen(id) ON DELETE CASCADE;
ALTER TABLE conversations ADD COLUMN topic_region TEXT NOT NULL DEFAULT '';
ALTER TABLE conversations ADD COLUMN topic_pin INTEGER NOT NULL DEFAULT 0;
ALTER TABLE conversations ADD COLUMN topic_owner INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
CREATE INDEX plein_topics ON conversations(plein_id,topic_pin,last_at);
CREATE INDEX topics_by_author ON conversations(topic_owner,created_at) WHERE topic_owner IS NOT NULL;

CREATE TABLE topic_follows (
    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    following INTEGER NOT NULL,
    PRIMARY KEY (conversation_id,account_id)
);
-- An explicit opt-out survives replying again.
CREATE TRIGGER follow_own_topic AFTER INSERT ON messages
WHEN NEW.author_account IS NOT NULL AND EXISTS (
  SELECT 1 FROM conversations WHERE id=NEW.conversation_id AND plein_id IS NOT NULL)
BEGIN
  INSERT OR IGNORE INTO topic_follows VALUES (NEW.conversation_id,NEW.author_account,1);
END;

-- Regional chats move with their moderator-led transfer to the Cafe.
UPDATE conversations SET kind='topic', title='Archief', archived_at=unixepoch()*1000,
    plein_id=(SELECT id FROM pleinen WHERE space_id=conversations.space_id)
  WHERE kind='channel' AND space_id IN (SELECT space_id FROM pleinen WHERE kind!='regio')
    AND EXISTS (SELECT 1 FROM messages WHERE conversation_id=conversations.id);
-- Keep the general discussion entry for links and cards without a topic.
INSERT INTO conversations(scope,space_id,kind,title,created_at,last_at)
  SELECT 'space',p.space_id,'channel',p.title,unixepoch()*1000,unixepoch()*1000 FROM pleinen p
  WHERE NOT EXISTS (SELECT 1 FROM conversations WHERE space_id=p.space_id AND kind='channel');
