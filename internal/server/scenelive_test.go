package server

import (
	"net/url"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func getSceneLive(t *testing.T, c *client, query string) liveSceneList {
	t.Helper()
	var v liveSceneList
	want(t, c.do("GET", "/api/scene/live"+query, nil, &v), 200)
	if v.Live == nil || v.Upcoming == nil || v.Earlier == nil {
		t.Fatal("missing lists", v)
	}
	return v
}

func TestSceneLiveBand(t *testing.T) {
	f := broadcastSetup(t)
	f.enable()
	band := "?band=" + itoa(f.ws)
	follow := "/api/scene/follow/" + itoa(f.ws)
	for _, c := range []*client{f.member, f.visitor} {
		want(t, c.do("PUT", follow, map[string]bool{"on": true}, nil), 200)
	}
	if len(getSceneLive(t, f.visitor, band).Upcoming) != 0 {
		t.Fatal("private date listed")
	}
	if l := getSceneLive(t, f.member, band); len(l.Upcoming) != 1 || !l.Upcoming[0].Followed || l.Upcoming[0].Event != f.event || l.Upcoming[0].ID != 0 {
		t.Fatal("upcoming", l)
	}
	p := f.create(map[string]any{"event": f.event})
	if len(liveBell(t, f.member)) != 0 || len(getSceneLive(t, f.member, "").Live) != 0 {
		t.Fatal("announced before signal")
	}
	f.fake.Signal(true, 2)
	f.poll(p.ID, "live")
	before := len(f.fake.Calls)
	if len(liveBell(t, f.host)) != 0 || len(liveBell(t, f.visitor)) != 0 || len(getSceneLive(t, f.visitor, "").Live) != 0 {
		t.Fatal("wrong recipients")
	}
	check := func() {
		t.Helper()
		ns := liveBell(t, f.member)
		if len(ns) != 1 || ns[0].Page != "/live/"+itoa(p.ID) || ns[0].FollowBand != f.ws || ns[0].FollowCard != 0 || !ns[0].Following || ns[0].Band != "De Poolster" || ns[0].Alert == nil || ns[0].Alert.Kind != "events" {
			// A lid who also follows: one notice, under "events" (own band).
			t.Fatal("missing live notice", ns)
		}
	}
	check()
	if l := getSceneLive(t, f.member, "?event="+itoa(f.event)); len(l.Upcoming) != 0 || len(l.Live) != 1 || l.Live[0].ID != p.ID || l.Live[0].Card != 0 || !l.Live[0].Followed {
		t.Fatal("event", l)
	}
	if before != len(f.fake.Calls) {
		t.Fatal("discovery contacted the provider")
	}
	f.fake.Signal(false, 0)
	f.poll(p.ID, "interrupted")
	f.fake.Signal(true, 2)
	f.poll(p.ID, "live")
	check()
	for _, on := range []bool{false, true} {
		want(t, f.member.do("PUT", follow, map[string]bool{"on": on}, nil), 200)
		if len(liveBell(t, f.member)) != 0 {
			t.Fatal("unfollow restored old notice")
		}
	}
	var count int
	if err := f.st.DB.QueryRow("SELECT count(*) FROM scene_notices WHERE stream_id=?", p.ID).Scan(&count); err != nil || count != 1 {
		t.Fatal("private or duplicate notice", count, err)
	}
	f.exec("INSERT INTO person_blocks(account_id,blocked_account,created_at) VALUES(?,?,unixepoch())", account(f.host), account(f.member))
	if len(getSceneLive(t, f.member, band).Live) != 0 {
		t.Fatal("blocked viewer")
	}
}

func TestSceneLiveFollowedFirst(t *testing.T) {
	f := broadcastSetup(t)
	ctx := t.Context()
	card, err := f.st.SaveCard(ctx, account(f.visitor), store.MusicianCard{Name: "Solist", On: true})
	if err != nil {
		t.Fatal(err)
	}
	f.enable()
	want(t, f.member.do("PUT", "/api/scene/follow/"+itoa(f.ws), map[string]bool{"on": true}, nil), 200)
	b := f.create(map[string]any{"event": f.event})
	f.fake.Signal(true, 2)
	f.poll(b.ID, "live")
	var p publisher
	want(t, f.visitor.do("POST", streams, map[string]any{"audience": "hub"}, &p), 201)
	f.fake.Signal(true, 2)
	f.poll(p.ID, "live")
	l := getSceneLive(t, f.member, "?now=1")
	if len(l.Live) != 2 || l.Live[0].ID != b.ID || !l.Live[0].Followed || l.Live[1].ID != p.ID || l.Live[1].Followed || !l.Live[1].CanFollow {
		t.Fatal("order", l)
	}
	l = getSceneLive(t, f.member, "?card="+itoa(card.ID))
	if len(l.Live) != 1 || l.Live[0].Card != card.ID || l.Live[0].Title != "Solist" || l.Live[0].Event != 0 {
		t.Fatal("card", l)
	}
	f.exec("INSERT INTO mod_hidden(kind,target_id,at) VALUES('card',?,unixepoch())", card.ID)
	if len(getSceneLive(t, f.member, "?card="+itoa(card.ID)).Live) != 0 {
		t.Fatal("hidden card")
	}
	want(t, f.member.do("POST", p.path()+"/play", nil, nil), 404)
	for _, q := range []string{"?band=0", "?card=1&band=1", "?event=2&event=2"} {
		want(t, f.member.do("GET", "/api/scene/live"+q, nil, nil), 400)
	}
}
func TestSceneLiveReplay(t *testing.T) {
	f, p, key := publicJam(t)
	ctx := t.Context()
	q := "?band=" + itoa(f.ws)
	if l := getSceneLive(t, f.visitor, q); len(l.Live) != 1 || l.Live[0].ID != p.ID || !l.Live[0].CanFollow {
		t.Fatal("public live", l)
	}
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.s.fwTick(ctx)
	if l := getSceneLive(t, f.visitor, q); len(l.Earlier) != 1 || l.Earlier[0].Path != "/kijken/"+key || l.Earlier[0].Until <= time.Now().Unix() || len(l.Live) != 0 || len(l.Upcoming) != 0 {
		t.Fatal("replay", l)
	}
	if l := getSceneLive(t, f.visitor, "?now=1"); len(l.Earlier) != 0 {
		t.Fatal("replay in current broadcasts", l)
	}
	f.exec("UPDATE fw_connector SET failures=3")
	if len(getSceneLive(t, f.visitor, q).Earlier) != 0 {
		t.Fatal("private recording substituted for replay")
	}
	f.exec("UPDATE fw_connector SET failures=0")
	want(t, f.host.do("DELETE", p.path()+"/replay", nil, nil), 204)
	if len(getSceneLive(t, f.visitor, q).Earlier) != 0 {
		t.Fatal("withdrawn replay")
	}
}

func TestSceneLiveQuiet(t *testing.T) {
	fp := newFakePush(t)
	f := broadcastSetup(t, func(s *server) {
		s.pushNow = func() time.Time { return time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC) }
	}, withPush(func(u *url.URL) bool { return u.Scheme == "http" && u.Hostname() == "127.0.0.1" }, time.Millisecond, time.Millisecond))
	f.enable()
	want(t, fp.subscribe(f.member, "/chosen", "volgen"), 200)
	want(t, f.member.do("PUT", "/api/me/notifications", map[string]any{"quiet": true, "from": 11, "to": 14, "tz": 0}, nil), 200)
	want(t, f.member.do("PUT", "/api/scene/follow/"+itoa(f.ws), map[string]bool{"on": true}, nil), 200)
	p := f.create(map[string]any{"event": f.event})
	f.fake.Signal(true, 2)
	f.poll(p.ID, "live")
	a := account(f.member)
	for deadline := time.Now().Add(2 * time.Second); ; {
		f.s.push.mu.Lock()
		n := len(f.s.push.held[a])
		f.s.push.mu.Unlock()
		if n > 0 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("live push ignored quiet hours")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if len(liveBell(t, f.member)) != 1 {
		t.Fatal("quiet hours hid the bell")
	}
}

func TestSceneLiveReleaseFallback(t *testing.T) {
	mp, probe := FindFFmpeg("", "")
	if mp == "" || probe == "" {
		t.Skip("requires ffmpeg and ffprobe")
	}
	ctx := t.Context()
	f, p, _ := publicJam(t)
	WithFFmpeg(mp, probe)(f.s)
	f.fake.ChapterBytes = nil
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	a, err := f.st.NextArchive(ctx)
	if err != nil || a.Stream != p.ID {
		t.Fatal(a, err)
	}
	if err = f.s.runArchive(ctx, a); err != nil {
		t.Fatal(err)
	}
	items, err := f.st.ArchivedMedia(ctx, p.ID)
	if err != nil || len(items) != 1 {
		t.Fatal(items, err)
	}
	id := items[0].ID
	f.exec("UPDATE media SET state='ready' WHERE id=?", id)
	req := map[string]any{"media_id": id, "title": "Wolken", "audience": "scene", "own_work": true}
	var x releaseView
	want(t, f.host.do("POST", "/api/band/releases", req, &x), 201)
	f.exec("UPDATE fw_connector SET failures=3")
	list := getSceneLive(t, f.visitor, "")
	if len(list.Earlier) != 1 || !list.Earlier[0].Audio || list.Earlier[0].Path != "/scene/bands/"+itoa(f.ws)+"/r/"+itoa(x.ID) || list.Earlier[0].Release != x.ID {
		t.Fatal("no independent audio fallback", list)
	}
	want(t, f.visitor.do("GET", "/api/releases/"+itoa(x.ID), nil, nil), 200)
	f.exec("UPDATE releases SET audience='aanhang' WHERE id=?", x.ID)
	if l := getSceneLive(t, f.visitor, ""); len(l.Earlier) != 0 {
		t.Fatal("restricted audio fallback", l)
	}
	if l := getSceneLive(t, f.member, ""); len(l.Earlier) != 1 {
		t.Fatal("missing member fallback", l)
	}
	f.exec("UPDATE releases SET mod_hidden=1 WHERE id=?", x.ID)
	if l := getSceneLive(t, f.member, ""); len(l.Earlier) != 0 {
		t.Fatal("hidden release", l)
	}
}

func TestSceneLivePersonal(t *testing.T) {
	f := broadcastSetup(t)
	ctx := t.Context()
	card, err := f.st.SaveCard(ctx, account(f.host), store.MusicianCard{Name: "Solist", On: true})
	if err != nil {
		t.Fatal(err)
	}
	scope := "?card=" + itoa(card.ID)
	if err := f.st.CardFollow(ctx, account(f.visitor), card.ID, true); err != nil {
		t.Fatal(err)
	}
	trial := f.create(map[string]any{"trial": true})
	f.fake.Signal(true, 2)
	f.poll(trial.ID, "live")
	if l := getSceneLive(t, f.visitor, scope); len(l.Live) != 0 || len(l.Upcoming) != 0 {
		t.Fatal("trial", l)
	}
	want(t, f.host.do("POST", trial.path()+"/stop", nil, nil), 200)
	f.s.fwTick(ctx) // drain trial deletion before the replay worker runs
	p := f.create(map[string]any{"audience": "public", "rights": true, "record": true, "replay": "30d"})
	f.fake.Signal(true, 2)
	f.poll(p.ID, "live")
	if l := getSceneLive(t, f.visitor, scope); len(l.Live) != 1 || !l.Live[0].Followed || l.Live[0].Title != "Solist" {
		t.Fatal("live", l)
	}
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.s.fwTick(ctx)
	if l := getSceneLive(t, f.visitor, scope); len(l.Earlier) != 1 || l.Earlier[0].Event != 0 || l.Earlier[0].Path == "" {
		t.Fatal("replay", l)
	}
	if l := getSceneLive(t, f.visitor, "?band="+itoa(f.ws)); len(l.Earlier) != 0 {
		t.Fatal("private affiliation", l)
	}
	f.exec("INSERT INTO person_blocks(account_id,blocked_account,created_at) VALUES(?,?,unixepoch())", account(f.host), account(f.visitor))
	if l := getSceneLive(t, f.visitor, scope); len(l.Earlier) != 0 {
		t.Fatal("blocked viewer", l)
	}
}
