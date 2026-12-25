package server

import (
	"context"
	"database/sql"
	"fmt"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A2 M39 (FT-2, BC-25): a lid adds a bandmate who has no account yet by name
// and tier. The seat is a member like any other: a lid answers for it (via),
// the date's group link lists it, and it counts once it has an answer;
// without one it is "nog niet binnen", never an open answer the band waits
// for. Its claim link is its personal invite.
func TestSeatWithoutAccount(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Vonk")
	anna := joined(t, ts, st, ws, "Anna")
	bas := joined(t, ts, st, ws, "Bas")
	sanne := joined(t, ts, st, ws, "Sanne")
	if _, err := st.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE display_name = 'Sanne'`); err != nil {
		t.Fatal(err)
	}

	var seat struct {
		ID   int64
		Name string
		Tier string
		Seat bool
	}
	want(t, anna.do("POST", "/api/members", map[string]string{"name": " Henk ", "tier": "lid"}, &seat), 201)
	if seat.ID == 0 || seat.Name != "Henk" || seat.Tier != "lid" || !seat.Seat {
		t.Fatalf("seat = %+v", seat)
	}
	want(t, anna.do("POST", "/api/members", map[string]string{"name": "henk", "tier": "lid"}, nil), 409)
	want(t, anna.do("POST", "/api/members", map[string]string{"name": "Kees", "tier": "beheerder"}, nil), 400)
	want(t, anna.do("POST", "/api/members", map[string]string{"name": "", "tier": "lid"}, nil), 400)
	want(t, sanne.do("POST", "/api/members", map[string]string{"name": "Kees", "tier": "lid"}, nil), 403)
	var ms []store.Member
	want(t, bas.do("GET", "/api/members", nil, &ms), 200)
	found := false
	for _, m := range ms {
		found = found || m.ID == seat.ID && m.Seat && m.DisplayName == "Henk"
	}
	if !found {
		t.Fatalf("Leden lists the seat: %+v", ms)
	}

	// A date: Anna can, Bas has not answered, Henk is not in yet.
	day := time.Now().AddDate(0, 0, 5).Format("2006-01-02")
	var ev struct{ ID int64 }
	want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "repetitie", "state": "bevestigd", "start": "20:00"}, &ev), 201)
	want(t, anna.do("PUT", "/api/planner/availability", map[string]any{"day": day, "part": "avond", "answer": "kan"}, nil), 204)
	ready := func() store.Readiness {
		var k struct{ Ready store.Readiness }
		want(t, anna.do("GET", fmt.Sprintf("/api/band/klaar?event=%d", ev.ID), nil, &k), 200)
		return k.Ready
	}
	r := ready()
	if r.Avail.Kan != 1 || r.Avail.Open != 1 || r.Avail.NotIn != 1 || len(r.Waiting) != 1 || r.Waiting[0] != "Bas" {
		t.Fatalf("before Henk answers: %+v waiting %v", r.Avail, r.Waiting)
	}

	// Henk says "ik kan" in the chat; Anna fills it in (via Anna): now he counts.
	want(t, anna.do("PUT", "/api/planner/availability", map[string]any{"day": day, "part": "avond", "answer": "kan", "for": seat.ID}, nil), 204)
	r = ready()
	if r.Avail.Kan != 2 || r.Avail.NotIn != 0 || r.Avail.Open != 1 {
		t.Fatalf("after via: %+v", r.Avail)
	}

	// The seat's claim link is his personal invite: "Ben jij Henk?", in at once as lid, with what the seat holds.
	var claim struct{ Token string }
	want(t, anna.do("POST", fmt.Sprintf("/api/members/%d/seat-claim", seat.ID), nil, &claim), 200)
	var info store.InviteInfo
	want(t, newClient(t, ts.URL).do("GET", "/api/invites/"+claim.Token, nil, &info), 200)
	if info.Seat != "Henk" || info.Tier != "lid" || info.Inviter != "Anna" {
		t.Fatalf("claim = %+v", info)
	}
	henk := newClient(t, ts.URL)
	want(t, henk.do("POST", "/api/join", map[string]any{"token": claim.Token, "age16": true}, nil), 200)
	if id := memberID(t, henk); id != seat.ID {
		t.Fatalf("Henk took his seat: %d != %d", id, seat.ID)
	}
	r = ready()
	if r.Avail.Kan != 2 || r.Avail.NotIn != 0 {
		t.Fatalf("Henk keeps the answer given for his seat: %+v", r.Avail)
	}

	// Bas refuses after all (Toch weigeren): the seat is a seat again, and
	// Henk stays signed in, to no band, told once (leader, 25 Dec 2026, as M20).
	want(t, bas.do("POST", fmt.Sprintf("/api/personal-joins/%d/refuse", seat.ID), nil, nil), 204)
	var hme struct {
		Tier    string
		Refused *store.Refusal
	}
	if code := henk.do("GET", "/api/me", nil, &hme); code != 200 || hme.Tier != store.TierNone || hme.Refused == nil || hme.Refused.Band != "Vonk" {
		t.Fatalf("a refused seat claim: %d %+v", code, hme)
	}
	want(t, henk.do("GET", "/api/songs", nil, nil), 403)
	var acct sql.NullInt64
	st.DB.QueryRow(`SELECT account_id FROM members WHERE id = ?`, seat.ID).Scan(&acct)
	if acct.Valid {
		t.Fatal("the seat is a seat again")
	}
}
