package store

import (
	"context"
	"database/sql"
	"strings"
)

// Achter de hand (W74, I15; DESIGN §4 "Achter de hand"; migration
// band_reserve): the band's one reserve list. A song there is one the band
// can play when the evening needs it and that is not on the fixed set: band
// data beside the song, like its labels, so no revision (AGENTS rules 3 and
// 4 untouched). Any member who plays (lid or invaller; aanhang reaches no
// setlist route) puts a song there or takes it off, with their name and the
// day shown: there is no silent "liever niet". Akkoord never adds or removes
// a song by itself. Never on public pages or share codes; in the band's move.

// ReserveSong is one song of the band's reserve list: who put it there (""
// when that member is gone) and when (unix ms).
type ReserveSong struct {
	Song int64  `json:"song"`
	By   string `json:"by,omitempty"`
	At   int64  `json:"at"`
}

// Reserve lists the band's reserve, oldest first; songs in the trash and
// arrangements (a version row never carries the mark) are left out.
func (s *Store) Reserve(ctx context.Context, ws int64) ([]ReserveSong, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT r.song_id, coalesce(m.display_name, ''), r.created_at
		FROM band_reserve r JOIN songs s ON s.id = r.song_id LEFT JOIN members m ON m.id = r.member_id
		WHERE s.workspace_id = ? AND s.deleted_at IS NULL AND s.version_of IS NULL ORDER BY r.created_at, r.song_id`, ws)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ReserveSong{}
	for rows.Next() {
		var x ReserveSong
		if err := rows.Scan(&x.Song, &x.By, &x.At); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

// SetReserve puts a song of the band on its reserve list (on) or takes it
// off. Putting it there twice keeps the first name and day. ErrNotFound when
// the song is not a live song of this band.
func (s *Store) SetReserve(ctx context.Context, m Member, song int64, on bool) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := labelSong(ctx, tx, m.Workspace.ID, song); err != nil {
		return err
	}
	if on {
		_, err = tx.ExecContext(ctx, `INSERT INTO band_reserve(song_id, member_id, created_at) VALUES (?,?,?) ON CONFLICT DO NOTHING`, song, m.ID, nowMS())
	} else {
		_, err = tx.ExecContext(ctx, `DELETE FROM band_reserve WHERE song_id = ?`, song)
	}
	if err != nil {
		return err
	}
	return tx.Commit()
}

// moveReserve: a merged song's mark joins the song it now belongs to (the
// old row keeps its own, for an undo), like its labels.
func moveReserve(ctx context.Context, tx *sql.Tx, into, from int64) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO band_reserve(song_id, member_id, created_at) SELECT ?, member_id, created_at FROM band_reserve WHERE song_id = ? ON CONFLICT DO NOTHING`, into, from)
	return err
}

// SubWorklist is an invaller on a gig's line-up with the songs of their
// werklijst (M44, A2 BC-9): Podium marks the reserve songs they did not
// prepare (I15 risk 5).
type SubWorklist struct {
	Name  string  `json:"name"`
	Songs []int64 `json:"songs"`
}

// SubWorklists reads the invallers of the gig set belongs to (one set per
// gig, M18; a cancelled gig counts as none) from its line-up as it stands on
// the night (StageLineup: a part someone took over counts that player), each
// with every song on their werklijst, done or not. None when the set has no
// gig or the gig no invaller. A substitute found outside the band has no
// werklijst and is left out.
func (s *Store) SubWorklists(ctx context.Context, ws, set int64) ([]SubWorklist, error) {
	gigs, err := s.SetGigs(ctx, ws, set)
	if err != nil || len(gigs[set]) == 0 {
		return []SubWorklist{}, err
	}
	members, err := s.Members(ctx, ws)
	if err != nil {
		return nil, err
	}
	states, err := s.StageLineup(ctx, ws, gigs[set][0].ID, members)
	if err != nil {
		return nil, err
	}
	byID := map[int64]Member{}
	for _, m := range members {
		byID[m.ID] = m
	}
	out := []SubWorklist{}
	seen := map[int64]bool{}
	for _, st := range states {
		id := st.Member
		if st.By != 0 {
			id = st.By
		}
		m, ok := byID[id]
		if !ok || m.Tier != TierInvaller || seen[id] || st.State == SlotSub {
			continue
		}
		seen[id] = true
		name := m.DisplayName
		if f := strings.Fields(name); len(f) > 0 {
			name = f[0]
		}
		w := SubWorklist{Name: name, Songs: []int64{}}
		rows, err := s.DB.QueryContext(ctx, `SELECT DISTINCT song_id FROM work_items WHERE member_id = ? AND workspace_id = ? AND song_id IS NOT NULL ORDER BY song_id`, id, ws)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var sid int64
			if err := rows.Scan(&sid); err != nil {
				rows.Close()
				return nil, err
			}
			w.Songs = append(w.Songs, sid)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return nil, err
		}
		out = append(out, w)
	}
	return out, nil
}
