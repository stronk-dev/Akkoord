-- A band's channel (DESIGN §7.0.5, docs/SOCIAL.md §6): the band writes short
-- posts that signed-in people answer. A post reuses the conversation model
-- (DESIGN §10): a conversation of kind 'post' with scope 'kanaal', owned by
-- the band (workspace_id). Its first message is the post (by a lid, as the
-- band with as_band, or as "Naam · Band"); replies are messages whose
-- parent is that first message. The audience rule is the release rule
-- (store.ReleaseVisible): a lid's hide uses hidden_at like a plein
-- moderator's. db.go widens the scope and kind CHECKs of conversations
-- before this file runs (no rebuild: messages would cascade away).
--
-- post_audience  aanhang (the band and its aanhang) | scene (everyone
--                signed in); public comes with the public pages
-- replies        on (anyone who sees it) | aanhang (the band and its
--                aanhang) | off (only the band's own players)
-- release_id     the release this post announces: it is shown only while
--                that release is live
ALTER TABLE conversations ADD COLUMN post_audience TEXT CHECK (post_audience IS NULL OR post_audience IN ('aanhang', 'scene', 'public'));
ALTER TABLE conversations ADD COLUMN replies TEXT CHECK (replies IS NULL OR replies IN ('on', 'aanhang', 'off'));
ALTER TABLE conversations ADD COLUMN release_id INTEGER REFERENCES releases(id) ON DELETE SET NULL;
CREATE INDEX conversations_kanaal ON conversations(workspace_id, created_at) WHERE scope = 'kanaal';

-- The channel's log: every hide, undo, replies switch and removed post, with
-- what was hidden, for the band's lids.
CREATE TABLE channel_log (
  id              INTEGER PRIMARY KEY,
  workspace_id    INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  at              INTEGER NOT NULL, -- unix ms
  actor_account   INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  actor_name      TEXT    NOT NULL DEFAULT '',
  action          TEXT    NOT NULL, -- verborgen | teruggezet | reacties-on | reacties-aanhang | reacties-off | verwijderd
  conversation_id INTEGER REFERENCES conversations(id) ON DELETE SET NULL,
  message_id      INTEGER REFERENCES messages(id) ON DELETE SET NULL,
  reason          TEXT    NOT NULL DEFAULT '',
  snapshot        TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX channel_log_ws ON channel_log(workspace_id, id);
