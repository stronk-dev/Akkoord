package server

import (
	"encoding/json"
	"net/url"
	"testing"
	"time"
)

// A band's stream reaches its own lids and invallers without a follow, once
// for a member who also follows, under "events" and each device's own kinds;
// Vandaag shows Nu live with Kijken while it runs (LIVE.md, The band's own
// members).
func TestBandLiveTellsOwnMembers(t *testing.T) {
	fp := newFakePush(t)
	f := broadcastSetup(t, func(s *server) {
		s.pushNow = func() time.Time { return time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC) }
	}, withPush(func(u *url.URL) bool { return u.Scheme == "http" && u.Hostname() == "127.0.0.1" }, time.Millisecond, time.Millisecond))
	ctx := t.Context()
	f.enable()
	sub := joined(t, f.ts, f.st, f.ws, "Ilse")
	f.exec("UPDATE members SET tier='invaller' WHERE account_id=?", account(sub))
	// Lars is a lid who also follows his own band: one notice, not two.
	if err := f.st.Follow(ctx, account(f.member), f.ws, true); err != nil {
		t.Fatal(err)
	}
	if err := f.st.Follow(ctx, account(f.visitor), f.ws, true); err != nil {
		t.Fatal(err)
	}
	want(t, fp.subscribe(f.member, "/lid", "events"), 200)
	want(t, fp.subscribe(sub, "/invaller", "talk"), 200)

	p := f.create(map[string]any{"event": f.event})
	if len(liveBell(t, f.member)) != 0 {
		t.Fatal("announced before the first signal")
	}
	f.fake.Signal(true, 2)
	f.poll(p.ID, "live")
	path := "/live/" + itoa(p.ID)
	for _, c := range []*client{f.member, sub} {
		ns := liveBell(t, c)
		if len(ns) != 1 || ns[0].Page != path || ns[0].Alert == nil || ns[0].Alert.Kind != "events" || ns[0].Alert.Body != "De Poolster is nu live" || ns[0].Alert.Path != path {
			t.Fatalf("own band notice %+v", ns)
		}
	}
	var n int
	f.st.DB.QueryRow("SELECT count(*) FROM scene_notices WHERE stream_id=? AND account_id=?", p.ID, account(f.member)).Scan(&n)
	if n != 1 {
		t.Fatalf("member who follows got %d notices", n)
	}
	// The streamer, and a follower outside the band audience, hear nothing.
	if len(liveBell(t, f.host)) != 0 || len(liveBell(t, f.visitor)) != 0 {
		t.Fatal("streamer or outsider told")
	}
	if alerts := fp.waitFor(t, "/lid", 1); alerts[0].Path != path || alerts[0].Body != "De Poolster is nu live" {
		t.Fatalf("bad push %+v", alerts)
	}
	time.Sleep(50 * time.Millisecond)
	if len(fp.messages("/invaller")) != 0 {
		t.Fatal("push despite the device's own kinds")
	}

	// Vandaag: Nu live with Kijken for the band, never for the streamer.
	live := func(c *client) []startLive {
		t.Helper()
		v, _ := startOf(t, c, "")
		for _, w := range v.Widgets {
			if w.ID == "live" {
				var d struct{ Streams []startLive }
				if err := json.Unmarshal(w.Data, &d); err != nil {
					t.Fatal(err)
				}
				if w.U != uNu {
					t.Fatalf("Nu live not Nu: %d", w.U)
				}
				return d.Streams
			}
		}
		return nil
	}
	for _, c := range []*client{f.member, sub} {
		if ls := live(c); len(ls) != 1 || ls[0].Path != path || ls[0].Band != "De Poolster" || ls[0].Started == 0 {
			t.Fatalf("Nu live tile %+v", ls)
		}
	}
	if len(live(f.host)) != 0 || len(live(f.visitor)) != 0 {
		t.Fatal("Nu live for the streamer or outside the audience")
	}
	// The player opens from the notice's path.
	want(t, f.member.do("POST", p.path()+"/play", nil, nil), 200)

	// Leaving the band retracts the notice and the tile.
	f.exec("UPDATE members SET removed_at=unixepoch() WHERE account_id=?", account(sub))
	if len(liveBell(t, sub)) != 0 {
		t.Fatal("former invaller kept the notice")
	}
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	if len(liveBell(t, f.member)) != 0 || len(live(f.member)) != 0 {
		t.Fatal("ended stream still offered")
	}
}
