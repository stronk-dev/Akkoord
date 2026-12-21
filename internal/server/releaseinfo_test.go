package server

import (
	"strings"
	"testing"
)

func TestReleaseCredits(t *testing.T) {
	f := newPublicFixture(t)
	type obj = map[string]any
	const artist = "Vogeltrek"
	want(t, f.b.do("PUT", "/api/me/muzikantkaart", obj{"name": artist, "on": true, "instruments": []string{"bas"}}, nil), 200)
	id := cardID(t, f.b)
	endpoint := "/api/releases/" + f.id
	save := func(role string) {
		t.Helper()
		want(t, f.a.do("PUT", "/api/band/releases/"+f.id, obj{"credits": []obj{{"card": id, "role": role}}, "links": []string{"https://vogel.bandcamp.com/track/weg"}}, nil), 200)
	}
	save("Bas")
	visible := func(internal, public bool) {
		t.Helper()
		var v releaseView
		want(t, f.fan.do("GET", endpoint, nil, &v), 200)
		if (len(v.Credits) == 1) != internal || internal && (v.Credits[0].Name != artist || v.Credits[0].Request != 0) {
			t.Fatalf("internal = %+v", v.Credits)
		}
		status, html, _ := pubGet(t, f.ts.URL+f.pub, nil)
		if status != 200 || strings.Contains(html, artist) != public || !strings.Contains(html, `href="https://vogel.bandcamp.com/track/weg"`) || strings.Contains(html, "<iframe src=\"https://vogel") {
			t.Fatal("wrong public projection")
		}
	}
	visible(false, false)
	var bell []struct {
		Kind, Page, Subject string
		Credit              int64
	}
	want(t, f.b.do("GET", "/api/notices", nil, &bell), 200)
	var req int64
	for _, n := range bell {
		if n.Kind == "scene-credit" && n.Subject == "Nachtbus" && strings.HasSuffix(n.Page, "/r/"+f.id) {
			req = n.Credit
		}
	}
	if req == 0 {
		t.Fatalf("missing request: %+v", bell)
	}
	answer := func(c *client, on, public bool, code int) {
		t.Helper()
		want(t, c.do("PUT", endpoint+"/credit", obj{"request": req, "on": on, "public": public}, nil), code)
	}
	answer(f.a, true, true, 404)
	answer(f.b, false, true, 400)
	answer(f.b, true, false, 204)
	visible(true, false)
	save("Bas")
	visible(true, false)
	answer(f.b, true, true, 204)
	visible(true, true)
	answer(f.b, false, false, 204)
	visible(false, false)
	save("Zang")
	answer(f.b, true, true, 404)
	visible(false, false)
}

func TestReleasePublicationRights(t *testing.T) {
	f := newReleaseFixture(t)
	type obj = map[string]any
	code, resp := f.release(obj{"recording": f.take, "audience": "public", "own_work": true})
	if code != 400 || resp["rights"] != true {
		t.Fatalf("missing agreement = %d %+v", code, resp)
	}
	for _, u := range []string{"javascript:alert(1)", "https://name:pass@example.org", "//example.org", "https://example.org bad"} {
		code, _ = f.release(obj{"recording": f.take, "links": []string{u}})
		want(t, code, 400)
	}
	const other="Over het pad staat de hemel in bloei"
 want(t,f.a.do("POST","/api/songs",obj{"body":"Title: Nog een lied\n\n[Couplet]\nC\n"+other+"\n"},nil),201)
 code,resp=f.release(obj{"recording":f.take,"note":other})
 if code!=400||resp["lyrics"]!=true{t.Fatalf("unrelated song line = %d %+v",code,resp)}
 code, resp = f.release(obj{"recording": f.take, "audience": "scene", "own_work": true})
	want(t, code, 201)
	want(t, f.a.do("PUT", "/api/band/releases/"+relID(resp), obj{"audience": "public"}, nil), 400)
	links := releaseSongLinks("Title: De weg\nLink: https://open.spotify.com/track/test · studio\nhttps://muziek.bandcamp.com/\n[Brug]\nhttps://example.com/\n")
	if len(links) != 2 || links[0].Kind != "Spotify" || links[1].Kind != "Bandcamp" {
		t.Fatal(links)
	}
	var c releaseCtx
	c.rec.Peaks = []byte(`[-0.4,0.2,-0.5,0.9]`)
	if releaseWave(c) == "" {
		t.Fatal("no waveform")
	}
}

func TestReleasePrefill(t *testing.T) {
 f:=newReleaseFixture(t)
 type obj=map[string]any
 var song struct{ Rev int64 }
 path:="/api/songs/"+itoa(f.song)
 want(t,f.a.do("GET",path,nil,&song),200)
 want(t,f.a.do("PUT",path,obj{"body":"Title: Een\nLink: https://open.spotify.com/track/test · studio\n\n[Couplet]\n"+lyricLine+"\n","base":song.Rev},nil),200)
 want(t,f.b.do("PUT","/api/me/muzikantkaart",obj{"name":"Vogeltrek","on":true,"instruments":[]string{"bas"}},nil),200)
 endpoint:="/api/band/releases/prefill/"+itoa(f.take)
 var prefill struct{Links []struct{URL string};Credits []struct{Card int64}}
 want(t,f.a.do("GET",endpoint,nil,&prefill),200)
 if len(prefill.Links)!=1||prefill.Links[0].URL!="https://open.spotify.com/track/test"||len(prefill.Credits)!=1||prefill.Credits[0].Card!=cardID(t,f.b){t.Fatalf("prefill = %+v",prefill)}
 want(t,f.fan.do("GET",endpoint,nil,nil),403)
 want(t,f.other.do("GET",endpoint,nil,nil),404)
}
