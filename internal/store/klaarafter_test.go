package store

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

// Klaar after a few rehearsal plays (M24; leader 25 Dec, A2 R1-5 "Programma
// telt mee"): a song played at N rehearsals (Gespeeld kind repetitie, or its
// programme item ticked; one evening counts once) is Klaar; N is the band's,
// 3 by default, 0 means only a gig counts. A manual choice still overrides.
func TestKlaarAfterRehearsals(t *testing.T) {
	ctx := context.Background()
	conn, err := dbtest.Open(ctx, filepath.Join(t.TempDir(), "klaar.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	s := &Store{DB: conn}
	ws, _ := s.CreateWorkspace(ctx, "De Kade")
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := s.DB.Exec(q, args...); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	exec(`INSERT INTO accounts(id, created_at) VALUES(1, 0)`)
	exec(`INSERT INTO members(id, workspace_id, account_id, display_name, tier) VALUES(1, ?, 1, 'Sanne', 'lid')`, ws)
	for id, title := range map[int64]string{1: "Drie keer", 2: "Twee keer", 3: "Dubbel geteld", 4: "Met de hand"} {
		exec(`INSERT INTO songs(id, workspace_id, title, status) VALUES(?, ?, ?, 'uitzoeken')`, id, ws, title)
	}
	if n, err := s.KlaarAfter(ctx, ws); err != nil || n != 3 {
		t.Fatalf("default: %d %v", n, err)
	}
	// Song 1: two Gespeeld rehearsal entries and one ticked programme item (three evenings).
	// Song 2: two evenings. Song 3: a Gespeeld entry and a ticked item of the same evening: one.
	exec(`INSERT INTO played(id, workspace_id, day, kind) VALUES(1, ?, '2026-11-03', 'repetitie'), (2, ?, '2026-11-10', 'repetitie'), (3, ?, '2026-11-10', 'optreden')`, ws, ws, ws)
	exec(`INSERT INTO played_songs(played_id, pos, song_id, title) VALUES(1, 0, 1, ''), (2, 0, 1, ''), (1, 1, 2, ''), (2, 1, 3, '')`)
	exec(`INSERT INTO events(id, workspace_id, day, part, kind, state) VALUES(1, ?, '2026-11-17', 'avond', 'repetitie', 'bevestigd'), (2, ?, '2026-11-10', 'avond', 'repetitie', 'bevestigd'), (3, ?, '2026-12-30', 'avond', 'repetitie', 'bevestigd')`, ws, ws, ws)
	exec(`INSERT INTO agendas(event_id, workspace_id, body_json) VALUES(1, ?, '{"items":[{"id":"a","song":1,"done":true},{"id":"b","song":2,"done":true},{"id":"c","song":4}]}')`, ws)
	exec(`INSERT INTO agendas(event_id, workspace_id, body_json) VALUES(2, ?, '{"items":[{"id":"a","song":3,"done":true}]}')`, ws)
	// A ticked item of a date to come is no play yet.
	exec(`INSERT INTO agendas(event_id, workspace_id, body_json) VALUES(3, ?, '{"items":[{"id":"a","song":2,"done":true}]}')`, ws)
	exec(`UPDATE songs SET status = 'uitzoeken', status_manual = 1765000000000, status_manual_by = 1 WHERE id = 4`)

	today := "2026-12-22"
	why, err := s.SyncSongStatus(ctx, ws, today)
	if err != nil {
		t.Fatal(err)
	}
	status := func(id int64) (st string) {
		s.DB.QueryRow(`SELECT status FROM songs WHERE id = ?`, id).Scan(&st)
		return
	}
	if status(1) != "klaar" || why[1].Kind != "rehearsals" || why[1].Count != 3 || why[1].Day != "2026-11-17" || why[1].Need != 3 {
		t.Fatalf("three rehearsal evenings: %s %+v", status(1), why[1])
	}
	if status(2) != "oefenen" || why[2].Kind != "programma" || why[2].Need != 3 {
		t.Fatalf("two evenings, on a programme to come: %s %+v", status(2), why[2])
	}
	if status(3) == "klaar" {
		t.Fatalf("one evening logged twice counts once: %s %+v", status(3), why[3])
	}
	if why[4].Kind != "manual" || status(4) != "uitzoeken" || why[4].Auto != "oefenen" || why[4].Need != 3 {
		t.Fatalf("a manual choice overrides: %s %+v", status(4), why[4])
	}

	// Two is enough for this band.
	if err := s.SetKlaarAfter(ctx, ws, 2); err != nil {
		t.Fatal(err)
	}
	why, _ = s.SyncSongStatus(ctx, ws, today)
	if status(2) != "klaar" || why[2].Kind != "rehearsals" || why[2].Count != 2 || status(3) == "klaar" || why[3].Count != 1 {
		t.Fatalf("N=2: %s %+v / %s %+v", status(2), why[2], status(3), why[3])
	}
	// Only a gig counts.
	if err := s.SetKlaarAfter(ctx, ws, 0); err != nil {
		t.Fatal(err)
	}
	why, _ = s.SyncSongStatus(ctx, ws, today)
	if status(1) == "klaar" || why[1].Need != 0 {
		t.Fatalf("N=0: %s %+v", status(1), why[1])
	}
	if err := s.SetKlaarAfter(ctx, ws, 11); err != ErrBadChoice {
		t.Fatalf("out of range: %v", err)
	}
}
