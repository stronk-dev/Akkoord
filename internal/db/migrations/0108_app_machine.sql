-- Deze server is a machine (DESIGN §9, One machines page). A built-in
-- registry row 'app' (transport 'builtin') stands for this server: it is
-- never revoked or paused and its offers are computed by the app. Its job
-- duties are rows in placement_machines like any machine's, and a job
-- kind's mode follows from its holders: this server alone 'app', this
-- server and machines 'auto' (this server as reserve after fallback_s),
-- machines only 'worker'. Partijen have no lane here and stay 'worker'.
UPDATE machines SET name = name || ' (2)' WHERE name = 'Deze server' AND state <> 'revoked';
INSERT INTO machines (id, name, state, transport, created_at) VALUES ('app', 'Deze server', 'active', 'builtin', 0);
INSERT INTO placement_machines (subject, machine_id, created_at)
 SELECT subject, 'app', 0 FROM placement WHERE subject LIKE 'job:%' AND subject <> 'job:parts' AND mode IN ('app', 'auto');
-- A kind left 'auto' without any machine runs here.
UPDATE placement SET mode = 'app' WHERE subject LIKE 'job:%' AND subject <> 'job:parts' AND mode = 'auto'
 AND NOT EXISTS (SELECT 1 FROM placement_machines d JOIN machines m ON m.id = d.machine_id AND m.state = 'active'
  WHERE d.subject = placement.subject AND d.machine_id <> 'app');
