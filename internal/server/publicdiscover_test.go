package server

import (
	"context"
	"encoding/xml"
	"html"
	"regexp"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

func TestPublicDiscover(t *testing.T) {
	f := newPublicFixture(t)
	type obj = map[string]any
	path, feed, api := "/luisteren", "/luisteren/feed.rss", "/api/admin/public-discover"
	get := func(p string, code int) string {
		t.Helper()
		got, body, h := pubGet(t, f.ts.URL+p, nil)
		if got != code {
			t.Fatalf("%s = %d, want %d: %.300s", p, got, code, body)
		}
		if code == 200 {
			if !strings.Contains(h.Get("Cache-Control"), "no-store") || !strings.Contains(h.Get("X-Robots-Tag"), "noindex") {
				t.Fatalf("public headers: %v", h)
			}
			for _, bad := range []string{lyricLine, "Cmaj7", "<script", "Private file", "Mijn nieuwe lied", "Anna", "Alleen op woensdag", "account_id"} {
				if strings.Contains(body, bad) {
					t.Errorf("%s exposes %q", p, bad)
				}
			}
		}
		return body
	}
	both := func(band, musician bool) {
		t.Helper()
		for _, p := range []string{path, feed} {
			body := get(p, 200)
			if strings.Contains(body, "Nachtbus") != band || strings.Contains(body, "Golfslag") != musician {
				t.Fatalf("%s: wrong releases (band %t, musician %t): %.350s", p, band, musician, body)
			}
		}
	}
	get(path, 404)
	get(feed, 404)
	want(t, f.other.do("PUT", api, obj{"on": true}, nil), 404)
	makeAdmin(t, f.st, f.a)
	want(t, f.a.do("PUT", api, obj{}, nil), 400)
	want(t, f.a.do("PUT", api, obj{"on": true}, nil), 204)
	both(true, false)
	var list listenPage
	want(t, f.other.do("GET", "/api/scene/luisteren?part=nieuw", nil, &list), 200)
	if !list.Discover {
		t.Fatal("missing public shelf link")
	}
	rec := cardUpload(t, f.a, "Private file", fakeMP3(1000))
	cardRecReady(t, f.a, rec.ID)
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", obj{"on": true, "name": "Avondlicht", "instruments": []string{"zang"}, "availability": "Alleen op woensdag", "bands": []int64{}, "region": "utrecht", "genres": []string{"Jazz"}}, nil), 200)
	want(t, f.a.do("PUT", "/api/me/muzikantkaart/public", obj{"on": true}, nil), 200)
	var rel releaseView
	want(t, f.a.do("POST", "/api/me/releases", obj{"recording": rec.ID, "title": "Golfslag", "audience": "public", "rights": true, "own_work": true, "post": "Mijn nieuwe lied", "kind": "demo"}, &rel), 201)
	both(true, true)
	page := get(path, 200)
	if !strings.Contains(page, f.pub) || !strings.Contains(page, rel.Public) || strings.Index(page, "Golfslag") > strings.Index(page, "Nachtbus") || strings.Count(page, "<audio") != 2 {
		t.Fatal("missing players or wrong order")
	}
	filtered := get(path+"?regio=utrecht&genre=jazz&soort=demo", 200)
	if !strings.Contains(filtered, "Golfslag") || strings.Contains(filtered, "Nachtbus") {
		t.Fatal("wrong filtered items")
	}
	get(path+"?before=bad", 404)
	get(path+"?soort=secret", 404)
	var rss podRSS
	if err := xml.Unmarshal([]byte(get(feed, 200)), &rss); err != nil || len(rss.Channel.Items) != 2 {
		t.Fatalf("feed: %v, %d items", err, len(rss.Channel.Items))
	}
	for _, it := range rss.Channel.Items {
		if it.Enclosure == nil || !strings.Contains(it.Enclosure.URL, "&k=f&") {
			t.Fatalf("missing feed audio: %#v", it)
		}
		if code, _, _ := pubGet(t, it.Enclosure.URL, nil); code != 200 {
			t.Fatalf("player for %s: %d", it.Title, code)
		}
	}
	// More than a page of identically timed releases. Filters and stable
	// pagination must survive the boundary without missing or repeating a row.
	for i := 0; i < 52; i++ {
		res, err := f.st.DB.Exec(`INSERT INTO card_recordings(account_id,name,size,state,ext,mime,created_at,updated_at)
			SELECT account_id,name,size,'ready','mp3','audio/mpeg',created_at,updated_at FROM card_recordings WHERE id=?`, rec.ID)
		if err != nil {
			t.Fatal(err)
		}
		id, _ := res.LastInsertId()
		if _, err = f.st.DB.Exec(`INSERT INTO releases(account_id,card_recording_id,title,day,audience,own_work,kind,created_at,updated_at)
			SELECT account_id,?,title||?,day,audience,own_work,kind,created_at,updated_at FROM releases WHERE id=?`, id, id, rel.ID); err != nil {
			t.Fatal(err)
		}
	}
	next := regexp.MustCompile(`class="btn" href="(/luisteren\?before=[^"]+)"`)
	title := regexp.MustCompile(`<h2><a href="([^"]+)"`)
	seen := map[string]bool{}
	cursor := path + "?regio=utrecht&genre=jazz&soort=demo"
	for i := 0; i < 3; i++ {
		b := get(cursor, 200)
		if strings.Contains(b, "Nachtbus") {
			t.Fatal("filters lost on next page")
		}
		for _, m := range title.FindAllStringSubmatch(b, -1) {
			if seen[m[1]] {
				t.Fatal("repeat", m[1])
			}
			seen[m[1]] = true
		}
		cursor = ""
		m := next.FindStringSubmatch(b)
		if m == nil {
			break
		}
		cursor = html.UnescapeString(m[1])
	}
	if len(seen) != 53 || !seen[rel.Public] || cursor != "" {
		t.Fatalf("rows %d, cursor %q", len(seen), cursor)
	}
	if b := get(feed, 200); strings.Count(b, "<item>") != store.FeedBatch {
		t.Fatal("wrong feed size")
	}
	if err := f.st.SetMusicianPages(context.Background(), store.CLI, false); err != nil {
		t.Fatal(err)
	}
	both(true, false)
	if code, _, _ := pubGet(t, rss.Channel.Items[0].Enclosure.URL, nil); code != 404 {
		t.Fatalf("musician page off: audio %d", code)
	}
	exec := func(query string) {
		t.Helper()
		if _, err := f.st.DB.Exec(query, f.id); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := f.st.DB.Exec("INSERT INTO mod_hidden(kind,target_id,at) VALUES('band',?,1)", f.ws); err != nil {
		t.Fatal(err)
	}
	both(false, false)
	if _, err := f.st.DB.Exec("DELETE FROM mod_hidden WHERE kind='band' AND target_id=?", f.ws); err != nil {
		t.Fatal(err)
	}
	both(true, false)
	exec("UPDATE releases SET mod_hidden=1 WHERE id=?")
	both(false, false)
	exec("UPDATE releases SET mod_hidden=0, audience='scene' WHERE id=?")
	both(false, false)
	exec("UPDATE releases SET audience='public' WHERE id=?")
	both(true, false)
	want(t, f.a.do("PUT", "/api/band/page/takes/"+itoa(f.take), obj{"own_work": false}, nil), 204)
	both(false, false)
	want(t, f.a.do("PUT", "/api/band/page/takes/"+itoa(f.take), obj{"own_work": true}, nil), 204)
	want(t, f.a.do("PUT", "/api/band/page", obj{"public": obj{"on": false}}, nil), 200)
	both(false, false)
	want(t, f.a.do("PUT", api, obj{"on": false}, nil), 204)
	get(path, 404)
	get(feed, 404)
}

func TestPublicDiscoverGlobalGate(t *testing.T) {
	ts, st := setupWith(t, WithPublicPages(false))
	if err := st.SetPublicDiscover(context.Background(), store.CLI, true); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/luisteren", "/luisteren/feed.rss"} {
		if code, _, _ := pubGet(t, ts.URL+path, nil); code != 404 {
			t.Errorf("%s returned %d with public pages disabled", path, code)
		}
	}
}
