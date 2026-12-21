package server

import (
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func liveBell(t *testing.T, c *client) []alertNotice {
	t.Helper()
	var ns []alertNotice
	want(t, c.do("GET", "/api/notices", nil, &ns), 200)
	var out []alertNotice
	for _, n := range ns {
		if n.Kind == "scene-live" {
			out = append(out, n)
		}
	}
	return out
}

func TestBroadcastFollowerSignal(t *testing.T) {
	fp := newFakePush(t)
	f := broadcastSetup(t, func(s *server) {
		s.pushNow = func() time.Time { return time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC) }
	},
		withPush(func(u *url.URL) bool { return u.Scheme == "http" && u.Hostname() == "127.0.0.1" }, time.Millisecond, time.Millisecond))
	ctx := t.Context()
	host, fan := account(f.host), account(f.member)
	card, err := f.st.SaveCard(ctx, host, store.MusicianCard{Name: "Licht", On: true})
	if err != nil {
		t.Fatal(err)
	}
	follow := "/api/muzikanten/" + itoa(card.ID) + "/follow"
	for _, c := range []*client{f.member, f.visitor} {
		want(t, c.do("PUT", follow, map[string]any{"on": true}, nil), 200)
	}
	want(t, fp.subscribe(f.member, "/chosen", "volgen"), 200)
	want(t, fp.subscribe(f.visitor, "/other", "talk"), 200)
	trial := f.create(map[string]any{"trial": true})
	f.fake.Signal(true, 2)
	f.poll(trial.ID, "live")
	if len(liveBell(t, f.member)) != 0 {
		t.Fatal("trial disclosed")
	}
	want(t, f.host.do("POST", trial.path()+"/stop", nil, nil), 200)
	p := f.create(map[string]any{"audience": "followers"})
	if len(liveBell(t, f.member)) != 0 {
		t.Fatal("announced before signal")
	}
	before := f.st.SceneUnread(ctx, fan)
	f.fake.Signal(true, 2)
	f.poll(p.ID, "live")
	path := "/live/" + itoa(p.ID)
	assertBell := func(c *client) {
		t.Helper()
		ns := liveBell(t, c)
		if len(ns) != 1 || ns[0].Page != path || ns[0].FollowCard != card.ID || !ns[0].Following || ns[0].Band != "Licht" || ns[0].Alert == nil || ns[0].Alert.Kind != "volgen" || ns[0].Alert.Body != "Licht is nu live" || ns[0].Alert.Path != path {
			t.Fatalf("bad follower notice %+v", ns)
		}
	}
	assertBell(f.member)
	assertBell(f.visitor)
	if len(liveBell(t, f.host)) != 0 || f.st.SceneUnread(ctx, fan) != before+1 {
		t.Fatal("unexpected recipient or unread count")
	}
	if alerts := fp.waitFor(t, "/chosen", 1); alerts[0].Path != path || alerts[0].Body != "Licht is nu live" {
		t.Fatalf("bad push %+v", alerts)
	}
	var detail map[string]any
	want(t, f.member.do("GET", p.path(), nil, &detail), 200)
	if detail["title"] != "Licht" || detail["owner"] != nil || detail["viewers"] != nil {
		t.Fatalf("unexpected viewer detail %+v", detail)
	}
	for _, c := range []*client{f.host, f.visitor} {
		var listing []struct {
			Title string
			Card  int64
			Owner bool
		}
		want(t, c.do("GET", streams, nil, &listing), 200)
		if len(listing) != 1 || listing[0].Title != "Licht" || listing[0].Owner != (c == f.host) || listing[0].Card != card.ID {
			t.Fatalf("listing %+v", listing)
		}
	}
	f.fake.Signal(false, 0)
	f.poll(p.ID, "interrupted")
	late := joined(t, f.ts, f.st, f.other, "Zon")
	want(t, late.do("PUT", follow, map[string]any{"on": true}, nil), 200)
	f.fake.Signal(true, 3)
	f.poll(p.ID, "live")
	assertBell(f.member)
	if len(liveBell(t, late)) != 0 || len(fp.messages("/chosen")) != 1 || len(fp.messages("/other")) != 0 {
		t.Fatal("reconnect or ignored push preferences")
	}
	want(t, f.member.do("PUT", follow, map[string]any{"on": false}, nil), 200)
	if len(liveBell(t, f.member)) != 0 || f.st.SceneUnread(ctx, fan) != before {
		t.Fatal("unfollow did not retract the notice")
	}
	want(t, f.member.do("GET", p.path(), nil, nil), 404)
	want(t, f.member.do("PUT", follow, map[string]any{"on": true}, nil), 200)
	if len(liveBell(t, f.member)) != 0 {
		t.Fatal("old notice returned after re-follow")
	}
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	if len(liveBell(t, f.visitor)) != 0 {
		t.Fatal("ended notification still offered")
	}
}

func TestBroadcastFollowerAudience(t *testing.T) {
	f := broadcastSetup(t)
	ctx := t.Context()
	host, fan, other := account(f.host), account(f.member), account(f.visitor)
	card, err := f.st.SaveCard(ctx, host, store.MusicianCard{Name: "Zon", On: true})
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range []int64{fan, other} {
		if err := f.st.CardFollow(ctx, id, card.ID, true); err != nil {
			t.Fatal(err)
		}
	}
	p := f.create(map[string]any{"audience": "band", "band": f.ws})
	f.fake.Signal(true, 1)
	f.poll(p.ID, "live")
	if len(liveBell(t, f.member)) != 1 || len(liveBell(t, f.visitor)) != 0 {
		t.Fatal("band-only audience bypass")
	}
	f.exec("UPDATE members SET tier='aanhang' WHERE account_id=?", fan)
	if len(liveBell(t, f.member)) != 0 {
		t.Fatal("former band viewer retained link")
	}
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.exec("INSERT INTO person_blocks(account_id,blocked_account,created_at) VALUES(?,?,unixepoch())", host, other)
	p = f.create(map[string]any{"audience": "hub"})
	f.fake.Signal(true, 1)
	f.poll(p.ID, "live")
	if len(liveBell(t, f.member)) != 1 || len(liveBell(t, f.visitor)) != 0 {
		t.Fatal("block at start ignored")
	}
	f.exec("INSERT INTO person_blocks(account_id,blocked_account,created_at) VALUES(?,?,unixepoch())", fan, host)
	if len(liveBell(t, f.member)) != 0 {
		t.Fatal("block after start ignored")
	}
	f.exec("DELETE FROM person_blocks WHERE blocked_account IN (?,?)", host, other)
	if len(liveBell(t, f.member)) != 0 || len(liveBell(t, f.visitor)) != 0 {
		t.Fatal("revoked notice returned after unblock")
	}
}

func TestBroadcastFollowerHostChoices(t *testing.T) {
	f := broadcastSetup(t)
	for _, c := range []*client{f.host, f.member, f.visitor} {
		if _, err := f.st.SaveCard(t.Context(), account(c), store.MusicianCard{Name: "Maan", On: true}); err != nil {
			t.Fatal(err)
		}
	}
	f.exec("UPDATE members SET tier='invaller' WHERE account_id=?", account(f.member))
	for _, c := range []*client{f.member, f.visitor} {
		var o broadcastOptions
		want(t, c.do("GET", "/api/live/options", nil, &o), 200)
		if len(o.Events) != 0 {
			t.Fatal("event leaked to non-host")
		}
	}
	for _, enabled := range []bool{false, true} {
		if enabled {
			f.enable()
		}
		var o broadcastOptions
		want(t, f.host.do("GET", "/api/live/options", nil, &o), 200)
		if len(o.Events) != 1 || o.Events[0].ID != f.event || o.Events[0].Slug == "" || o.Events[0].Enabled != enabled {
			t.Fatalf("event choices %+v", o.Events)
		}
	}
}

func TestBroadcastFollowerMail(t *testing.T) {
	ctx := t.Context()
	e := &mailEnvT{clock: &atomic.Int64{}, box: &mailBox{}}
	e.at(time.Now())
	f := broadcastSetup(t, WithPublicURL("https://akkoord.example"), withMailTest(e.box.send, nil, func() time.Time { return time.UnixMilli(e.clock.Load()) }))
	e.st, e.m = f.st, f.s.mail
	e.m.quiet = false
	e.relayOn(t, f.host, "smtp.example.org", 587, "starttls")
	e.confirm(t, f.member, "fan@example.org")
	e.confirm(t, f.visitor, "without@example.org")
	want(t, f.member.do("PUT", "/api/mail/prefs", map[string]any{"kinds": []string{"volgen"}}, nil), 200)
	card, err := f.st.SaveCard(ctx, account(f.host), store.MusicianCard{Name: "Licht", On: true})
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []*client{f.member, f.visitor} {
		if err := f.st.CardFollow(ctx, account(c), card.ID, true); err != nil {
			t.Fatal(err)
		}
	}
	start := func() publisher {
		p := f.create(map[string]any{"audience": "hub"})
		f.fake.Signal(true, 2)
		f.poll(p.ID, "live")
		e.later(t, time.Now().Add(21*time.Minute))
		return p
	}
	base := len(e.box.all())
	p := start()
	e.m.round(ctx)
	msg := e.box.wait(t, base+1)[base].msg
	if msg.To != "fan@example.org" || !strings.Contains(msg.Body, "Licht is nu live") || !strings.Contains(msg.Body, "https://akkoord.example/live/"+itoa(p.ID)) {
		t.Fatalf("incorrect live mail: %+v", msg)
	}
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	start()
	if err := f.st.CardFollow(ctx, account(f.member), card.ID, false); err != nil {
		t.Fatal(err)
	}
	e.m.round(ctx)
	time.Sleep(50 * time.Millisecond)
	if got := e.box.all(); len(got) != base+1 {
		t.Fatal("mail despite withdrawal or missing opt-in")
	}
}
