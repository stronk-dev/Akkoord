package server

import (
	"bytes"
	"context"
	"encoding/json"
	"net/url"
	"strings"
	"testing"
)

// Public → app bridges (A1 proposal 1C). Every public door ends somewhere:
// the release's account door opens a sign-in that returns to the release,
// mail follow comes first for a fan, a kijklink after the night points to
// the band, and a shared song names the band that shared it.

// A fan on a release, signed out: the account door is the landing page's
// sign-in with the release to return to, never the app's gated Scene page.
func TestReleaseSignInReturns(t *testing.T) {
	f := newPublicFixture(t)
	_, page, _ := pubGet(t, f.ts.URL+f.pub, nil)
	back := `href="/?terug=` + url.QueryEscape(f.pub) + `"`
	if !strings.Contains(page, `Heb je al een account? <a id="follow" `+back+`>Log in</a>`) {
		t.Fatalf("the release's account door does not return to the release: %s", page)
	}
	if strings.Contains(page, "/scene/bands/") {
		t.Fatal("the release still sends a signed-out fan to the gated Scene page")
	}
	// Signed in, the follow button is on the release itself.
	if code, inside, _ := f.other.raw("GET", f.pub, nil, nil); code != 200 || !bytes.Contains(inside, []byte(`data-follow-path="/api/scene/follow/`)) {
		t.Fatal("signed in, no follow on the release")
	}
}

// With mail follow on, a signed-out fan meets the mail form first and the
// account only as a second line, "Heb je al een account? Log in" (band
// leader's decision of 25 Dec 2026, A2 R2-1); fans cannot make an account.
// One primary button: Downloaden steps back while the form leads.
func TestReleaseMailFollowFirst(t *testing.T) {
	v := pubReleaseView{Title: "Nachtbus", Band: "De Wolven", OwnerURL: "/p/de-wolven", Login: "/?terug=%2Fp%2Fde-wolven%2Fr%2F7", Download: "/p/de-wolven/r/7/download",
		Follow: &followBlock{Action: "/p/de-wolven/volgen?r=7", Lang: "nl", L: map[string]string{"jump": "Volg per e-mail", "title": "Volg De Wolven per e-mail", "button": "Volgen"}}}
	var b bytes.Buffer
	if err := pubReleaseTmpl.Execute(&b, textFor("nl"), v); err != nil {
		t.Fatal(err)
	}
	page := b.String()
	mail := strings.Index(page, `id="volgForm"`)
	account := strings.Index(page, `Heb je al een account? <a id="follow" href="/?terug=%2Fp%2Fde-wolven%2Fr%2F7">Log in</a>`)
	if mail < 0 || account < 0 || account < mail {
		t.Fatalf("mail follow is not first: %s", page)
	}
	if strings.Contains(page, `id="followMail"`) || strings.Contains(page, `class="btn pri" id="download"`) {
		t.Fatalf("a second primary button beside the form: %s", page)
	}
	// Without mail follow the line stands alone and Downloaden leads again.
	v.Follow = nil
	b.Reset()
	if err := pubReleaseTmpl.Execute(&b, textFor("nl"), v); err != nil {
		t.Fatal(err)
	}
	if page = b.String(); !strings.Contains(page, `class="btn pri" id="download"`) || !strings.Contains(page, `id="followAcct"`) {
		t.Fatalf("without mail: %s", page)
	}
}

// A kijklink after the night (R9 family): Afgelopen, the next morning's
// expired link and a server without Frameworks all point to the band page;
// with Frameworks off the poster is a 410, never a plain 404. A link the
// band withdrew points nowhere.
func TestKijklinkAfterNight(t *testing.T) {
	f := broadcastSetup(t)
	ctx := t.Context()
	id := itoa(f.event)
	var page struct {
		Public struct{ Slug string } `json:"public"`
	}
	want(t, f.host.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true, "takes": true}}, &page), 200)
	band := `href="/p/` + page.Public.Slug + `" data-page`
	want(t, f.host.do("PUT", "/api/live/events/"+id, map[string]any{"enabled": true, "audience": "band", "record": true}, nil), 200)
	night := makeKijk(t, f.host, f.event, "Buren", "night")
	withdrawn := makeKijk(t, f.host, f.event, "Neef", "7d")
	p := f.create(map[string]any{"event": f.event, "audience": "band", "record": true})
	f.fake.Signal(true, 1)
	f.poll(p.ID, "live")
	want(t, f.host.do("POST", p.path()+"/stop", nil, nil), 200)
	f.s.fwTick(ctx)
	if s := watchState(t, f.guest, night.Path); s != watchEnded {
		t.Fatalf("after the stream: %s", s)
	}
	code, body, _ := pubGet(t, f.ts.URL+night.Path, map[string]string{"Accept-Language": "nl"})
	if code != 200 || !strings.Contains(body, band) || !strings.Contains(body, "Naar de bandpagina") {
		t.Fatalf("Afgelopen on the kijklink does not point to the band: %d %s", code, body)
	}
	// The next morning the night's link has expired: still the way onward.
	f.exec("UPDATE kijklinks SET until_at=1 WHERE id=?", night.ID)
	code, body, _ = pubGet(t, f.ts.URL+night.Path, nil)
	if code != 410 || !strings.Contains(body, "Deze link werkt niet meer") || !strings.Contains(body, band) {
		t.Fatalf("expired kijklink: %d %s", code, body)
	}
	// Withdrawn by the band: nothing onward.
	want(t, f.host.do("DELETE", "/api/live/events/"+id+"/kijklinks/"+itoa(withdrawn.ID), nil, nil), 204)
	code, body, _ = pubGet(t, f.ts.URL+withdrawn.Path, nil)
	if code != 410 || strings.Contains(body, "data-page") || strings.Contains(body, "De Poolster") {
		t.Fatalf("withdrawn kijklink points on: %d %s", code, body)
	}
	// Frameworks off on the server: a 410 poster, with the band page.
	f.exec("UPDATE fw_connector SET enabled=0 WHERE id=1")
	code, body, h := pubGet(t, f.ts.URL+night.Path, nil)
	if code != 410 || !strings.Contains(h.Get("Content-Type"), "text/html") || !strings.Contains(body, "Kijken staat op deze server uit") || !strings.Contains(body, band) || !strings.Contains(body, "data-still") {
		t.Fatalf("Frameworks off: %d %v %s", code, h, body)
	}
	if s := watchState(t, f.guest, night.Path); s != kijkDark {
		t.Fatalf("status with Frameworks off: %s", s)
	}
}

// A shared song (/s/) names the band that shared it and, while the band's
// public page is open, links to it; never more than the name.
func TestScatNamesBand(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Wolven")
	a := joined(t, ts, st, ws, "Anna")
	guest := newClient(t, ts.URL)
	var d songDoc
	want(t, a.do("POST", "/api/songs", map[string]string{"body": scatSong}, &d), 201)
	var link struct{ Token string }
	want(t, a.do("POST", "/api/songs/"+itoa(d.ID)+"/share", map[string]int{}, &link), 200)
	var pub struct{ Band, BandPage string }
	want(t, guest.do("GET", "/api/s/"+link.Token, nil, &pub), 200)
	if pub.Band != "De Wolven" || pub.BandPage != "" {
		t.Fatalf("without a public page: %+v", pub)
	}
	var page struct {
		Public struct{ Slug string } `json:"public"`
	}
	st.DB.Exec("UPDATE plans SET may_public=1")
	st.DB.Exec("UPDATE accounts SET probation_off=unixepoch()")
	want(t, a.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true, "bio": true}}, &page), 200)
	if code, _, _ := pubGet(t, ts.URL+"/p/"+page.Public.Slug, nil); code != 200 {
		t.Fatalf("the band page is not public: %d", code)
	}
	var raw json.RawMessage
	want(t, guest.do("GET", "/api/s/"+link.Token, nil, &raw), 200)
	json.Unmarshal(raw, &pub)
	if pub.Band != "De Wolven" || pub.BandPage != "/p/"+page.Public.Slug {
		t.Fatalf("with a public page: %s", raw)
	}
}
