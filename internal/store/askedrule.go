package store

import "strings"

// askedRule is the one rule for who a date asks (G26 Q4, S93; UX §4ad):
// whose answer the band waits for, who is reminded, who sees "Nog jouw
// antwoord" and whose bookings hold them elsewhere. In SQL, for event e
// and member {m}:
//   - a lid, always (a band's only lid is the band: askOpen skips her);
//   - a coach (tier invaller with members.coach), never: nobody asks them
//     and their answer never counts;
//   - an invaller only for a date that asks them: up to their end date
//     (members.invaller_until), in that date's line-up (its own copy, else
//     the standing one), a leerlijst made for that event, an event they
//     planned themselves, or a Bezetting saved for that evening that
//     assigns them a part.
//
// Aanhang and people waiting are never asked. Anyone may still answer for
// themselves on the day sheet; only a coach's answer is left out of the
// planner (Planner).
const askedRule = `({m}.tier = 'lid' OR {m}.tier = 'invaller' AND {m}.coach = 0 AND (
	{m}.invaller_until IS NOT NULL AND e.day <= {m}.invaller_until
	OR e.created_by IS NOT NULL AND e.created_by = {m}.id
	OR EXISTS (SELECT 1 FROM event_lineup el WHERE el.event_id = e.id AND el.member_id = {m}.id)
	OR NOT EXISTS (SELECT 1 FROM event_lineup el WHERE el.event_id = e.id)
		AND EXISTS (SELECT 1 FROM band_lineup bl WHERE bl.workspace_id = e.workspace_id AND bl.member_id = {m}.id)
	OR EXISTS (SELECT 1 FROM learn_lists ll WHERE ll.event_id = e.id AND ll.member_id = {m}.id)
	OR EXISTS (SELECT 1 FROM song_role_revisions r
		JOIN json_each(CASE WHEN json_valid(r.body) THEN r.body ELSE '[]' END) p
		JOIN json_each(CASE WHEN json_type(p.value, '$.players') = 'array' THEN json_extract(p.value, '$.players') ELSE '[]' END) pl
		WHERE r.id IN (SELECT max(id) FROM song_role_revisions WHERE workspace_id = e.workspace_id AND retired = 0 AND event_id = e.id
			GROUP BY song_id, version_id, setlist_id)
		AND p.type = 'object' AND p.value ->> 'state' = 'assigned' AND pl.value ->> 'id' = {m}.id)))`

// askedOf is askedRule for the member row aliased m (event alias e).
func askedOf(m string) string { return strings.ReplaceAll(askedRule, "{m}", m) }
