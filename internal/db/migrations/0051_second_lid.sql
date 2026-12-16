-- Approval as a band setting (docs/DESIGN.md §10.2 "Who decides").
--
-- workspaces.second_lid  1 = "Een tweede lid keurt goed": inviting or raising
--                        someone to invaller or lid needs a second lid's OK
--                        (tier_requests, wacht). 0 = "Wie uitnodigt, beslist":
--                        one lid is enough. 0 for every band, existing ones too.
-- tier_requests.kind     'tier'    a raise or a join waiting (as before);
--                        'one_lid' a lid asks to switch second_lid off again,
--                                  which needs another lid's OK. member_id is
--                                  the asking lid (a lid never has a raise
--                                  pending, so the UNIQUE holds); tier is 'lid'.
ALTER TABLE workspaces ADD COLUMN second_lid INTEGER NOT NULL DEFAULT 0;
ALTER TABLE tier_requests ADD COLUMN kind TEXT NOT NULL DEFAULT 'tier' CHECK (kind IN ('tier', 'one_lid'));
