package store

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

// Once a date has begun nothing asks about it any more (S63): the bar badge
// (OpenAsks), the Agenda (MyOpenAgenda, MyEvent.Waits), Begin hier
// (BeginFacts.Ask) and a reminder (Herinner, and a pending one in the bell,
// push and mail) all follow its start, its own or its day part's.
func TestAskStopsOnceBegun(t *testing.T) {
	ctx := context.Background()
	conn, err := dbtest.Open(ctx, filepath.Join(t.TempDir(), "ask.db"))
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
	exec(`UPDATE workspaces SET slug='avondband' WHERE id=?`, ws)
	exec(`INSERT INTO accounts(id, created_at) VALUES(1, 0), (2, 0)`)
	anna := exec(`INSERT INTO members(workspace_id, account_id, display_name, tier) VALUES(?, 1, 'Anna', 'lid')`, ws)
	bas := exec(`INSERT INTO members(workspace_id, account_id, display_name, tier) VALUES(?, 2, 'Bas', 'lid')`, ws)
	now := time.Date(2027, 3, 1, 20, 30, 0, 0, time.Local)
	s.Now = func() time.Time { return now }
	today, tomorrow := "2027-03-01", "2027-03-02"
	ev := func(day, part, start string) int64 {
		return exec(`INSERT INTO events(workspace_id, day, part, kind, start, state) VALUES(?, ?, ?, 'repetitie', ?, 'bevestigd')`, ws, day, part, start)
	}
	afternoon := ev(today, "middag", "") // its day part's 14:00: begun
	evening := ev(today, "avond", "20:00")
	late := ev(today, "avond", "22:00") // same day part, not yet begun: it still asks
	next := ev(tomorrow, "avond", "20:00")
	m := Member{ID: anna, Workspace: Workspace{ID: ws}, Account: 1, Tier: TierLid}

	asks, err := s.OpenAsks(ctx, m, today)
	if err != nil {
		t.Fatal(err)
	}
	if got := askIDs(asks); !sameIDs(got, []int64{late, next}) {
		t.Errorf("OpenAsks at 20:30 = %v, want %v (afternoon %d, evening %d have begun)", got, []int64{late, next}, afternoon, evening)
	}
	agenda, err := s.MyOpenAgenda(ctx, 1, today)
	if err != nil {
		t.Fatal(err)
	}
	var ag []int64
	for _, a := range agenda {
		ag = append(ag, a.ID)
	}
	if !sameIDs(ag, []int64{late, next}) {
		t.Errorf("MyOpenAgenda at 20:30 = %v, want %v", ag, []int64{late, next})
	}
	f, err := s.Begin(ctx, ws, anna, 1, today)
	if err != nil {
		t.Fatal(err)
	}
	if f.Ask == nil || f.Ask.Event != late {
		t.Errorf("Begin hier asks %+v, want the 22:00 rehearsal %d", f.Ask, late)
	}

	// A Herinner for a begun date is refused; a pending one stops counting.
	sender := Member{ID: bas, Workspace: Workspace{ID: ws}, Account: 2, Tier: TierLid}
	if _, _, err := s.Remind(ctx, sender, Reminder{Event: evening, Day: today, Part: "avond"}); !errors.Is(err, ErrNotFound) {
		t.Errorf("Herinner for a begun date: %v, want ErrNotFound", err)
	}
	if _, _, err := s.Remind(ctx, sender, Reminder{Event: next, Day: tomorrow, Part: "avond"}); err != nil {
		t.Errorf("Herinner for tomorrow: %v", err)
	}
	n := exec(`INSERT INTO notices(member_id, kind, by_member, created_at, event_id, day, what) VALUES(?, 'reminder', ?, 1, ?, ?, 'middag')`, anna, bas, afternoon, today)
	if s.pendingReminder(ctx, m, Notice{ID: n, Kind: "reminder", Event: afternoon, Day: today, What: "middag"}) {
		t.Error("a reminder for the begun afternoon is still pending (bell, push, mail)")
	}

	// Before the start they all still ask.
	now = time.Date(2027, 3, 1, 13, 0, 0, 0, time.Local)
	if asks, _ = s.OpenAsks(ctx, m, today); !sameIDs(askIDs(asks), []int64{afternoon, evening, next}) {
		t.Errorf("OpenAsks at 13:00 = %v", askIDs(asks))
	}
	if !s.pendingReminder(ctx, m, Notice{ID: n, Kind: "reminder", Event: afternoon, Day: today, What: "middag"}) {
		t.Error("a reminder before the start is not pending")
	}

}

func askIDs(as []OpenAsk) []int64 {
	var out []int64
	for _, a := range as {
		out = append(out, a.Event)
	}
	return out
}

func sameIDs(a, b []int64) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}
