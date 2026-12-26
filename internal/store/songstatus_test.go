package store

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

// The status works itself out from what the band did (P0-24): Klaar once
// played at a gig, Instuderen on a set and not yet played, Uitzoeken
// otherwise; Suggestie and Niet meer stay; a manual choice overrides and
// shows as manual until the facts agree or a gig after it.
func TestSongStatusDerived(t *testing.T) {
	ctx := context.Background()
	conn, err := dbtest.Open(ctx, filepath.Join(t.TempDir(), "status.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	s := &Store{DB: conn}
	ws, err := s.CreateWorkspace(ctx, "De Kade")
	if err != nil {
		t.Fatal(err)
	}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := s.DB.Exec(q, args...); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	exec(`INSERT INTO accounts(id, created_at) VALUES(1, 0)`)
	exec(`INSERT INTO members(id, workspace_id, account_id, display_name, tier) VALUES(1, ?, 1, 'Sanne', 'lid')`, ws)
	songs := []struct {
		id     int64
		title  string
		status string
	}{
		{1, "Gespeeld", "uitzoeken"},    // played at a past gig (Gespeeld log)
		{2, "Oude set", "uitzoeken"},    // on the set of a past confirmed gig without a log entry
		{3, "Komende set", "uitzoeken"}, // on the set of a gig to come
		{4, "Niets", "oefenen"},         // no facts at all (an older derived status)
		{5, "Voorstel", "suggestie"},    // a proposal: left alone
		{6, "Gestopt", "nietmeer"},      // stopped: left alone
		{7, "Met de hand", "klaar"},     // a member's choice against the facts
		{8, "Repetitie", "uitzoeken"},   // on the set of a rehearsal that took place
		{9, "Geschrapt", "uitzoeken"},   // only on the set of a cancelled gig
		{10, "Hand voor optreden", "uitzoeken"},
	}
	for _, x := range songs {
		exec(`INSERT INTO songs(id, workspace_id, title, status) VALUES(?, ?, ?, ?)`, x.id, ws, x.title, x.status)
	}
	exec(`INSERT INTO setlists(id, workspace_id, name, body_json) VALUES(1, ?, 'Oud', '{"items":[{"song":2}]}')`, ws)
	exec(`INSERT INTO setlists(id, workspace_id, name, body_json) VALUES(2, ?, 'Nieuw', '{"items":[{"song":3},{"song":7},{"break":true},{"song":2}]}')`, ws)
	exec(`INSERT INTO setlists(id, workspace_id, name, body_json) VALUES(3, ?, 'Repetitie', '{"items":[{"song":8}]}')`, ws)
	exec(`INSERT INTO setlists(id, workspace_id, name, body_json) VALUES(4, ?, 'Afgelast', '{"items":[{"song":9}]}')`, ws)
	exec(`INSERT INTO events(id, workspace_id, day, part, kind, setlist_id, state) VALUES(1, ?, '2026-11-01', 'avond', 'optreden', 1, 'bevestigd')`, ws)
	exec(`INSERT INTO events(id, workspace_id, day, part, kind, setlist_id, state) VALUES(2, ?, '2026-12-30', 'avond', 'optreden', 2, 'bevestigd')`, ws)
	exec(`INSERT INTO events(id, workspace_id, day, part, kind, setlist_id, state) VALUES(3, ?, '2026-12-01', 'avond', 'repetitie', 3, 'bevestigd')`, ws)
	exec(`INSERT INTO events(id, workspace_id, day, part, kind, setlist_id, state) VALUES(4, ?, '2026-12-28', 'avond', 'optreden', 4, 'geschrapt')`, ws)
	exec(`INSERT INTO played(id, workspace_id, day, kind) VALUES(1, ?, '2026-10-10', 'optreden')`, ws)
	exec(`INSERT INTO played_songs(played_id, pos, song_id, title) VALUES(1, 0, 1, 'Gespeeld')`)
	// Song 7: Klaar by hand, earlier, while only a gig to come holds it.
	exec(`UPDATE songs SET status_manual = 1765000000000, status_manual_by = 1 WHERE id = 7`)

	today := "2026-12-22"
	why, err := s.SyncSongStatus(ctx, ws, today)
	if err != nil {
		t.Fatal(err)
	}
	epoch := func(id int64) (n int64) {
		s.DB.QueryRow(`SELECT status_epoch FROM songs WHERE id = ?`, id).Scan(&n)
		return
	}
	if epoch(1) != 0 || epoch(3) != 0 {
		t.Fatalf("a derived move is no decision: status_epoch %d %d", epoch(1), epoch(3))
	}
	status := func(id int64) string {
		var st string
		if err := s.DB.QueryRow(`SELECT status FROM songs WHERE id = ?`, id).Scan(&st); err != nil {
			t.Fatal(err)
		}
		return st
	}
	for _, c := range []struct {
		id        int64
		status    string
		kind, day string
	}{
		{1, "klaar", "gig", "2026-10-10"},
		{2, "klaar", "gig", "2026-11-01"},
		{3, "oefenen", "set", "2026-12-30"},
		{4, "uitzoeken", "none", ""},
		{7, "klaar", "manual", ""},
		{8, "oefenen", "set", "2026-12-01"},
		{9, "uitzoeken", "none", ""},
	} {
		if got := status(c.id); got != c.status || why[c.id].Kind != c.kind || why[c.id].Day != c.day {
			t.Errorf("song %d: %s %+v, want %s %s %s", c.id, got, why[c.id], c.status, c.kind, c.day)
		}
	}
	if w := why[7]; w.By != "Sanne" || w.Auto != "oefenen" || w.From != "set" || w.FromDay != "2026-12-30" {
		t.Errorf("manual: who and what Automatisch would give: %+v", w)
	}
	for _, id := range []int64{5, 6} {
		if _, ok := why[id]; ok || status(id) != map[int64]string{5: "suggestie", 6: "nietmeer"}[id] {
			t.Errorf("song %d: a decision is never derived: %s %+v", id, status(id), why[id])
		}
	}

	// The status chip: a choice against the facts is manual; one the facts
	// agree with reads as derived at the next sync.
	m := Member{ID: 1, Tier: TierLid, Workspace: Workspace{ID: ws}}
	if _, err := s.ChangeSongStatus(ctx, m, 10, "klaar"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ChangeSongStatus(ctx, m, 3, "oefenen"); err != nil {
		t.Fatal(err)
	}
	why, _ = s.SyncSongStatus(ctx, ws, today)
	if why[10].Kind != "manual" || status(10) != "klaar" || why[3].Kind != "set" {
		t.Fatalf("chip: %+v %+v", why[10], why[3])
	}
	// Automatisch hands it back.
	if err := s.SetStatusAuto(ctx, ws, 10); err != nil {
		t.Fatal(err)
	}
	if why, _ = s.SyncSongStatus(ctx, ws, today); why[10].Kind != "none" || status(10) != "uitzoeken" {
		t.Fatalf("automatisch: %s %+v", status(10), why[10])
	}

	// The gig of 30 Dec takes place (after Sanne's choice on song 7, and
	// with no log entry): every song on its set is Klaar, the manual mark goes.
	why, _ = s.SyncSongStatus(ctx, ws, "2026-12-31")
	if status(3) != "klaar" || why[7].Kind != "gig" || why[7].Day != "2026-12-30" {
		t.Fatalf("after the gig: %s %+v", status(3), why[7])
	}
	var manual any
	s.DB.QueryRow(`SELECT status_manual FROM songs WHERE id = 7`).Scan(&manual)
	if manual != nil {
		t.Fatalf("the gig ended the manual choice: %v", manual)
	}

	// A manual Uitzoeken (a new arrangement) after that gig holds until the next one.
	if _, err := s.ChangeSongStatus(ctx, m, 3, "uitzoeken"); err != nil {
		t.Fatal(err)
	}
	exec(`UPDATE songs SET status_manual = ? WHERE id = 3`, time.Date(2026, 12, 31, 10, 0, 0, 0, time.Local).UnixMilli())
	if why, _ = s.SyncSongStatus(ctx, ws, "2026-12-31"); status(3) != "uitzoeken" || why[3].Kind != "manual" || why[3].Auto != "klaar" {
		t.Fatalf("manual after the gig: %s %+v", status(3), why[3])
	}
}

// The next confirmed date whose set has the song (S53, the Liedjes row's
// "Optreden za 26 dec"): whatever the status, never a date that passed, a
// proposal or a cancelled one; the earliest wins.
func TestSongStatusNextDate(t *testing.T) {
	ctx := context.Background()
	conn, err := dbtest.Open(ctx, filepath.Join(t.TempDir(), "next.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	s := &Store{DB: conn}
	ws, err := s.CreateWorkspace(ctx, "De Kade")
	if err != nil {
		t.Fatal(err)
	}
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := s.DB.Exec(q, args...); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	for id, title := range map[int64]string{1: "Klaar en weer op de set", 2: "Twee data", 3: "Alleen een voorstel", 4: "Alleen geweest", 5: "Afgelast"} {
		exec(`INSERT INTO songs(id, workspace_id, title, status) VALUES(?, ?, ?, 'uitzoeken')`, id, ws, title)
	}
	exec(`INSERT INTO setlists(id, workspace_id, name, body_json) VALUES(1, ?, 'Zaterdag', '{"items":[{"song":1},{"song":2}]}')`, ws)
	exec(`INSERT INTO setlists(id, workspace_id, name, body_json) VALUES(2, ?, 'Later', '{"items":[{"song":2}]}')`, ws)
	exec(`INSERT INTO setlists(id, workspace_id, name, body_json) VALUES(3, ?, 'Voorstel', '{"items":[{"song":3}]}')`, ws)
	exec(`INSERT INTO setlists(id, workspace_id, name, body_json) VALUES(4, ?, 'Vorige', '{"items":[{"song":4}]}')`, ws)
	exec(`INSERT INTO setlists(id, workspace_id, name, body_json) VALUES(5, ?, 'Afgelast', '{"items":[{"song":5}]}')`, ws)
	exec(`INSERT INTO events(id, workspace_id, day, part, kind, setlist_id, state) VALUES(1, ?, '2026-12-26', 'avond', 'optreden', 1, 'bevestigd')`, ws)
	exec(`INSERT INTO events(id, workspace_id, day, part, kind, setlist_id, state) VALUES(2, ?, '2027-01-09', 'avond', 'repetitie', 2, 'bevestigd')`, ws)
	exec(`INSERT INTO events(id, workspace_id, day, part, kind, setlist_id, state) VALUES(3, ?, '2026-12-24', 'avond', 'optreden', 3, 'voorstel')`, ws)
	exec(`INSERT INTO events(id, workspace_id, day, part, kind, setlist_id, state) VALUES(4, ?, '2026-12-01', 'avond', 'repetitie', 4, 'bevestigd')`, ws)
	exec(`INSERT INTO events(id, workspace_id, day, part, kind, setlist_id, state) VALUES(5, ?, '2026-12-27', 'avond', 'optreden', 5, 'geschrapt')`, ws)
	// Song 1 was played at a gig already: Klaar, and still on Saturday's set.
	exec(`INSERT INTO played(id, workspace_id, day, kind) VALUES(1, ?, '2026-10-10', 'optreden')`, ws)
	exec(`INSERT INTO played_songs(played_id, pos, song_id, title) VALUES(1, 0, 1, 'Klaar en weer op de set')`)
	why, err := s.SyncSongStatus(ctx, ws, "2026-12-22")
	if err != nil {
		t.Fatal(err)
	}
	want := map[int64]*NextDate{1: {"2026-12-26", 1, "optreden"}, 2: {"2026-12-26", 1, "optreden"}}
	for id := int64(1); id <= 5; id++ {
		got, w := why[id].Next, want[id]
		if (got == nil) != (w == nil) || got != nil && *got != *w {
			t.Errorf("song %d: next %+v, want %+v", id, got, w)
		}
	}
	if why[1].Kind != "gig" {
		t.Errorf("song 1 stays Klaar from its gig: %+v", why[1])
	}
}
