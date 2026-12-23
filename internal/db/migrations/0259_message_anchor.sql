-- Opmerkingen (G25 B4, DESIGN §4f). A song's remarks are one layer, read as
-- the union of the song's own conversation, its takes' conversations and its
-- section threads; no data moves. Provisional number (integ-84 holds 0259-0261): renumber at landing.
--
-- anchor_json  where a message points (internal/remark.Anchor, web/src/song/
--              remarkanchor.ts): text rows and columns or a point, bars of a
--              tab staff, a reference time, or a section's header row, each
--              with the revision it was made on; '' for none. A take's time
--              stays in at/at_end (seconds). Never line text: a line can hold
--              lyrics. The server moves it to a newer revision lazily when
--              that is certain, else it is shown as Plek kwijt.
-- role         the part it is for (a Bezetting part's label); '' = Hele band.
-- second_json  an optional second anchor of another kind (a take remark also
--              on its lines).
-- done_at/by   Klaar: settled, unix ms and who; NULL while open.
ALTER TABLE messages ADD COLUMN anchor_json TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN role TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN second_json TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN done_at INTEGER;
ALTER TABLE messages ADD COLUMN done_by INTEGER REFERENCES members(id) ON DELETE SET NULL;

-- A section thread's stable reference to its header (sections have no
-- identity of their own and were matched by name): the header row in
-- revision section_rev, set on first read when the name is unique, moved
-- through revisions like an anchor. A rename in place keeps it, and section
-- then takes the new name. Derived; the song text is never edited for it.
ALTER TABLE conversations ADD COLUMN section_rev INTEGER;
ALTER TABLE conversations ADD COLUMN section_row INTEGER;

-- A save that replaces the head revision moves the anchors that name it.
CREATE INDEX messages_anchor_rev ON messages(json_extract(anchor_json, '$.rev')) WHERE anchor_json != '';
CREATE INDEX messages_second_rev ON messages(json_extract(second_json, '$.rev')) WHERE second_json != '';
CREATE INDEX conversations_section_rev ON conversations(section_rev) WHERE section_rev IS NOT NULL;
