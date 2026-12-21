-- A room belongs to one broadcast or listening party. A viewer who only
-- watches never creates a row. A moderator is named by a chat contribution,
-- not by an account number exposed to another viewer.
CREATE TABLE live_rooms (
 id INTEGER PRIMARY KEY,
 owner_kind TEXT NOT NULL CHECK(owner_kind IN ('stream','release')),
 owner_id INTEGER NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 1,
 slow INTEGER NOT NULL DEFAULT 0,
 expires_at INTEGER NOT NULL DEFAULT 0,
 UNIQUE(owner_kind,owner_id)
);
CREATE TABLE live_chat (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 room INTEGER NOT NULL REFERENCES live_rooms ON DELETE CASCADE,
 account INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
 name TEXT NOT NULL,
 body TEXT NOT NULL,
 at INTEGER NOT NULL
);
CREATE INDEX live_recent ON live_chat(room,id);
CREATE INDEX live_speaker ON live_chat(room,account,id);
CREATE TABLE live_moderators (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 room INTEGER NOT NULL REFERENCES live_rooms ON DELETE CASCADE,
 account INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
 name TEXT NOT NULL,
 UNIQUE(room,account)
);
CREATE TABLE live_mutes (
 room INTEGER NOT NULL REFERENCES live_rooms ON DELETE CASCADE,
 account INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
 until_at INTEGER NOT NULL,
 PRIMARY KEY(room,account)
);
-- A host's block affects only chat at this host's broadcasts.
CREATE TABLE live_chat_blocks (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 host INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
 account INTEGER NOT NULL REFERENCES accounts ON DELETE CASCADE,
 name TEXT NOT NULL,
 UNIQUE(host,account)
);
CREATE TRIGGER stream_chat_delete AFTER DELETE ON live_streams BEGIN
 DELETE FROM live_rooms WHERE owner_kind='stream' AND owner_id=old.id;
END;
CREATE TRIGGER release_chat_delete AFTER DELETE ON releases BEGIN
 DELETE FROM live_rooms WHERE owner_kind='release' AND owner_id=old.id;
END;
