package store

import (
	"cmp"
	"context"
	"database/sql"
	"slices"
	"strings"
	"unicode"
)

// Sinds je laatste keer (W31, A1 3D, F8): the parts of the catch-up that are
// about me rather than about the band. All derived, nothing to keep up:
//
//   - a song changed since I last played it: the last time I practised it
//     (practice_log) or came to a confirmed date that had it on its set or
//     in Gespeeld (my answer kan for that day part). A date I did not answer
//     or could not come to does not count, so a missed rehearsal never hides
//     what changed there. A song I never played is not listed (new songs
//     come in as band changes). Only changes by someone else count;
//   - an open remark for my part (G25 B4): a part of the song's Bezetting I
//     play, by label or instrument, not Klaar, not mine, read through the
//     song's remark layer (SongRemarks), so a take remark shows only while
//     I may see the take;
//   - the dates that wait for my answer (MyOpenAgenda, the asked rule).
//
// Songs and remarks are news: Gezien reads them (a song comes back when it
// changes again, its lines marked from the last time I played it). Dates
// leave only when answered.

// songChanges appends the songs changed since m last played them.
func (c *Catchup) songChanges(ctx context.Context, tx *sql.Tx, m Member, today string) error {
	rows, err := tx.QueryContext(ctx, `WITH plays(song, t, day, via) AS (
  SELECT song_id, at, date(at, 'unixepoch', 'localtime'), 'oefenen' FROM practice_log
   WHERE workspace_id = ?1 AND member_id = ?2 AND song_id IS NOT NULL
  UNION ALL
  SELECT CAST(json_extract(i.value, '$.song') AS INTEGER), unixepoch(e.day, '+1 day'), e.day, e.kind
   FROM events e JOIN setlists l ON l.id = e.setlist_id AND l.workspace_id = e.workspace_id
   JOIN json_each(l.body_json, '$.items') i
   JOIN availability a ON a.member_id = ?2 AND a.day = e.day AND a.part = e.part AND a.answer = 'kan'
   WHERE e.workspace_id = ?1 AND e.state = 'bevestigd' AND e.day < ?3 AND json_extract(i.value, '$.song') IS NOT NULL
  UNION ALL
  SELECT ps.song_id, unixepoch(p.day, '+1 day'), p.day, p.kind FROM played p JOIN played_songs ps ON ps.played_id = p.id
   JOIN events e ON e.id = p.event_id AND e.workspace_id = p.workspace_id
   JOIN availability a ON a.member_id = ?2 AND a.day = e.day AND a.part = e.part AND a.answer = 'kan'
   WHERE p.workspace_id = ?1 AND p.day < ?3
), last AS (SELECT song, max(t) AS t, day, via FROM plays GROUP BY song)
SELECT s.id, s.title, s.head_revision_id, h.created_at * 1000, l.day, l.via,
  coalesce((SELECT max(v.id) FROM revisions v WHERE v.song_id = s.id AND v.created_at <= l.t), 0),
  coalesce((SELECT bm.display_name FROM revisions v JOIN members bm ON bm.id = v.author_id
    WHERE v.song_id = s.id AND v.created_at > l.t AND v.author_id IS NOT ?2 ORDER BY v.id DESC LIMIT 1), '')
FROM last l JOIN songs s ON s.id = l.song AND s.workspace_id = ?1 AND s.deleted_at IS NULL AND s.status != 'nietmeer'
JOIN revisions h ON h.id = s.head_revision_id
WHERE EXISTS (SELECT 1 FROM revisions v WHERE v.song_id = s.id AND v.created_at > max(l.t, ?4) AND v.author_id IS NOT ?2)
ORDER BY h.created_at DESC, s.id DESC`, m.Workspace.ID, m.ID, today, c.Since/1000)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		it := BandChange{Kind: "song"}
		if err := rows.Scan(&it.Song, &it.Title, &it.Head, &it.At, &it.Day, &it.Via, &it.Base, &it.By); err != nil {
			return err
		}
		if it.Base != 0 && it.Base != it.Head {
			c.Items = append(c.Items, it)
		}
	}
	return rows.Err()
}

// remarkWord: a part's label or instrument as a word to compare (the client's
// normWord in music/instruments.ts).
func remarkWord(s string) string {
	s = strings.ReplaceAll(strings.ToLower(s), "’", "'")
	return strings.Join(strings.FieldsFunc(s, func(r rune) bool {
		return !(unicode.IsLetter(r) || unicode.IsNumber(r) || r == '-' || r == '\'')
	}), " ")
}

// myParts: the labels and instruments of the parts of song that m plays in
// the band's Bezetting.
func myParts(plan *rolePlan, m Member, song int64) map[string]bool {
	out := map[string]bool{}
	sv, ok := plan.songs[song]
	if !ok {
		return out
	}
	for _, p := range plan.resolve(SongRoleTarget{Song: song, Version: sv.band}).Parts {
		if assignedTo(p, m.ID) {
			for _, w := range []string{p.Label, p.Instrument} {
				if w = remarkWord(w); w != "" {
					out[w] = true
				}
			}
		}
	}
	return out
}

// remarkSongsSQL: songs with an open remark for a part, not written by ?2:
// on the song's own conversations and section threads, or on its takes.
const remarkSongsSQL = `WITH open AS (SELECT x.conversation_id AS conv FROM messages x
  WHERE x.workspace_id = ?1 AND x.role != '' AND x.done_at IS NULL AND x.parent_id IS NULL AND x.deleted = 0 AND x.author_id IS NOT ?2)
SELECT c.song_id FROM open o JOIN conversations c ON c.id = o.conv WHERE c.song_id IS NOT NULL
UNION
SELECT r.song_id FROM open o JOIN conversations c ON c.id = o.conv JOIN recordings r ON r.id = c.recording_id WHERE r.song_id IS NOT NULL
UNION
SELECT CAST(json_extract(j.value, '$.song') AS INTEGER) FROM open o JOIN conversations c ON c.id = o.conv JOIN recordings r ON r.id = c.recording_id,
  json_each(CASE WHEN json_valid(r.chapters_json) THEN r.chapters_json ELSE '[]' END) j WHERE json_extract(j.value, '$.song') IS NOT NULL`

// catchupRemarks: the open remarks for m's parts, newest first. At is when
// it was written (unix ms); the caller keeps those since the last Gezien.
func (s *Store) catchupRemarks(ctx context.Context, m Member) ([]BandChange, error) {
	type cand struct {
		song  int64
		parts map[string]bool
	}
	var cands []cand
	err := s.snapshot(ctx, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx, remarkSongsSQL, m.Workspace.ID, m.ID)
		if err != nil {
			return err
		}
		var songs []int64
		for rows.Next() {
			var id int64
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return err
			}
			songs = append(songs, id)
		}
		rows.Close()
		if err := rows.Err(); err != nil || len(songs) == 0 {
			return err
		}
		plan := &rolePlan{}
		if err := plan.load(ctx, tx, m, SongRoleTarget{}); err != nil {
			return err
		}
		for _, id := range songs {
			if ps := myParts(plan, m, id); len(ps) > 0 {
				cands = append(cands, cand{id, ps})
			}
		}
		return nil
	})
	if err == ErrForbidden {
		return nil, nil // the transaction answers for the tier
	}
	if err != nil {
		return nil, err
	}
	var out []BandChange
	for _, c := range cands {
		layer, err := s.SongRemarks(ctx, m, c.song)
		if err == ErrNotFound {
			continue
		}
		if err != nil {
			return nil, err
		}
		title := ""
		if doc, err := s.Song(ctx, m.Workspace.ID, c.song); err == nil {
			title = doc.Title
		}
		for _, r := range layer.Items {
			if r.Mine || r.Deleted || r.Hidden || r.Parent != 0 || r.State == RemarkDone || r.Role == "" || !c.parts[remarkWord(r.Role)] {
				continue
			}
			it := BandChange{Kind: "remark", SongRoleTarget: SongRoleTarget{Song: c.song}, SongTitle: title, Title: clip(r.Body, 80),
				Label: r.Role, By: r.AuthorName, Message: r.ID, Thread: r.Conv, Recording: r.Rec, At: r.CreatedAt}
			if r.Rec != 0 && r.At != nil {
				it.Start = *r.At
			}
			out = append(out, it)
		}
	}
	slices.SortStableFunc(out, func(a, b BandChange) int { return cmp.Or(cmp.Compare(b.At, a.At), cmp.Compare(b.Message, a.Message)) })
	return out, nil
}

// catchupWaiting: the dates of this band that wait for m's answer.
func (s *Store) catchupWaiting(ctx context.Context, m Member) ([]AgendaAsk, error) {
	asks, err := s.MyOpenAgenda(ctx, m.Account, s.nowTime().Format("2006-01-02"))
	if err != nil {
		return nil, err
	}
	slug := m.Workspace.Slug
	if slug == "" {
		s.DB.QueryRowContext(ctx, `SELECT coalesce(slug, '') FROM workspaces WHERE id = ?`, m.Workspace.ID).Scan(&slug)
	}
	out := []AgendaAsk{}
	for _, a := range asks {
		if slug != "" && a.Slug == slug {
			out = append(out, a)
		}
	}
	return out, nil
}
