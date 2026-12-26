package store

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

// Begin hier's Zeg of je komt answers for the whole day part in place, so it
// names every live band date its answer covers (S96 B5), the same dates the
// start page's Straks names: none for a day part with one date, and a
// cancelled date drops out.
func TestBeginAskNamesTheEvening(t *testing.T) {
	ctx := context.Background()
	conn, err := dbtest.Open(ctx, filepath.Join(t.TempDir(), "cover.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	s := &Store{DB: conn}
	ws, err := s.CreateWorkspace(ctx, "Avondband")
	if err != nil {
		t.Fatal(err)
	}
	exec := func(q string, args ...any) int64 {
		t.Helper()
		r, err := s.DB.Exec(q, args...)
		if err != nil {
			t.Fatal(err)
		}
		id, _ := r.LastInsertId()
		return id
	}
	exec(`INSERT INTO accounts(id, created_at) VALUES(1, 0), (2, 0)`)
	anna := exec(`INSERT INTO members(workspace_id, account_id, display_name, tier) VALUES(?, 1, 'Anna', 'lid')`, ws)
	exec(`INSERT INTO members(workspace_id, account_id, display_name, tier) VALUES(?, 2, 'Bas', 'lid')`, ws) // a lid alone is asked nothing
	s.Now = func() time.Time { return time.Date(2027, 3, 1, 10, 0, 0, 0, time.Local) }
	today, day := "2027-03-01", "2027-03-04"
	ev := func(kind, start, state string) int64 {
		return exec(`INSERT INTO events(workspace_id, day, part, kind, start, state) VALUES(?, ?, 'avond', ?, ?, ?)`, ws, day, kind, start, state)
	}
	gig := ev("optreden", "21:30", "voorstel")
	reh := ev("repetitie", "19:00", "bevestigd")
	gone := ev("optreden", "23:00", "geschrapt")

	f, err := s.Begin(ctx, ws, anna, 1, today)
	if err != nil {
		t.Fatal(err)
	}
	if f.Ask == nil || f.Ask.Event != reh {
		t.Fatalf("Begin hier asks %+v, want the 19:00 rehearsal %d", f.Ask, reh)
	}
	if c := f.Ask.Covers; len(c) != 2 || c[0].ID != reh || c[1].ID != gig || c[1].Start != "21:30" || c[1].Kind != "optreden" || c[1].State != "voorstel" {
		t.Fatalf("the rehearsal's answer covers the try-out too, not the cancelled %d: %+v", gone, c)
	}

	exec(`UPDATE events SET state = 'geschrapt' WHERE id = ?`, gig)
	if f, err = s.Begin(ctx, ws, anna, 1, today); err != nil {
		t.Fatal(err)
	}
	if f.Ask == nil || f.Ask.Covers != nil {
		t.Fatalf("one live date left in the day part: nothing to say: %+v", f.Ask)
	}
}
