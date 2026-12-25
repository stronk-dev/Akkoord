-- Which store holds originals away from this server, when the server has
-- both a recordings machine and the S3 backend (M65; band leader's
-- decision, 25 Dec 2026: "per soort of band"). workspace_id 0 is the
-- server's choice for bands without their own. No row: a new original
-- goes to the machine and every copy stays in the store that holds it.
-- With one store the choice does not apply. The mode
-- (local, a copy, or only away) stays in recording_policies, and video
-- keeps naming its store in video_policies ('worker' or 's3').
--   machine     the recordings machine
--   s3          the S3 backend
--   machine>s3  the machine, and S3 for a new original that no longer
--               fits on it (an original already placed stays where it is)
CREATE TABLE storage_choices (
 workspace_id INTEGER PRIMARY KEY,
 store TEXT NOT NULL CHECK (store IN ('machine', 's3', 'machine>s3'))
);
CREATE TRIGGER storage_choices_band_gone AFTER DELETE ON workspaces BEGIN
 DELETE FROM storage_choices WHERE workspace_id = OLD.id;
END;
