package server

import (
	"testing"
)

func TestListeningAudienceAndSaves(t *testing.T) {
	f := newReleaseFixture(t)
	type obj = map[string]any
	const feed = "/api/scene/luisteren?part="
	read := func(c *client, part string) listenPage {
		t.Helper()
		var page listenPage
		want(t, c.do("GET", feed+part, nil, &page), 200)
		return page
	}
	for _, c := range []*client{f.fan, f.other, f.banned, f.personal} {
		want(t, c.do("PUT", "/api/scene/follow/"+itoa(f.ws), obj{"on": true}, nil), 200)
	}
	code, _ := f.release(obj{"recording": f.take, "kind": "popular"})
	want(t, code, 400)
	code, rel := f.release(obj{"recording": f.take, "title": "Zondag", "audience": "aanhang", "kind": "studio"})
	want(t, code, 201)
	id := relID(rel)
	save := "/api/releases/" + id + "/save"
	for _, c := range []*client{f.other, f.banned, f.personal} {
		if len(read(c, "volg").Items) != 0 || len(read(c, "nieuw").Items) != 0 {
			t.Fatal("audience widened")
		}
		want(t, c.do("PUT", save, obj{"on": true}, nil), 404)
	}
	if p := read(f.fan, "volg"); len(p.Items) != 1 || p.Items[0].Kind != "studio" || p.Items[0].Followed == nil || !*p.Items[0].Followed {
		t.Fatalf("fan: %+v", p)
	}
	if len(read(f.a, "eigen").Items) != 1 || len(read(f.fan, "eigen").Items) != 0 {
		t.Fatal("owner list")
	}
	want(t, f.fan.do("PUT", save, obj{"on": true}, nil), 200)
	want(t, f.fan.do("PUT", save, obj{"on": true}, nil), 200)
	if p := read(f.fan, "lijst"); len(p.Items) != 1 || !p.Items[0].Saved || len(read(f.a, "lijst").Items) > 0 {
		t.Fatal("save leaked or duplicated")
	}
	want(t, f.a.do("PUT", "/api/band/releases/"+id, obj{"audience": "scene", "kind": "live"}, nil), 200)
	if len(read(f.other, "nieuw&kind=studio").Items) != 0 || len(read(f.other, "nieuw&kind=live").Items) != 1 {
		t.Fatal("kind")
	}
	for _, c := range []*client{f.banned, f.personal} {
		if len(read(c, "volg").Items) != 0 || len(read(c, "nieuw").Items) != 0 {
			t.Fatal("blocked")
		}
	}
	want(t, f.other.do("PUT", save, obj{"on": true}, nil), 200)
	want(t, f.a.do("PUT", "/api/band/releases/"+id, obj{"audience": "aanhang"}, nil), 200)
	if len(read(f.other, "lijst").Items) != 0 {
		t.Fatal("saved list kept withdrawn access")
	}
	want(t, f.other.do("PUT", save, obj{"on": false}, nil), 200)
	want(t, f.a.do("PUT", "/api/band/releases/"+id, obj{"state": "withdrawn"}, nil), 200)
	if len(read(f.fan, "lijst").Items) != 0 {
		t.Fatal("withdrawn release")
	}
	want(t, f.other.do("GET", feed+"volg&before=bogus", nil, nil), 400)
}

func TestListeningCursorAndCard(t *testing.T) {
	f := newReleaseFixture(t)
	type obj = map[string]any
	for c, name := range map[*client]string{f.a: "Rood", f.other: "Groen"} {
		want(t, c.do("PUT", "/api/me/muzikantkaart", obj{"name": name, "on": true, "instruments": []string{"gitaar"}, "region": "utrecht", "genres": []string{"Folk"}}, nil), 200)
	}
	want(t, f.fan.do("PUT", "/api/muzikanten/"+itoa(cardID(t, f.a))+"/follow", obj{"on": true}, nil), 200)
	want(t, f.other.do("PUT", "/api/muzikanten/"+itoa(cardID(t, f.a))+"/follow", obj{"on": true}, nil), 200)
	rec := cardUpload(t, f.a, "Eerste lied", fakeMP3(750))
	cardRecReady(t, f.a, rec.ID)
	var first releaseView
	want(t, f.a.do("POST", "/api/me/releases", obj{"recording": rec.ID, "own_work": true}, &first), 201)
	if first.Kind != "demo" {
		t.Fatal(first)
	}
	const path = "/api/scene/luisteren?part="
	var near, other listenPage
	want(t, f.other.do("GET", path+"nieuw&region=mijn&genre=folk&kind=demo", nil, &near), 200)
	want(t, f.other.do("GET", path+"nieuw&region=mijn&genre=rock", nil, &other), 200)
	if !near.Local || len(near.Items) != 1 || near.Items[0].Card != first.Card || len(other.Items) != 0 {
		t.Fatal(near, other)
	}
	// More than one batch with matching timestamps. A missing recording
	// in the middle must be skipped without losing a valid row.
	acct := account(f.a)
	for i := 1; i < 53; i++ {
		res, err := f.st.DB.Exec(`INSERT INTO card_recordings(account_id,name,size,state,ext,mime,created_at,updated_at)
  SELECT account_id,name,size,'ready','mp3','audio/mpeg',created_at,updated_at FROM card_recordings WHERE id=?`, rec.ID)
		if err != nil {
			t.Fatal(err)
		}
		id, _ := res.LastInsertId()
		if _, err = f.st.DB.Exec(`INSERT INTO releases(account_id,card_recording_id,title,day,audience,own_work,kind,created_at,updated_at)
   VALUES(?,?,'Opname','2025-01-01','scene',1,'demo',9999999999999,9999999999999)`, acct, id); err != nil {
			t.Fatal(err)
		}
		if i == 12 {
			f.st.DB.Exec(`UPDATE card_recordings SET state='uploading' WHERE id=?`, id)
		}
	}
	seen := map[int64]bool{}
	cursor := ""
	for i := 0; i < 4; i++ {
		var page listenPage
		want(t, f.other.do("GET", path+"volg&before="+cursor, nil, &page), 200)
		if i != 2 && len(page.Items) != 20 {
			t.Fatalf("page %d: %d", i, len(page.Items))
		}
		for _, x := range page.Items {
			if seen[x.ID] {
				t.Fatal("duplicate")
			}
			seen[x.ID] = true
		}
		cursor = page.Before
		if cursor == "" {
			break
		}
	}
	if len(seen) != 52 || !seen[first.ID] || cursor != "" {
		t.Fatalf("rows %d, cursor %q", len(seen), cursor)
	}
	var overview struct{ Music []listenItem }
	want(t, f.other.do("GET", "/api/scene/voorjou", nil, &overview), 200)
	if len(overview.Music) != 3 {
		t.Fatal("preview block", overview)
	}
	// The manifest goes beyond the first batch and checks each card take.
	if _, err := f.st.DB.Exec(`INSERT INTO release_saves(account_id,release_id,saved_at,offline) SELECT ?,id,123,1 FROM releases WHERE account_id=?`, account(f.other), acct); err != nil {
		t.Fatal(err)
	}
	var manifest struct{ Items []offlineEntry }
	want(t, f.other.do("GET", "/api/scene/luisteren/offline", nil, &manifest), 200)
	if len(manifest.Items) != len(seen) {
		t.Fatalf("manifest lost a page: %d", len(manifest.Items))
	}
	audio := "/api/releases/" + itoa(first.ID) + "/offline"
	if code, body, h := f.other.raw("GET", audio, nil, nil); code != 200 || len(body) == 0 || h.Get("Content-Disposition") != "inline" {
		t.Fatalf("card listening copy %d (%d bytes)", code, len(body))
	}
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", obj{"on": false}, nil), 200)
	want(t, f.other.do("GET", audio, nil, nil), 404)
	want(t, f.other.do("GET", "/api/scene/luisteren/offline", nil, &manifest), 200)
	if len(manifest.Items) != 0 {
		t.Fatal("disabled card still in manifest")
	}
	var off listenPage
	want(t, f.other.do("GET", path+"volg", nil, &off), 200)
	if len(off.Items) != 0 {
		t.Fatal("card is off")
	}
}

func TestListeningOfflineAuthority(t *testing.T) {
	f := newReleaseFixture(t)
	type obj = map[string]any
	code, rel := f.release(obj{"recording": f.take, "title": "Bocht", "audience": "scene", "own_work": true})
	want(t, code, 201)
	id := relID(rel)
	base := "/api/releases/" + id
	const manifest = "/api/scene/luisteren/offline"
	list := func(c *client) []offlineEntry {
		t.Helper()
		var got struct {
			Account int64
			Items   []offlineEntry
		}
		want(t, c.do("GET", manifest, nil, &got), 200)
		if got.Account != account(c) {
			t.Fatal("wrong account")
		}
		return got.Items
	}
	on := obj{"on": true}
	want(t, f.other.do("PUT", base+"/offline", on, nil), 404)
	want(t, f.other.do("PUT", base+"/save", on, nil), 200)
	want(t, f.other.do("GET", base+"/offline", nil, nil), 404)
	var stamp offlineEntry
	want(t, f.other.do("PUT", base+"/offline", on, &stamp), 200)
	if rows := list(f.other); len(rows) != 1 || rows[0] != stamp || stamp.Version == "" || len(list(f.fan)) != 0 {
		t.Fatal("offline saves crossed accounts")
	}
	want(t, f.fan.do("GET", base+"/offline", nil, nil), 404)
	want(t, f.out.do("GET", base+"/offline", nil, nil), 401)
	for _, suffix := range []string{"", "?v=rlow"} {
		code, body, h := f.other.raw("GET", base+"/offline"+suffix, nil, nil)
		if code != 200 || string(body) != "fake opus in webm" || h.Get("Content-Disposition") != "inline" || h.Get("X-Akkoord-Version") != stamp.Version || h.Get("X-Akkoord-Account") != itoa(account(f.other)) {
			t.Fatalf("offline copy %d %+v %q", code, h, body)
		}
	}
	var plays int
	if err := f.st.DB.QueryRow(`SELECT coalesce(sum(people),0) FROM release_listens WHERE release_id=?`, id).Scan(&plays); err != nil || plays != 0 {
		t.Fatal("an offline save counted as a listen", plays, err)
	}
	want(t, f.other.do("PUT", base+"/offline", obj{"on": false}, nil), 204)
	if len(list(f.other)) != 0 {
		t.Fatal("removed copy retained")
	}
	want(t, f.other.do("PUT", base+"/offline", on, nil), 200)
	if _, err := f.st.DB.Exec("UPDATE releases SET mod_hidden=1 WHERE id=?", id); err != nil {
		t.Fatal(err)
	}
	if len(list(f.other)) != 0 {
		t.Fatal("moderated copy retained")
	}
	want(t, f.other.do("GET", base+"/offline", nil, nil), 404)
	if _, err := f.st.DB.Exec("UPDATE releases SET mod_hidden=0 WHERE id=?", id); err != nil {
		t.Fatal(err)
	}
	want(t, f.a.do("PUT", "/api/band/releases/"+id, obj{"audience": "aanhang"}, nil), 200)
	if len(list(f.other)) != 0 {
		t.Fatal("audience change ignored")
	}
	want(t, f.other.do("GET", base+"/offline", nil, nil), 404)
	want(t, f.fan.do("PUT", base+"/save", on, nil), 200)
	want(t, f.fan.do("PUT", base+"/offline", on, nil), 200)
	want(t, f.a.do("PUT", "/api/band/releases/"+id, obj{"state": "withdrawn"}, nil), 200)
	if len(list(f.fan)) != 0 {
		t.Fatal("withdrawn copy retained")
	}
	want(t, f.fan.do("GET", base+"/offline", nil, nil), 404)
}
