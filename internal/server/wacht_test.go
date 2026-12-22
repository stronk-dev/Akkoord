package server

import (
	"context"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Someone waiting for a second lid reads nothing of the band: the waiting
// page does not ask for the member list, the Overleg counts or the Opnames
// badge; the server refuses the list and the badge, and answers the counts
// as the person, without the band.
func TestWachtReadsNoBandLists(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Wolven")
	a := joined(t, ts, st, ws, "Anna")
	joined(t, ts, st, ws, "Bas")
	fourEyes(t, a)
	y := newClient(t, ts.URL)
	if got := inviteAs(t, a, a, y, "invaller", "Yuri"); got != store.TierWacht {
		t.Fatalf("Yuri = %q, want wacht", got)
	}
	for _, p := range []string{"/api/members", "/api/recordings/unread"} {
		want(t, y.do("GET", p, nil, nil), 403)
		if code := a.do("GET", p, nil, nil); code == 403 { // a lid may (503: no recordings folder in this test)
			t.Errorf("lid %s = 403", p)
		}
	}
	// The unread dots answer as the person (homeMember): their own
	// Gesprekken, never the band's channels or topics.
	var c store.Counts
	want(t, y.do("GET", "/api/convs/counts", nil, &c), 200)
	if len(c.Channels) != 0 || c.Topics != 0 || len(c.Songs) != 0 || len(c.Spaces) != 0 {
		t.Errorf("wacht counts carry the band: %+v", c)
	}
}

// The live channel of someone waiting carries only their own membership
// changing (let in or refused: the account's bands) and server-wide news;
// no presence, no member list, no band name or settings.
func TestLiveForWacht(t *testing.T) {
	for _, ev := range []liveEvent{
		{Type: "presence"},
		{Type: "changed", Topic: "members"},
		{Type: "changed", Topic: "band"},
		{Type: "changed", Topic: "settings"},
		{Type: "changed", Topic: "recordings"},
		{Type: "changed", Topic: "talk"},
		{Type: "changed", Topic: "notices"},
		{Type: "relay"},
	} {
		if liveFor(store.TierWacht, ev) {
			t.Errorf("wacht receives %+v", ev)
		}
	}
	for _, ev := range []liveEvent{
		{Type: "changed", Topic: "bands"},  // let in or refused (retier)
		{Type: "changed", Topic: "status"}, // the server's notice bar
		{Type: "changed", Topic: "push"},   // push switched off server-wide
	} {
		if !liveFor(store.TierWacht, ev) {
			t.Errorf("wacht misses %+v", ev)
		}
	}
	// Aanhang keeps presence and the band's member list.
	if !liveFor(store.TierAanhang, liveEvent{Type: "presence"}) || !liveFor(store.TierAanhang, liveEvent{Type: "changed", Topic: "members"}) {
		t.Error("aanhang lost presence or the member list")
	}
}
