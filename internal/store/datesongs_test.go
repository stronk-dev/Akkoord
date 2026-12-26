package store

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

// The songs of a date (M23, leader 25 Dec "Programma telt mee"): the date's
// own set, else its rehearsal programme in order with its sections; topics
// are no songs. The derived status reads the programme too: a band that only
// rehearses sees its programme songs on Instuderen.
func TestDateSongsProgrammeCounts(t *testing.T) {
	ctx := context.Background()
	conn, err := dbtest.Open(ctx, filepath.Join(t.TempDir(), "dates.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	s := &Store{DB: conn}
	ws, _ := s.CreateWorkspace(ctx, "De Kade")
	other, _ := s.CreateWorkspace(ctx, "Ander")
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := s.DB.Exec(q, args...); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	for id, title := range map[int64]string{1: "Havenlicht", 2: "Lantaarn", 3: "Slotlied", 4: "Op de set"} {
		exec(`INSERT INTO songs(id, workspace_id, title, status) VALUES(?, ?, ?, 'uitzoeken')`, id, ws, title)
	}
	exec(`INSERT INTO setlists(id, workspace_id, name, body_json) VALUES(1, ?, 'Set', '{"items":[{"song":4}]}')`, ws)
	// Rehearsal 1 (to come): a programme only. Rehearsal 2: a set and a programme (the set counts).
	exec(`INSERT INTO events(id, workspace_id, day, part, kind, state) VALUES(1, ?, '2026-12-30', 'avond', 'repetitie', 'bevestigd')`, ws)
	exec(`INSERT INTO events(id, workspace_id, day, part, kind, setlist_id, state) VALUES(2, ?, '2027-01-06', 'avond', 'repetitie', 1, 'bevestigd')`, ws)
	exec(`INSERT INTO events(id, workspace_id, day, part, kind, state) VALUES(3, ?, '2027-01-13', 'avond', 'repetitie', 'bevestigd')`, ws)
	exec(`INSERT INTO agendas(event_id, workspace_id, body_json) VALUES(1, ?, '{"items":[{"id":"a","song":2,"section":"Refrein"},{"id":"b","topic":"Merch"},{"id":"c","song":1,"done":true},{"id":"d","song":2,"section":"Brug"}]}')`, ws)
	exec(`INSERT INTO agendas(event_id, workspace_id, body_json) VALUES(2, ?, '{"items":[{"id":"a","song":3}]}')`, ws)

	l, err := s.DateSongs(ctx, ws, 1)
	if err != nil || l.Source != "programma" || l.Set != 0 || len(l.Songs) != 3 ||
		l.Songs[0] != (DateSong{Song: 2, Section: "Refrein"}) || l.Songs[1] != (DateSong{Song: 1, Done: true}) || l.Songs[2] != (DateSong{Song: 2, Section: "Brug"}) {
		t.Fatalf("programme in order with sections, no topic: %+v %v", l, err)
	}
	if l, err := s.DateSongs(ctx, ws, 2); err != nil || l.Source != "set" || l.Set != 1 || len(l.Songs) != 1 || l.Songs[0].Song != 4 {
		t.Fatalf("a set wins over the programme: %+v %v", l, err)
	}
	if l, err := s.DateSongs(ctx, ws, 3); err != nil || l.Source != "" || len(l.Songs) != 0 {
		t.Fatalf("nothing yet: %+v %v", l, err)
	}
	if _, err := s.DateSongs(ctx, other, 1); err != ErrNotFound {
		t.Fatalf("another band's date: %v", err)
	}
	// The many-dates reading agrees.
	rows, err := s.DB.Query(`SELECT event_id, song_id, section, setlist_id, done FROM (`+dateSongsSQL("?")+`) ORDER BY event_id, setlist_id DESC, pos`, ws, ws)
	if err != nil {
		t.Fatal(err)
	}
	var got []DateSong
	var evs []int64
	for rows.Next() {
		var ev, set int64
		var d DateSong
		rows.Scan(&ev, &d.Song, &d.Section, &set, &d.Done)
		evs, got = append(evs, ev), append(got, d)
	}
	rows.Close()
	if len(got) != 4 || evs[3] != 2 || got[3].Song != 4 || got[0].Section != "Refrein" || !got[1].Done {
		t.Fatalf("dateSongsSQL: %v %+v", evs, got)
	}

	// The derived status: on the programme of a date to come is Instuderen, named as the programme.
	why, err := s.SyncSongStatus(ctx, ws, "2026-12-22")
	if err != nil {
		t.Fatal(err)
	}
	var st string
	s.DB.QueryRow(`SELECT status FROM songs WHERE id = 2`).Scan(&st)
	if st != "oefenen" || why[2].Kind != "programma" || why[2].Day != "2026-12-30" || why[2].Event != 1 {
		t.Fatalf("programme song: %s %+v", st, why[2])
	}
	if why[3].Kind != "none" {
		t.Fatalf("a programme beside a set does not count: %+v", why[3])
	}
	if why[4].Kind != "set" {
		t.Fatalf("set song: %+v", why[4])
	}
}
