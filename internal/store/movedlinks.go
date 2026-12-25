package store

import (
	"context"
	"database/sql"
	"time"

	"github.com/stronk-dev/akkoord/internal/invite"
)

// The old links of a band that moved away (DESIGN §9f; the band leader's
// decision of 25 Dec 2026, "Mail wacht, links uitleggen"). At the release
// the hash of every link token the band had is kept in band_moved_links, so
// an old link explains where the band went also after the band's rows were
// deleted: a link held by people outside the band for 90 days (the public
// period), a members' own link for 12 months (the members' period). A kept
// hash opens nothing; it only lets this server recognise a link it issued.

// Link kinds a moved band's old secret links are looked up by.
const (
	LinkInvite   = "invite"
	LinkShare    = "share"
	LinkLesson   = "lesbrief"
	LinkGig      = "optreden"
	LinkPlot     = "podiumplan"
	LinkCalendar = "cal"
	LinkWatch    = "kijken"
	LinkSecret   = "geheim"      // a release's secret listening link
	LinkConsent  = "toestemming" // a photo consent link
	LinkRound    = "prik"        // a date round's group or personal link, a date's group link
	LinkVote     = "stemmen"     // a song proposal's group link
)

// membersLink: the kinds only members of the band hold (their calendar
// feed, the group chat's date and vote links); the rest went to people
// outside the band.
var membersLink = map[string]bool{LinkCalendar: true, LinkRound: true, LinkVote: true}

// movedLinkHash is the hash a token of kind is kept under: the same hash
// the band's own table stores, so it can be copied at the release.
func movedLinkHash(kind, token string) []byte {
	switch kind {
	case LinkInvite:
		token, _ = invite.Canon(token)
	case LinkConsent:
		return []byte(photoCodeHash(token))
	}
	return HashToken(token)
}

type keptLink struct {
	kind string
	hash []byte
}

// derivedLinks are the band's links that are computed, not stored: the
// group link of every date still to come and of every open song proposal,
// and the key of every kijken link (stored in plain). Read before the
// release's transaction (the MAC secret may have to be made).
func (s *Store) derivedLinks(ctx context.Context, ws int64) []keptLink {
	var out []keptLink
	collect := func(q string, f func(id int64, key string)) {
		rows, err := s.DB.QueryContext(ctx, q, ws)
		if err != nil {
			return
		}
		type row struct {
			id  int64
			key string
		}
		var all []row
		for rows.Next() {
			var r row
			if rows.Scan(&r.id, &r.key) == nil {
				all = append(all, r)
			}
		}
		rows.Close()
		for _, r := range all {
			f(r.id, r.key)
		}
	}
	collect(`SELECT id, '' FROM events WHERE workspace_id = ? AND state != 'geschrapt' AND day >= date('now', '-1 day')`, func(id int64, _ string) {
		out = append(out, keptLink{LinkRound, HashToken("a" + s.groupToken(ctx, "a", id))})
	})
	collect(`SELECT id, '' FROM conversations WHERE workspace_id = ? AND kind IN ('add', 'drop') AND closed_at IS NULL AND decision_json IS NULL`, func(id int64, _ string) {
		out = append(out, keptLink{LinkVote, HashToken(s.groupToken(ctx, "s", id))})
	})
	collect(`SELECT 0, l.key FROM watch_links l JOIN events e ON e.id = l.event_id WHERE e.workspace_id = ?`, func(_ int64, key string) {
		out = append(out, keptLink{LinkWatch, HashToken(key)})
	})
	return out
}

// keepMovedLinksTx copies the hash of every link of band ws into
// band_moved_links for move: outside links until publicUntil, members'
// links until membersUntil.
func keepMovedLinksTx(ctx context.Context, tx *sql.Tx, ws int64, move string, publicUntil, membersUntil int64, derived []keptLink) error {
	stored := []struct{ kind, q string }{
		{LinkInvite, `SELECT token_hash FROM invites WHERE workspace_id = ?1`},
		{LinkShare, `SELECT token_hash FROM share_links WHERE workspace_id = ?1`},
		{LinkLesson, `SELECT token_hash FROM lesson_brief_links WHERE workspace_id = ?1`},
		{LinkGig, `SELECT token_hash FROM event_brief_links WHERE workspace_id = ?1`},
		{LinkPlot, `SELECT token_hash FROM stage_plot_links WHERE workspace_id = ?1`},
		{LinkSecret, `SELECT l.token_hash FROM release_links_secret l JOIN releases r ON r.id = l.release_id WHERE r.workspace_id = ?1`},
		{LinkConsent, `SELECT CAST(code_hash AS BLOB) FROM photo_asks WHERE workspace_id = ?1`},
		{LinkCalendar, `SELECT token_hash FROM calendar_feeds WHERE workspace_id = ?1`},
		{LinkRound, `SELECT token_hash FROM date_rounds WHERE workspace_id = ?1 AND token_hash IS NOT NULL
			UNION ALL SELECT p.token_hash FROM date_round_people p JOIN date_rounds r ON r.id = p.round_id WHERE r.workspace_id = ?1`},
	}
	put := func(kind string, hash []byte) error {
		until, members := publicUntil, 0
		if membersLink[kind] {
			until, members = membersUntil, 1
		}
		_, err := tx.ExecContext(ctx, `INSERT INTO band_moved_links(kind, token_hash, move, members, until) VALUES (?,?,?,?,?)
			ON CONFLICT(kind, token_hash) DO UPDATE SET move = excluded.move, members = excluded.members, until = excluded.until`, kind, hash, move, members, until)
		return err
	}
	for _, k := range stored {
		rows, err := tx.QueryContext(ctx, k.q, ws)
		if err != nil {
			return err
		}
		var hashes [][]byte
		for rows.Next() {
			var h []byte
			if err := rows.Scan(&h); err != nil {
				rows.Close()
				return err
			}
			if len(h) > 0 {
				hashes = append(hashes, h)
			}
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		for _, h := range hashes {
			if err := put(k.kind, h); err != nil {
				return err
			}
		}
	}
	for _, d := range derived {
		if err := put(d.kind, d.hash); err != nil {
			return err
		}
	}
	return nil
}

// MovedLink says where the band an old secret link belonged to went, while
// that link's period runs (also after the band's rows were deleted): such a
// link answers the moved page and grants nothing. Target is named for an
// outside link only when the band chose public redirects; for a members'
// link (Members true) it is the new server, as a signed-in former member
// is told.
func (s *Store) MovedLink(ctx context.Context, kind, token string) (MovedTo, bool) {
	var mv MovedTo
	if token == "" {
		return mv, false
	}
	var members bool
	var target sql.NullString
	var peer string
	err := s.DB.QueryRowContext(ctx, `SELECT l.move, l.members, coalesce(t.band, ''), t.target_origin, m.peer_origin
		FROM band_moved_links l JOIN band_moves m ON m.move = l.move LEFT JOIN band_tombstones t ON t.move = l.move
		WHERE l.kind = ? AND l.token_hash = ? AND l.until > ? AND m.role = 'source' AND m.state IN ('released', 'wiped')`,
		kind, movedLinkHash(kind, token), s.clock()).Scan(&mv.Move, &members, &mv.Band, &target, &peer)
	if err != nil {
		return MovedTo{}, false
	}
	mv.Members = members
	switch {
	case members && peer != "":
		mv.Target = peer
	case target.Valid:
		mv.Target = target.String
	}
	if mv.Target != "" {
		mv.Resolver = "/verhuisd/" + mv.Move
	}
	return mv, true
}

// sweepMovedLinks forgets the kept hashes whose period ended: the link is
// then an ordinary 404.
func sweepMovedLinks(ctx context.Context, q interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}, now int64) error {
	_, err := q.ExecContext(ctx, `DELETE FROM band_moved_links WHERE until <= ?`, now)
	return err
}

// movedLinkPeriods are the two periods, from the release.
func movedLinkPeriods(at int64) (public, members int64) {
	return at + int64(MovePublicFor/time.Second), at + int64(MoveMembersFor/time.Second)
}
