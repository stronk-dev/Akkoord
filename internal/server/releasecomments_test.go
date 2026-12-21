package server

import (
	"context"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestReleaseComments(t *testing.T) {
	f := newPublicFixture(t)
	type obj = map[string]any
	path := "/api/releases/" + f.id + "/comments"
	const line = "Luister naar de houtblazers."
	get := func(c *client) []store.ReleaseComment {
		t.Helper()
		var d struct{ Items []store.ReleaseComment }
		want(t, c.do("GET", path, nil, &d), 200)
		return d.Items
	}
	post := func(c *client, body obj) int64 {
		t.Helper()
		var comment struct{ ID int64 }
		want(t, c.do("POST", path, body, &comment), 201)
		return comment.ID
	}
	note := obj{"at": 215, "body": line}
	for _, c := range []*client{f.banned, f.personal} {
		want(t, c.do("GET", path, nil, nil), 404)
		want(t, c.do("POST", path, note, nil), 404)
	}
	for _, bad := range []obj{{"body": line}, {"body": line, "at": -1}, {"body": line, "at": 999999}, {"at": 0, "body": lyricLine}, {"at": 0, "body": strings.Repeat("Z", 501)}} {
		want(t, f.other.do("POST", path, bad, nil), 400)
	}
	id := post(f.other, note)
	reply := post(f.fan, obj{"parent": id, "body": "De fluit!", "at": 500})
	first := post(f.fan, obj{"at": 100, "body": "En de intro."})
	want(t, f.fan.do("POST", path, obj{"parent": reply, "body": "Die ook!"}, nil), 404)
	xs := get(f.a)
	if len(xs) != 3 || xs[0].ID != first || xs[1].ID != id || xs[2].Parent != id || xs[2].At != 215 || xs[1].Name != "Olga" || xs[1].Mine || xs[1].Member != 0 || !get(f.other)[1].Mine {
		t.Fatalf("timeline %+v", xs)
	}
	// The release discussion must not open through the channel, the private
	// recording or an unauthenticated page.
	var conv int64
	if err := f.st.DB.QueryRow(`SELECT conversation_id FROM messages WHERE id=?`, id).Scan(&conv); err != nil {
		t.Fatal(err)
	}
	for _, c := range []*client{f.other, f.a} {
		want(t, c.do("GET", "/api/convs/"+itoa(conv)+"/messages", nil, nil), 404)
		want(t, c.do("POST", "/api/convs/"+itoa(conv)+"/messages", obj{"text": "Bypass"}, nil), 404)
	}
	for _, p := range []string{f.pub, f.pub + "/embed", "/p/" + f.slug + "/feed.rss", path} {
		code, data, _ := f.out.raw("GET", p, nil, nil)
		if p == path && code == 200 || p != path && code != 200 || strings.Contains(string(data), line) {
			t.Fatalf("public disclosure: %s (%d)", p, code)
		}
	}
	for _, p := range []string{"/api/scene/luisteren?part=nieuw", "/api/recordings/" + itoa(f.take) + "/comments"} {
		code, data, _ := f.a.raw("GET", p, nil, nil)
		if code != 200 || strings.Contains(string(data), line) {
			t.Fatal(p, code)
		}
	}
	notices := func(c *client) []alertNotice {
		t.Helper()
		var ns, out []alertNotice
		want(t, c.do("GET", "/api/notices", nil, &ns), 200)
		for _, n := range ns {
			if n.Kind == "scene-release_comment" {
				out = append(out, n)
			}
		}
		return out
	}
	if ns := notices(f.a); len(ns) != 1 || !strings.HasSuffix(ns[0].Page, "/r/"+f.id+"#releaseComments") || len(notices(f.other)) != 0 {
		t.Fatal(ns)
	}
	// The user's own membership cannot confer moderation on another band.
	target := path + "/" + itoa(id)
	want(t, f.fan.do("PUT", target, obj{"hide": true}, nil), 403)
	want(t, f.a.do("DELETE", target, nil, nil), 404)
	want(t, f.a.do("PUT", target, obj{"hide": true}, nil), 204)
	if len(get(f.fan)) != 2 || get(f.a)[1].Body != "" || !get(f.other)[1].Hidden {
		t.Fatal("hidden text leaked")
	}
	report := obj{"kind": "release_comment", "id": id, "category": "spam", "context": []int64{first}}
	want(t, f.fan.do("POST", "/api/reports", report, nil), 404)
	want(t, f.a.do("PUT", target, obj{"hide": false}, nil), 204)
	var result struct{ ID int64 }
	want(t, f.fan.do("POST", "/api/reports", report, &result), 201)
	ctx := context.Background()
	snapshot, err := f.st.ReportByID(ctx, result.ID)
	if err != nil || len(snapshot.Snapshot) != 2 || !snapshot.Snapshot[1].Reported || !strings.Contains(snapshot.Snapshot[1].Text, line) {
		t.Fatal(snapshot, err)
	}
	if _, err = f.st.ModAction(ctx, store.Actor{}, result.ID, store.ModHide, 0, "Spam"); err != nil {
		t.Fatal(err)
	}
	if len(get(f.other)) != 2 {
		t.Fatal("moderator hide")
	}
	want(t, f.fan.do("DELETE", path+"/"+itoa(first), nil, nil), 204)
	if len(get(f.a)) != 1 {
		t.Fatal("own withdrawal")
	}
	band := "/api/band/releases/" + f.id
	want(t, f.a.do("PUT", band, obj{"replies": "aanhang"}, nil), 200)
	want(t, f.other.do("GET", path, nil, nil), 404)
	want(t, f.other.do("POST", path, note, nil), 404)
	if len(get(f.fan)) != 1 {
		t.Fatal("fans lost replies")
	}
	want(t, f.a.do("PUT", band, obj{"replies": "off"}, nil), 200)
	want(t, f.fan.do("GET", path, nil, nil), 404)
	want(t, f.a.do("GET", path, nil, nil), 404)
	if len(notices(f.a)) != 0 {
		t.Fatal("notice after replies switched off")
	}
	want(t, f.a.do("PUT", band, obj{"replies": "on", "audience": "aanhang"}, nil), 200)
	want(t, f.other.do("GET", path, nil, nil), 404)
	if len(get(f.a)) != 1 {
		t.Fatal("release owner")
	}
	want(t, f.a.do("PUT", band, obj{"state": "withdrawn"}, nil), 200)
	want(t, f.fan.do("GET", path, nil, nil), 404)
}

func TestMusicianReleaseComments(t *testing.T) {
	f := newReleaseFixture(t)
	endMembership(t, f.st, f.a)
	endMembership(t, f.st, f.other)
	type obj = map[string]any
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", obj{"name": "Maan", "on": true, "instruments": []string{"zang"}}, nil), 200)
	rec := cardUpload(t, f.a, "Buiten", fakeMP3(750))
	cardRecReady(t, f.a, rec.ID)
	var v releaseView
	want(t, f.a.do("POST", "/api/me/releases", obj{"recording": rec.ID, "own_work": true}, &v), 201)
	path := "/api/releases/" + itoa(v.ID) + "/comments"
	want(t, f.other.do("GET", path, nil, nil), 404)
	want(t, f.a.do("PUT", "/api/me/releases/"+itoa(v.ID), obj{"replies": "on"}, nil), 200)
	var item struct{ ID int64 }
	want(t, f.other.do("POST", path, obj{"at": 0, "body": "Fijn begin!"}, &item), 201)
	want(t, f.a.do("PUT", path+"/"+itoa(item.ID), obj{"hide": true}, nil), 204)
	var list struct{ Items []store.ReleaseComment }
	want(t, f.fan.do("GET", path, nil, &list), 200)
	if len(list.Items) != 0 {
		t.Fatal(list)
	}
}
