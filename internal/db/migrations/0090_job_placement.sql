-- Where each derivation kind may run (DESIGN §9, processing worker):
-- 'app' only on this server, 'auto' on the processing worker when it can,
-- else here once the job waited fallback_s seconds, 'worker' only there.
-- Partijen and storage transfers have their own lanes and no row here.
CREATE TABLE job_placement (
 kind TEXT PRIMARY KEY,
 mode TEXT NOT NULL CHECK(mode IN ('app','auto','worker')),
 fallback_s INTEGER NOT NULL DEFAULT 60 CHECK(fallback_s BETWEEN 0 AND 86400),
 rev INTEGER NOT NULL DEFAULT 1
);
INSERT INTO job_placement(kind,mode,fallback_s) VALUES
 ('probe','app',60),('peaks','auto',60),('proxy','auto',60),
 ('short','auto',120),('chapter','auto',120),('publish','auto',120),
 ('align','app',60),('align-vocal','app',60),('mprep','app',60),('mstream','app',600);

-- Run data for estimates: when the current attempt started, how long the
-- last successful one ran, seconds of media it covered, and a fixed reason
-- code for the last failure (never ffmpeg's text).
ALTER TABLE jobs ADD COLUMN started_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN ran_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN units REAL NOT NULL DEFAULT 0;
ALTER TABLE jobs ADD COLUMN reason TEXT NOT NULL DEFAULT '';
