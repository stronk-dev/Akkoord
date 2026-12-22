-- A personal follow outlives membership. An automatic one lasts only
-- while the same account belongs to the band's audience.
ALTER TABLE band_follows ADD COLUMN via TEXT NOT NULL DEFAULT 'self'
 CHECK (via IN ('self','aanhang'));
CREATE TABLE band_follow_off (
 account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 workspace_id INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 at INTEGER NOT NULL,
 PRIMARY KEY (account_id,workspace_id)
) WITHOUT ROWID;

-- A single bell entry per account and band. It does not notify external
-- services, and returning to the audience does not re-open it.
CREATE UNIQUE INDEX aanhang_bell ON scene_notices(account_id,workspace_id) WHERE kind='aanhang';
CREATE TRIGGER aanhang_follow_notice AFTER INSERT ON band_follows WHEN NEW.via='aanhang' BEGIN
 INSERT INTO scene_notices(account_id,kind,workspace_id,band_name,created_at)
 SELECT NEW.account_id,'aanhang',w.id,w.name,NEW.created_at FROM workspaces w
 WHERE w.id=NEW.workspace_id AND NOT EXISTS (
   SELECT 1 FROM scene_notices n WHERE n.kind='aanhang' AND n.account_id=NEW.account_id AND n.workspace_id=w.id);
END;
CREATE TRIGGER band_follow_end AFTER DELETE ON band_follows BEGIN
 UPDATE scene_notices SET read_at=CAST(unixepoch('subsec')*1000 AS INTEGER)
 WHERE kind='aanhang' AND account_id=OLD.account_id AND workspace_id=OLD.workspace_id AND read_at IS NULL;
 UPDATE scene_notices SET what='revoked',band_name='' WHERE account_id=OLD.account_id
 AND workspace_id=OLD.workspace_id AND stream_id IS NOT NULL;
END;
CREATE VIEW missing_aanhang_follows AS
 SELECT m.account_id,m.workspace_id,CAST(unixepoch('subsec')*1000 AS INTEGER) AS created_at,'aanhang' AS via
 FROM members m WHERE m.tier='aanhang' AND m.removed_at IS NULL AND m.account_id IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM band_follow_off o WHERE o.account_id=m.account_id AND o.workspace_id=m.workspace_id)
 AND NOT EXISTS(SELECT 1 FROM band_follows f WHERE f.account_id=m.account_id AND f.workspace_id=m.workspace_id);

-- The membership can arrive by invitation, a tier change, a restored
-- membership or a reclaim. Keep both sides in the same transaction.
CREATE TRIGGER aanhang_join AFTER INSERT ON members WHEN NEW.tier='aanhang' BEGIN
 INSERT INTO band_follows(account_id,workspace_id,created_at,via)
 SELECT * FROM missing_aanhang_follows WHERE account_id=NEW.account_id AND workspace_id=NEW.workspace_id;
END;
CREATE TRIGGER aanhang_change AFTER UPDATE OF tier,removed_at,account_id,workspace_id ON members
 WHEN NEW.tier='aanhang' OR OLD.tier='aanhang' BEGIN
 DELETE FROM band_follows WHERE via='aanhang' AND account_id=OLD.account_id AND workspace_id=OLD.workspace_id
 AND OLD.removed_at IS NULL AND OLD.tier='aanhang' AND (NEW.tier<>'aanhang' OR NEW.removed_at IS NOT NULL OR NEW.account_id IS NOT OLD.account_id OR NEW.workspace_id<>OLD.workspace_id);
 INSERT INTO band_follows(account_id,workspace_id,created_at,via)
 SELECT * FROM missing_aanhang_follows WHERE account_id=NEW.account_id AND workspace_id=NEW.workspace_id;
END;
CREATE TRIGGER aanhang_leave AFTER DELETE ON members WHEN OLD.tier='aanhang' AND OLD.removed_at IS NULL BEGIN
 DELETE FROM band_follows WHERE via='aanhang' AND account_id=OLD.account_id AND workspace_id=OLD.workspace_id;
END;

-- Existing supporters
INSERT INTO band_follows(account_id,workspace_id,created_at,via)
 SELECT * FROM missing_aanhang_follows;
