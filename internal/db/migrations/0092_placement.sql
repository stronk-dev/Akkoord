-- One placement model for data classes and job kinds (DESIGN §9, TOPOLOGY
-- §11). A subject is a data class ('class:recordings', 'class:catalogue') or
-- a job kind ('job:peaks', 'job:parts', …).
--
-- Job kinds: 'app' runs only on this server, 'auto' on a machine that has
-- the duty and offers the kind, else here once the job waited fallback_s
-- seconds, 'worker' only on machines. Data classes: 'app' keeps the class on
-- this server, 'machine' on the one machine in placement_machines.
CREATE TABLE placement (
 subject TEXT PRIMARY KEY CHECK (subject LIKE 'job:%' OR subject LIKE 'class:%'),
 mode TEXT NOT NULL CHECK (mode IN ('app','auto','worker','machine')),
 fallback_s INTEGER NOT NULL DEFAULT 60 CHECK (fallback_s BETWEEN 0 AND 86400),
 rev INTEGER NOT NULL DEFAULT 1
);
INSERT INTO placement(subject, mode, fallback_s, rev)
 SELECT 'job:' || kind, mode, fallback_s, rev FROM job_placement;
-- Partijen run only on machines (there is no local separator).
INSERT INTO placement(subject, mode, fallback_s) VALUES ('job:parts', 'worker', 0);
INSERT INTO placement(subject, mode, fallback_s) VALUES ('class:recordings', 'app', 0), ('class:catalogue', 'app', 0);
DROP TABLE job_placement;

-- Duties: which machines hold a data class (at most one per class) or may
-- claim a job kind. A machine without a row here does nothing.
CREATE TABLE placement_machines (
 subject TEXT NOT NULL REFERENCES placement(subject),
 machine_id TEXT NOT NULL REFERENCES machines(id),
 created_at INTEGER NOT NULL,
 PRIMARY KEY (subject, machine_id)
);
CREATE INDEX placement_machines_machine ON placement_machines(machine_id);
-- One machine per data class.
CREATE UNIQUE INDEX placement_machines_class ON placement_machines(subject) WHERE subject LIKE 'class:%';
