package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"

	"github.com/stronk-dev/akkoord/internal/scat"
)

// A Leerlijst from one gig (E91, DESIGN §10.2b): a lid hands a stand-in
// exactly that event's set, in set order over every set. Each song then
// carries its slot in the set (which set, the key the set plays it in, capo,
// version and that version's reference take). The slot is read from the
// current setlist at every read, so it never goes stale and nothing is
// stored beyond the list's event.

// learnSlot is one song's first place in a set.
type learnSlot struct {
	set       int // 1-based, counting breaks between songs
	transpose int
	capo      int
	version   int64
}

// setSlots reads a setlist body: the songs in order (each once) and their
// first slot. sets: how many sets the body has (breaks between songs).
func setSlots(body string) (order []int64, slots map[int64]learnSlot, sets int) {
	var b struct {
		Items []struct {
			Song      int64 `json:"song"`
			Version   int64 `json:"version"`
			Break     bool  `json:"break"`
			Transpose int   `json:"transpose"`
			Capo      int   `json:"capo"`
		} `json:"items"`
	}
	json.Unmarshal([]byte(body), &b)
	slots = map[int64]learnSlot{}
	set, pending := 1, false // pending: a break after a song, waiting for the next song
	for _, it := range b.Items {
		if it.Break {
			pending = len(order) > 0
			continue
		}
		if it.Song <= 0 {
			continue
		}
		if pending {
			set++
			pending = false
		}
		if _, ok := slots[it.Song]; ok {
			continue
		}
		slots[it.Song] = learnSlot{set: set, transpose: it.Transpose, capo: it.Capo, version: it.Version}
		order = append(order, it.Song)
	}
	return order, slots, set
}

// eventSet: the setlist of one event of the band and its body. ErrNotFound:
// no such event; ErrNoSet: cancelled, or no set.
func (s *Store) eventSet(ctx context.Context, ws, event int64) (set int64, body string, err error) {
	var state string
	err = s.DB.QueryRowContext(ctx, `SELECT e.state, coalesce(l.id, 0), coalesce(l.body_json, '') FROM events e
		LEFT JOIN setlists l ON l.id = e.setlist_id AND l.workspace_id = e.workspace_id
		WHERE e.id = ? AND e.workspace_id = ?`, event, ws).Scan(&state, &set, &body)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, "", ErrNotFound
	}
	if err != nil {
		return 0, "", err
	}
	if state == "geschrapt" || set == 0 {
		return 0, "", ErrNoSet
	}
	return set, body, nil
}

// LearnSongsOfEvent: the songs of one event's set, in set order over every
// set, each once, deleted songs left out. ErrNoSet when there is nothing.
func (s *Store) LearnSongsOfEvent(ctx context.Context, ws, event int64) ([]int64, error) {
	_, body, err := s.eventSet(ctx, ws, event)
	if err != nil {
		return nil, err
	}
	order, _, _ := setSlots(body)
	var songs []int64
	for _, song := range order {
		if s.songInWorkspace(ctx, ws, song) == nil {
			songs = append(songs, song)
		}
	}
	if len(songs) == 0 {
		return nil, ErrNoSet
	}
	return songs, nil
}

// comingSets: the bodies of the sets a list can be about: the list's own
// event first (also once it has passed), then the band's coming gigs in
// gig order (as LearnSongs reads them).
func (s *Store) comingSets(ctx context.Context, ws, event int64, today string) (first int64, bodies []string) {
	if event != 0 {
		if set, body, err := s.eventSet(ctx, ws, event); err == nil {
			first, bodies = set, append(bodies, body)
		}
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT l.body_json FROM events e JOIN setlists l ON l.id = e.setlist_id AND l.workspace_id = e.workspace_id
		WHERE e.workspace_id = ? AND e.kind = 'optreden' AND e.state != 'geschrapt' AND e.day >= ? AND e.id != ? ORDER BY e.day, e.part = 'avond', e.id`, ws, today, event)
	if err != nil {
		return first, bodies
	}
	defer rows.Close()
	for rows.Next() {
		var body string
		if rows.Scan(&body) == nil {
			bodies = append(bodies, body)
		}
	}
	return first, bodies
}

// addSlots fills each item's slot: from the list's event set first, else
// from the first coming gig that plays it. A song in none of them is no
// longer on a set (InSet false). Setlist is the event's set, for links.
func (s *Store) addSlots(ctx context.Context, ws int64, l *LearnList, today string) {
	set, bodies := s.comingSets(ctx, ws, l.Event, today)
	l.Setlist = set
	type found struct {
		slot  learnSlot
		multi bool
	}
	at := map[int64]found{}
	for _, body := range bodies {
		_, slots, sets := setSlots(body)
		for song, slot := range slots {
			if _, ok := at[song]; !ok {
				at[song] = found{slot, sets > 1}
			}
		}
	}
	for i := range l.Items {
		it := &l.Items[i]
		f, ok := at[it.Song]
		if !ok {
			continue
		}
		it.InSet = true
		if f.multi {
			it.SetNo = f.slot.set
		}
		it.Capo = f.slot.capo
		key := it.Key
		if v := f.slot.version; v != 0 && v != it.Song {
			var name, vkey string
			if s.DB.QueryRowContext(ctx, `SELECT version_name, key FROM songs WHERE id = ? AND version_of = ? AND workspace_id = ? AND deleted_at IS NULL`, v, it.Song, ws).Scan(&name, &vkey) == nil {
				it.Version, it.VersionName = v, name
				if vkey != "" {
					key = vkey
				}
				var ref int64
				if s.DB.QueryRowContext(ctx, `SELECT recording_id FROM song_refs WHERE workspace_id = ? AND song_id = ?`, ws, v).Scan(&ref) == nil && ref != 0 {
					it.Reference = ref
				}
			}
		}
		it.SlotKey = scat.TransposeKey(key, f.slot.transpose)
	}
}

// learnChanged: is the list behind its sets? A song of the event's set is
// missing from the list, or an open song is on no coming set any more.
func (s *Store) learnChanged(ctx context.Context, ws int64, l LearnList, today string) bool {
	if l.Event == 0 {
		return false
	}
	_, bodies := s.comingSets(ctx, ws, l.Event, today)
	if len(bodies) == 0 {
		return false
	}
	onSet := map[int64]bool{}
	for _, body := range bodies {
		order, _, _ := setSlots(body)
		for _, song := range order {
			onSet[song] = true
		}
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT i.song_id, i.done_at IS NOT NULL FROM work_items i JOIN songs s ON s.id = i.song_id AND s.deleted_at IS NULL WHERE i.learn_list = ?`, l.ID)
	if err != nil {
		return false
	}
	onList := map[int64]bool{}
	behind := false
	for rows.Next() {
		var song int64
		var done bool
		if rows.Scan(&song, &done) != nil {
			continue
		}
		onList[song] = true
		if !done && !onSet[song] {
			behind = true
		}
	}
	rows.Close()
	if behind {
		return true
	}
	// Only the event's own set must be on the list whole (bodies[0] when it has one).
	if set, body, err := s.eventSet(ctx, ws, l.Event); err == nil && set != 0 {
		order, _, _ := setSlots(body)
		for _, song := range order {
			if !onList[song] && s.songInWorkspace(ctx, ws, song) == nil {
				return true
			}
		}
	}
	return false
}
