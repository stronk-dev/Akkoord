package server

import "testing"

// The fan-out boundary can target a band, a set of members, a person,
// or all listeners. A tab in a second band only gets account-wide events.
func TestCellLiveFanout(t *testing.T) {
	h := newHub()
	defer h.close()
	var delivery liveFanout = h
	// mine: all the person's members (one account, member 1 in band 1 and 3 in band 2).
	join := func(band, member, acct int64, mine ...int64) *liveConn {
		c := &liveConn{ws: band, acct: acct, tier: "lid", pres: livePresence{Member: member}, mine: map[int64]bool{member: true}, ch: make(chan []byte, 8), revoked: make(chan struct{})}
		for _, id := range mine {
			c.mine[id] = true
		}
		h.add(c)
		return c
	}
	a, b, c := join(1, 1, 10, 3), join(1, 2, 20), join(2, 3, 10, 1)
	want := func(everyone ...*liveConn) {
		t.Helper()
		wanted := map[*liveConn]bool{}
		for _, x := range everyone {
			wanted[x] = true
		}
		for _, x := range []*liveConn{a, b, c} {
			if (len(x.ch) == 1) != wanted[x] || len(x.ch) > 1 {
				t.Fatalf("member %d got %d events, wanted delivery %t", x.pres.Member, len(x.ch), wanted[x])
			}
			if wanted[x] {
				<-x.ch
			}
		}
	}
	delivery.publish(1, liveEvent{Type: "changed", Topic: "planner"})
	want(a, b)
	delivery.publishTo(1, liveEvent{Type: "changed", Topic: "recordings"}, func(id int64) bool { return id == 1 })
	want(a)
	delivery.publishMembers([]int64{1}, liveEvent{Type: "changed", Topic: "talk"})
	want(a)
	delivery.publishMembers([]int64{1}, liveEvent{Type: "changed", Topic: "notices"})
	want(a, c)
	delivery.publishAccount(10, liveEvent{Type: "changed", Topic: "settings"})
	want(a, c)
	delivery.retier(2, "wacht")
	delivery.publish(1, liveEvent{Type: "changed", Topic: "planner"})
	want(a)
	delivery.publishAll(liveEvent{Type: "changed", Topic: "status"})
	want(a, b, c)
	delivery.disconnectAccount(10)
	delivery.publishAll(liveEvent{Type: "changed", Topic: "status"})
	want(b)
}
