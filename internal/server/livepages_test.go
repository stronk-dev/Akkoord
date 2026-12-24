package server

import (
	"context"
	"strings"
	"testing"
	"time"
)

// W39: a refused request reaches the other lids' open Leden pages at once,
// as a bare ping (no id, no name), and never a page of another band.
func TestRequestDecisionTellsLeden(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	other, _ := st.CreateWorkspace(ctx, "Vlaam")
	anna := joined(t, ts, st, ws, "Anna")
	bas := joined(t, ts, st, ws, "Bas")
	kees := joined(t, ts, st, other, "Kees")
	var link struct{ Token, Path string }
	want(t, anna.do("POST", "/api/invites", nil, &link), 200)
	_, path := requestJoin(t, anna, newClient(t, ts.URL), link.Token, "Noor")
	ach, aclose := stream(t, anna, "pageA")
	defer aclose()
	kch, kclose := stream(t, kees, "pageK")
	defer kclose()
	want(t, bas.do("POST", path, map[string]bool{"approve": false}, nil), 204)
	ev, ok := nextTopic(ach, "requests")
	if !ok {
		t.Fatal("Anna's Leden page heard nothing of the refusal")
	}
	if ev.Path != "" || ev.By != "" || ev.Member != 0 || len(ev.Data) > 0 {
		t.Fatalf("the ping says more than that the list changed: %+v", ev)
	}
	if _, ok := nextTopic(kch, "requests"); ok {
		t.Fatal("another band heard of the refusal")
	}
}

// nextTopic returns the first "changed" event of topic within a second.
func nextTopic(ch <-chan liveEvent, topic string) (liveEvent, bool) {
	end := time.After(time.Second)
	for {
		select {
		case ev, ok := <-ch:
			if !ok {
				return liveEvent{}, false
			}
			if ev.Type == "changed" && ev.Topic == topic {
				return ev, true
			}
		case <-end:
			return liveEvent{}, false
		}
	}
}

// W39: the cross-band surfaces reach a person's pages by account, also a page
// in no band (R10's home), never a page still waiting at a band's door; the
// scene-wide ping carries no id, band or name.
func TestSceneAccountFanout(t *testing.T) {
	h := newHub()
	defer h.close()
	var delivery liveFanout = h
	join := func(band, member, acct int64, tier string) *liveConn {
		c := &liveConn{ws: band, acct: acct, tier: tier, pres: livePresence{Member: member}, mine: map[int64]bool{member: true}, ch: make(chan []byte, 8), revoked: make(chan struct{})}
		h.add(c)
		return c
	}
	lid, home, fan, waiting := join(1, 1, 10, "lid"), join(0, 0, 20, "geen"), join(2, 3, 30, "aanhang"), join(3, 4, 40, "wacht")
	got := func(want ...*liveConn) {
		t.Helper()
		wanted := map[*liveConn]bool{}
		for _, x := range want {
			wanted[x] = true
		}
		for name, x := range map[string]*liveConn{"lid": lid, "home": home, "fan": fan, "waiting": waiting} {
			if (len(x.ch) == 1) != wanted[x] || len(x.ch) > 1 {
				t.Fatalf("%s got %d events, wanted delivery %t", name, len(x.ch), wanted[x])
			}
			if wanted[x] {
				msg := string(<-x.ch)
				for _, leak := range []string{`"by"`, `"member"`, `"data"`} {
					if strings.Contains(msg, leak) {
						t.Fatalf("%s got %s, which names more than the list", name, msg)
					}
				}
			}
		}
	}
	delivery.publishScene(liveEvent{Type: "changed", Topic: "prikbord", Path: "/api/prikbord", By: "Anna", Member: 1})
	got(lid, home, fan)
	delivery.publishAccounts([]int64{20, 40}, liveEvent{Type: "changed", Topic: "talk", Path: "/api/pleinen"}, sceneTier)
	got(home)
	delivery.publishAccounts([]int64{10, 30}, liveEvent{Type: "changed", Topic: "talk", Path: "/api/pleinen"}, nil)
	got(lid, fan)
	// The old member fan-out never reached a page in no band: that was R10's stale Pleinen.
	delivery.publishMembers([]int64{0}, liveEvent{Type: "changed", Topic: "talk"})
	got()
}
