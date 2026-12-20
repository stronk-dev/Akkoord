package server

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestFirstForumPost(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Maan")
	admin := joined(t, ts, st, ws, "Mo")
	invite := joined(t, ts, st, ws, "Rob")
	author := joined(t, ts, st, ws, "Loes")
	moderator := joined(t, ts, st, ws, "Ada")
	makeAdmin(t, st, admin)
	p := seedPlein(t, admin, "Versterkers", "onderwerp", "", "muzikanten")
	aid, uid, mid, iid := account(admin), account(author), account(moderator), account(invite)
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := st.DB.Exec(query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("UPDATE accounts SET invited_by=? WHERE id=?", iid, uid)
	for _, id := range []int64{aid, iid, uid, mid} {
		if err := st.PutPleinPrefs(ctx, id, store.PleinPrefs{}); err != nil {
			t.Fatal(err)
		}
	}
	prompts := func(id int64, kind string, wantN int) store.BandNotice {
		t.Helper()
		ns, err := st.AccountNotices(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		var found []store.BandNotice
		for _, n := range ns {
			if n.What == kind {
				found = append(found, n)
			}
		}
		if len(found) != wantN {
			t.Fatalf("%d: wanted %d %s, got %+v", id, wantN, kind, ns)
		}
		if wantN == 0 {
			return store.BandNotice{}
		}
		n := found[0]
		alert := alertOf(n)
		if n.Excerpt != "" || n.ConvTitle != "" || n.PleinTitle != p.Title || alert == nil || !strings.Contains(alert.Body, n.By) || strings.Contains(alert.Body, "Geheim") || !strings.HasPrefix(alert.Path, n.Page+"#m") {
			t.Fatalf("prompt leaked text or missed its destination: %+v %+v", n, alert)
		}
		return n
	}
	post := func(c *client, conv int64, asBand bool) int64 {
		t.Helper()
		code, msg, why := pleinPost(t, c, conv, map[string]any{"text": "Geheim", "as_band": asBand})
		if code != 201 {
			t.Fatalf("%d: %v", code, why)
		}
		return msg.ID
	}
	start := func(c *client) int64 {
		t.Helper()
		var x struct{ ID int64 }
		want(t, c.do("POST", "/api/pleinen/"+itoa(p.ID)+"/topics", map[string]string{"title": "Geheim onderwerp", "text": "Geheim"}, &x), 201)
		return x.ID
	}
	checkLabel := func(conv int64, wantLabel bool) {
		t.Helper()
		code, b := raw(t, admin, "/api/convs/"+itoa(conv)+"/messages")
		if code != 200 || strings.Contains(b, `"new_here":true`) != wantLabel {
			t.Fatalf("label expected %t: %d %s", wantLabel, code, b)
		}
	}
	// A band post discloses nothing about the member behind it.
	post(author, p.Conv, true)
	prompts(iid, "first-post", 0)
	checkLabel(p.Conv, false)
	first := post(author, p.Conv, false)
	checkLabel(p.Conv, true)
	post(author, p.Conv, false)
	n := prompts(iid, "first-post", 1)
	if n.By != "Loes" || n.Message != first || n.Page != store.PleinPage(p.ID) {
		t.Fatalf("first: %+v", n)
	}
	prompts(aid, "first-post", 0)
	prompts(mid, "first-post", 0)
	exec("UPDATE messages SET mod_hidden=1 WHERE id=?", first)
	prompts(iid, "first-post", 0)
	exec("UPDATE messages SET mod_hidden=0 WHERE id=?", first)
	member := meIn(t, author, "").ID
	want(t, invite.do("POST", "/api/person-blocks", map[string]int64{"member": member}, nil), 201)
	prompts(iid, "first-post", 0)
	want(t, invite.do("DELETE", "/api/person-blocks/"+itoa(member), nil, nil), 204)

	topic := start(author)
	start(author)
	post(author, topic, false) // adding details is not an answer
	prompts(iid, "first-post", 1)
	checkLabel(topic, true)
	var created int64
	if err := st.DB.QueryRow("SELECT created_at FROM conversations WHERE id=?", topic).Scan(&created); err != nil {
		t.Fatal(err)
	}
	due := time.UnixMilli(created).Add(24 * time.Hour)
	st.ReleaseHeld(ctx, due.Add(-time.Millisecond))
	prompts(aid, "unanswered", 0)
	// A different moderator now looks after this forum.
	assign := func(who int64) { t.Helper(); exec("UPDATE forum_moderators SET person=? WHERE plein_id=?", who, p.ID) }
	assign(mid)
	st.ReleaseHeld(ctx, due)
	st.ReleaseHeld(ctx, due.Add(time.Minute))
	prompts(aid, "unanswered", 0)
	prompts(uid, "unanswered", 0)
	prompts(iid, "unanswered", 0)
	n = prompts(mid, "unanswered", 1)
	if n.Conv != topic || n.Page != "/scene/onderwerp/"+itoa(topic) {
		t.Fatal(n)
	}
	assign(iid)
	prompts(mid, "unanswered", 0)
	assign(mid)
	exec("UPDATE accounts SET created_at=unixepoch()-14*86400 WHERE id=?", uid)
	checkLabel(topic, false)
	post(invite, topic, false)
	prompts(mid, "unanswered", 0)

	// Starting a topic can itself be the first message. Its reply before
	// the deadline means there is no moderator reminder to deliver.
	exec("UPDATE accounts SET invited_by=? WHERE id=?", iid, mid)
	other := start(moderator)
	prompts(iid, "first-post", 2)
	assign(aid)
	post(author, other, false)
	st.ReleaseHeld(ctx, due.Add(time.Hour))
	prompts(aid, "unanswered", 0)
}

func TestFirstPostFromMusicianInvite(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Bogen")
	a := joined(t, ts, st, ws, "Mira")
	makeAdmin(t, st, a)
	aid := accountOf(t, a)
	inv := makeMusicianInvite(t, a, "Gitaar")
	b := signUpMusician(t, ts.URL, inv.Token, "Lot")
	uid := accountOf(t, b)
	want(t, b.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Lot", "instruments": []string{"gitaar"}, "region": "utrecht"}, nil), 200)
	var intro int64
	if err := st.DB.QueryRow("SELECT intro FROM cafe").Scan(&intro); err != nil {
		t.Fatal(err)
	}
	// Deliver from the quiet-hours queue, even with no band on the author.
	quiet := store.PleinPrefs{Quiet: true, From: 0, To: 23, TZ: 60 * (12 - time.Now().UTC().Hour())}
	if err := st.PutPleinPrefs(ctx, aid, quiet); err != nil {
		t.Fatal(err)
	}
	code, m, why := pleinPost(t, b, intro, map[string]any{"text": "Ik speel gitaar."})
	if code != 201 {
		t.Fatalf("intro %d: %v", code, why)
	}
	check := func(expected int) {
		t.Helper()
		ns, err := st.AccountNotices(ctx, aid)
		if err != nil {
			t.Fatal(err)
		}
		got := 0
		for _, n := range ns {
			if n.What != "first-post" {
				continue
			}
			if n.By != "Lot" || n.Excerpt != "" || n.Message != m.ID || n.Page != "/scene/onderwerp/"+itoa(intro) {
				t.Fatal(n)
			}
			got++
		}
		if got != expected {
			t.Fatalf("got %d, want %d: %+v", got, expected, ns)
		}
	}
	check(0)
	st.ReleaseHeld(ctx, time.Now().Add(24*time.Hour))
	check(1)
	if _, err := st.DB.Exec("INSERT INTO cafe_mutes(account_id) VALUES(?)", aid); err != nil {
		t.Fatal(err)
	}
	check(0)
	if _, err := st.DB.Exec("DELETE FROM cafe_mutes WHERE account_id=?", aid); err != nil {
		t.Fatal(err)
	}
	if err := st.PutPleinPrefs(ctx, aid, store.PleinPrefs{}); err != nil {
		t.Fatal(err)
	}
	var topic struct{ ID int64 }
	var cafe int64
	if err := st.DB.QueryRow("SELECT plein_id FROM cafe").Scan(&cafe); err != nil {
		t.Fatal(err)
	}
	want(t, b.do("POST", "/api/pleinen/"+itoa(cafe)+"/topics", map[string]string{"title": "Op pad", "text": "Wie speelt mee?"}, &topic), 201)
	// The author muting their own Café changes only their notifications.
	if err := st.JoinPlein(ctx, store.Member{Account: uid, Tier: store.TierHome}, cafe, false); err != nil {
		t.Fatal(err)
	}
	told := st.ReleaseHeld(ctx, time.Now().Add(25*time.Hour))
	if len(told.Accounts) != 1 || told.Accounts[0] != aid {
		t.Fatalf("Café moderator reminder for %d: %+v", uid, told)
	}
}
