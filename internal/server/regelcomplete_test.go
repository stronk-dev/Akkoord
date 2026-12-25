package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Bevestigen once the line-up is complete (M38, A2 BC-5, settled by I21:
// silence never counts, no push or mail for the member who ignores the
// app): a voorstel whose line-up is played while Bram stays silent offers
// Bevestigen on Straks and names him; Herinner stays beside it. After
// Herinner the answer says honestly whom it reached by push or mail.
func TestRegelConfirmOnceLineupComplete(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Regelband")
	noor := joined(t, ts, st, ws, "Noor")
	kees, bram := newClient(t, ts.URL), newClient(t, ts.URL)
	inviteAs(t, noor, noor, kees, "lid", "Kees")
	inviteAs(t, noor, noor, bram, "lid", "Bram")
	slug := bandSlug(t, kees, "Regelband")
	day := time.Now().AddDate(0, 0, 4).Format("2006-01-02")
	var prop struct{ ID, Rev int64 }
	want(t, noor.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "optreden", "state": "voorstel", "start": "20:30"}, &prop), 201)
	if _, err := st.DB.Exec(`UPDATE reminder_days SET day = ?`, time.Now().AddDate(0, 0, -1).Format("2006-01-02")); err != nil {
		t.Fatal(err)
	}
	// The gig needs bass and guitar: Noor and Kees.
	want(t, noor.do("PUT", "/api/planner/events/"+itoa(prop.ID)+"/lineup", map[string]any{"slots": []store.LineupSlot{{Role: "bas", Member: meID(noor)}, {Role: "gitaar", Member: meID(kees)}}}, nil), 200)
	want(t, noor.do("PUT", "/api/planner/availability", map[string]string{"day": day, "part": "avond", "answer": "kan"}, nil), 204)
	rs := straksRegel(t, noor, slug)
	if len(rs) != 1 || rs[0].Confirm || rs[0].N != 2 {
		t.Fatalf("line-up not complete yet: %+v, want Herinner only", rs)
	}
	want(t, kees.do("PUT", "/api/planner/availability", map[string]string{"day": day, "part": "avond", "answer": "kan"}, nil), 204)
	rs = straksRegel(t, noor, slug)
	if len(rs) != 1 || !rs[0].Confirm || rs[0].Rev == 0 || rs[0].N != 1 || strings.Join(rs[0].Names, ",") != "Bram" || !rs[0].Remind {
		t.Fatalf("complete with Bram silent: %+v, want Bevestigen naming Bram, Herinner beside it", rs)
	}
	// Herinner: nobody has push or mail here, so it reaches no one outside the app, and says so.
	var out struct {
		Already bool
		Reached []string
		App     []string
	}
	want(t, noor.do("POST", "/api/reminders", map[string]any{"event": prop.ID, "day": day, "part": "avond"}, &out), 200)
	if out.Already || len(out.Reached) != 0 || strings.Join(out.App, ",") != "Bram" {
		t.Fatalf("Herinner reach: %+v", out)
	}
	// Bevestigen with the line's rev works while Bram is silent.
	want(t, noor.do("PUT", "/api/planner/events/"+itoa(prop.ID)+"/state", map[string]any{"state": "bevestigd", "rev": rs[0].Rev}, nil), 200)
}

// Herinner's answer names whom it reached by push (M38): Pim's device takes
// date asks, Bram has none.
func TestRemindNamesWhomItReaches(t *testing.T) {
	ts, st, _ := setupPush(t)
	ctx := context.Background()
	fp := newFakePush(t)
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	jo, pim := joined(t, ts, st, ws, "Jo"), joined(t, ts, st, ws, "Pim")
	joined(t, ts, st, ws, "Bram")
	want(t, fp.subscribe(pim, "/pim", "datum"), 200)
	e := mkEvent(t, jo, dayAhead(4), "avond", "repetitie")
	if _, err := st.DB.Exec(`UPDATE reminder_days SET day = ?`, dayAhead(-1)); err != nil {
		t.Fatal(err)
	}
	var out struct {
		Already bool
		Reached []string
		App     []string
	}
	want(t, jo.do("POST", "/api/reminders", store.Reminder{Event: e.ID, Day: e.Day, Part: e.Part}, &out), 200)
	if out.Already || strings.Join(out.Reached, ",") != "Pim" || strings.Join(out.App, ",") != "Bram" {
		t.Fatalf("reach: %+v", out)
	}
}
