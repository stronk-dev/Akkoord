package server

import (
	"context"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestReleaseRecommendations(t *testing.T) {
	f := newReleaseFixture(t)
	type obj = map[string]any
	ctx := context.Background()
	var actor struct{ Workspace struct{ ID int64 } }
	want(t, f.other.do("GET", "/api/me", nil, &actor), 200)
	band := actor.Workspace.ID
	a := account(f.other)
	fan := f.fan
	outside, _ := f.st.CreateWorkspace(ctx, "Green")
	reader := joined(t, f.ts, f.st, outside, "Evi")
	for _, c := range []*client{fan, f.banned, reader} {
		want(t, c.do("PUT", "/api/scene/follow/"+itoa(band), obj{"on": true}, nil), 200)
	}
	code, rel := f.release(obj{"recording": f.take, "title": "Nachtbus", "audience": "scene"})
	want(t, code, 201)
	path := "/api/releases/" + relID(rel)
	rec := path + "/recommend"
	send := obj{"band": band, "note": "Let op de baslijn."}
	if _, err := f.st.DB.Exec("UPDATE accounts SET probation_off=NULL,admin_at=NULL WHERE id=?", a); err != nil {
		t.Fatal(err)
	}
	want(t, f.other.do("PUT", rec, send, nil), 403)
	want(t, f.other.do("PUT", rec, obj{"band": band, "note": "https://example.com"}, nil), 403)
	if _, err := f.st.DB.Exec("UPDATE accounts SET probation_off=1 WHERE id IN (?,?,?)", a, account(f.a), account(fan)); err != nil {
		t.Fatal(err)
	}
	want(t, fan.do("PUT", rec, send, nil), 403)
	want(t, f.a.do("PUT", rec, obj{"band": f.ws}, nil), 403)
	want(t, f.other.do("PUT", rec, obj{"band": f.ws}, nil), 403)
	want(t, f.other.do("PUT", rec, obj{"band": band, "note": strings.Repeat("é", 281)}, nil), 400)
	want(t, f.other.do("POST", "/api/songs", obj{"body": "Title: Rivier\n\n[Couplet]\nAm     F     C\n" + lyricLine + "\n"}, nil), 201)
	var refused obj
	want(t, f.other.do("PUT", rec, obj{"band": band, "note": lyricLine}, &refused), 400)
	if refused["lyrics"] != true {
		t.Fatal(refused)
	}
	var tip store.Rec
	want(t, f.other.do("PUT", rec, send, &tip), 200)
	if tip.ID == 0 || !tip.Mine || tip.Name != "Two" {
		t.Fatal(tip)
	}
	want(t, f.other.do("PUT", rec, send, nil), 409)
	feed := func(c *client) []listenItem {
		t.Helper()
		var p listenPage
		want(t, c.do("GET", "/api/scene/luisteren?part=volg", nil, &p), 200)
		return p.Items
	}
	notices := func(c *client) []alertNotice {
		t.Helper()
		var all, ns []alertNotice
		want(t, c.do("GET", "/api/notices", nil, &all), 200)
		for _, n := range all {
			if n.Kind == "scene-rec" {
				ns = append(ns, n)
			}
		}
		return ns
	}
	page := func(c *client) releaseView {
		t.Helper()
		var v releaseView
		want(t, c.do("GET", path, nil, &v), 200)
		return v
	}
	// The aanhang follows the artist's band automatically.
	if xs := feed(fan); len(xs) != 1 || len(xs[0].Recs) != 1 || xs[0].Recs[0].Note != send["note"] || xs[0].Recs[0].Mine || xs[0].Followed == nil || !*xs[0].Followed {
		t.Fatalf("feed %+v", xs)
	}
	if len(feed(f.banned)) != 0 || len(notices(f.banned)) != 0 {
		t.Fatal("blocked release reached the follower")
	}
	if len(page(f.a).Recs) != 1 || !page(f.other).Recs[0].Mine {
		t.Fatal("missing artist or management view")
	}
	if ns := notices(fan); len(ns) != 1 || ns[0].Alert == nil || ns[0].Alert.Kind != "volgen" || ns[0].Count != 0 || ns[0].What != "Nachtbus" || ns[0].Page != "/scene/bands/"+itoa(f.ws)+"/r/"+relID(rel) || strings.Contains(ns[0].Alert.Body, "baslijn") {
		t.Fatalf("notice %+v", ns)
	}
	want(t, fan.do("PUT", "/api/scene/follow/"+itoa(f.ws), obj{"on": true}, nil), 200)
	if len(feed(fan)) != 1 {
		t.Fatal("duplicate in the queue")
	}
	want(t, reader.do("PUT", "/api/scene/follow/"+itoa(band), obj{"on": false}, nil), 200)
	if len(feed(reader)) != 0 || len(page(reader).Recs) != 0 || len(notices(reader)) != 0 {
		t.Fatal("unfollow kept recommendation")
	}
	want(t, reader.do("POST", "/api/reports", obj{"kind": "rec", "id": tip.ID, "category": "spam"}, nil), 404)
	want(t, reader.do("DELETE", rec+"/"+itoa(tip.ID), nil, nil), 404)
	want(t, reader.do("PUT", "/api/scene/follow/"+itoa(band), obj{"on": true}, nil), 200)
	want(t, f.a.do("PUT", "/api/band/releases/"+relID(rel), obj{"audience": "aanhang"}, nil), 200)
	if len(feed(reader)) != 0 || len(notices(reader)) != 0 || len(feed(fan)) != 1 {
		t.Fatal("changed audience")
	}
	// A second tip updates the same daily notice. Withdrawing it restores
	// the older release only for a listener who can still hear it.
	f.a.do("GET", f.path, nil, &f.src)
	f.edit["chapters"].([]any)[2].(map[string]any)["omit"] = false
	f.save(t)
	f.publish(t)
	take := f.takes(t)[f.src.Chapters[2].ID].Take
	code, two := f.release(obj{"recording": take, "title": "Zon", "audience": "scene"})
	want(t, code, 201)
	next := "/api/releases/" + relID(two) + "/recommend"
	var second store.Rec
	want(t, f.other.do("PUT", next, obj{"band": band}, &second), 200)
	if ns := notices(fan); len(ns) != 1 || ns[0].What != "Zon" {
		t.Fatal(ns)
	}
	want(t, f.other.do("DELETE", next+"/"+itoa(second.ID), nil, nil), 204)
	if ns := notices(fan); len(ns) != 1 || ns[0].What != "Nachtbus" || len(notices(reader)) != 0 {
		t.Fatal(ns)
	}
	var rep struct{ ID int64 }
	want(t, fan.do("POST", "/api/reports", obj{"kind": "rec", "id": tip.ID, "category": "spam"}, &rep), 201)
	if _, err := f.st.ModAction(ctx, store.Actor{}, rep.ID, store.ModHide, 0, "Spam"); err != nil {
		t.Fatal(err)
	}
	if len(notices(fan)) != 0 || len(page(f.a).Recs) != 0 || len(feed(fan)) != 2 {
		t.Fatal("moderation hid the wrong thing")
	}
}

func TestMusicianRecommendation(t *testing.T) {
	f := newReleaseFixture(t)
	type obj = map[string]any
	if _, err := f.st.DB.Exec("UPDATE accounts SET probation_off=1"); err != nil {
		t.Fatal(err)
	}
	want(t, f.other.do("PUT", "/api/me/muzikantkaart", obj{"name": "Koren", "on": true, "instruments": []string{"gitaar"}}, nil), 200)
	id := cardID(t, f.other)
	want(t, f.fan.do("PUT", "/api/muzikanten/"+itoa(id)+"/follow", obj{"on": true}, nil), 200)
	code, rel := f.release(obj{"recording": f.take, "title": "Steen", "audience": "scene"})
	want(t, code, 201)
	path := "/api/releases/" + relID(rel) + "/recommend"
	want(t, f.fan.do("PUT", path, obj{"card": id}, nil), 403)
	var tip store.Rec
	want(t, f.other.do("PUT", path, obj{"card": id, "note": strings.Repeat("é", 280)}, &tip), 200)
	var p listenPage
	want(t, f.fan.do("GET", "/api/scene/luisteren", nil, &p), 200)
	if len(p.Items) != 1 || len(p.Items[0].Recs) != 1 || p.Items[0].Recs[0].Card != id || p.Items[0].Recs[0].Name != "Koren" {
		t.Fatal(p)
	}
	// Switching the signer off is a withdrawal. Restoring a card is
	// not consent to republish what was removed.
	for _, on := range []bool{false, true} {
		want(t, f.other.do("PUT", "/api/me/muzikantkaart", obj{"name": "Koren", "on": on, "instruments": []string{"gitaar"}}, nil), 200)
		if f.st.RecRelease(context.Background(), tip.ID) != 0 {
			t.Fatal("hidden card recommendation returned")
		}
	}
	want(t, f.other.do("PUT", path, obj{"card": id}, &tip), 200)
	want(t, f.a.do("PUT", "/api/band/releases/"+relID(rel), obj{"state": "withdrawn"}, nil), 200)
	if f.st.RecRelease(context.Background(), tip.ID) != 0 {
		t.Fatal("withdrawal left a tip behind")
	}
}
