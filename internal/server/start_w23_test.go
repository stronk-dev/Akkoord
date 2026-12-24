package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// regelRow: one of Straks's regelaar lines as the client reads it.
type regelRow struct {
	Slug     string
	Event    int64
	Day      string
	State    string
	Rev      int64
	N        int
	Names    []string
	Kan      int
	Remind   bool
	Reminded bool
	Confirm  bool
}

// straksRegel: Straks's regelaar lines (W23), in order.
func straksRegel(t *testing.T, c *client, slug string) []regelRow {
	t.Helper()
	v, _ := startOf(t, c, slug)
	for _, w := range v.Widgets {
		if w.ID != "straks" {
			continue
		}
		var d struct {
			Regel []regelRow `json:"regel"`
		}
		if err := json.Unmarshal(w.Data, &d); err != nil {
			t.Fatal(err)
		}
		return d.Regel
	}
	return nil
}

// Vandaag carries the regelaar's dates (W23, A1 2B): Noor opens Vandaag once
// a week to see who comes without chasing. Every date of the coming week she
// may manage gets one line while it needs her: who has not answered (with
// Herinner, once a day), or a proposal everyone answered (Bevestigen). A
// confirmed date that everyone answered, a date past the week, a cancelled
// one and someone else's date stay off; a member who may not manage the date
// never gets the line or its names.
func TestStartRegelaarWeek(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Regelband")
	noor := joined(t, ts, st, ws, "Noor")
	kees, vera := newClient(t, ts.URL), newClient(t, ts.URL)
	inviteAs(t, noor, noor, kees, "lid", "Kees")
	inviteAs(t, noor, noor, vera, "invaller", "Vera")
	slug := bandSlug(t, kees, "Regelband")
	day := func(n int) string { return time.Now().AddDate(0, 0, n).Format("2006-01-02") }
	if rs := straksRegel(t, noor, slug); len(rs) != 0 {
		t.Fatalf("no dates, yet lines: %+v", rs)
	}
	var reh, prop, late struct{ ID, Rev int64 }
	want(t, noor.do("POST", "/api/planner/events", map[string]any{"day": day(2), "part": "avond", "kind": "repetitie", "state": "bevestigd", "start": "19:30"}, &reh), 201)
	want(t, noor.do("POST", "/api/planner/events", map[string]any{"day": day(5), "part": "avond", "kind": "repetitie", "state": "voorstel", "start": "20:00"}, &prop), 201)
	want(t, noor.do("POST", "/api/planner/events", map[string]any{"day": day(9), "part": "avond", "kind": "optreden", "state": "bevestigd"}, &late), 201)
	// Planning a date asks the band once (askDate), which counts as today's Herinner.
	if rs := straksRegel(t, noor, slug); len(rs) != 2 || !rs[0].Reminded {
		t.Fatalf("new dates: %+v, want two lines, asked today", rs)
	}
	// The next day the ask is yesterday's: Herinner may go again.
	if _, err := st.DB.Exec(`UPDATE reminder_days SET day = ?`, day(-1)); err != nil {
		t.Fatal(err)
	}
	rs := straksRegel(t, noor, slug)
	if len(rs) != 2 || rs[0].Event != reh.ID || rs[1].Event != prop.ID {
		t.Fatalf("lid: lines = %+v, want the rehearsal then the proposal (the gig is past the week)", rs)
	}
	if r := rs[0]; r.N != 2 || strings.Join(r.Names, ",") != "Noor,Kees" || !r.Remind || r.Reminded || r.Confirm {
		t.Fatalf("rehearsal line = %+v, want 2 open with Herinner", r)
	}
	if r := rs[1]; r.N != 2 || r.Confirm || r.State != "voorstel" {
		t.Fatalf("proposal with open answers = %+v, want Herinner first, no Bevestigen", r)
	}
	// Herinner goes once a day: the line says so after it went.
	want(t, noor.do("POST", "/api/reminders", map[string]any{"event": reh.ID, "day": day(2), "part": "avond"}, nil), 200)
	if r := straksRegel(t, noor, slug)[0]; !r.Reminded {
		t.Fatalf("after Herinner: %+v, want reminded", r)
	}
	// The invaller who did not plan these dates gets no line at all.
	if rs := straksRegel(t, vera, slug); len(rs) != 0 {
		t.Fatalf("invaller: lines = %+v, want none", rs)
	}
	// Everyone answers the proposal: it turns into Bevestigen, with the count and its rev.
	for _, c := range []*client{noor, kees} {
		want(t, c.do("PUT", "/api/planner/availability", map[string]string{"day": day(5), "part": "avond", "answer": "kan"}, nil), 204)
	}
	rs = straksRegel(t, kees, slug)
	if len(rs) != 2 || !rs[1].Confirm || rs[1].N != 0 || rs[1].Kan != 2 || rs[1].Rev == 0 {
		t.Fatalf("answered proposal = %+v, want Bevestigen with 2 kan", rs)
	}
	want(t, kees.do("PUT", "/api/planner/events/"+itoa(prop.ID)+"/state", map[string]any{"state": "bevestigd", "rev": rs[1].Rev}, nil), 200)
	// Confirmed and everyone answered: nothing left to do, so no line.
	if rs := straksRegel(t, noor, slug); len(rs) != 1 || rs[0].Event != reh.ID {
		t.Fatalf("after Bevestigen: %+v, want only the rehearsal", rs)
	}
	// A cancelled date asks nothing.
	var ev struct{ Rev int64 }
	want(t, noor.do("GET", "/api/planner/events/"+itoa(reh.ID), nil, &ev), 200)
	want(t, noor.do("PUT", "/api/planner/events/"+itoa(reh.ID)+"/state", map[string]any{"state": "geschrapt", "rev": ev.Rev}, nil), 200)
	if rs := straksRegel(t, noor, slug); len(rs) != 0 {
		t.Fatalf("cancelled: %+v, want none", rs)
	}
	// Vera's own proposal is hers to manage.
	var own struct{ ID int64 }
	want(t, vera.do("POST", "/api/planner/events", map[string]any{"day": day(3), "part": "avond", "kind": "repetitie", "state": "voorstel"}, &own), 201)
	if rs := straksRegel(t, vera, slug); len(rs) != 1 || rs[0].Event != own.ID || rs[0].N == 0 {
		t.Fatalf("invaller's own date: %+v", rs)
	}
}
