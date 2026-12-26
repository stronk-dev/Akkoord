package store

import (
	"context"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/db/dbtest"
)

// Who a date asks follows role and dates (G26 Q4, S93): a lid is always
// asked; a coach never, and never counts; an invaller only for a date in
// their line-up (or otherwise asked for it, asked.go) or up to their end
// date. The bar badge (OpenAsks), Begin hier, Ik → Agenda (Waits, Asked and
// its clashes), the planner's asked invallers and members (quorum.ts), a
// reminder (unasked) and the cross-band busy rule all use the one rule.
func TestAsksFollowRoleAndDates(t *testing.T) {
	ctx := context.Background()
	conn, err := dbtest.Open(ctx, filepath.Join(t.TempDir(), "askrole.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	s := &Store{DB: conn}
	exec := func(q string, args ...any) int64 {
		t.Helper()
		r, err := s.DB.Exec(q, args...)
		if err != nil {
			t.Fatal(err)
		}
		id, _ := r.LastInsertId()
		return id
	}
	ws, err := s.CreateWorkspace(ctx, "Avondband")
	if err != nil {
		t.Fatal(err)
	}
	home, err := s.CreateWorkspace(ctx, "Thuisband")
	if err != nil {
		t.Fatal(err)
	}
	exec(`UPDATE workspaces SET slug='avondband' WHERE id=?`, ws)
	exec(`UPDATE workspaces SET slug='thuisband' WHERE id=?`, home)
	exec(`INSERT INTO accounts(id, created_at) VALUES(1, 0), (2, 0), (3, 0), (4, 0), (5, 0)`)
	anna := exec(`INSERT INTO members(workspace_id, account_id, display_name, tier) VALUES(?, 1, 'Anna', 'lid')`, ws)
	exec(`INSERT INTO members(workspace_id, account_id, display_name, tier) VALUES(?, 2, 'Bas', 'lid')`, ws)
	cor := exec(`INSERT INTO members(workspace_id, account_id, display_name, tier, coach) VALUES(?, 3, 'Cor', 'invaller', 1)`, ws)
	ivo := exec(`INSERT INTO members(workspace_id, account_id, display_name, tier) VALUES(?, 4, 'Ivo', 'invaller')`, ws)
	now := time.Now()
	today := now.Format(time.DateOnly)
	day := func(n int) string { return now.AddDate(0, 0, n).Format(time.DateOnly) }
	eva := exec(`INSERT INTO members(workspace_id, account_id, display_name, tier, invaller_until) VALUES(?, 5, 'Eva', 'invaller', ?)`, ws, day(2))
	// Cor and Ivo are also lids of their own band.
	corHome := exec(`INSERT INTO members(workspace_id, account_id, display_name, tier) VALUES(?, 3, 'Cor', 'lid')`, home)
	ivoHome := exec(`INSERT INTO members(workspace_id, account_id, display_name, tier) VALUES(?, 4, 'Ivo', 'lid')`, home)
	exec(`INSERT INTO members(workspace_id, account_id, display_name, tier) VALUES(?, 1, 'Anna', 'lid')`, home)
	ev := func(d, kind string) int64 {
		return exec(`INSERT INTO events(workspace_id, day, part, kind, start, state) VALUES(?, ?, 'avond', ?, '23:59', 'bevestigd')`, ws, d, kind)
	}
	r1 := ev(day(1), "repetitie")
	gig := ev(day(2), "optreden")
	r3 := ev(day(3), "repetitie")
	exec(`INSERT INTO event_lineup(workspace_id, event_id, pos, role, member_id) VALUES(?, ?, 0, 'zang', ?), (?, ?, 1, 'bas', ?)`, ws, gig, anna, ws, gig, ivo)

	member := func(id, acct int64, tier string, coach bool) Member {
		return Member{ID: id, Workspace: Workspace{ID: ws}, Account: acct, Tier: tier, Coach: coach}
	}
	for _, c := range []struct {
		name string
		m    Member
		want []int64
	}{
		{"lid", member(anna, 1, TierLid, false), []int64{r1, gig, r3}},
		{"coach", member(cor, 3, TierInvaller, true), nil},
		{"invaller in the gig's line-up", member(ivo, 4, TierInvaller, false), []int64{gig}},
		{"invaller up to their end date", member(eva, 5, TierInvaller, false), []int64{r1, gig}},
	} {
		asks, err := s.OpenAsks(ctx, c.m, today)
		if err != nil {
			t.Fatal(err)
		}
		if got := askIDs(asks); !sameIDs(got, c.want) {
			t.Errorf("%s: OpenAsks = %v, want %v", c.name, got, c.want)
		}
		agenda, err := s.MyOpenAgenda(ctx, c.m.Account, today)
		if err != nil {
			t.Fatal(err)
		}
		var ag []int64
		for _, a := range agenda {
			if a.Slug == "avondband" {
				ag = append(ag, a.ID)
			}
		}
		if !sameIDs(ag, c.want) {
			t.Errorf("%s: MyOpenAgenda = %v, want %v", c.name, ag, c.want)
		}
		f, err := s.Begin(ctx, ws, c.m.ID, c.m.Account, today)
		if err != nil {
			t.Fatal(err)
		}
		switch {
		case len(c.want) == 0 && f.Ask != nil:
			t.Errorf("%s: Begin hier asks %+v, want nothing", c.name, f.Ask)
		case len(c.want) > 0 && (f.Ask == nil || f.Ask.Event != c.want[0]):
			t.Errorf("%s: Begin hier asks %+v, want %d", c.name, f.Ask, c.want[0])
		}
		// Ik → Agenda: Asked marks the dates that ask this person (clashes
		// count only those), whether answered or not.
		my, err := s.MyAgenda(ctx, c.m.Account, today, day(10))
		if err != nil {
			t.Fatal(err)
		}
		var asked []int64
		for _, e := range my {
			if e.Slug == "avondband" && e.Asked {
				asked = append(asked, e.ID)
			}
		}
		if !sameIDs(asked, c.want) {
			t.Errorf("%s: MyAgenda asked = %v, want %v", c.name, asked, c.want)
		}
	}

	// The planner: asked invallers per date (quorum.ts waits for them), and
	// no coach among the members or answers.
	exec(`INSERT INTO availability(workspace_id, member_id, day, part, answer) VALUES(?, ?, ?, 'avond', 'kan')`, ws, cor, day(1))
	p, err := s.Planner(ctx, member(anna, 1, TierLid, false), today, day(10), false)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range p.Members {
		if m.ID == cor {
			t.Errorf("planner members hold the coach %d", cor)
		}
	}
	for _, a := range p.Availability {
		if a.Member == cor {
			t.Errorf("planner answers hold the coach's %+v", a)
		}
	}
	want := map[int64][]int64{r1: {eva}, gig: {ivo, eva}, r3: nil}
	for _, e := range p.Events {
		got := slices.Clone(e.Asked)
		slices.Sort(got)
		w := slices.Clone(want[e.ID])
		slices.Sort(w)
		if !slices.Equal(got, w) {
			t.Errorf("event %d asks invallers %v, want %v", e.ID, got, w)
		}
	}

	// A reminder skips whoever the date does not ask.
	skip, err := s.unasked(ctx, ws, r3)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []int64{cor, ivo, eva} {
		if !skip[id] {
			t.Errorf("unasked(r3) misses %d", id)
		}
	}
	skip, err = s.unasked(ctx, ws, gig)
	if err != nil {
		t.Fatal(err)
	}
	if !skip[cor] || skip[ivo] || skip[eva] {
		t.Errorf("unasked(gig) = %v, want only the coach %d", skip, cor)
	}

	// The group link (G22) lists the band's lids only: never a coach or an invaller.
	rows, _, err := s.roundLids(ctx, ws)
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range rows {
		if r.ID == cor || r.ID == ivo || r.ID == eva {
			t.Errorf("the group link lists %d (%s)", r.ID, r.Name)
		}
	}

	// Busy in their own band: only a date of the other band that asks them.
	busy, err := s.cells().busyDays(ctx, home, today, day(10))
	if err != nil {
		t.Fatal(err)
	}
	got := map[int64][]string{}
	for _, d := range busy {
		got[d.Member] = append(got[d.Member], d.Day)
	}
	if len(got[corHome]) > 0 {
		t.Errorf("the coach is busy at home on %v, want never", got[corHome])
	}
	if !slices.Equal(got[ivoHome], []string{day(2)}) {
		t.Errorf("Ivo is busy at home on %v, want only the gig %s", got[ivoHome], day(2))
	}
	if s.FreeOn(ctx, 3, day(1), "avond") == false {
		t.Errorf("FreeOn: the coach is held by a coached band's rehearsal")
	}
	if s.FreeOn(ctx, 4, day(2), "avond") {
		t.Errorf("FreeOn: Ivo is free on the gig he plays")
	}
}
