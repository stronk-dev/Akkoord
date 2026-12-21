-- One conversation per release, separate from the announcement and
-- the original take. The release scope uses milliseconds in messages.at.
CREATE UNIQUE INDEX release_discussion ON conversations(release_id) WHERE scope='release';
CREATE INDEX release_comment_bell ON scene_notices(release_id,account_id,created_at) WHERE kind='release_comment';
CREATE TRIGGER release_remove_discussion BEFORE DELETE ON releases BEGIN
  DELETE FROM conversations WHERE scope='release' AND release_id=OLD.id;
  DELETE FROM scene_notices WHERE kind='release_comment' AND release_id=OLD.id;
END;
