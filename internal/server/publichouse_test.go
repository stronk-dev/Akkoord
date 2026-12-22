package server

import (
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The public pages as one door (DESIGN §7.0.3): /uitagenda, /luisteren, a
// band page, a musician page and a release page link to the public
// overviews that are on (never to themselves), carry the place's name and
// intro from Beheer, and a band page links a member's own musician page.
func TestPublicDoor(t *testing.T) {
	f := newPublicFixture(t)
	type obj = map[string]any
	page := func(p string) string {
		t.Helper()
		code, body, _ := pubGet(t, f.ts.URL+p, nil)
		if code != 200 {
			t.Fatalf("%s = %d: %.300s", p, code, body)
		}
		return body
	}
	has := func(p, body string, yes bool, parts ...string) {
		t.Helper()
		for _, s := range parts {
			if strings.Contains(body, s) != yes {
				t.Errorf("%s: contains %q = %t, want %t", p, s, !yes, yes)
			}
		}
	}
	// A musician page of the band's own member, shown on the band page.
	want(t, f.a.do("PUT", "/api/me/muzikantkaart", obj{"on": true, "name": "Avondlicht", "instruments": []string{"zang"}, "bands": []int64{}, "region": "utrecht"}, nil), 200)
	var card struct {
		Settings store.CardPage `json:"settings"`
	}
	want(t, f.a.do("PUT", "/api/me/muzikantkaart/public", obj{"on": true}, &card), 200)
	if card.Settings.Slug == "" {
		t.Fatal("no musician page slug")
	}
	mpath := "/muzikant/" + card.Settings.Slug
	want(t, f.a.do("PUT", "/api/band/page/name", obj{"on": true}, nil), 204)

	// Nothing set, the listening page off: the agenda is the only overview.
	band := "/p/" + f.slug
	for _, p := range []string{band, mpath, f.pub} {
		b := page(p)
		has(p, b, true, `href="/uitagenda" id="doorAgenda"`)
		has(p, b, false, `id="doorListen"`, `id="doorHouse"`)
	}
	has(band, page(band), true, `<a href="`+mpath+`">`)
	ag := page("/uitagenda")
	has("/uitagenda", ag, false, `id="doorAgenda"`, `id="doorListen"`, `id="listen"`, `id="houseIntro"`)
	has("/uitagenda", ag, true, `<h1>Uitagenda</h1>`, `og:site_name" content="Akkoord"`)

	// The admin names the place and switches Luisteren on.
	want(t, f.a.do("PUT", "/api/admin/public-house", obj{"name": "Kelder"}, nil), 404) // admins only
	makeAdmin(t, f.st, f.a)
	want(t, f.a.do("PUT", "/api/admin/public-house", obj{"name": "x", "intro": strings.Repeat("a", 301)}, nil), 400)
	want(t, f.a.do("PUT", "/api/admin/public-house", obj{"name": "  Poppodium <De Kelder>\x07 ", "intro": "Elke donderdag een open jam."}, nil), 204)
	want(t, f.a.do("PUT", "/api/admin/public-discover", obj{"on": true}, nil), 204)
	const house = "Poppodium &lt;De Kelder&gt;"

	ag = page("/uitagenda")
	has("/uitagenda", ag, true, "<h1>Uitagenda van "+house+"</h1>", `og:site_name" content="`+house+`"`, `<span id="houseIntro">Elke donderdag een open jam.</span>`,
		`href="/luisteren" id="toListen"`, `href="/luisteren" id="doorListen"`, `id="doorHouse">`+house)
	has("/uitagenda", ag, false, `id="doorAgenda"`, "<De Kelder>")
	ls := page("/luisteren")
	has("/luisteren", ls, true, "<title>Luisteren · "+house+"</title>", `<b id="house">`+house+`</b>`, `<p id="houseIntro">Elke donderdag een open jam.</p>`,
		`href="/uitagenda" id="toAgenda"`, `href="/uitagenda" id="doorAgenda"`, `href="`+band+`"`)
	has("/luisteren", ls, false, `id="doorListen"`)
	for _, p := range []string{band, mpath, f.pub} {
		has(p, page(p), true, `href="/uitagenda" id="doorAgenda"`, `href="/luisteren" id="doorListen"`, `id="doorHouse">`+house)
	}
	var about struct {
		Public struct {
			Name, Intro    string
			Agenda, Listen bool
		} `json:"public"`
	}
	want(t, f.other.do("GET", "/api/about", nil, &about), 200)
	if about.Public.Name != "Poppodium <De Kelder>" || about.Public.Intro == "" || !about.Public.Agenda || !about.Public.Listen {
		t.Fatalf("/api/about public = %+v", about.Public)
	}

	// The agenda off: no page links to it; the name can be taken away again.
	want(t, f.a.do("PUT", "/api/admin/public-agenda", obj{"on": false}, nil), 204)
	want(t, f.a.do("PUT", "/api/admin/public-house", obj{"name": "", "intro": ""}, nil), 204)
	for _, p := range []string{"/luisteren", band, mpath, f.pub} {
		b := page(p)
		has(p, b, false, `id="doorAgenda"`, `id="toAgenda"`, `id="doorHouse"`, "Kelder")
	}
	// The musician page gone: the band page shows the name without a link.
	want(t, f.a.do("PUT", "/api/me/muzikantkaart/public", obj{"on": false}, nil), 200)
	has(band, page(band), false, `<a href="`+mpath+`">`)
}
