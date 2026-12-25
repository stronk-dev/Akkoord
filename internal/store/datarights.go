package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Data rights and operator pages (DESIGN §6.5 and §6.7): the person's
// own data (Mijn gegevens downloaden), Account verwijderen,
// the band export's index, policy texts,
// problem reports and the numbers of the health panel. The server streams
// the files (server/datarights.go, server/export.go); the store only lists.

// ---------- generic rows ----------

// Rows runs a query and returns each row as a column → value map: text and
// blobs as strings, JSON columns (*_json) parsed. Used for export indexes,
// where the columns are the documentation.
func (s *Store) Rows(ctx context.Context, q string, args ...any) ([]map[string]any, error) {
	rows, err := s.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		return nil, err
	}
	out := []map[string]any{}
	for rows.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			return nil, err
		}
		row := make(map[string]any, len(cols))
		for i, c := range cols {
			v := vals[i]
			if b, ok := v.([]byte); ok {
				v = string(b)
			}
			if str, ok := v.(string); ok && strings.HasSuffix(c, "_json") {
				if json.Valid([]byte(str)) {
					v = json.RawMessage(str)
				}
				c = strings.TrimSuffix(c, "_json")
			}
			row[c] = v
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

// ---------- Mijn gegevens downloaden ----------

// ExportFile is a file the export copies from disk (a recording or a photo
// or video original): the zip path is chosen by the server.
type ExportFile struct {
	ID   int64  `json:"id"`
	Band string `json:"band"` // slug
	Name string `json:"name"`
	Ext  string `json:"ext"`
}

// MyExport is everything that is the person's own, as JSON documents
// (file name → value), plus the files to copy.
type MyExport struct {
	Docs       map[string]any
	Recordings []ExportFile
	Media      []ExportFile
	Avatars    []Avatar
}

// Avatar is one membership's picture.
type Avatar struct {
	Band  string
	Mime  string
	Bytes []byte
}

// mine: the account's members, past and present.
const mine = `(SELECT id FROM members WHERE account_id = ?)`

// MyData collects the account's own data. Only rows the person wrote,
// uploaded or answered; never another member's private recording.
func (s *Store) MyData(ctx context.Context, acct int64) (MyExport, error) {
	x := MyExport{Docs: map[string]any{}}
	var err error
	q := func(name, query string, args ...any) {
		if err != nil {
			return
		}
		var v []map[string]any
		v, err = s.Rows(ctx, query, args...)
		x.Docs[name] = v
	}
	q("account", `SELECT id, created_at, coalesce(username, '') AS username, password_at, recovery_hash IS NOT NULL AS recovery_phrase_set,
		admin_at IS NOT NULL AS server_admin, age16_at AS declared_16_or_older_at FROM accounts WHERE id = ?`, acct)
	q("settings", `SELECT body_json, updated_at FROM account_settings WHERE account_id = ?`, acct)
	// The own account number (iban.go, E53): only the person's own; never
	// in a band export or another person's.
	q("bank_account", `SELECT iban, iban_name AS name, iban_at AS updated_at FROM accounts WHERE id = ? AND coalesce(iban, '') != ''`, acct)
	q("passkeys", `SELECT name, synced, created_at, last_used_at FROM passkeys WHERE account_id = ? ORDER BY id`, acct)
	q("devices", `SELECT device, created_at, last_seen_at FROM sessions WHERE account_id = ? ORDER BY created_at`, acct)
	// Browser notifications (push.go): which device, which push service, which kinds; never the keys.
	q("push_subscriptions", `SELECT device, substr(endpoint, 1, instr(substr(endpoint, 9), '/') + 7) AS push_service, kinds, created_at, last_ok_at
		FROM push_subscriptions WHERE account_id = ? ORDER BY id`, acct)
	// E-mail (mail.go): the address, when it was confirmed, the choices and
	// what was sent in the last 30 days (kind and outcome); never a link token.
	// The personal agenda feed (agendafeed.go): whether there is one; never the link.
	q("agenda_feed", `SELECT created_at FROM account_feeds WHERE account_id = ?`, acct)
	q("notifications", `SELECT quiet, quiet_from, quiet_to, tz_min, quiet_zone, digest, weekly_scene, weekly_band, weekly_chosen FROM plein_prefs WHERE account_id = ?`, acct)
	q("mail_address", `SELECT address, added_at, verified_at, kinds, digest FROM mail_addresses WHERE account_id = ?`, acct)
	q("mail_sent", `SELECT kind, outcome, count(*) AS mails FROM mail_sent WHERE account_id = ? GROUP BY kind, outcome ORDER BY kind`, acct)
	// A linked Spotify account (spotify.go): never the sealed token.
	q("spotify", `SELECT scopes, linked_at, expires_at, ended_at, refresh_ct IS NOT NULL AS linked FROM provider_links WHERE account_id = ? AND provider = 'spotify'`, acct)
	q("spotify_playlists", `SELECT list_kind, list_id, playlist_id, updated_at, shared_at FROM provider_playlists WHERE account_id = ? ORDER BY list_kind, list_id`, acct)
	// The prikbord (prikbord.go): posts I placed, my reactions, my band's Interesse I tapped, my saved searches.
	q("prikbord_posts", `SELECT p.id, p.kind, coalesce(w.name, '') AS band, p.commitments, p.instruments_json AS instruments, p.region, p.genres_json AS genres, p.title, p.body,
		p.rhythm, p.gigs, p.trial, p.visibility, p.federable, p.created_at, p.expires_at, p.closed_at, p.outcome
		FROM prikbord_posts p LEFT JOIN workspaces w ON w.id = p.workspace_id WHERE p.account_id = ? ORDER BY p.id`, acct)
	q("prikbord_reactions", `SELECT post_id AS post, body, state, created_at FROM prikbord_reactions WHERE account_id = ? AND state != 'dropped' ORDER BY id`, acct)
	q("prikbord_interest", `SELECT i.post_id AS post, w.name AS band, i.state, i.created_at, i.mutual_at FROM prikbord_interest i JOIN workspaces w ON w.id = i.workspace_id
		WHERE i.account_id = ? AND i.state != 'dropped' ORDER BY i.id`, acct)
	q("prikbord_searches", `SELECT kind, commitment, instrument, region, genre, paused, created_at FROM prikbord_searches WHERE account_id = ? ORDER BY id`, acct)
	// The invallerlijst (invaller.go): my opt-in and my own answers (who else
	// was asked is never mine to see; asks go when their request closes).
	q("invaller_optin", `SELECT o.last_minute, coalesce(m.display_name || ' · ' || w.name, '') AS as_profile,
		coalesce((SELECT group_concat(instrument, ', ') FROM invaller_instruments i WHERE i.account_id = o.account_id), '') AS instruments, o.updated_at
		FROM invaller_optin o LEFT JOIN members m ON m.id = o.member_id LEFT JOIN workspaces w ON w.id = m.workspace_id WHERE o.account_id = ?`, acct)
	// Invalwerk (invalwerk.go): the person's own dep ledger, kept and typed jobs.
	q("invalwerk", `SELECT day, band, part, place, CASE source WHEN 'own' THEN 'zelf' ELSE 'band' END AS bron, band_fee AS gage_band_centen,
		fee AS eigen_bedrag_centen, paid_at AS betaald_op, note AS notitie, hidden AS weggehaald, created_at FROM dep_jobs WHERE account_id = ? ORDER BY day, id`, acct)
	q("invaller_free", `SELECT day_from AS "from", day_to AS "to", created_at FROM invaller_free WHERE account_id = ? ORDER BY day_from`, acct)
	// Afwezig (away.go): my own periods away; the bands only ever saw "afwezig".
	q("afwezig", `SELECT day_from AS "from", day_to AS "to", created_at FROM away_ranges WHERE account_id = ? ORDER BY day_from`, acct)
	// Only the member's own inventory and borrowing data, never another borrower's dates.
	q("gear", `SELECT w.name AS band,i.name,i.band_owned,i.archived FROM gear_items i
  JOIN members m ON m.id=i.keeper JOIN workspaces w ON w.id=i.workspace_id
  WHERE m.account_id=? AND m.removed_at IS NULL AND m.tier='lid' ORDER BY i.id`, acct)
	q("gear_loans", `SELECT w.name AS band,i.name,l.first_day,l.last_day,l.state,l.changed_at FROM gear_loans l
  JOIN gear_items i ON i.id=l.item_id JOIN members m ON m.id=l.borrower JOIN workspaces w ON w.id=i.workspace_id
  WHERE m.account_id=? AND m.removed_at IS NULL AND m.tier='lid' ORDER BY l.id`, acct)
	q("brings", `SELECT w.name AS band, b.role, b.kind FROM member_brings b JOIN members m ON m.id=b.member_id
  JOIN workspaces w ON w.id=m.workspace_id WHERE m.account_id=? ORDER BY w.name, b.role, b.kind`, acct)
	q("crew_seats", `SELECT w.name AS band,s.role,s.name,s.state FROM crew_visible_seats s
		JOIN workspaces w ON w.id=s.workspace_id WHERE s.account_id=? ORDER BY s.id`, acct)
	q("crew", `SELECT j.role,e.day,h.state FROM crew_helpers h JOIN crew_jobs j ON j.id=h.job_id
        JOIN events e ON e.id=j.event_id WHERE h.account_id=? ORDER BY e.day`, acct)
	// A temporary rate limit, exported without the pool fingerprint.
	q("jam_comparisons", `SELECT event_id, at FROM jam_comparisons WHERE account_id = ? ORDER BY at`, acct)
	// Only the member’s own list. No comparison results are stored.
	q("tunebook", `SELECT title, artist, created_at FROM tunebook WHERE account_id = ? ORDER BY id`, acct)
	q("invaller_answers", `SELECT w.name AS band, q.kind, q.instrument, q.day, q.part, k.answer, k.answered_at, k.picked
		FROM invaller_asks k JOIN invaller_requests q ON q.id = k.request_id JOIN workspaces w ON w.id = q.workspace_id WHERE k.account_id = ? ORDER BY k.id`, acct)
	q("memberships", `SELECT w.name AS band, coalesce(w.slug, '') AS band_slug, m.display_name AS name, m.tier, m.instrument,
		coalesce((SELECT group_concat(role, ', ') FROM member_roles r WHERE r.member_id = m.id), '') AS roles,
		coalesce((SELECT group_concat(role, ', ') FROM member_roles r WHERE r.member_id = m.id AND r.usual = 1), '') AS usual,
		m.created_at AS joined, m.removed_at AS left_at, m.catchup_at AS catchup_read_at, m.opened_at AS last_opened,
		coalesce((SELECT group_concat(day, ', ') FROM (SELECT day FROM quiet_told q WHERE q.member_id = m.id ORDER BY day)), '') AS quiet_notices,
		m.minor AS marked_under_16
		FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.account_id = ? ORDER BY m.id`, acct)
	// What I made is found by my account, not by my band members: it
	// stays mine when a member row goes (route C ownership, 0108).
	q("songs", `SELECT r.id AS revision, r.song_id AS song, r.parent_id AS parent, r.created_at, s.title, s.artist, w.name AS band, coalesce(w.slug, '') AS band_slug
		FROM revisions r JOIN songs s ON s.id = r.song_id JOIN workspaces w ON w.id = s.workspace_id
		WHERE r.author_account = ? ORDER BY r.id`, acct)
	q("messages", `SELECT m.id, m.created_at, m.edited_at, m.body, coalesce(c.title, '') AS conversation, c.scope, coalesce(w.name, '') AS band
		FROM messages m JOIN conversations c ON c.id = m.conversation_id LEFT JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.author_account = ? AND m.deleted = 0 ORDER BY m.created_at`, acct)
	// The kladblok of my evenings (pad.go): every line I typed, my own
	// (Alleen ik) and those for the band.
	q("kladblok", `SELECT coalesce(w.name, '') AS band, coalesce(e.day, p.day) AS day, coalesce(e.part, p.part) AS part, p.event_id, p.scope, p.body, p.taken_at, p.created_at, p.edited_at
		FROM pad_lines p LEFT JOIN events e ON e.id = p.event_id LEFT JOIN workspaces w ON w.id = p.workspace_id
		WHERE p.author_account = ? OR p.author_id IN `+mine+` ORDER BY p.taken_at, p.id`, acct, acct)
	// 1-on-1s across bands (gesprekken.go): each conversation is the
	// person's own, so it comes whole: with whom, and every message in it.
	q("gesprekken", `SELECT d.conversation_id AS gesprek, CASE WHEN d.a_account = ?1 THEN d.b_label ELSE d.a_label END AS met, d.created_at AS begonnen,
		m.created_at, CASE WHEN m.author_account = ?1 THEN 'ik' ELSE coalesce(am.display_name, nullif(m.author_label, ''), '') END AS van, m.body, m.edited_at
		FROM direct_pairs d JOIN messages m ON m.conversation_id = d.conversation_id LEFT JOIN members am ON am.id = m.author_id
		WHERE (d.a_account = ?1 OR d.b_account = ?1) AND m.deleted = 0 ORDER BY d.conversation_id, m.id`, acct)
	q("availability", `SELECT w.name AS band, a.day, a.part, a.answer, a.updated_at FROM availability a JOIN workspaces w ON w.id = a.workspace_id
		WHERE a.member_id IN `+mine+` ORDER BY a.day, a.part`, acct)
	q("weekly_answers", `SELECT w.name AS band, a.weekday, a.part, a.answer, a.updated_at FROM weekly_answers a JOIN workspaces w ON w.id = a.workspace_id
		WHERE a.member_id IN `+mine+` ORDER BY a.weekday, a.part`, acct)
	q("collecties", `SELECT name, body_json, created_at, updated_at FROM voicing_sheets WHERE owner_account = ? ORDER BY id`, acct)
	// My ink layers (what the Overdracht would let me take along): strokes
	// anchored to section names, never the song's text.
	q("ink", `SELECT w.name AS band, s.title, s.artist, i.strokes, i.updated_at FROM ink i JOIN members m ON m.id = i.layer AND m.account_id = ?
		JOIN songs s ON s.id = i.song_id AND s.deleted_at IS NULL JOIN workspaces w ON w.id = s.workspace_id WHERE i.strokes != '[]' ORDER BY w.name, s.title COLLATE NOCASE`, acct)
	// My own private ink and own kanttekeningen (ownnotes.go): only ever mine.
	// A note's place is its rows in the revision it is anchored to.
	q("ink_private", `SELECT w.name AS band, s.title, s.artist, i.strokes, i.updated_at FROM ink_private i JOIN members m ON m.id = i.member_id AND m.account_id = ?
		JOIN songs s ON s.id = i.song_id AND s.deleted_at IS NULL JOIN workspaces w ON w.id = s.workspace_id WHERE i.strokes != '[]' ORDER BY w.name, s.title COLLATE NOCASE`, acct)
	// My own keys sounds per band cue (ownsounds.go, W80): only ever mine.
	q("own_sounds", `SELECT w.name AS band, s.title, s.artist, o.cue AS bandwoord, o.patch AS klank, o.updated_at FROM own_sounds o JOIN members m ON m.id = o.member_id AND m.account_id = ?
		JOIN songs s ON s.id = o.song_id AND s.deleted_at IS NULL JOIN workspaces w ON w.id = s.workspace_id ORDER BY w.name, s.title COLLATE NOCASE, o.cue`, acct)
	// The songs I read as a PDF (M29): which attachment, never its bytes.
	q("song_readings", `SELECT w.name AS band, s.title, s.artist, f.name AS pdf, r.updated_at FROM song_readings r JOIN members m ON m.id = r.member_id AND m.account_id = ?
		JOIN songs s ON s.id = r.song_id AND s.deleted_at IS NULL JOIN workspaces w ON w.id = s.workspace_id JOIN song_files f ON f.id = r.file_id ORDER BY w.name, s.title COLLATE NOCASE`, acct)
	// My own sound per cue word for all songs of a band (ownsounds.go, M68): only ever mine.
	q("own_sound_words", `SELECT w.name AS band, o.cue AS bandwoord, o.patch AS klank, o.updated_at FROM own_sound_words o JOIN members m ON m.id = o.member_id AND m.account_id = ?
		JOIN workspaces w ON w.id = m.workspace_id ORDER BY w.name, o.cue`, acct)
	// What memberships that ended handed me (ownnotes.go): per band, as it was then.
	q("own_notes_left", `SELECT band, left_at, json(notes) AS notes FROM own_notes_left WHERE account_id = ? ORDER BY left_at, id`, acct)
	q("margin_notes", `SELECT w.name AS band, s.title, s.artist, n.text, n.rev_id AS revisie, n.from_row AS van_regel, n.to_row AS tot_regel, n.whole AS hele_sectie, n.updated_at
		FROM margin_notes n JOIN members m ON m.id = n.member_id AND m.account_id = ?
		JOIN songs s ON s.id = n.song_id AND s.deleted_at IS NULL JOIN workspaces w ON w.id = s.workspace_id ORDER BY w.name, s.title COLLATE NOCASE, n.id`, acct)
	// Own snapshots only. No joins to the recordings: their audience
	// may have changed since this member voted.
	q("take_ratings", `SELECT w.name AS band, a.take_key, a.rev, a.rating, a.note, a.propose, a.created_at
		FROM take_ratings a JOIN workspaces w ON w.id = a.workspace_id
		WHERE a.member_id IN `+mine+` ORDER BY a.created_at, a.rev`, acct)
	// band "" marks a recording or item without a band (ownership step 5).
	q("recordings", `SELECT r.id, coalesce(w.name, '') AS band, coalesce(w.slug, '') AS band_slug, r.name, r.day, r.ext, r.mime, r.size, r.duration, r.visibility, r.state,
		r.chapters_json, r.created_at FROM recordings r LEFT JOIN workspaces w ON w.id = r.workspace_id
		WHERE r.owner_account = ? AND r.state != 'uploading' AND r.parent_id IS NULL ORDER BY r.id`, acct)
	// Own recordings on the Muzikantkaart (cardrec.go): never a band's;
	// zo_klinkt_het marks the one the card plays. created_at is unix ms.
	q("release_credits", `SELECT r.release_id,r.role,r.consent_at,r.public_at,r.declined_at FROM release_credits r LEFT JOIN musician_cards c ON c.id=r.card_id LEFT JOIN members m ON m.id=r.member_id WHERE coalesce(c.account_id,m.account_id)=?`, acct)
	q("release_saves", `SELECT release_id,saved_at,offline FROM release_saves WHERE account_id=? ORDER BY saved_at DESC`, acct)
	q("public_photos", `SELECT w.name AS band, p.media_id, p.night, p.basis, p.state, p.at, p.off_at FROM media_public p JOIN members m ON m.id IN (p.by_member, p.off_by_member) AND m.account_id=?
		JOIN workspaces w ON w.id=p.workspace_id ORDER BY p.at`, acct)
	// The releases this account was counted as a listener of (E83): kept
	// only so it counts once; the band never sees it.
	q("release_listened", `SELECT release_id FROM release_listeners WHERE account_id=? ORDER BY release_id`, acct)
	q("card_follows", `SELECT c.name,f.created_at FROM card_follows f JOIN musician_cards c ON c.account_id=f.card_account_id AND c.shown WHERE f.account_id=?`, acct)
	q("musician_page", `SELECT public_on, public_slug, public_photo, indexable FROM musician_cards WHERE account_id=?`, acct)
	q("card_releases", `SELECT id,card_recording_id,media_id,title,note,day,kind,audience,download,own_work,replies,state,created_at,updated_at FROM releases WHERE account_id=? ORDER BY id`, acct)
	q("card_posts", `SELECT c.id,c.post_audience,c.replies,c.release_id,m.body,m.created_at,m.edited_at FROM conversations c JOIN messages m ON m.conversation_id=c.id AND m.parent_id IS NULL WHERE c.scope='kanaal' AND c.workspace_id IS NULL AND c.owner_account=? AND m.deleted=0 ORDER BY c.id`, acct)
	q("card_recordings", `SELECT c.id, c.name, c.created_at, c.duration, c.ext, c.mime, c.size,
		coalesce(mc.sample_recording = c.id, 0) AS zo_klinkt_het
		FROM card_recordings c LEFT JOIN musician_cards mc ON mc.account_id = c.account_id
		WHERE c.account_id = ? AND c.kind='audio' AND c.state = 'ready' ORDER BY c.id`, acct)
	q("frameworks", `SELECT f.id,f.kind,f.state,f.media_id,f.event_id,f.bytes,f.created_at FROM fw_objects f LEFT JOIN media m ON m.id=f.media_id
 WHERE (f.owner_account=?1 OR m.owner_account=?1) AND f.state<>'gone' ORDER BY f.id`, acct)
	q("media", `SELECT m.id, coalesce(w.name, '') AS band, coalesce(w.slug, '') AS band_slug, m.name, m.kind, m.day, m.ext, m.mime, m.size, m.taken_at, m.shared_at IS NOT NULL AS shared, m.created_at,
		coalesce(m.conversation_id, 0) AS conversation, coalesce(m.message_id, 0) AS message
		FROM media m LEFT JOIN workspaces w ON w.id = m.workspace_id WHERE m.owner_account = ? AND m.state = 'ready' ORDER BY m.id`, acct)
	// "Nog eens samen spelen" (samen.go): the ticks this person made and the
	// mutual ones. Never a tick someone else made that did not become mutual.
	q("samen_spelen_ticks", `SELECT e.day, w.name AS host_band, m.display_name || ' · ' || mw.name AS person, t.created_at
		FROM samen_ticks t JOIN events e ON e.id = t.event_id JOIN workspaces w ON w.id = e.workspace_id
		JOIN samen_pairs p ON p.event_id = t.event_id AND ((p.a = t.from_account AND p.b = t.to_account) OR (p.b = t.from_account AND p.a = t.to_account))
		JOIN members m ON m.id = CASE WHEN p.a = t.to_account THEN p.a_member ELSE p.b_member END JOIN workspaces mw ON mw.id = m.workspace_id
		WHERE t.from_account = ? ORDER BY t.created_at`, acct)
	q("samen_spelen_mutual", `SELECT x.day, x.band_name AS host_band, coalesce((SELECT m.display_name || ' · ' || w.name FROM samen_pairs p JOIN members m
			ON m.id = CASE WHEN p.a = ?1 THEN p.b_member ELSE p.a_member END JOIN workspaces w ON w.id = m.workspace_id
			WHERE p.event_id = x.event_id AND p.a = x.a AND p.b = x.b), '') AS person,
		CASE WHEN x.a = ?1 THEN x.a_hidden ELSE x.b_hidden END AS hint_hidden, x.made_at
		FROM samen_matches x WHERE x.a = ?1 OR x.b = ?1 ORDER BY x.made_at`, acct)
	// Moment cards (moments.go): which cards were shown and what became of
	// them, the kinds muted with Niet nu, and the switch.
	q("moment_cards", `SELECT kind, subject, shown_at, done_at, how FROM moment_cards WHERE account_id = ? ORDER BY shown_at`, acct)
	q("moment_mutes", `SELECT kind, until FROM moment_mutes WHERE account_id = ?`, acct)
	q("moment_switch", `SELECT CASE WHEN EXISTS(SELECT 1 FROM moment_off WHERE account_id = ?1) THEN 'uit' ELSE 'aan' END AS tips_op_het_juiste_moment,
		(SELECT at FROM moment_off WHERE account_id = ?1) AS off_since`, acct)
	// The tour (tour.go): which chapters, where paused, which places opened
	// their explanation. Keys and dates only.
	q("tour_progress", `SELECT chapter AS hoofdstuk, shown AS gestopt_bij_stap, done_at AS af_op, updated_at AS bijgewerkt FROM tour_progress WHERE account_id = ? ORDER BY updated_at`, acct)
	q("help_seen", `SELECT place AS plek, seen_at AS gezien_op FROM help_seen WHERE account_id = ? ORDER BY seen_at`, acct)
	q("tour_line", `SELECT CASE WHEN l.member = 0 THEN '' ELSE coalesce(w.name, '') END AS band, l.existing AS al_lid_voor_de_rondleiding, l.hidden_at AS weggeklikt_op
		FROM tour_line l LEFT JOIN members m ON m.id = l.member LEFT JOIN workspaces w ON w.id = m.workspace_id WHERE l.account_id = ? ORDER BY l.member`, acct)
	// Hoe werkt dit? (help.go): the setting and the places whose explanation opened by itself.
	q("help_setting", `SELECT CASE WHEN coalesce((SELECT auto FROM help_pref WHERE account_id = ?1), 1) = 1 THEN 'aan' ELSE 'uit' END AS uitleg_bij_het_eerste_bezoek,
		(SELECT at FROM help_pref WHERE account_id = ?1) AS chosen_at`, acct)
	if err != nil {
		return x, err
	}
	if x.Docs["musician_card"], err = s.myCard(ctx, acct); err != nil {
		return x, err
	}
	for _, r := range x.Docs["recordings"].([]map[string]any) {
		x.Recordings = append(x.Recordings, fileOf(r))
	}
	for _, r := range x.Docs["media"].([]map[string]any) {
		x.Media = append(x.Media, fileOf(r))
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT coalesce(w.slug, w.id), a.mime, a.bytes FROM member_avatars a JOIN members m ON m.id = a.member_id
		JOIN workspaces w ON w.id = m.workspace_id WHERE m.account_id = ?`, acct)
	if err != nil {
		return x, err
	}
	defer rows.Close()
	for rows.Next() {
		var a Avatar
		if err := rows.Scan(&a.Band, &a.Mime, &a.Bytes); err != nil {
			return x, err
		}
		x.Avatars = append(x.Avatars, a)
	}
	return x, rows.Err()
}

// myCard is the person's own Muzikantkaart as they filled it in, with the
// ticked bands and the chosen Zo klinkt het by name (nil when there is no
// card). Never who follows it or who looked at it.
func (s *Store) myCard(ctx context.Context, acct int64) (map[string]any, error) {
	c, err := s.Card(ctx, acct)
	if err != nil || c.ID == 0 {
		return nil, err
	}
	var updated int64
	if err := s.DB.QueryRowContext(ctx, `SELECT updated_at FROM musician_cards WHERE id = ?`, c.ID).Scan(&updated); err != nil {
		return nil, err
	}
	bands := []map[string]any{}
	for _, id := range c.Bands {
		var name string
		if s.DB.QueryRowContext(ctx, `SELECT name FROM workspaces WHERE id = ?`, id).Scan(&name) == nil {
			bands = append(bands, map[string]any{"id": id, "name": name})
		}
	}
	var sample any
	if c.Sample != 0 {
		var title, band string
		if s.DB.QueryRowContext(ctx, `SELECT r.title, coalesce(w.name, '') FROM releases r LEFT JOIN workspaces w ON w.id = r.workspace_id WHERE r.id = ?`, c.Sample).Scan(&title, &band) == nil {
			sample = map[string]any{"kind": "release", "id": c.Sample, "title": title, "band": band}
		}
	} else if c.SampleOwn != 0 {
		if rec, err := s.OwnRecordingOf(ctx, acct, c.SampleOwn); err == nil {
			sample = map[string]any{"kind": "opname_zonder_band", "id": rec.ID, "name": rec.Name}
		}
	} else if c.SampleRec != 0 {
		var name string
		if s.DB.QueryRowContext(ctx, `SELECT name FROM card_recordings WHERE id = ? AND account_id = ?`, c.SampleRec, acct).Scan(&name) == nil {
			sample = map[string]any{"kind": "eigen_opname", "id": c.SampleRec, "name": name}
		}
	}
	return map[string]any{
		"id": c.ID, "shown": c.On, "name": c.Name, "instruments": c.Instruments, "levels": c.Levels,
		"region": c.Region, "genres": c.Genres, "availability": c.Availability, "about": c.About,
		"bands": bands, "show_photo": c.Photo, "zo_klinkt_het": sample, "updated_at": updated,
	}, nil
}

func fileOf(r map[string]any) ExportFile {
	str := func(k string) string { v, _ := r[k].(string); return v }
	id, _ := r["id"].(int64)
	return ExportFile{ID: id, Band: str("band_slug"), Name: str("name"), Ext: str("ext")}
}

// RevBody is one revision's text, for streaming.
type RevBody struct {
	ID   int64
	Song int64
	Band string // slug
	Body string
}

// RevisionPage pages through revision texts by id (after, n): of band ws, or
// (ws 0) those the account wrote. A page at a time keeps an export's memory
// flat, whatever the band's history.
func (s *Store) RevisionPage(ctx context.Context, ws, acct, after int64, n int) ([]RevBody, error) {
	where, arg := `s.workspace_id = ? AND s.deleted_at IS NULL`, ws
	if ws == 0 {
		where, arg = `r.author_account = ?`, acct
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, r.song_id, coalesce(w.slug, ''), r.body FROM revisions r JOIN songs s ON s.id = r.song_id
		JOIN workspaces w ON w.id = s.workspace_id WHERE `+where+` AND r.id > ? ORDER BY r.id LIMIT ?`, arg, after, n)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []RevBody
	for rows.Next() {
		var b RevBody
		if err := rows.Scan(&b.ID, &b.Song, &b.Band, &b.Body); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// ---------- the band export ----------

// BandExport is a band's index: everything but the texts and files, which
// the server streams (RevisionPage, the recording and media originals).
type BandExport struct {
	Docs       map[string]any
	Recordings []ExportFile
	Media      []ExportFile
}

// BandData lists what a band export holds: the band, its members (names,
// tiers and roles; no accounts or sessions), songs with their revisions,
// setlists, planner events, the played log, and the recordings and photos
// the whole band can see (never a member's private recording or an
// unshared photo).
func (s *Store) BandData(ctx context.Context, ws int64) (BandExport, error) {
	x := BandExport{Docs: map[string]any{}}
	var err error
	q := func(name, query string) {
		if err != nil {
			return
		}
		var v []map[string]any
		v, err = s.Rows(ctx, query, ws)
		x.Docs[name] = v
	}
	q("gear", `SELECT i.id,i.name,i.band_owned,i.archived,m.display_name AS keeper FROM gear_items i
  LEFT JOIN members m ON m.id=i.keeper WHERE i.workspace_id=? ORDER BY i.id`)
	q("gear_loans", `SELECT l.id,l.item_id,b.display_name AS borrower,l.first_day,l.last_day,l.state,a.display_name AS changed_by,l.changed_at
  FROM gear_loans l JOIN gear_items i ON i.id=l.item_id LEFT JOIN members b ON b.id=l.borrower
  LEFT JOIN members a ON a.id=l.actor WHERE i.workspace_id=? ORDER BY l.id`)
	q("room_needs_profile", `SELECT body_json AS profile, rev, updated_at FROM band_needs WHERE workspace_id=?`)
	q("room_needs", `SELECT e.day, e.part, n.body_json AS changes, coalesce(json_extract(n.asked_json,'$.text'),'') AS asked, n.updated_at
  FROM event_needs n JOIN events e ON e.id=n.event_id WHERE n.workspace_id=? ORDER BY e.day, e.id`)
	q("band", `SELECT name, coalesce(slug, '') AS slug, bio, created_at FROM workspaces WHERE id = ?`)
	q("members", `SELECT m.display_name AS name, m.tier, m.instrument, coalesce((SELECT group_concat(role, ', ') FROM member_roles r WHERE r.member_id = m.id), '') AS roles,
		coalesce((SELECT group_concat(role, ', ') FROM member_roles r WHERE r.member_id = m.id AND r.usual = 1), '') AS usual,
		m.created_at AS joined, m.removed_at AS left_at FROM members m WHERE m.workspace_id = ? ORDER BY m.id`)
	q("songs", `SELECT id, title, artist, key, capo, status, head_revision_id AS head, created_at, updated_at, archived_at, origin_band,
		coalesce((SELECT group_concat(t.tag, ', ') FROM song_tags t WHERE t.song_id = songs.id), '') AS labels
		FROM songs WHERE workspace_id = ? AND deleted_at IS NULL ORDER BY title COLLATE NOCASE, id`)
	q("revisions", `SELECT r.id, r.song_id AS song, r.parent_id AS parent, coalesce(m.display_name, '') AS author, r.created_at
		FROM revisions r JOIN songs s ON s.id = r.song_id LEFT JOIN members m ON m.id = r.author_id
		WHERE s.workspace_id = ? AND s.deleted_at IS NULL ORDER BY r.id`)
	q("setlists", `SELECT id, name, body_json, created_at, updated_at FROM setlists WHERE workspace_id = ? ORDER BY id`)
	q("events", `SELECT e.id, e.day, e.part, e.kind, e.state, e.start, e.place, e.note, e.setlist_id, coalesce(m.display_name, '') AS created_by, e.created_at, e.updated_at
		FROM events e LEFT JOIN members m ON m.id = e.created_by WHERE e.workspace_id = ? ORDER BY e.day, e.part`)
	q("played", `SELECT p.id, p.day, p.kind, p.place, p.note, p.setlist_name, p.event_id,
		(SELECT json_group_array(json_object('title', ps.title, 'artist', ps.artist, 'key', ps.key, 'song', ps.song_id,
         'performance',json_object('note',ps.play_note,'segue',ps.segue))) FROM (SELECT * FROM played_songs WHERE played_id = p.id ORDER BY pos) ps) AS songs_json
		FROM played p WHERE p.workspace_id = ? ORDER BY p.day`)
	// The band's kladblok lines (pad.go); a line for Alleen ik is its author's, never the band's.
	q("kladblok", `SELECT coalesce(e.day, p.day) AS day, coalesce(e.part, p.part) AS part, p.event_id, coalesce(m.display_name, p.author_label) AS author, p.body, p.taken_at, p.created_at, p.edited_at
		FROM pad_lines p LEFT JOIN events e ON e.id = p.event_id LEFT JOIN members m ON m.id = p.author_id
		WHERE p.workspace_id = ? AND p.scope = 'band' ORDER BY p.taken_at, p.id`)
	q("recordings", `SELECT r.id, r.name, r.day, r.part, r.event_id, coalesce(m.display_name, '') AS uploaded_by, r.ext, r.mime, r.size, r.duration, r.state,
		r.chapters_json, r.skips_json, r.source_id AS take_of, r.source_chapter AS take_chapter, r.for_aanhang, r.created_at
		FROM recordings r LEFT JOIN members m ON m.id = r.uploaded_by
		WHERE r.workspace_id = ? AND r.visibility = 'band' AND r.state != 'uploading' AND r.parent_id IS NULL ORDER BY r.id`)
	q("recording_revisions", `SELECT h.recording_id,h.rev,coalesce(m.display_name,'') AS author,h.created_at,h.edit_json
 FROM recording_revisions h JOIN recordings r ON r.id=h.recording_id LEFT JOIN members m ON m.id=h.author_id
 WHERE r.workspace_id=? AND r.visibility='band' AND h.band=1 ORDER BY h.recording_id,h.rev`)
	q("frameworks", `SELECT f.id,f.kind,f.state,f.media_id,f.event_id,f.bytes,f.created_at FROM fw_objects f LEFT JOIN media m ON m.id=f.media_id
 WHERE f.workspace_id=? AND (f.media_id IS NULL OR m.shared_at IS NOT NULL) AND f.state<>'gone' ORDER BY f.id`)
	q("media", `SELECT x.id, x.name, x.kind, x.day, x.part, x.event_id, coalesce(m.display_name, '') AS uploaded_by, x.ext, x.mime, x.size, x.taken_at, x.width, x.height, x.duration
		FROM media x LEFT JOIN members m ON m.id = x.uploader_id WHERE x.workspace_id = ? AND x.shared_at IS NOT NULL AND x.state = 'ready' AND x.conversation_id IS NULL ORDER BY x.id`)
	// Photos of the night on the band page: per photo whether, since when and on
	// what basis; never a link code, an address or a visitor's contact.
	q("media_public", `SELECT p.media_id, p.night, p.basis, p.state, coalesce(b.display_name,'') AS put_by, p.at, coalesce(o.display_name,'') AS taken_down_by, p.off_at
		FROM media_public p LEFT JOIN members b ON b.id=p.by_member LEFT JOIN members o ON o.id=p.off_by_member WHERE p.workspace_id=? ORDER BY p.night, p.pos`)
	q("public_nights", `SELECT night, caption, since FROM public_nights WHERE workspace_id=? ORDER BY night`)
	if err != nil {
		return x, err
	}
	for _, r := range x.Docs["recordings"].([]map[string]any) {
		x.Recordings = append(x.Recordings, fileOf(r))
	}
	for _, r := range x.Docs["media"].([]map[string]any) {
		x.Media = append(x.Media, fileOf(r))
	}
	return x, nil
}

// ---------- Account verwijderen ----------

// LastLidBand is a band where the account is the only lid.
type LastLidBand struct {
	ID     int64  `json:"id"`
	Name   string `json:"name"`
	Slug   string `json:"slug"`
	Others int    `json:"others"` // other active members (invaller, aanhang, waiting)
}

// ErrLastLidBands: the account is the last lid of a band; it has to hand
// over (make someone else lid) or accept that the band becomes read-only.
var ErrLastLidBands = errors.New("the last lid of a band: hand over first, or let the band become read-only")

// LastLidBands lists the bands where the account is the only lid.
func (s *Store) LastLidBands(ctx context.Context, acct int64) ([]LastLidBand, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT w.id, w.name, coalesce(w.slug, ''),
		(SELECT count(*) FROM members o WHERE o.workspace_id = w.id AND o.removed_at IS NULL AND o.id != m.id)
		FROM members m JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.account_id = ? AND m.removed_at IS NULL AND m.tier = 'lid'
		  AND (SELECT count(*) FROM members l WHERE l.workspace_id = w.id AND l.removed_at IS NULL AND l.tier = 'lid') = 1
		ORDER BY w.name COLLATE NOCASE`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []LastLidBand{}
	for rows.Next() {
		var b LastLidBand
		if err := rows.Scan(&b.ID, &b.Name, &b.Slug, &b.Others); err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// OrphanNote is what a band sees when its last lid deleted their account.
const OrphanNote = "Deze band heeft geen lid meer: het laatste lid heeft zijn account verwijderd. Lezen en downloaden werkt; vraag het beheer om de band weer open te zetten."

// Deleted is what Account verwijderen ended: the memberships (member id →
// band id), for the live channel.
type Deleted struct {
	Members map[int64]int64
	// Media: the account's photos and videos without a band, deleted with
	// it; the caller removes their files.
	Media []int64
	// Pending: the account is gone, but the purge of its own rows stopped
	// (ROB-10); the hourly maintenance finishes it (ResumeAccountPurges).
	Pending error
}

// Farewell choices at Account verwijderen (U15, DESIGN §10.2b): per band,
// the same per-song ink choices as the Overdracht, and whether the person's
// name stays in that band's history or becomes OudLidName.
const (
	NameKeep   = "keep"
	NameOudLid = "oud-lid"
	// OudLidName replaces a name in a band's history when the person chose so.
	OudLidName = "Oud-lid"
)

// BandFarewell is the person's choice for one band (zero value: keep all).
type BandFarewell struct {
	Name string           `json:"name"` // keep | oud-lid
	Ink  map[int64]string `json:"ink"`  // song → keep | give | take
}

// DeleteOpts: how an account is deleted.
type DeleteOpts struct {
	OrphanOK bool                   // the last lid of a band: it becomes read-only
	Bands    map[int64]BandFarewell // band id → choices; defaults to keeping the name and ink
	Kin      *Actor                 // an admin deleting at the request of next of kin, or (Inactive) a long-unused account
	Note     string                 // the admin's note (no contact details)
	Inactive bool                   // Kin deletes a long-unused account (inactive.go), logged as such
}

// ErrBadFarewell: a choice for a band or song the person has no say over.
var ErrBadFarewell = errors.New("not a choice for this account")

// FarewellBand is one of the person's bands as Account verwijderen offers
// it: the name choice, and for a lid or invaller the songs with their ink.
type FarewellBand struct {
	ID    int64           `json:"id"`
	Name  string          `json:"name"`
	Slug  string          `json:"slug"`
	Tier  string          `json:"tier"`
	As    string          `json:"as"` // the person's name in this band
	Items []DepartureItem `json:"items"`
}

// inkItems: songs of band ws with ink on member's layer (choice keep).
func inkItems(ctx context.Context, q queryer, ws, member int64) ([]DepartureItem, error) {
	rows, err := q.QueryContext(ctx, `SELECT s.id, s.title, json_array_length(i.strokes) FROM ink i JOIN songs s ON s.id = i.song_id AND s.workspace_id = ? AND s.deleted_at IS NULL
		WHERE i.layer = ? AND i.strokes != '[]' ORDER BY s.title COLLATE NOCASE, s.id`, ws, member)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DepartureItem{}
	for rows.Next() {
		it := DepartureItem{Choice: ChoiceKeep}
		if err := rows.Scan(&it.Song, &it.Title, &it.Strokes); err != nil {
			return nil, err
		}
		out = append(out, it)
	}
	return out, rows.Err()
}

// DeleteFarewell lists the bands Account verwijderen asks about: every
// membership but a waiting one.
func (s *Store) DeleteFarewell(ctx context.Context, acct int64) ([]FarewellBand, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT w.id, w.name, coalesce(w.slug, ''), m.tier, m.display_name, m.id FROM members m JOIN workspaces w ON w.id = m.workspace_id
		WHERE m.account_id = ? AND m.removed_at IS NULL AND m.tier != 'wacht' ORDER BY w.name COLLATE NOCASE, w.id`, acct)
	if err != nil {
		return nil, err
	}
	out := []FarewellBand{}
	var ids []int64
	for rows.Next() {
		var b FarewellBand
		var id int64
		if err := rows.Scan(&b.ID, &b.Name, &b.Slug, &b.Tier, &b.As, &id); err != nil {
			rows.Close()
			return nil, err
		}
		b.Items = []DepartureItem{}
		out, ids = append(out, b), append(ids, id)
	}
	rows.Close()
	for i := range out {
		if Full(out[i].Tier) {
			if out[i].Items, err = inkItems(ctx, s.DB, out[i].ID, ids[i]); err != nil {
				return nil, err
			}
		}
	}
	return out, rows.Err()
}

// DeleteAccount keeps songs, revisions, messages and shared uploads with
// the band. Personal recordings and unshared tray items go with the account.
// Passkeys, password, recovery phrase, link codes, devices, sessions,
// pairings and alerts are deleted; open reclaims stop; the account is marked
// deleted so no flow signs it in again (newSession refuses it).
//
// First it runs the farewell per band (U15): a lid or invaller goes through
// the Overdracht with the person's ink choices (o.Bands; keep when left
// out) and becomes oud-lid with a finished departure, like any leaver (the
// Kroniek shows it, kept parts carry their name). Where the person chose
// NameOudLid, their name in that band's history becomes OudLidName. Then
// every membership ends (removed_at): a deleted account is in no band. A
// band where this is the last lid needs o.OrphanOK: it then becomes
// read-only with OrphanNote.
func (s *Store) DeleteAccount(ctx context.Context, acct int64, name string, o DeleteOpts) (Deleted, error) {
	d := Deleted{Members: map[int64]int64{}}
	last, err := s.LastLidBands(ctx, acct)
	if err != nil {
		return d, err
	}
	if len(last) > 0 && !o.OrphanOK {
		return d, ErrLastLidBands
	}
	// ROB-10: one short write transaction makes the account gone (no sign-in, no
	// membership, the farewells and the audit line) and leaves a purge marker. The
	// heavy cleanup of the person's own rows then runs in small transactions, so no
	// other band waits seconds on SQLite's single writer. Interrupted (a crash, a
	// restart), the marker stays and ResumeAccountPurges finishes it.
	err = s.tx(ctx, func(tx *sql.Tx) error {
		var gone sql.NullInt64
		if err := tx.QueryRowContext(ctx, `SELECT deleted_at FROM accounts WHERE id = ?`, acct).Scan(&gone); err != nil || gone.Valid {
			return ErrNotFound
		}
		at := now()
		a := Actor{Account: acct, Name: name}
		if o.Kin != nil {
			a = *o.Kin
		}
		for _, b := range last {
			if _, err := tx.ExecContext(ctx, `UPDATE workspaces SET status = 'readonly', status_reason = 'admin', status_note = ?, status_at = ? WHERE id = ?`, OrphanNote, s.clock(), b.ID); err != nil {
				return err
			}
			if err := s.logTx(ctx, tx, a, "band_orphaned", fmt.Sprintf("%s (band %d)", b.Name, b.ID), "het laatste lid verwijderde zijn account; de band is alleen-lezen"); err != nil {
				return err
			}
		}
		if err := s.farewellAll(ctx, tx, acct, o.Bands, d.Members); err != nil {
			return err
		}
		// The account is gone: no membership of it stays current, so
		// whatever asks "is this person still around" says no.
		if _, err := tx.ExecContext(ctx, `UPDATE members SET removed_at = coalesce(removed_at, ?), recovery_hash = NULL WHERE account_id = ?`, at, acct); err != nil {
			return err
		}
		// Every way in stops now: sessions, passkeys, pairings, links, tokens.
		for _, q := range accountKeysGone {
			if _, err := tx.ExecContext(ctx, q, acct); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, `UPDATE reclaims SET state = 'cancelled', ended_at = ?, ended_by = 'het account is verwijderd', ended_how = 'deleted'
			WHERE (old_account = ? OR new_account = ?) AND state IN ('approving', 'code', 'waiting')`, at, acct, acct); err != nil {
			return err
		}
		if err := s.revokeUpdater(ctx, tx, a, acct); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `UPDATE accounts SET recovery_hash = NULL, link_hash = NULL, link_until = NULL, username = NULL, username_key = NULL,
			password_hash = NULL, password_at = NULL, webauthn_handle = NULL, admin_at = NULL, iban = NULL, iban_name = '', iban_at = NULL, deleted_at = ? WHERE id = ?`, at, acct); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO server_settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING`, purgeKey(acct), strconv.FormatInt(at, 10)); err != nil {
			return err
		}
		if o.Kin != nil && o.Inactive {
			return s.logTx(ctx, tx, a, "account_delete_inactive", fmt.Sprintf("%s (account %d)", name, acct), clip(o.Note, 300))
		}
		if o.Kin != nil {
			return s.logTx(ctx, tx, a, "account_delete_kin", fmt.Sprintf("%s (account %d)", name, acct), clip(o.Note, 300))
		}
		return s.logTx(ctx, tx, a, "account_delete", fmt.Sprintf("%s (account %d)", name, acct), fmt.Sprintf("%d lidmaatschap(pen) beëindigd", len(d.Members)))
	})
	if err != nil {
		return d, err
	}
	// The person asked; a dropped connection does not stop the cleanup halfway.
	// Stopped halfway, the account is still gone: the caller answers as done and
	// the marker lets the hourly maintenance finish the purge.
	d.Media, d.Pending = s.purgeAccount(context.WithoutCancel(ctx), acct)
	return d, nil
}

// accountKeysGone: what lets the account in or reach it, removed in the short
// transaction of DeleteAccount (ROB-10).
var accountKeysGone = []string{
	`DELETE FROM sessions WHERE account_id = ?`,
	`DELETE FROM passkeys WHERE account_id = ?`,
	`DELETE FROM pairings WHERE account_id = ?`,
	`DELETE FROM webauthn_challenges WHERE account_id = ?`,
	`DELETE FROM push_subscriptions WHERE account_id = ?`,
	// The personal agenda feed (agendafeed.go): its link stops.
	`DELETE FROM account_feeds WHERE account_id = ?`,
	`DELETE FROM mail_tokens WHERE account_id = ?`,
	// A linked Spotify account (spotify.go): its tokens.
	`DELETE FROM provider_links WHERE account_id = ?`,
}

const purgeKeyPrefix = "account_purge:"

func purgeKey(acct int64) string { return purgeKeyPrefix + strconv.FormatInt(acct, 10) }

// purgeBatch: rows per delete in the account purge, small enough that each
// transaction holds the writer for milliseconds.
var purgeBatch = 500

// ResumeAccountPurges finishes the cleanup of every account whose deletion was
// interrupted after its short transaction (ROB-10). It returns the media ids
// whose files the server removes.
func (s *Store) ResumeAccountPurges(ctx context.Context) ([]int64, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT key FROM server_settings WHERE key GLOB ?`, purgeKeyPrefix+"*")
	if err != nil {
		return nil, err
	}
	var accts []int64
	for rows.Next() {
		var k string
		if rows.Scan(&k) == nil {
			if id, err := strconv.ParseInt(strings.TrimPrefix(k, purgeKeyPrefix), 10, 64); err == nil && id > 0 {
				accts = append(accts, id)
			}
		}
	}
	rows.Close()
	var media []int64
	for _, a := range accts {
		m, err := s.purgeAccount(ctx, a)
		media = append(media, m...)
		if err != nil {
			return media, err
		}
	}
	return media, nil
}

// purgeAccount removes a deleted account's own rows in small transactions.
// Every step is idempotent, so running it again after an interruption is
// safe; the marker goes in the last one.
func (s *Store) purgeAccount(ctx context.Context, acct int64) ([]int64, error) {
	var media []int64
	steps := []func(*sql.Tx) error{
		// Own recordings on the Muzikantkaart (cardrec.go): no band keeps
		// them; their remote copies are retired, the server sweeps the files.
		func(tx *sql.Tx) error { return retireCardCopies(ctx, tx, `account_id = ?`, acct) },
		// The band's material stays. Personal recordings and unshared
		// tray items go with the account, across all bands.
		func(tx *sql.Tx) error { m, err := dropOwnTx(ctx, tx, acct); media = append(media, m...); return err },
		// 1-on-1s (gesprekken.go): no band keeps them, so the person's own
		// messages there are removed and the other keeps a closed conversation.
		func(tx *sql.Tx) error { return directAccountGone(ctx, tx, acct) },
	}
	for _, step := range steps {
		if err := s.tx(ctx, step); err != nil {
			return media, err
		}
	}
	for _, q := range accountRowsGone {
		if err := s.purgeRows(ctx, q, acct); err != nil {
			return media, err
		}
	}
	_, err := s.DB.ExecContext(ctx, `DELETE FROM server_settings WHERE key = ?`, purgeKey(acct))
	return media, err
}

// purgeRows runs one cleanup statement for acct. A DELETE runs in batches of
// purgeBatch rows, each its own transaction; a table without a rowid, or an
// UPDATE, runs as one statement.
func (s *Store) purgeRows(ctx context.Context, q string, acct int64) error {
	args := []any{acct}
	if strings.Count(q, "?") == 2 {
		args = append(args, acct)
	}
	if m := purgeDelete.FindStringSubmatch(q); m != nil {
		batched := fmt.Sprintf(`DELETE FROM %s WHERE rowid IN (SELECT rowid FROM %s WHERE %s LIMIT %d)`, m[1], m[1], m[2], purgeBatch)
		for {
			res, err := s.DB.ExecContext(ctx, batched, args...)
			if err != nil {
				if strings.Contains(err.Error(), "rowid") {
					break // WITHOUT ROWID: one statement below
				}
				return err
			}
			if n, _ := res.RowsAffected(); n < int64(purgeBatch) {
				return nil
			}
		}
	}
	_, err := s.DB.ExecContext(ctx, q, args...)
	return err
}

var purgeDelete = regexp.MustCompile(`(?s)^DELETE FROM ([a-z_]+) WHERE (.+)$`)

// accountRowsGone: the account's own rows, removed after the short transaction
// of DeleteAccount (ROB-10). The first statements read the members of the
// account (mine), which stay, so the order does not matter for correctness.
var accountRowsGone = append([]string{
	// Own notes (ownnotes.go): the person took their export before
	// deleting; nothing of them stays, not in a band, a takeaway or
	// own_notes_left.
	`DELETE FROM ink_private WHERE member_id IN ` + mine,
	`DELETE FROM margin_notes WHERE member_id IN ` + mine,
	`DELETE FROM own_sounds WHERE member_id IN ` + mine,
	`DELETE FROM song_readings WHERE member_id IN ` + mine,
	`DELETE FROM own_sound_words WHERE member_id IN ` + mine,
	`DELETE FROM own_notes_left WHERE account_id = ?`,
	`UPDATE departures SET takeaway = json_remove(takeaway, '$.eigen_inkt', '$.kanttekeningen') WHERE member_id IN ` + mine + ` AND json_valid(takeaway)`,
	// As when a lid removes a member: their invite links and picture go.
	`DELETE FROM invites WHERE member_id IN ` + mine + ` OR created_by IN ` + mine,
	`DELETE FROM member_avatars WHERE member_id IN ` + mine,
	// The days a quiet spell of mine was told (drift.go): mine only.
	`DELETE FROM quiet_told WHERE member_id IN ` + mine,
	// The kladblok (pad.go): lines for Alleen ik go; band lines stay with the name.
	`DELETE FROM pad_lines WHERE scope = 'me' AND author_id IN ` + mine,
	`DELETE FROM release_saves WHERE account_id=?`,
	`DELETE FROM release_listeners WHERE account_id=?`,
	`DELETE FROM musician_cards WHERE account_id = ?`,
	`DELETE FROM card_follows WHERE account_id = ?`,
	`DELETE FROM events WHERE owner_account = ?`,
	`DELETE FROM invaller_requests WHERE owner_account = ?`,
	`DELETE FROM event_rsvps WHERE account_id = ? AND member_id IS NULL`,
	`UPDATE scene_people SET name='Oud-lid',account_id=NULL WHERE account_id=?`,
	// The Spotify slots, refusal and the playlist ids it made (spotify.go).
	`DELETE FROM spotify_slots WHERE account_id = ?`,
	`DELETE FROM server_settings WHERE key = 'spotify_refused:' || ?`,
	`DELETE FROM provider_playlists WHERE account_id = ?`,
	// The prikbord: my own person posts and saved searches go; a band post stays the band's.
	`DELETE FROM prikbord_posts WHERE account_id = ? AND workspace_id IS NULL`,
	`DELETE FROM prikbord_searches WHERE account_id = ?`,
	// The invallerlijst (invaller.go): my opt-in and every ask and answer of mine.
	`DELETE FROM invaller_optin WHERE account_id = ?`,
	`DELETE FROM dep_jobs WHERE account_id = ?`, // Invalwerk (invalwerk.go)
	`DELETE FROM invaller_instruments WHERE account_id = ?`,
	`DELETE FROM invaller_free WHERE account_id = ?`,
	`DELETE FROM away_ranges WHERE account_id = ?`, // Afwezig (away.go)
	`DELETE FROM invaller_asks WHERE account_id = ?`,
	`DELETE FROM scene_notices WHERE kind = 'inval' AND (account_id = ? OR about_account = ?)`,
	// Nummers die ik ken (repertoire.go): my list and its snapshot.
	`DELETE FROM tunebook WHERE account_id = ?`,
	`DELETE FROM tunebook_snap WHERE account_id = ?`,
	`DELETE FROM tunebook_snap_at WHERE account_id = ?`,
	`DELETE FROM jam_comparisons WHERE account_id = ?`,
	`UPDATE prikbord_reactions SET state = 'withdrawn' WHERE account_id = ? AND state = 'open'`,
	`DELETE FROM push_marks WHERE account_id = ?`,
	// E-mail (mail.go): the address, its watermark and send log.
	`DELETE FROM mail_addresses WHERE account_id = ?`,
	`DELETE FROM mail_marks WHERE account_id = ?`,
	`DELETE FROM mail_sent WHERE account_id = ?`,
	`DELETE FROM account_alerts WHERE account_id = ?`,
	`DELETE FROM account_settings WHERE account_id = ?`,
	`DELETE FROM server_settings WHERE key GLOB 'machine_status:*' AND value=CAST(? AS TEXT)`,
	`DELETE FROM join_requests WHERE account_id = ?`,
	// "Nog eens samen spelen" (samen.go): ticks both ways, pairs,
	// matches, and the bell notices about this person.
	`DELETE FROM samen_ticks WHERE from_account = ? OR to_account = ?`,
	`DELETE FROM samen_pairs WHERE a = ? OR b = ?`,
	`DELETE FROM samen_matches WHERE a = ? OR b = ?`,
	`DELETE FROM scene_notices WHERE kind = 'samen' AND (account_id = ? OR about_account = ?)`,
}, append(momentsGone, tourGone...)...)

// farewellAll ends every current membership of acct (gone: member → band)
// with the person's choices; see DeleteAccount.
func (s *Store) farewellAll(ctx context.Context, tx *sql.Tx, acct int64, bands map[int64]BandFarewell, gone map[int64]int64) error {
	type mem struct {
		id, ws     int64
		tier, name string
	}
	rows, err := tx.QueryContext(ctx, `SELECT id, workspace_id, tier, display_name FROM members WHERE account_id = ? AND removed_at IS NULL`, acct)
	if err != nil {
		return err
	}
	var ms []mem
	for rows.Next() {
		var m mem
		if err := rows.Scan(&m.id, &m.ws, &m.tier, &m.name); err != nil {
			rows.Close()
			return err
		}
		ms, gone[m.id] = append(ms, m), m.ws
	}
	rows.Close()
	seen := map[int64]bool{}
	for _, m := range ms {
		fw, chosen := bands[m.ws]
		seen[m.ws] = true
		if fw.Name != "" && fw.Name != NameKeep && fw.Name != NameOudLid || chosen && m.tier == TierWacht {
			return ErrBadFarewell
		}
		switch {
		case Full(m.tier):
			items, err := inkItems(ctx, tx, m.ws, m.id)
			if err != nil {
				return err
			}
			for song, c := range fw.Ink {
				i := slices.IndexFunc(items, func(it DepartureItem) bool { return it.Song == song })
				if i < 0 || !validChoice(c) {
					return ErrBadFarewell
				}
				items[i].Choice = c
			}
			if _, err := tx.ExecContext(ctx, `DELETE FROM departures WHERE member_id = ?`, m.id); err != nil {
				return err
			}
			var dep int64
			if err := tx.QueryRowContext(ctx, `INSERT INTO departures(workspace_id, member_id, started_by, prev_tier, part, started_at) VALUES (?,?,?,?,'',?) RETURNING id`,
				m.ws, m.id, m.id, m.tier, nowMS()).Scan(&dep); err != nil {
				return err
			}
			for _, it := range items {
				if _, err := tx.ExecContext(ctx, `INSERT INTO departure_items(departure_id, song_id, choice) VALUES (?,?,?)`, dep, it.Song, it.Choice); err != nil {
					return err
				}
			}
			label := PartLabel(m.name, "")
			if fw.Name == NameOudLid {
				label = "Partij van een oud-lid"
			}
			if err := s.finishTx(ctx, tx, m.ws, dep, m.id, label, m.tier, items); err != nil {
				return err
			}
		case len(fw.Ink) > 0:
			return ErrBadFarewell
		}
		if fw.Name == NameOudLid {
			for _, q := range []string{
				`UPDATE members SET display_name = '` + OudLidName + `', personal_for = '' WHERE id = ?`, // also the name on a personal invite (personal.go)
				`UPDATE band_parts SET label = 'Partij van een oud-lid' WHERE member_id = ?`,
				`UPDATE space_bands SET accepted_name = '` + OudLidName + `' WHERE accepted_by = ?`,
			} {
				if _, err := tx.ExecContext(ctx, q, m.id); err != nil {
					return err
				}
			}
		}
	}
	for ws := range bands {
		if !seen[ws] {
			return ErrBadFarewell // not one of the person's bands
		}
	}
	return nil
}

// AccountDeleted reports whether the account was deleted.
func (s *Store) AccountDeleted(ctx context.Context, acct int64) bool {
	var gone bool
	s.DB.QueryRowContext(ctx, `SELECT deleted_at IS NOT NULL FROM accounts WHERE id = ?`, acct).Scan(&gone)
	return gone
}

// ---------- policy pages ----------

// Policies: the operator's pages, served signed out at /{key}.
var Policies = []string{"privacy", "huisregels", "cookies"}

func validPolicy(key string) bool {
	for _, p := range Policies {
		if p == key {
			return true
		}
	}
	return false
}

// ErrPolicy: not one of Policies.
var ErrPolicy = errors.New("unknown policy page")

// PolicyText is the operator's text of a policy page ("" with at 0: the
// built-in template is shown).
func (s *Store) PolicyText(ctx context.Context, key string) (text string, at int64) {
	text = s.Setting(ctx, "policy_"+key)
	fmt.Sscan(s.Setting(ctx, "policy_"+key+"_at"), &at)
	return text, at
}

// SetPolicy saves the operator's text ("" goes back to the template).
func (s *Store) SetPolicy(ctx context.Context, a Actor, key, text string) error {
	if !validPolicy(key) {
		return ErrPolicy
	}
	return s.tx(ctx, func(tx *sql.Tx) error {
		if text == "" {
			if _, err := tx.ExecContext(ctx, `DELETE FROM server_settings WHERE key IN (?, ?)`, "policy_"+key, "policy_"+key+"_at"); err != nil {
				return err
			}
			return s.logTx(ctx, tx, a, "policy_reset", key, "")
		}
		if err := s.setSetting(ctx, tx, "policy_"+key, text); err != nil {
			return err
		}
		if err := s.setSetting(ctx, tx, "policy_"+key+"_at", fmt.Sprint(s.clock())); err != nil {
			return err
		}
		return s.logTx(ctx, tx, a, "policy", key, fmt.Sprintf("%d tekens", len([]rune(text))))
	})
}

// ---------- Probleem melden ----------

// Problem is a member's report to the server admin.
type Problem struct {
	ID      int64  `json:"id"`
	Name    string `json:"name"`
	Note    string `json:"note"`
	Route   string `json:"route"`
	Version string `json:"version"`
	Browser string `json:"browser"`
	Screen  string `json:"screen,omitempty"`
	Errors  string `json:"errors,omitempty"`
	Created int64  `json:"created"`
	Done    int64  `json:"done,omitempty"`
	DoneBy  string `json:"done_by,omitempty"`
	// Reply is the admin's latest answer (S86); it reached the reporter's
	// bell. Reporter says whether the reporter still has an account to
	// receive one.
	Reply    string `json:"reply,omitempty"`
	ReplyBy  string `json:"reply_by,omitempty"`
	ReplyAt  int64  `json:"reply_at,omitempty"`
	Reporter bool   `json:"reporter"`
}

// AddProblem stores a report (already redacted by the server).
func (s *Store) AddProblem(ctx context.Context, acct int64, p Problem) (int64, error) {
	var id int64
	err := s.DB.QueryRowContext(ctx, `INSERT INTO problem_reports(account_id, name, note, route, version, browser, screen, errors, created_at)
		VALUES (?,?,?,?,?,?,?,?,?) RETURNING id`, nullable(acct), p.Name, p.Note, p.Route, p.Version, p.Browser, p.Screen, p.Errors, s.clock()).Scan(&id)
	return id, err
}

// ProblemsToday counts an account's reports of the last 24 hours.
func (s *Store) ProblemsToday(ctx context.Context, acct int64) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM problem_reports WHERE account_id = ? AND created_at > ?`, acct, s.clock()-86400).Scan(&n)
	return n
}

// Problems lists the reports, open ones first, newest first.
func (s *Store) Problems(ctx context.Context) ([]Problem, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, name, note, route, version, browser, screen, errors, created_at, coalesce(done_at, 0), done_by,
		reply, reply_by, coalesce(reply_at, 0), account_id IS NOT NULL AND EXISTS(SELECT 1 FROM accounts a WHERE a.id = account_id AND a.deleted_at IS NULL)
		FROM problem_reports ORDER BY done_at IS NOT NULL, created_at DESC LIMIT 300`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Problem{}
	for rows.Next() {
		var p Problem
		if err := rows.Scan(&p.ID, &p.Name, &p.Note, &p.Route, &p.Version, &p.Browser, &p.Screen, &p.Errors, &p.Created, &p.Done, &p.DoneBy,
			&p.Reply, &p.ReplyBy, &p.ReplyAt, &p.Reporter); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// OpenProblems counts the reports not marked done.
func (s *Store) OpenProblems(ctx context.Context) int {
	var n int
	s.DB.QueryRowContext(ctx, `SELECT count(*) FROM problem_reports WHERE done_at IS NULL`).Scan(&n)
	return n
}

// SetProblemDone marks a report done (or open again).
func (s *Store) SetProblemDone(ctx context.Context, a Actor, id int64, done bool) error {
	return s.tx(ctx, func(tx *sql.Tx) error {
		var at any
		by := ""
		if done {
			at, by = s.clock(), a.Name
		}
		if err := affected(tx.ExecContext(ctx, `UPDATE problem_reports SET done_at = ?, done_by = ? WHERE id = ?`, at, by, id)); err != nil {
			return err
		}
		action := "problem_done"
		if !done {
			action = "problem_open"
		}
		return s.logTx(ctx, tx, a, action, fmt.Sprintf("melding %d", id), "")
	})
}

// ProblemReplyMax bounds an admin's answer to a problem report: one short
// line, not a conversation.
const ProblemReplyMax = 500

// ReplyProblem stores an admin's answer to a report and puts it in the
// reporter's bell (scene notice kind problem, detail the report's id). The
// answer replaces an earlier one; each answer is a new notice. done also
// marks the report handled in the same step. It returns the reporter's
// account (0 when they no longer have one: the answer is kept, nobody is
// told). The audit log keeps that an answer was sent, never its words.
func (s *Store) ReplyProblem(ctx context.Context, a Actor, id int64, text string, done bool) (int64, error) {
	var acct int64
	err := s.tx(ctx, func(tx *sql.Tx) error {
		var owner int64
		if err := tx.QueryRowContext(ctx, `SELECT coalesce(x.id, 0) FROM problem_reports p
			LEFT JOIN accounts x ON x.id = p.account_id AND x.deleted_at IS NULL WHERE p.id = ?`, id).Scan(&owner); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				return ErrNotFound
			}
			return err
		}
		set := `reply = ?, reply_by = ?, reply_at = ?`
		args := []any{text, a.Name, s.clock()}
		if done {
			set += `, done_at = coalesce(done_at, ?), done_by = CASE WHEN done_at IS NULL THEN ? ELSE done_by END`
			args = append(args, s.clock(), a.Name)
		}
		if _, err := tx.ExecContext(ctx, `UPDATE problem_reports SET `+set+` WHERE id = ?`, append(args, id)...); err != nil {
			return err
		}
		if owner != 0 {
			acct = owner
			// One unread answer per report: an earlier unread one is read now.
			if _, err := tx.ExecContext(ctx, `UPDATE scene_notices SET read_at = ? WHERE account_id = ? AND kind = 'problem' AND detail = ? AND read_at IS NULL`, nowMS(), acct, strconv.FormatInt(id, 10)); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `INSERT INTO scene_notices(account_id, kind, what, created_at, detail) VALUES (?, 'problem', 'reply', ?, ?)`, acct, nowMS(), strconv.FormatInt(id, 10)); err != nil {
				return err
			}
		}
		action := "problem_reply"
		if done {
			action = "problem_reply_done"
		}
		return s.logTx(ctx, tx, a, action, fmt.Sprintf("melding %d", id), "")
	})
	if err == nil && acct != 0 {
		s.noticed(acct, 0, 0)
	}
	return acct, err
}

// MyProblem is one of a person's own reports as they see it in Hulp: what
// they wrote, whether it was handled and the admin's answer. Never the
// technical details the admin sees.
type MyProblem struct {
	ID      int64  `json:"id"`
	Note    string `json:"note"`
	Created int64  `json:"created"`
	Done    int64  `json:"done,omitempty"`
	Reply   string `json:"reply,omitempty"`
	ReplyAt int64  `json:"reply_at,omitempty"`
}

// MyProblems lists the account's own reports, newest first.
func (s *Store) MyProblems(ctx context.Context, acct int64) ([]MyProblem, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT id, note, created_at, coalesce(done_at, 0), reply, coalesce(reply_at, 0)
		FROM problem_reports WHERE account_id = ? ORDER BY created_at DESC, id DESC LIMIT 50`, acct)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []MyProblem{}
	for rows.Next() {
		var p MyProblem
		if err := rows.Scan(&p.ID, &p.Note, &p.Created, &p.Done, &p.Reply, &p.ReplyAt); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// ProblemReply is the answer a reporter's bell shows for a report of theirs.
func (s *Store) ProblemReply(ctx context.Context, acct, id int64) string {
	var r string
	s.DB.QueryRowContext(ctx, `SELECT reply FROM problem_reports WHERE id = ? AND account_id = ?`, id, acct).Scan(&r)
	return r
}

// ---------- server health ----------

// BandUsage is a band's bytes on disk, as the database counts them.
type BandUsage struct {
	ID         int64  `json:"id"`
	Name       string `json:"name"`
	Recordings int64  `json:"recordings"`
	Media      int64  `json:"media"`
}

// Usage lists every band's recordings and media bytes, biggest first.
func (s *Store) Usage(ctx context.Context) ([]BandUsage, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT w.id, w.name,
		coalesce((SELECT sum(size) FROM recordings r WHERE r.workspace_id = w.id), 0) AS rec,
		coalesce((SELECT sum(max(bytes, size)) FROM media m WHERE m.workspace_id = w.id), 0) AS med
		FROM workspaces w ORDER BY rec + med DESC, w.name COLLATE NOCASE`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []BandUsage{}
	for rows.Next() {
		var u BandUsage
		if err := rows.Scan(&u.ID, &u.Name, &u.Recordings, &u.Media); err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// DBFile is the main database file's path ("" for an in-memory database).
func (s *Store) DBFile(ctx context.Context) string {
	var seq int
	var name, file string
	s.DB.QueryRowContext(ctx, `PRAGMA database_list`).Scan(&seq, &name, &file)
	return file
}

// DBBytes is the database's size by its pages (without the WAL).
func (s *Store) DBBytes(ctx context.Context) int64 {
	var pages, size int64
	s.DB.QueryRowContext(ctx, `PRAGMA page_count`).Scan(&pages)
	s.DB.QueryRowContext(ctx, `PRAGMA page_size`).Scan(&size)
	return pages * size
}
