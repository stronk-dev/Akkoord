-- Existing guide text and booking regions keep their original audience.
-- A band adopts the page fields separately for each destination.
ALTER TABLE band_profiles ADD COLUMN use_profile INTEGER NOT NULL DEFAULT 0;
ALTER TABLE boekbaar ADD COLUMN use_profile INTEGER NOT NULL DEFAULT 0;
ALTER TABLE workspaces ADD COLUMN profile_rev INTEGER NOT NULL DEFAULT 0;

CREATE VIEW band_guide AS
SELECT p.workspace_id, p.listed, p.city, p.use_profile,
  CASE WHEN p.use_profile THEN coalesce((SELECT group_concat(value, ', ') FROM json_each(bp.genres_json)), '') ELSE p.style END AS style,
  CASE WHEN p.use_profile THEN w.bio ELSE p.about END AS about
FROM band_profiles p JOIN workspaces w ON w.id=p.workspace_id
LEFT JOIN band_pages bp ON bp.workspace_id=p.workspace_id;

-- Page, bio and guide-only town can still be changed by earlier clients.
CREATE TRIGGER profile_page_new AFTER INSERT ON band_pages BEGIN
  UPDATE workspaces SET profile_rev=profile_rev+1 WHERE id=new.workspace_id;
END;
CREATE TRIGGER profile_page_changed AFTER UPDATE ON band_pages BEGIN
  UPDATE workspaces SET profile_rev=profile_rev+1 WHERE id=new.workspace_id;
END;
CREATE TRIGGER profile_bio_changed AFTER UPDATE OF bio ON workspaces WHEN new.bio!=old.bio BEGIN
  UPDATE workspaces SET profile_rev=profile_rev+1 WHERE id=new.id;
END;
CREATE TRIGGER profile_town_new AFTER INSERT ON band_profiles WHEN new.city!='' BEGIN
  UPDATE workspaces SET profile_rev=profile_rev+1 WHERE id=new.workspace_id;
END;
CREATE TRIGGER profile_town_changed AFTER UPDATE OF city ON band_profiles WHEN new.city!=old.city BEGIN
  UPDATE workspaces SET profile_rev=profile_rev+1 WHERE id=new.workspace_id;
END;
