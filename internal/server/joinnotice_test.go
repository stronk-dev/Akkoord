package server

import (
	"context"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A join request through a band's group link reaches the lids at once (A2
// FT-1): a bell notice the moment it is asked, a push to a lid who opted in
// for requests on that device, and nobody else. The approval rule itself is
// unchanged. After a day the same notice comes back once as the reminder,
// with the day it was asked; never two rows in the bell.
func TestJoinRequestTellsLidsAtOnce(t *testing.T) {
	ts, st, _ := setupPush(t)
	ctx := context.Background()
	fp := newFakePush(t)
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	noor := joined(t, ts, st, ws, "Noor")
	bram := joined(t, ts, st, ws, "Bram")
	if code := fp.subscribe(bram, "/bram", "requests"); code != 200 {
		t.Fatalf("subscribe = %d", code)
	}
	var link struct{ Token string }
	want(t, noor.do("POST", "/api/invites", nil, &link), 200)
	bo := newClient(t, ts.URL)
	requestJoin(t, noor, bo, link.Token, "Bo")
	notices := func(c *client) []store.BandNotice {
		var ns []alertNotice
		want(t, c.do("GET", "/api/notices", nil, &ns), 200)
		var out []store.BandNotice
		for _, n := range ns {
			if n.Kind == "aanvraag" {
				out = append(out, n.BandNotice)
			}
		}
		return out
	}
	for _, c := range []*client{noor, bram} {
		ns := notices(c)
		if len(ns) != 1 || ns[0].Subject != "Bo" || ns[0].Request == 0 || ns[0].Day != "" {
			t.Fatalf("the lid's bell has the request at once, without a 'since': %+v", ns)
		}
		if al := alertOf(ns[0]); al == nil || al.Kind != "requests" || !strings.Contains(al.Body, "Bo vroeg om erbij te komen") || !strings.HasSuffix(al.Path, "/band/leden") {
			t.Fatalf("alert: %+v", al)
		}
	}
	m := fp.waitFor(t, "/bram", 1)[0]
	if m.Kind != "requests" || !strings.Contains(m.Body, "Bo") {
		t.Fatalf("push = %+v", m)
	}
	// A day later: one reminder, which replaces the first row and names the day.
	if _, err := st.DB.Exec(`UPDATE join_requests SET asked_at = asked_at - 25*3600`); err != nil {
		t.Fatal(err)
	}
	st.DB.Exec(`UPDATE notices SET created_at = created_at - 25*3600*1000 WHERE kind = 'aanvraag'`)
	if told, err := st.RemindJoinWaits(ctx); err != nil || len(told) != 2 {
		t.Fatalf("both lids get the reminder: %v %v", told, err)
	}
	ns := notices(bram)
	if len(ns) != 1 || ns[0].Day == "" {
		t.Fatalf("one row in the bell, now with the day: %+v", ns)
	}
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM notices WHERE kind = 'aanvraag'`).Scan(&n)
	if n != 2 {
		t.Fatalf("aanvraag rows = %d, want one per lid", n)
	}
}
