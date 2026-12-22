-- One evening, two bands (E80, DESIGN §10.14b). After "Wij willen wel" the
-- host band makes one shared evening of a double bill: an agreement card
-- without a mediator that links the host's gig to the guest band's own
-- gig. Each band confirms only its own line; a change to the shared times
-- or costs clears both confirmations. Each band keeps its own event (set,
-- line-up, draaiboek); the card holds the running order, the per-band
-- lines (set length, what it brings, contact, streaming consent), the
-- shared costs and the venue's one link.
--
-- times: {"load_in","soundcheck","doors","start","end","changeover","first"}
-- (HH:MM, minutes, "host"|"guest"); host_line / guest_line:
-- {"set_min","brings","contact","live","replay"}.
CREATE TABLE double_bills (
 id INTEGER PRIMARY KEY,
 host_ws INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 host_event INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
 guest_ws INTEGER NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
 guest_event INTEGER REFERENCES events(id) ON DELETE SET NULL,
 post_id INTEGER REFERENCES prikbord_posts(id) ON DELETE SET NULL,
 day TEXT NOT NULL,                       -- the date the guest last saw (a host move clears both lines)
 rev INTEGER NOT NULL DEFAULT 1,
 times TEXT NOT NULL DEFAULT '{}',
 host_line TEXT NOT NULL DEFAULT '{}',
 guest_line TEXT NOT NULL DEFAULT '{}',
 host_ok INTEGER,
 host_ok_by TEXT NOT NULL DEFAULT '',
 guest_ok INTEGER,
 guest_ok_by TEXT NOT NULL DEFAULT '',
 host_changed TEXT NOT NULL DEFAULT '',   -- what changed (old → new) since the band last confirmed
 guest_changed TEXT NOT NULL DEFAULT '',
 rond_at INTEGER,
 guest_cancelled_at INTEGER,
 cancel_reason TEXT NOT NULL DEFAULT '' CHECK (length(cancel_reason) <= 200),
 host_choice TEXT NOT NULL DEFAULT '' CHECK (host_choice IN ('', 'oproep', 'alleen', 'afzeggen')),
 cancelled_at INTEGER,                    -- the host called the whole night off: it lapses for both
 now_playing TEXT NOT NULL DEFAULT '' CHECK (now_playing IN ('', 'host', 'guest', 'none')),
 venue_hash BLOB UNIQUE,
 reminded_at INTEGER,
 created_by INTEGER REFERENCES members(id) ON DELETE SET NULL,
 created_at INTEGER NOT NULL,
 changed_at INTEGER NOT NULL,
 CHECK (host_ws <> guest_ws)
);
CREATE UNIQUE INDEX double_bills_host_open ON double_bills(host_event) WHERE cancelled_at IS NULL AND guest_cancelled_at IS NULL;
CREATE INDEX double_bills_guest_event ON double_bills(guest_event) WHERE guest_event IS NOT NULL;
CREATE INDEX double_bills_guest_ws ON double_bills(guest_ws);

-- A host gig deleted outright: the night lapses for both, so the guest's
-- own gig is struck (never left behind as a gig without an evening).
CREATE TRIGGER double_bills_host_gone BEFORE DELETE ON events
WHEN EXISTS (SELECT 1 FROM double_bills WHERE host_event = OLD.id AND cancelled_at IS NULL AND guest_cancelled_at IS NULL)
BEGIN
 UPDATE events SET state = 'geschrapt', state_at = CAST(unixepoch('subsec') * 1000 AS INTEGER), rev = rev + 1, updated_at = unixepoch()
  WHERE id IN (SELECT guest_event FROM double_bills WHERE host_event = OLD.id AND cancelled_at IS NULL AND guest_cancelled_at IS NULL)
    AND state <> 'geschrapt';
END;

-- A guest gig deleted outright counts as the guest calling off its line.
CREATE TRIGGER double_bills_guest_gone BEFORE DELETE ON events
WHEN EXISTS (SELECT 1 FROM double_bills WHERE guest_event = OLD.id AND guest_cancelled_at IS NULL AND cancelled_at IS NULL)
BEGIN
 UPDATE double_bills SET guest_cancelled_at = unixepoch(), guest_ok = NULL, rev = rev + 1, changed_at = unixepoch()
  WHERE guest_event = OLD.id AND guest_cancelled_at IS NULL AND cancelled_at IS NULL;
END;

-- Costs and revenue of the evening: entered once on the card, one proposal
-- per band in its own Geld. revenue: a share is an income (gage) proposal;
-- advanced_ws: the band that paid the cost (or received the revenue) for
-- both, so the card can show who settles with whom; paid_at: a band marked
-- its transfer as paid (Akkoord moves no money).
ALTER TABLE shared_costs ADD COLUMN bill_id INTEGER REFERENCES double_bills(id) ON DELETE SET NULL;
ALTER TABLE shared_costs ADD COLUMN revenue INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shared_costs ADD COLUMN advanced_ws INTEGER REFERENCES workspaces(id) ON DELETE SET NULL;
ALTER TABLE shared_cost_bands ADD COLUMN paid_at INTEGER;
CREATE INDEX shared_costs_bill ON shared_costs(bill_id) WHERE bill_id IS NOT NULL;
