package server

import (
	"context"
	"encoding/json"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// followNotices: the person's follow notices (the bell's own list).
func followNotices(t *testing.T, c *client) []alertNotice {
	t.Helper()
	var ns []alertNotice
	want(t, c.do("GET", "/api/notices", nil, &ns), 200)
	out := []alertNotice{}
	for _, n := range ns {
		if n.Kind == "scene-release" || n.Kind == "scene-post" {
			out = append(out, n)
		}
	}
	return out
}

func account(c *client) int64 {
	var me struct{ Account int64 }
	c.do("GET", "/api/me", nil, &me)
	return me.Account
}

// Following tells you (DESIGN §7.0.5): a follower who may hear a release
// gets one bell notice per band per day, however many releases; the alert
// (push, mail) carries the band and a fixed line, never the title or note.
// A non-follower, a follower outside the audience, a blocked band or person
// and the band's own members get nothing; a withdrawn release is never
// announced; Niet meer volgen is in the notice; the weekly digest lists the
// releases; nobody sees who follows.
func TestFollowNotices(t *testing.T) {
	f := newReleaseFixture(t)
	ctx := context.Background()
	ws := itoa(f.ws)
	nobody := joined(t, f.ts, f.st, func() int64 { w, _ := f.st.CreateWorkspace(ctx, "Five"); return w }(), "Nina")
	for name, c := range map[string]*client{"fan": f.fan, "other": f.other, "blocked band": f.banned, "blocked person": f.personal, "own lid": f.c} {
		if code := c.do("PUT", "/api/scene/follow/"+ws, map[string]any{"on": true}, nil); code != 200 {
			t.Fatalf("%s follows = %d", name, code)
		}
	}
	want(t, f.a.do("PUT", "/api/directory/profile", map[string]any{"listed": true}, nil), 200)
	var card map[string]any
	want(t, f.other.do("GET", "/api/directory/"+ws, nil, &card), 200)
	if card["followed"] != true {
		t.Fatalf("the channel says whether I follow: %v", card)
	}
	// The bandgids row says it too (Volgen on the row), only for the viewer.
	var dir []store.Profile
	want(t, f.other.do("GET", "/api/directory", nil, &dir), 200)
	found := false
	for _, p := range dir {
		if p.Band == f.ws {
			found = p.Followed
		}
	}
	if !found {
		t.Fatalf("the bandgids row says whether I follow: %+v", dir)
	}

	// A release for the band and its aanhang: only the fan hears of it.
	code, rel1 := f.release(map[string]any{"recording": f.take, "title": "Nachtbus", "note": "Notitie KROKODIL", "audience": "aanhang"})
	want(t, code, 201)
	fan := followNotices(t, f.fan)
	if len(fan) != 1 || fan[0].Band != "One" || fan[0].What != "Nachtbus" || fan[0].Count != 1 || !fan[0].Following || fan[0].FollowBand != f.ws ||
		fan[0].Page != "/scene/bands/"+ws+"/r/"+relID(rel1) || fan[0].Read {
		t.Fatalf("the fan's notice = %+v", fan)
	}
	if a := fan[0].Alert; a == nil || a.Kind != "volgen" || a.Title != "One" || a.Body != "One bracht iets nieuws uit" || a.Path != fan[0].Page {
		t.Fatalf("the alert = %+v", fan[0].Alert)
	}
	for name, c := range map[string]*client{"other band": f.other, "blocked band": f.banned, "blocked person": f.personal, "own lid": f.c, "not following": nobody} {
		if n := followNotices(t, c); len(n) != 0 {
			t.Errorf("%s got %+v for an aanhang release", name, n)
		}
	}
	want(t, f.fan.do("POST", "/api/notices/seen", map[string]any{}, nil), 204)

	// A second take, released the same day for everyone signed in: still one
	// notice for the fan (unread again, count 2); the other band's musician
	// hears of it; the blocked still do not.
	f.a.do("GET", f.path, nil, &f.src)
	f.edit["chapters"].([]any)[2].(map[string]any)["omit"] = false
	f.save(t)
	f.publish(t)
	take2 := f.takes(t)[f.src.Chapters[2].ID].Take
	if take2 == 0 {
		t.Fatal("no second take")
	}
	code, rel2 := f.release(map[string]any{"recording": take2, "title": "Avondrood", "audience": "scene"})
	want(t, code, 201)
	fan = followNotices(t, f.fan)
	if len(fan) != 1 || fan[0].Count != 2 || fan[0].What != "Avondrood" || fan[0].Read || fan[0].Alert.Body != "One bracht 2 nieuwe opnames uit" {
		t.Fatalf("two releases in a day = %+v", fan)
	}
	other := followNotices(t, f.other)
	if len(other) != 1 || other[0].What != "Avondrood" || other[0].Count != 1 {
		t.Fatalf("the other band's musician = %+v", other)
	}
	for name, c := range map[string]*client{"blocked band": f.banned, "blocked person": f.personal, "own lid": f.c, "not following": nobody} {
		if n := followNotices(t, c); len(n) != 0 {
			t.Errorf("%s got %+v for a scene release", name, n)
		}
	}
	// Widening the first release to the scene tells those who could not hear it; an edit tells nobody.
	want(t, f.a.do("PUT", "/api/band/releases/"+relID(rel1), map[string]any{"audience": "scene"}, nil), 200)
	want(t, f.a.do("PUT", "/api/band/releases/"+relID(rel1), map[string]any{"title": "Nachtbus (live)"}, nil), 200)
	if other = followNotices(t, f.other); len(other) != 1 || other[0].Count != 2 {
		t.Fatalf("after widening = %+v", other)
	}
	if fan = followNotices(t, f.fan); fan[0].Count != 2 {
		t.Fatalf("the fan could already hear it: %+v", fan)
	}
	// Never the note, in any notice or alert.
	for _, c := range []*client{f.fan, f.other} {
		b, _ := json.Marshal(followNotices(t, c))
		if strings.Contains(string(b), "KROKODIL") {
			t.Fatalf("the note in a notice: %s", b)
		}
	}

	// The weekly digest: Nieuw van wie je volgt, owner and title, no numbers.
	acct := account(f.other)
	f.st.MaybeDigest(ctx, acct, time.Now()) // starts the clock
	f.st.DB.Exec(`UPDATE scene_digests SET last_at = ? WHERE account_id = ?`, time.Now().AddDate(0, 0, -8).UnixMilli(), acct)
	if ok, err := f.st.MaybeDigest(ctx, acct, time.Now()); !ok || err != nil {
		t.Fatalf("digest = %v %v", ok, err)
	}
	var ns []alertNotice
	f.other.do("GET", "/api/notices", nil, &ns)
	var digest *alertNotice
	for i := range ns {
		if ns[i].Kind == "scene-digest" {
			digest = &ns[i]
		}
	}
	if digest == nil || len(digest.Lines) != 2 || digest.Lines[0].Owner != "One" || digest.Lines[0].Title != "Avondrood" || digest.Lines[1].Title != "Nachtbus (live)" || digest.Alert != nil {
		t.Fatalf("digest = %+v", digest)
	}

	// Niet meer volgen.
	want(t, f.other.do("PUT", "/api/scene/follow/"+ws, map[string]any{"on": false}, nil), 200)
	if other = followNotices(t, f.other); len(other) != 1 || other[0].Following {
		t.Fatalf("after Niet meer volgen = %+v", other)
	}

	// Withdrawn: the notice that announces it is gone (and so never pushed or mailed).
	want(t, f.a.do("PUT", "/api/band/releases/"+relID(rel1), map[string]any{"state": "withdrawn"}, nil), 200)
	if other = followNotices(t, f.other); len(other) != 1 { // its latest is still Avondrood
		t.Fatalf("after withdrawing the older one = %+v", other)
	}
	want(t, f.a.do("PUT", "/api/band/releases/"+relID(rel2), map[string]any{"state": "withdrawn"}, nil), 200)
	if fan = followNotices(t, f.fan); len(fan) != 0 {
		t.Fatalf("a withdrawn release is still announced: %+v", fan)
	}

	// Nobody sees who follows: not the lids, not in any band response.
	for _, path := range []string{"/api/band/releases", "/api/directory/" + ws + "/channel", "/api/directory/" + ws} {
		_, body, _ := f.a.raw("GET", path, nil, nil)
		for _, name := range []string{"Fan", "Olga", "follower"} {
			if strings.Contains(string(body), name) {
				t.Fatalf("%s names %q: %s", path, name, body)
			}
		}
	}
}

// A Muzikantkaart can be followed: privately, not your own, not when off.
func TestFollowCard(t *testing.T) {
	ts, st, _ := setupPush(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	ws2, _ := st.CreateWorkspace(ctx, "Buren")
	femke := joined(t, ts, st, ws, "Femke")
	lars := joined(t, ts, st, ws2, "Lars")
	want(t, femke.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Femke", "instruments": []string{"bas"}}, nil), 200)
	var cards []store.PublicCard
	lars.do("GET", "/api/muzikanten", nil, &cards)
	if len(cards) != 1 || cards[0].Followed {
		t.Fatalf("cards = %+v", cards)
	}
	id := itoa(cards[0].ID)
	want(t, lars.do("PUT", "/api/muzikanten/"+id+"/follow", map[string]any{"on": true}, nil), 200)
	want(t, femke.do("PUT", "/api/muzikanten/"+id+"/follow", map[string]any{"on": true}, nil), 400)
	lars.do("GET", "/api/muzikanten", nil, &cards)
	if !cards[0].Followed {
		t.Fatal("Lars does not see that he follows")
	}
	cards = nil
	femke.do("GET", "/api/muzikanten", nil, &cards)
	if cards[0].Followed {
		t.Fatal("Femke's own view says followed")
	}
	if got := st.Followers(ctx, store.FollowOwner{Card: account(femke)}); len(got) != 1 || got[0] != account(lars) {
		t.Fatalf("followers = %v", got)
	}
	want(t, femke.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": false, "name": "Femke"}, nil), 200)
	want(t, lars.do("PUT", "/api/muzikanten/"+id+"/follow", map[string]any{"on": true}, nil), 404)
	want(t, lars.do("PUT", "/api/muzikanten/"+id+"/follow", map[string]any{"on": false}, nil), 200)
	if got := st.Followers(ctx, store.FollowOwner{Card: account(femke)}); len(got) != 0 {
		t.Fatalf("after Niet meer volgen: %v", got)
	}
}

// Push kind volgen: only on a device that ticked it, never at night (held
// until 9:00 and then sent once, if still unread), a fixed line.
func TestFollowPush(t *testing.T) {
	ts, st, p := setupPush(t)
	ctx := context.Background()
	fp := newFakePush(t)
	var clock atomic.Int64
	clock.Store(time.Date(2026, 12, 18, 23, 30, 0, 0, p.zone).UnixMilli())
	p.mu.Lock()
	p.now = func() time.Time { return time.UnixMilli(clock.Load()) }
	p.mu.Unlock()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	ws2, _ := st.CreateWorkspace(ctx, "Buren")
	lars := joined(t, ts, st, ws2, "Lars")
	joris := joined(t, ts, st, ws2, "Joris")
	want(t, fp.subscribe(lars, "/lars", "talk", "volgen"), 200)
	want(t, fp.subscribe(joris, "/joris", "talk", "events"), 200)
	tell := func(c *client) {
		a := account(c)
		st.TellFollower(ctx, a, store.FollowOwner{Band: ws, Name: "De Wolven"}, "post", 0, "", time.Now())
		p.enqueue(a, 0, 0)
	}
	tell(lars)
	tell(joris)
	time.Sleep(200 * time.Millisecond)
	if m := fp.messages("/lars"); len(m) != 0 {
		t.Fatalf("pushed at night: %+v", m)
	}
	clock.Store(time.Date(2026, 12, 19, 9, 1, 0, 0, p.zone).UnixMilli())
	p.releaseHeld()
	m := fp.waitFor(t, "/lars", 1)
	if m[0].Kind != "volgen" || m[0].Title != "De Wolven" || m[0].Body != "De Wolven schreef een bericht" || m[0].Path != "/scene/bands/"+itoa(ws) {
		t.Fatalf("the follow push = %+v", m[0])
	}
	p.releaseHeld()
	time.Sleep(100 * time.Millisecond)
	if len(fp.messages("/lars")) != 1 || len(fp.messages("/joris")) != 0 {
		t.Fatalf("lars %+v, joris %+v", fp.messages("/lars"), fp.messages("/joris"))
	}
	// In the day: at once; a second item that day is the same notice, so no second push.
	tell(lars)
	time.Sleep(200 * time.Millisecond)
	if len(fp.messages("/lars")) != 1 {
		t.Fatalf("the same notice pushed again: %+v", fp.messages("/lars"))
	}
}

// Mail kind volgen: off by default; when chosen, after the wait, the fixed line.
func TestFollowMail(t *testing.T) {
	e, _, bas, _ := noticeEnv(t)
	ctx := context.Background()
	ws2, _ := e.st.CreateWorkspace(ctx, "Buren")
	base := len(e.box.all())
	acct := account(bas)
	e.st.TellFollower(ctx, acct, store.FollowOwner{Band: ws2, Name: "Buren"}, "post", 0, "", time.Now())
	soon := func(d time.Duration) {
		e.later(t, time.Now().Add(d))
		e.st.DB.Exec(`UPDATE scene_notices SET created_at = ?`, time.Now().Add(d-20*time.Minute).UnixMilli())
		e.m.round(ctx)
		time.Sleep(50 * time.Millisecond)
	}
	soon(time.Minute)
	if len(e.box.all()) != base {
		t.Fatalf("mailed without choosing volgen: %+v", e.box.all()[base:])
	}
	want(t, bas.do("PUT", "/api/mail/prefs", map[string]any{"kinds": []string{"volgen"}}, nil), 200)
	e.st.TellFollower(ctx, acct, store.FollowOwner{Band: ws2, Name: "Buren"}, "post", 0, "", time.Now().Add(24*time.Hour))
	soon(2 * time.Minute)
	ms := e.box.wait(t, base+1)
	m := ms[base].msg
	if !strings.Contains(m.Body, "Buren: Buren schreef een bericht") || !strings.Contains(m.Body, "Nieuw van wie je volgt") || !strings.HasPrefix(m.Unsubscribe, "https://akkoord.example/m/u/") {
		t.Fatalf("follow mail: %+v", m)
	}
}

// A new channel post tells the band's followers who may read it, with the
// band and a fixed line in the bell, push and mail, never the post's text:
// one notice per band per day; the band's own members, the blocked and
// followers outside the post's audience get nothing.
func TestFollowPostNotices(t *testing.T) {
	f := newReleaseFixture(t)
	ws := itoa(f.ws)
	for name, c := range map[string]*client{"fan": f.fan, "other": f.other, "blocked band": f.banned, "blocked person": f.personal, "own lid": f.c} {
		if code := c.do("PUT", "/api/scene/follow/"+ws, map[string]any{"on": true}, nil); code != 200 {
			t.Fatalf("%s follows = %d", name, code)
		}
	}
	post := func(aud, body string) {
		t.Helper()
		want(t, f.a.do("POST", "/api/band/posts", map[string]any{"body": body, "audience": aud, "as_band": true}, nil), 201)
	}
	post("aanhang", "Repetitie KAMEELHAAR verplaatst")
	fan := followNotices(t, f.fan)
	if len(fan) != 1 || fan[0].Kind != "scene-post" || fan[0].Band != "One" || fan[0].What != "" || fan[0].Count != 1 || !fan[0].Following || fan[0].FollowBand != f.ws {
		t.Fatalf("the fan's notice = %+v", fan)
	}
	if a := fan[0].Alert; a == nil || a.Kind != "volgen" || a.Title != "One" || a.Body != "One schreef een bericht" || a.Path != "/scene/bands/"+ws {
		t.Fatalf("the alert = %+v", fan[0].Alert)
	}
	for name, c := range map[string]*client{"other band": f.other, "blocked band": f.banned, "blocked person": f.personal, "own lid": f.c} {
		if n := followNotices(t, c); len(n) != 0 {
			t.Errorf("%s got %+v for an aanhang post", name, n)
		}
	}
	post("scene", "Zaterdag spelen we in KAMEELHAAR")
	if fan = followNotices(t, f.fan); len(fan) != 1 || fan[0].Count != 2 {
		t.Fatalf("two posts in a day = %+v", fan)
	}
	if other := followNotices(t, f.other); len(other) != 1 || other[0].Kind != "scene-post" {
		t.Fatalf("the other band's musician = %+v", other)
	}
	for name, c := range map[string]*client{"blocked band": f.banned, "blocked person": f.personal, "own lid": f.c} {
		if n := followNotices(t, c); len(n) != 0 {
			t.Errorf("%s got %+v for a scene post", name, n)
		}
	}
	for _, c := range []*client{f.fan, f.other} {
		b, _ := json.Marshal(followNotices(t, c))
		if strings.Contains(string(b), "KAMEELHAAR") {
			t.Fatalf("the post's text in a notice: %s", b)
		}
	}
}
