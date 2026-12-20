package store

import (
	"context"
	"encoding/json"
)

// The band's loop on the start page (UX §4ao, Muziek maken): two small reads
// the start composer cannot make through a band route.

// MyRoles: the member's own roles in their band (Jij in {band}).
func (s *Store) MyRoles(ctx context.Context, member int64) (MemberRoles, error) {
	return memberRoles(ctx, s.DB, member)
}

// LoopTake: an unread recording with a chapter of one of the songs asked for.
type LoopTake struct {
	ID   int64
	Song int64
	Day  string
}

// UnreadTakeOf: the newest recording the viewer may hear and has not opened,
// that holds one of songs (a take of that song, or a session with a chapter
// for it). Same gates as LatestUnreadRecordings. Nil when there is none.
func (s *Store) UnreadTakeOf(ctx context.Context, ws, viewer int64, songs []int64) (*LoopTake, error) {
	if len(songs) == 0 {
		return nil, nil
	}
	want := map[int64]int{}
	for i, id := range songs {
		if _, ok := want[id]; !ok {
			want[id] = i
		}
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT r.id, coalesce(r.day, ''), coalesce(r.song_id, 0), r.chapters_json FROM recordings r
		WHERE r.workspace_id = ?1 AND r.parent_id IS NULL AND `+visibleSQL("?2")+` AND `+unreadSQL+`
		ORDER BY coalesce(r.shared_at, r.created_at) DESC, r.id DESC LIMIT 40`, ws, viewer)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var t LoopTake
		var song int64
		var chapters string
		if err := rows.Scan(&t.ID, &t.Day, &song, &chapters); err != nil {
			return nil, err
		}
		var cs []struct {
			Song int64 `json:"song"`
		}
		json.Unmarshal([]byte(chapters), &cs)
		best := -1
		for _, c := range append(cs, struct {
			Song int64 `json:"song"`
		}{song}) {
			if i, ok := want[c.Song]; ok && c.Song != 0 && (best < 0 || i < want[t.Song]) {
				best, t.Song = i, c.Song
			}
		}
		if best >= 0 {
			return &t, nil
		}
	}
	return nil, rows.Err()
}
