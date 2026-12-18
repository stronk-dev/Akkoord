-- Pausing a linked machine (DESIGN §9, Machines): a paused machine keeps its
-- duties but is given no new work until it resumes. Jobs it would claim wait
-- for this server's fallback delay; recordings it holds stay placed there,
-- new copies wait on this server; catalogue search uses the online lookup.
-- 0 = not paused, else when it was paused (unix seconds).
ALTER TABLE machines ADD COLUMN paused_at INTEGER NOT NULL DEFAULT 0;
