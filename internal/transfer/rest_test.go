package transfer

import (
	"database/sql"
	"fmt"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The rest of the band (V13) in the round-trip source: the agenda with a
// series and a line-up, availability, agreements with votes, tags, a song
// reference, Bezetting, the played log, gear and loans, recording history,
// comments and ratings, night settings, everything shared, and the band page.
// Beside each, what must stay behind.

type restIDs struct {
	ws, a, b, gone, account          int64
	head, fork, second, trashed, set int64
}

// Markers of what must never travel.
const (
	personalNight  = "personal-night-place"
	privateDraft   = "private-draft-edit"
	privateComment = "comment-on-private"
	groupComment   = "private-group-comment"
	hiddenComment  = "hidden-by-moderator"
	sceneComment   = "written-by-a-scene-account"
	privateRating  = "rating-of-private"
	outsiderName   = "Buitenstaander Bea"
	formerName     = "Vroeger Vera"
	ownGearOfGone  = "Sams eigen versterker"
	publicSlug     = "river-public-slug"
	publicNight    = "public-night-secret-key"
)

// The secrets of links planted in the source (raw strings that must not
// appear anywhere in the bundle).
var linkSecrets = []string{"lesbrief-secret-hash", "lesbrief-ref-1", "report-id-1", "brief-secret-1", "brief-ref-1", "brief-secret-2", "brief-ref-2",
	"plot-secret", "plot-ref", "kijk-secret-hash"}

func addRest(t *testing.T, st *store.Store, x restIDs) []string {
	t.Helper()
	exec := func(q string, args ...any) int64 {
		t.Helper()
		res, err := st.DB.Exec(q, args...)
		check(t, err)
		id, _ := res.LastInsertId()
		return id
	}
	ws := x.ws
	// Agenda: a weekly rehearsal series, the gig of the recorded night with
	// its draaiboek, a proposed studio day, and someone's personal night.
	series := exec(`INSERT INTO event_series(workspace_id, anchor_day, cadence, occurrences) VALUES (?, '2027-01-05', 'weekly', 4)`, ws)
	rehearsal := exec(`INSERT INTO events(workspace_id, day, part, kind, start, place, created_by, created_at, series_id, state) VALUES (?, '2027-01-05', 'avond', 'repetitie', '19:30', 'Oefenruimte', ?, 1767300000, ?, 'bevestigd')`, ws, x.a, series)
	gig := exec(`INSERT INTO events(workspace_id, day, part, kind, start, place, venue, city, host_name, note, setlist_id, created_by, created_at, details, state)
		VALUES (?, '2026-01-03', 'avond', 'optreden', '21:00', 'De Kelder', 'De Kelder', 'Utrecht', 'Vic', 'Zaal open om acht', ?, ?, 1767000000,
		'{"load_in":"18:00","contact":"Vic","phone":"0612345678","set_end":"23:00","announcement":{"text":"x"}}', 'bevestigd')`, ws, x.set, x.b)
	exec(`INSERT INTO events(workspace_id, day, part, kind, created_by, created_at, state) VALUES (?, '2027-03-01', 'middag', 'studio', ?, 1767400000, 'voorstel')`, ws, x.gone)
	exec(`INSERT INTO events(workspace_id, owner_account, day, part, kind, place, created_at) VALUES (NULL, ?, '2027-02-02', 'avond', 'repetitie', ?, 1767500000)`, x.account, personalNight)
	exec(`INSERT INTO event_lineup(workspace_id, event_id, pos, role, member_id, lead, own_part) VALUES (?, ?, 0, 'zang', ?, 1, 1), (?, ?, 1, 'drums', ?, 0, 1)`, ws, gig, x.a, ws, gig, x.gone)
	exec(`UPDATE recordings SET event_id = ? WHERE id IN (1, 3)`, gig)
	exec(`UPDATE media SET event_id = ? WHERE id = 1`, gig)

	// Availability: two seats answer, one for the other; someone who left.
	exec(`INSERT INTO availability(workspace_id, member_id, day, part, answer, updated_at, confirmed_at, weekly, answered_by) VALUES
		(?, ?, '2027-01-05', 'avond', 'kan', 1767300100, 1767300200, 1, NULL),
		(?, ?, '2027-01-05', 'avond', 'misschien', 1767300300, 1767300300, 0, ?),
		(?, ?, '2027-01-05', 'avond', 'niet', 1767300400, 1767300400, 0, NULL)
		ON CONFLICT DO NOTHING`, ws, x.a, ws, x.b, x.a, ws, x.gone)

	// Agreements: an accepted version with votes (one of someone who left) and an open one.
	ag := exec(`INSERT INTO band_agreements(workspace_id, version, body, created_by, created_at, accepted_at) VALUES (?, 1, 'We beginnen op tijd.', ?, 1767000000000, 1767000500000)`, ws, x.a)
	exec(`INSERT INTO band_agreements(workspace_id, version, body, created_by, created_at) VALUES (?, 2, 'We beginnen op tijd. Koffie om negen.', ?, 1767100000000)`, ws, x.b)
	exec(`INSERT INTO agreement_votes(agreement_id, member_id, choice, at) VALUES (?, ?, 'ja', 1767000100000), (?, ?, 'ja', 1767000200000), (?, ?, 'nee', 1767000300000)`, ag, x.a, ag, x.b, ag, x.gone)

	// Tags, and the reference recording of each song (one is private).
	exec(`INSERT INTO song_tags(song_id, fold, tag, created_at) VALUES (?, 'rustig', 'Rustig', 1767000000), (?, 'feest', 'feest', 1767000001), (?, 'weg', 'weg', 1767000002)`, x.head, x.second, x.trashed)
	// Achter de hand (W74): one mark by a member, one by someone who left, one on a song in the trash.
	exec(`INSERT INTO band_reserve(song_id, member_id, created_at) VALUES (?, ?, 1767000000000), (?, ?, 1767000001000), (?, ?, 1767000002000)`, x.head, x.a, x.second, x.gone, x.trashed, x.a)
	exec(`INSERT INTO song_refs(workspace_id, song_id, recording_id, version_id, chapter, set_by, set_at) VALUES (?, ?, 1, ?, 'aaaa1111', ?, 1767200500000)`, ws, x.head, x.fork, x.a)
	exec(`INSERT INTO song_refs(workspace_id, song_id, recording_id, chapter, set_by, set_at) VALUES (?, ?, 2, '', ?, 1767200600000)`, ws, x.second, x.a)

	// Bezetting: the song's parts (one player left), then for the gig.
	parts := fmt.Sprintf(`[{"key":"role:zang","label":"Zang","instrument":"zang","state":"assigned","players":[{"id":%d},{"id":%d,"former_name":%q}]},{"key":"role:bas","label":"Bas","instrument":"bas","state":"open","players":[]}]`, x.a, x.gone, formerName)
	exec(`INSERT INTO song_role_revisions(workspace_id, song_id, author_id, base, part_key, body, created_at) VALUES (?, ?, ?, 'hash-of-rows', 'role:zang', ?, 1767000000)`, ws, x.head, x.a, parts)
	exec(`INSERT INTO song_role_revisions(workspace_id, song_id, event_id, author_id, base, part_key, body, retired, created_at) VALUES (?, ?, ?, ?, 'x', 'role:zang', ?, 1, 1767000100)`,
		ws, x.head, gig, x.b, fmt.Sprintf(`[{"key":"role:zang","label":"Zang","instrument":"zang","state":"assigned","players":[{"id":%d,"offer":true}]}]`, x.b))
	exec(`INSERT INTO required_roles(workspace_id, role) VALUES (?, 'zang'), (?, 'drums')`, ws, ws)

	// Played: the gig's set, with a song now in the trash (its frozen line stays).
	var head int64
	check(t, st.DB.QueryRow(`SELECT head_revision_id FROM songs WHERE id = (SELECT band_row FROM songs WHERE id = ?)`, x.head).Scan(&head))
	played := exec(`INSERT INTO played(workspace_id, day, kind, place, note, setlist_id, setlist_name, event_id, created_by, created_at, auto) VALUES (?, '2026-01-03', 'optreden', 'De Kelder', 'Goed', ?, 'Winter', ?, ?, 1767000900, 1)`, ws, x.set, gig, x.a)
	exec(`INSERT INTO played_songs(played_id, pos, song_id, revision_id, title, artist, key, transpose, capo, version_id, play_note, energy, segue) VALUES
		(?, 0, ?, ?, 'Light', 'The River', 'G', 0, NULL, ?, 'langzaam', 'rustig', 'door'),
		(?, 1, ?, NULL, 'Weggegooid', '', 'A', 0, NULL, NULL, '', '', ''),
		(?, 2, ?, NULL, 'Warm', '', 'C', 2, 0, NULL, '', 'voluit', 'stop')`, played, x.head, head, x.fork, played, x.trashed, played, x.second)

	// Gear: the band's PA out with Robin, Robin's own guitar, and the own amp of someone who left.
	pa := exec(`INSERT INTO gear_items(workspace_id, name, band_owned, keeper, archived) VALUES (?, 'PA', 1, ?, 0)`, ws, x.a)
	exec(`INSERT INTO gear_loans(item_id, borrower, first_day, last_day, state, changed_at) VALUES (?, ?, '2027-01-01', '2027-01-09', 'out', 1767300000), (?, ?, '2026-12-01', '2026-12-02', 'returned', 1767200000)`, pa, x.b, pa, x.gone)
	exec(`INSERT INTO gear_items(workspace_id, name, band_owned, keeper, archived) VALUES (?, 'Gitaar', 0, ?, 1)`, ws, x.b)
	exec(`INSERT INTO gear_items(workspace_id, name, band_owned, keeper, archived) VALUES (?, ?, 0, ?, 0)`, ws, ownGearOfGone, x.gone)

	// Recording history: two edits the band saw, then a private draft; and
	// a private round's own draft.
	edit := func(title string, song int64) string {
		return fmt.Sprintf(`{"chapters":[{"id":"aaaa1111","start":0,"end":4,"title":%q,"song":%d}],"skips":[],"cuts":[],"gain":-1.5,"norm":true,"duration":10}`, title, song)
	}
	exec(`INSERT INTO recording_revisions(recording_id, rev, author_id, created_at, band, edit_json) VALUES (1, 1, ?, 1767200010, 1, ?), (1, 2, ?, 1767200020, 1, ?), (1, 3, ?, 1767200030, 0, ?), (2, 1, ?, 1767200040, 0, ?)`,
		x.a, edit("Begin", x.head), x.b, edit("Light", x.trashed), x.a, edit(privateDraft, x.head), x.a, edit(privateDraft, 0))
	exec(`UPDATE recordings SET rev = 3 WHERE id = 1`)

	// Comments under the night's recording; what stays behind: a deleted,
	// a hidden and a scene account's message, the thread under a private
	// round, a private group's thread.
	conv := exec(`INSERT INTO conversations(scope, workspace_id, kind, title, recording_id, song_id, section, created_by, created_at, last_at) VALUES ('band', ?, 'topic', 'Opname 1', 1, ?, 'Intro', ?, 1767200700000, 1767200900000)`, ws, x.head, x.a)
	m1 := exec(`INSERT INTO messages(conversation_id, workspace_id, author_id, body, at, created_at, updated_at) VALUES (?, ?, ?, 'mooi stuk', 1500, 1767200700000, 1767200700000)`, conv, ws, x.a)
	exec(`INSERT INTO messages(conversation_id, workspace_id, author_id, parent_id, body, created_at, edited_at, updated_at, as_band) VALUES (?, ?, ?, ?, 'vind ik ook', 1767200710000, 1767200720000, 1767200720000, 1)`, conv, ws, x.b, m1)
	gone := exec(`INSERT INTO messages(conversation_id, workspace_id, author_id, body, deleted, created_at, updated_at) VALUES (?, ?, ?, '', 1, 1767200730000, 1767200730000)`, conv, ws, x.b)
	exec(`INSERT INTO messages(conversation_id, workspace_id, author_id, parent_id, body, at, at_end, created_at, updated_at) VALUES (?, ?, ?, ?, 'te snel hier', 2000, 3000, 1767200740000, 1767200740000)`, conv, ws, x.gone, gone)
	exec(`INSERT INTO messages(conversation_id, workspace_id, author_id, body, mod_hidden, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1767200750000, 1767200750000)`, conv, ws, x.b, hiddenComment)
	exec(`INSERT INTO messages(conversation_id, workspace_id, author_account, body, created_at, updated_at) VALUES (?, ?, ?, ?, 1767200760000, 1767200760000)`, conv, ws, x.account, sceneComment)
	priv := exec(`INSERT INTO conversations(scope, workspace_id, kind, title, recording_id, created_by, created_at, last_at) VALUES ('band', ?, 'topic', 'Mix', 2, ?, 1767200800000, 1767200800000)`, ws, x.a)
	exec(`INSERT INTO messages(conversation_id, workspace_id, author_id, body, created_at, updated_at) VALUES (?, ?, ?, ?, 1767200800000, 1767200800000)`, priv, ws, x.a, privateComment)
	group := exec(`INSERT INTO conversations(scope, workspace_id, kind, title, recording_id, created_by, created_at, last_at) VALUES ('private', ?, 'topic', 'Wij', 5, ?, 1767200850000, 1767200850000)`, ws, x.a)
	exec(`INSERT INTO messages(conversation_id, workspace_id, author_id, body, created_at, updated_at) VALUES (?, ?, ?, ?, 1767200850000, 1767200850000)`, group, ws, x.a, groupComment)

	// Ratings of the night's first chapter (two revisions of one), of
	// someone who left, and of a private round.
	var origin, privOrigin string
	check(t, st.DB.QueryRow(`SELECT judge_origin FROM recordings WHERE id = 1`).Scan(&origin))
	check(t, st.DB.QueryRow(`SELECT judge_origin FROM recordings WHERE id = 2`).Scan(&privOrigin))
	take, privTake := store.JudgeKey(origin, "aaaa1111"), store.JudgeKey(privOrigin, "eeee5555")
	exec(`INSERT INTO take_ratings(workspace_id, origin, take_key, member_id, rev, rating, note, propose, created_at) VALUES
		(?, ?, ?, ?, 1, 3, 'top', 1, 1767201000000), (?, ?, ?, ?, 1, 2, '', 0, 1767201100000), (?, ?, ?, ?, 2, 1, 'toch niet', 0, 1767201200000),
		(?, ?, ?, ?, 1, 0, '', 0, 1767201300000), (?, ?, ?, ?, 1, 3, ?, 0, 1767201400000)`,
		ws, origin, take, x.a, ws, origin, take, x.b, ws, origin, take, x.b, ws, origin, take, x.gone, ws, privOrigin, privTake, x.a, privateRating)

	// Night settings: the gig's night for aanhang with a cover and archived;
	// another night whose cover is an unshared photo; a public night.
	exec(`INSERT INTO media_nights(workspace_id, day, part, event_id, aanhang, aanhang_by, aanhang_at, cover_id, cover_by, cover_at) VALUES (?, '2026-01-03', 'avond', ?, 1, ?, 1767201500000, 1, ?, 1767201600000)`, ws, gig, x.a, x.b)
	exec(`INSERT INTO media_nights(workspace_id, day, part, event_id, cover_id, cover_by, cover_at) VALUES (?, '2026-01-04', 'avond', 0, 3, ?, 1767201700000)`, ws, x.b)
	exec(`INSERT INTO archived_nights(workspace_id, night, archived_by, archived_at) VALUES (?, ?, ?, 1767201800000)`, ws, store.NightKey("2026-01-03", "avond", gig), x.a)
	exec(`INSERT INTO public_nights(workspace_id, night, key, caption, since) VALUES (?, ?, ?, 'Feest', 1767201900000)`, ws, store.NightKey("2026-01-03", "avond", gig), publicNight)

	// Shares: a lesbrief, a gig brief for an outsider and one for a member,
	// the stage plan, a kijklink for the gig, and an expired song link.
	exec(`INSERT INTO lesson_brief_links(token_hash, ref, workspace_id, setlist_id, times, place, scat, report_id, expires_at, created_by, created_at) VALUES (?, 'lesbrief-ref-1', ?, ?, '19:00-21:00', 'Studio', 1, 'report-id-1', unixepoch() + 86400, ?, 1767202000)`,
		[]byte("lesbrief-secret-hash"), ws, x.set, x.a)
	exec(`INSERT INTO event_brief_links(token_hash, ref, workspace_id, event_id, show_contact, show_plot, created_by, created_at, person, role, fee) VALUES (?, 'brief-ref-1', ?, ?, 1, 1, ?, 1767202100, ?, 'geluid', 15000)`,
		[]byte("brief-secret-1"), ws, gig, x.a, outsiderName)
	exec(`INSERT INTO event_brief_links(token_hash, ref, workspace_id, event_id, show_setlist, created_by, created_at, member_id, role) VALUES (?, 'brief-ref-2', ?, ?, 1, ?, 1767202200, ?, 'invaller')`,
		[]byte("brief-secret-2"), ws, gig, x.a, x.b)
	exec(`INSERT INTO stage_plot_links(token_hash, ref, workspace_id, created_by, created_at) VALUES (?, 'plot-ref', ?, ?, 1767202300)`, []byte("plot-secret"), ws, x.b)
	exec(`INSERT INTO kijklinks(event_id, made_by, label, term, token_hash, day, until_at, created_at) VALUES (?, ?, 'Oma', '30d', 'kijk-secret-hash', '2026-01-03', unixepoch() + 86400, 1767202400)`, gig, x.account)
	_, err := st.CreateShareLink(t.Context(), store.ShareLink{WorkspaceID: ws, Kind: "song", TargetID: x.second, Rights: "view"}, x.a)
	check(t, err)
	exec(`UPDATE share_links SET expires_at = 1 WHERE target_id = ? AND kind = 'song'`, x.second)

	// Band settings and a public band page.
	exec(`UPDATE workspaces SET bio = 'Wij zijn River.' WHERE id = ?`, ws)
	exec(`INSERT INTO band_pages(workspace_id, region, genres_json, links_json, public_on, public_slug, show_takes, public_by, public_at, updated_at) VALUES (?, 'Utrecht', '["folk"]', '{"website":"https://river.example"}', 1, ?, 0, ?, 1767203000000, 1767203000000)`, ws, publicSlug, x.a)
	_ = rehearsal
	return append([]string{personalNight, privateDraft, privateComment, groupComment, hiddenComment, sceneComment, privateRating, outsiderName, formerName,
		ownGearOfGone, publicSlug, publicNight, "hash-of-rows", "set_end", "announcement"}, linkSecrets...)
}

// carried counts the V13 rows of one band, to compare what arrived with what
// the source has that may travel.
func carried(t *testing.T, conn *sql.DB, ws int64) map[string]int {
	t.Helper()
	out := map[string]int{}
	for name, q := range map[string]string{
		"series":             `SELECT count(*) FROM event_series WHERE workspace_id = ?1`,
		"events":             `SELECT count(*) FROM events WHERE workspace_id = ?1`,
		"lineup":             `SELECT count(*) FROM event_lineup WHERE workspace_id = ?1`,
		"lineup with person": `SELECT count(*) FROM event_lineup l JOIN members m ON m.id = l.member_id AND m.removed_at IS NULL WHERE l.workspace_id = ?1`,
		"event recordings":   `SELECT count(*) FROM recordings WHERE workspace_id = ?1 AND event_id IS NOT NULL AND visibility = 'band'`,
		"event media":        `SELECT count(*) FROM media WHERE workspace_id = ?1 AND event_id != 0`,
		"availability":       `SELECT count(*) FROM availability a JOIN members m ON m.id = a.member_id AND m.removed_at IS NULL WHERE a.workspace_id = ?1`,
		"agreements":         `SELECT count(*) FROM band_agreements WHERE workspace_id = ?1`,
		"votes":              `SELECT count(*) FROM agreement_votes v JOIN band_agreements a ON a.id = v.agreement_id JOIN members m ON m.id = v.member_id AND m.removed_at IS NULL WHERE a.workspace_id = ?1`,
		"tags":               `SELECT count(*) FROM song_tags t JOIN songs s ON s.id = t.song_id WHERE s.workspace_id = ?1 AND s.deleted_at IS NULL`,
		"reserve":            `SELECT count(*) FROM band_reserve r JOIN songs s ON s.id = r.song_id WHERE s.workspace_id = ?1 AND s.deleted_at IS NULL`,
		"reserve by member":  `SELECT count(*) FROM band_reserve r JOIN songs s ON s.id = r.song_id JOIN members m ON m.id = r.member_id AND m.removed_at IS NULL WHERE s.workspace_id = ?1 AND s.deleted_at IS NULL`,
		"refs":               `SELECT count(*) FROM song_refs f JOIN recordings r ON r.id = f.recording_id AND r.visibility = 'band' WHERE f.workspace_id = ?1`,
		"roles":              `SELECT count(*) FROM song_role_revisions WHERE workspace_id = ?1`,
		"required":           `SELECT count(*) FROM required_roles WHERE workspace_id = ?1`,
		"played":             `SELECT count(*) FROM played WHERE workspace_id = ?1`,
		"played songs":       `SELECT count(*) FROM played_songs p JOIN played d ON d.id = p.played_id WHERE d.workspace_id = ?1`,
		"gear":               `SELECT count(*) FROM gear_items g LEFT JOIN members m ON m.id = g.keeper WHERE g.workspace_id = ?1 AND (g.band_owned OR m.removed_at IS NULL)`,
		"loans":              `SELECT count(*) FROM gear_loans l JOIN gear_items g ON g.id = l.item_id WHERE g.workspace_id = ?1`,
		"band history":       `SELECT count(*) FROM recording_revisions h JOIN recordings r ON r.id = h.recording_id WHERE r.workspace_id = ?1 AND h.band = 1 AND r.visibility = 'band'`,
		"threads":            `SELECT count(*) FROM conversations c JOIN recordings r ON r.id = c.recording_id AND r.visibility = 'band' WHERE c.workspace_id = ?1 AND c.scope = 'band'`,
		"messages":           `SELECT count(*) FROM messages x JOIN conversations c ON c.id = x.conversation_id JOIN recordings r ON r.id = c.recording_id AND r.visibility = 'band' WHERE c.workspace_id = ?1 AND c.scope = 'band' AND x.deleted = 0 AND x.mod_hidden = 0 AND NOT (x.author_id IS NULL AND x.author_account IS NOT NULL)`,
		"ratings":            `SELECT count(*) FROM take_ratings t JOIN members m ON m.id = t.member_id AND m.removed_at IS NULL JOIN recordings r ON r.judge_origin = t.origin AND r.workspace_id = t.workspace_id AND r.visibility = 'band' AND r.source_rev = 0 WHERE t.workspace_id = ?1`,
		"aanhang nights":     `SELECT count(*) FROM media_nights WHERE workspace_id = ?1 AND aanhang = 1`,
		"covers":             `SELECT count(*) FROM media_nights n JOIN media x ON x.id = n.cover_id AND x.shared_at IS NOT NULL WHERE n.workspace_id = ?1`,
		"archived nights":    `SELECT count(*) FROM archived_nights WHERE workspace_id = ?1`,
		"band page":          `SELECT count(*) FROM band_pages WHERE workspace_id = ?1`,
		"bio":                `SELECT count(*) FROM workspaces WHERE id = ?1 AND bio = 'Wij zijn River.'`,
	} {
		var n int
		check(t, conn.QueryRow(q, ws).Scan(&n))
		out[name] = n
	}
	return out
}
