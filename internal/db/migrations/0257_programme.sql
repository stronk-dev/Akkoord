-- A committee's programme (J16, S39): one afternoon or evening with several
-- performances, a time schedule and volunteers, run by the committee itself
-- on /avond without a mediator. The programme is an evening request in mode
-- 'programma'; its card (evening_lines) holds a line per band that said yes
-- with an account and the committee's own line. Number provisional: the
-- integrator renumbers it.

ALTER TABLE evening_requests ADD COLUMN mode TEXT NOT NULL DEFAULT '' CHECK(mode IN ('','programma'));
ALTER TABLE evening_requests ADD COLUMN title TEXT NOT NULL DEFAULT '' CHECK(length(title) <= 80);
-- Bands with a Ja and volunteers with a shift see the committee's name and phone.
ALTER TABLE evening_requests ADD COLUMN share_contact INTEGER NOT NULL DEFAULT 0;
-- Shown only to bands with a Ja, volunteers with a shift and the draaiboek link.
ALTER TABLE evening_requests ADD COLUMN venue_address TEXT NOT NULL DEFAULT '' CHECK(length(venue_address) <= 200);
-- The revision of the schedule and the tasks (rule 4: 409 on a stale base).
ALTER TABLE evening_requests ADD COLUMN programme_rev INTEGER NOT NULL DEFAULT 0;
-- Uitloop on the day: minutes, valid only on uitloop_day (it resets itself).
ALTER TABLE evening_requests ADD COLUMN uitloop INTEGER NOT NULL DEFAULT 0 CHECK(uitloop BETWEEN 0 AND 600);
ALTER TABLE evening_requests ADD COLUMN uitloop_day TEXT NOT NULL DEFAULT '';
-- A band's own line on a programme: what it brings (the E80 chips) and
-- whether its stage plot goes on the draaiboek (off by default).
ALTER TABLE evening_lines ADD COLUMN brings TEXT NOT NULL DEFAULT '[]';
ALTER TABLE evening_lines ADD COLUMN plot INTEGER NOT NULL DEFAULT 0;
-- The band's aanspreekpunt for the committee (name; phone only when ticked).
ALTER TABLE evening_lines ADD COLUMN contact TEXT NOT NULL DEFAULT '' CHECK(length(contact) <= 100);

-- The rows of the schedule: a performance slot, the committee's own row or
-- a soundcheck. A slot's band: typed for an invitation or "Alleen een
-- naam", given by the band itself on the slot link, or a band on Akkoord
-- (workspace_id, its card line). sought: the mediated request that looks
-- for a band for this slot (Zoek een band voor ons).
CREATE TABLE evening_slots (
 id INTEGER PRIMARY KEY,
 request_id INTEGER NOT NULL REFERENCES evening_requests(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('optreden','onderdeel','soundcheck')),
 label TEXT NOT NULL DEFAULT '' CHECK(length(label) <= 80),
 start TEXT NOT NULL DEFAULT '',
 end_time TEXT NOT NULL DEFAULT '',
 fee INTEGER NOT NULL DEFAULT 0 CHECK(fee >= 0),
 for_slot INTEGER REFERENCES evening_slots(id) ON DELETE CASCADE,
 band TEXT NOT NULL DEFAULT '' CHECK(length(band) <= 80),
 state TEXT NOT NULL DEFAULT '' CHECK(state IN ('','uitgenodigd','ja','kanniet','naam','gezocht')),
 answered_by TEXT NOT NULL DEFAULT '' CHECK(length(answered_by) <= 60),
 answered_at INTEGER,
 workspace_id INTEGER REFERENCES workspaces(id) ON DELETE SET NULL,
 line_id INTEGER REFERENCES evening_lines(id) ON DELETE SET NULL,
 sought INTEGER REFERENCES evening_requests(id) ON DELETE SET NULL,
 created_at INTEGER NOT NULL,
 removed_at INTEGER -- Verwijderen keeps it for Ongedaan maken
);
CREATE INDEX evening_slots_request ON evening_slots(request_id);

-- Volunteer tasks: a role, a time window and a number of places.
CREATE TABLE evening_tasks (
 id INTEGER PRIMARY KEY,
 request_id INTEGER NOT NULL REFERENCES evening_requests(id) ON DELETE CASCADE,
 label TEXT NOT NULL CHECK(length(label) BETWEEN 1 AND 40),
 start TEXT NOT NULL DEFAULT '',
 end_time TEXT NOT NULL DEFAULT '',
 places INTEGER NOT NULL DEFAULT 1 CHECK(places BETWEEN 1 AND 20),
 info TEXT NOT NULL DEFAULT '' CHECK(length(info) <= 300),
 created_at INTEGER NOT NULL,
 removed_at INTEGER
);
CREATE INDEX evening_tasks_request ON evening_tasks(request_id);

-- A name on a task, typed without an account. via: link (the helpers
-- link) or commissie (the committee typed it). removed_at keeps a removal
-- for Ongedaan maken and the committee's list; browser is the hash of a
-- cookie, so the helpers page shows "Jij" in the browser that typed it.
-- Deleted at noon the day after the programme (CrewExpiry).
CREATE TABLE evening_task_names (
 id INTEGER PRIMARY KEY,
 task_id INTEGER NOT NULL REFERENCES evening_tasks(id) ON DELETE CASCADE,
 name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 60),
 via TEXT NOT NULL CHECK(via IN ('link','commissie')),
 browser BLOB,
 created_at INTEGER NOT NULL,
 removed_at INTEGER,
 removed_via TEXT NOT NULL DEFAULT ''
);
CREATE INDEX evening_task_names_task ON evening_task_names(task_id);

-- The programme's links: one per slot (plek), the helpers link (helpen),
-- the draaiboek link and the commissielink. The token is derived from the
-- server key with the generation (like a date round's group link); only
-- its hash is stored. A new generation replaces the old link.
CREATE TABLE evening_links (
 id INTEGER PRIMARY KEY,
 request_id INTEGER NOT NULL REFERENCES evening_requests(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('plek','helpen','draaiboek','commissie')),
 slot_id INTEGER REFERENCES evening_slots(id) ON DELETE CASCADE,
 gen INTEGER NOT NULL DEFAULT 1,
 token_hash BLOB NOT NULL UNIQUE,
 created_at INTEGER NOT NULL,
 revoked_at INTEGER
);
CREATE INDEX programme_links_request ON evening_links(request_id, kind);
