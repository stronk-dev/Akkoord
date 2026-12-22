package server

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// One home per daily question (I09, E76): *Klaar voor {dag}?* sits on top
// of the gig's own page, so the readiness is asked for that appointment, not
// only for the band's next one. Another band's appointment, a cancelled one
// and an outsider get nothing.
func TestReadinessForOneAppointment(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	other, _ := st.CreateWorkspace(ctx, "Two")
	b := joined(t, ts, st, other, "Bram")
	near := mkEvent(t, a, time.Now().AddDate(0, 0, 3).Format(time.DateOnly), "avond", "optreden")
	later := mkEvent(t, a, time.Now().AddDate(0, 0, 9).Format(time.DateOnly), "avond", "optreden")
	theirs := mkEvent(t, b, time.Now().AddDate(0, 0, 4).Format(time.DateOnly), "avond", "optreden")
	if _, err := st.DB.Exec(`UPDATE events SET state = 'bevestigd'`); err != nil {
		t.Fatal(err)
	}
	ready := func(c *client, q string) *store.Readiness {
		var out struct{ Ready *store.Readiness }
		want(t, c.do("GET", "/api/band/klaar"+q, nil, &out), 200)
		return out.Ready
	}
	if r := ready(a, ""); r == nil || r.Event.ID != near.ID {
		t.Fatalf("the next gig: %+v", r)
	}
	// A band's only lid counts as covered (E95), so her one answer is Kan, not open.
	if r := ready(a, fmt.Sprintf("?event=%d", later.ID)); r == nil || r.Event.ID != later.ID || r.Avail.Open+r.Avail.Kan != 1 {
		t.Fatalf("the later gig's own readiness: %+v", r)
	}
	if r := ready(a, fmt.Sprintf("?event=%d", theirs.ID)); r != nil {
		t.Fatalf("another band's gig leaks its readiness: %+v", r)
	}
	if _, err := st.DB.Exec(`UPDATE events SET state = 'geschrapt' WHERE id = ?`, later.ID); err != nil {
		t.Fatal(err)
	}
	if r := ready(a, fmt.Sprintf("?event=%d", later.ID)); r != nil {
		t.Fatalf("a cancelled gig has no readiness: %+v", r)
	}
}

// Vandaag only points (I09): for three days after an evening with
// recordings, Straks carries Net geweest to that evening's page; after a
// gig, while your balance in the band is open, one Geld line. Both are worked
// out from what the band keeps and go by themselves.
func TestStraksPointsToTheNightAndTheMoney(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "One")
	a := joined(t, ts, st, ws, "Anna")
	b := joined(t, ts, st, ws, "Bram")
	A, B := memberID(t, a), memberID(t, b)
	day := func(n int) string { return time.Now().AddDate(0, 0, n).Format(time.DateOnly) }
	reh := mkEvent(t, a, day(-2), "avond", "repetitie")
	gig := mkEvent(t, a, day(-5), "avond", "optreden")
	if _, err := st.DB.Exec(`UPDATE events SET state = 'bevestigd'`); err != nil {
		t.Fatal(err)
	}
	straks := func(c *client) (night *startNight, money *startMoney) {
		var v struct {
			Widgets []struct {
				ID   string `json:"id"`
				Data struct {
					Night *startNight `json:"night"`
					Money *startMoney `json:"money"`
				} `json:"data"`
			} `json:"widgets"`
		}
		want(t, c.do("GET", "/api/me/start", nil, &v), 200)
		for _, w := range v.Widgets {
			if w.ID == "straks" {
				return w.Data.Night, w.Data.Money
			}
		}
		return nil, nil
	}
	if n, m := straks(a); n != nil || m != nil {
		t.Fatalf("nothing recorded, nothing owed: %+v %+v", n, m)
	}
	if _, err := st.DB.Exec(`INSERT INTO recordings(workspace_id,day,part,event_id,uploaded_by,size,state,visibility,shared_at,chapters_json)
		VALUES(?,?,'avond',?,?,1,'published','band',1,'[]')`, ws, reh.Day, reh.ID, A); err != nil {
		t.Fatal(err)
	}
	want(t, a.do("POST", "/api/pot/entries", map[string]any{"kind": "kosten", "category": "gear", "day": gig.Day, "event": gig.ID, "amount": 3000,
		"holder": A, "description": "Snaren", "split": "equal", "shares": []map[string]any{{"member": A, "weight": 1}, {"member": B, "weight": 1}}}, nil), 201)
	n, m := straks(a)
	if n == nil || n.Event != reh.ID || n.Recordings < 1 {
		t.Fatalf("Net geweest points to the rehearsal: %+v", n)
	}
	if m == nil || m.Balance <= 0 || m.Event != gig.ID {
		t.Fatalf("Geld: Anna gets money back after the gig: %+v", m)
	}
	if _, m := straks(b); m == nil || m.Balance >= 0 {
		t.Fatalf("Geld: Bram owes after the gig: %+v", m)
	}
	// Four days on, the evening is no longer "net geweest".
	if _, err := st.DB.Exec(`UPDATE events SET day = ? WHERE id = ?`, day(-4), reh.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`UPDATE recordings SET day = ? WHERE event_id = ?`, day(-4), reh.ID); err != nil {
		t.Fatal(err)
	}
	if n, _ := straks(a); n != nil {
		t.Fatalf("an evening four days ago is not Net geweest: %+v", n)
	}
	if daysAgo(day(-3), time.Now()) != 3 || daysAgo(day(0), time.Now()) != 0 {
		t.Fatal("daysAgo")
	}
}
