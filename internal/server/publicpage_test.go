package server

import (
	"context"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// pubGet fetches a public path without any cookie (a visitor without an account).
func pubGet(t *testing.T, url string, hdr map[string]string) (int, string, http.Header) {
	t.Helper()
	req, _ := http.NewRequest("GET", url, nil)
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(b), res.Header
}

const lyricLine = "Zing de geheime regel van de nacht"

// The public band page serves only what a lid switched on: no lyrics, no
// chords text, no notes or setlists, no private recordings, no member names
// without the member's own opt-in; noindex until "vindbaar"; a public .ics;
// takes through a signed, expiring URL with Range; every mark revocable.
func TestPublicPageFilters(t *testing.T) {
	f := newTakeFixture(t)
	a, b := f.a, f.b
	ts := f.ts
	// The song behind the take gets real lyrics and a chord line.
	var song struct{ Rev int64 }
	a.do("GET", "/api/songs/"+itoa(f.song), nil, &song)
	body := "Title: Een\n\n[Couplet]\nAm      F       C\n" + lyricLine + "\n"
	if code := a.do("PUT", "/api/songs/"+itoa(f.song), map[string]any{"body": body, "base": song.Rev}, nil); code != 200 {
		t.Fatalf("song save = %d", code)
	}
	var set struct{ ID int64 }
	a.do("POST", "/api/setlists", map[string]any{"name": "Geheime setlijst", "items": []any{map[string]any{"song": f.song}}}, &set)
	f.publish(t)
	take := f.takes(t)[f.src.Chapters[0].ID].Take
	if take == 0 {
		t.Fatal("no take")
	}
	if code := a.do("PATCH", "/api/band", map[string]any{"bio": "Wij spelen folk uit de polder."}, nil); code != 200 {
		t.Fatalf("bio = %d", code)
	}

	// Validation: regions from the list, links on their own service.
	page := map[string]any{"region": "utrecht", "genres": []string{"folk", "Folk", "americana"},
		"links":  map[string]string{"spotify": "https://open.spotify.com/artist/abc", "website": "https://one.example/"},
		"public": map[string]any{"on": true, "bio": true, "links": true, "logo": true, "gigs": true, "takes": true}}
	if code := a.do("PUT", "/api/band/page", map[string]any{"region": "atlantis"}, nil); code != 400 {
		t.Fatalf("unknown region = %d", code)
	}
	if code := a.do("PUT", "/api/band/page", map[string]any{"links": map[string]string{"spotify": "https://evil.example/x"}}, nil); code != 400 {
		t.Fatalf("spotify link elsewhere = %d", code)
	}
	if code := a.do("PUT", "/api/band/page", map[string]any{"links": map[string]string{"website": "javascript:alert(1)"}}, nil); code != 400 {
		t.Fatalf("javascript link = %d", code)
	}
	var saved store.BandPage
	if code := a.do("PUT", "/api/band/page", page, &saved); code != 200 || saved.Public.Slug == "" || len(saved.Genres) != 2 {
		t.Fatalf("page = %d %+v", code, saved)
	}
	slug := saved.Public.Slug
	pub := ts.URL + "/p/" + slug

	// Gigs: a confirmed gig with a note and the setlist; an optie never leaves the band.
	var gig, optie store.Event
	a.do("POST", "/api/planner/events", map[string]any{"day": "2099-03-14", "part": "avond", "kind": "optreden", "start": "21:00", "place": "Café De Kroeg", "note": "Geheime notitie", "setlist": set.ID}, &gig)
	a.do("POST", "/api/planner/events", map[string]any{"day": "2099-04-01", "part": "avond", "kind": "optreden", "place": "Optiezaal", "state": "optie"}, &optie)
	if gig.State != "bevestigd" || optie.State != "optie" {
		t.Fatalf("states %q %q", gig.State, optie.State)
	}
	if code := a.do("PUT", "/api/band/page/gigs/"+itoa(optie.ID), map[string]any{"public": true}, nil); code != 409 {
		t.Fatalf("an unconfirmed gig = %d, want 409", code)
	}
	if code := a.do("PUT", "/api/band/page/gigs/"+itoa(gig.ID), map[string]any{"public": true}, nil); code != 204 {
		t.Fatalf("gig public = %d", code)
	}

	// Takes: public only as own work.
	tp := "/api/band/page/takes/" + itoa(take)
	if code := a.do("PUT", tp, map[string]any{"public": true}, nil); code != 400 {
		t.Fatalf("public without own work = %d", code)
	}
	if code := a.do("PUT", "/api/band/page/takes/"+itoa(f.src.ID), map[string]any{"public": true, "own_work": true}, nil); code != 404 {
		t.Fatalf("the private source recording = %d, want 404", code)
	}
	if code := a.do("PUT", tp, map[string]any{"public": true, "own_work": true, "pinned": true}, nil); code != 204 {
		t.Fatalf("take public = %d", code)
	}

	// The page, signed out.
	code, html, h := pubGet(t, pub, nil)
	if code != 200 {
		t.Fatalf("GET /p/%s = %d", slug, code)
	}
	for _, want := range []string{"<title>One · Akkoord</title>", "Wij spelen folk uit de polder.", "Utrecht e.o.", "folk", "americana",
		"https://open.spotify.com/artist/abc", "Café De Kroeg", "za 14 maart 2099", "Een", "<audio", `content="noindex, nofollow"`, "Muzikant? Log in", `property="og:title"`, "/p/" + slug + "/agenda.ics"} {
		if !strings.Contains(html, want) {
			t.Errorf("page lacks %q", want)
		}
	}
	for _, never := range []string{lyricLine, "geheime regel", "Am      F", "Geheime notitie", "Geheime setlijst", "Optiezaal", "Anna", "Bas", "Cor", "Geheim", "Twee", "Repetitie", "/api/", "<script"} {
		if strings.Contains(html, never) {
			t.Errorf("page contains %q", never)
		}
	}
	if h.Get("X-Robots-Tag") == "" || !strings.Contains(h.Get("Content-Security-Policy"), "default-src 'none'") {
		t.Errorf("headers %v", h)
	}

	// Boekbaar: an organiser reaches Avond aanvragen from the page, only when the band is bookable
	// and the server has a Bemiddelaar to read the request (E59).
	if strings.Contains(html, "/avond") {
		t.Error("a band that is not Boekbaar links to /avond")
	}
	if code := a.do("PUT", "/api/band/boekbaar", boek([]string{"feest"}, "utrecht", false, 0), nil); code != 200 {
		t.Fatalf("boekbaar = %d", code)
	}
	if _, bk, _ := pubGet(t, pub, nil); strings.Contains(bk, "/avond") {
		t.Error("a Boekbaar band links to /avond on a server without a mediator")
	}
	standingMediator(t, f.st)
	if _, bk, _ := pubGet(t, pub, nil); !strings.Contains(bk, `id="avond" href="/avond?via=One&amp;band=One"`) || !strings.Contains(bk, "Deze band vragen voor een avond") {
		t.Error("a Boekbaar band's page lacks Avond aanvragen")
	}

	// The take: a signed URL, Range requests; tampered or expired URLs fail.
	src := regexp.MustCompile(`<audio[^>]* src="([^"]+)"`).FindStringSubmatch(html)
	if src == nil {
		t.Fatal("no audio src")
	}
	u := strings.ReplaceAll(src[1], "&amp;", "&")
	if code, body, _ := pubGet(t, ts.URL+u, map[string]string{"Range": "bytes=0-9"}); code != 206 || len(body) != 10 {
		t.Fatalf("take range = %d (%d bytes)", code, len(body))
	}
	if code, _, _ := pubGet(t, ts.URL+u+"&v=part:no-vocals&download=1", nil); code != 404 {
		t.Fatalf("public signed URL accepted parts = %d", code)
	}
	if code, _, _ := pubGet(t, ts.URL+u[:len(u)-2]+"xx", nil); code != 404 {
		t.Fatalf("tampered token = %d", code)
	}
	if code, _, _ := pubGet(t, ts.URL+regexp.MustCompile(`e=\d+`).ReplaceAllString(u, "e=1000"), nil); code != 404 {
		t.Fatalf("expired = %d", code)
	}
	if code, _, _ := pubGet(t, ts.URL+strings.Replace(u, "/take/"+itoa(take), "/take/"+itoa(f.src.ID), 1), nil); code != 404 {
		t.Fatalf("another recording with this token = %d", code)
	}

	// The .ics: the public gig, without notes or setlists.
	code, cal, _ := pubGet(t, pub+"/agenda.ics", nil)
	if code != 200 || !strings.Contains(cal, "BEGIN:VEVENT") || !strings.Contains(cal, "Café De Kroeg") || strings.Contains(cal, "Geheime") || strings.Contains(cal, "Optiezaal") {
		t.Fatalf("ics = %d\n%s", code, cal)
	}

	// A member's name only by their own opt-in.
	if code := b.do("PUT", "/api/band/page/name", map[string]any{"on": true}, nil); code != 204 {
		t.Fatalf("name opt-in = %d", code)
	}
	_, html, _ = pubGet(t, pub, nil)
	if !strings.Contains(html, "Bas") || strings.Contains(html, "Anna") {
		t.Fatal("names: only Bas opted in")
	}

	// A picture only when the member also ticks it (and has one), on both pages.
	bid := meID(b)
	b.rawT("PUT", "/api/members/"+itoa(bid)+"/avatar", "image/png", pngBytes(t), nil).Body.Close()
	photo := pub + "/member/" + itoa(bid) + "/photo"
	if strings.Contains(html, "/member/") {
		t.Fatal("photo shown without its own tick")
	}
	if code, _, _ := pubGet(t, photo, nil); code != 404 {
		t.Fatalf("photo route without the tick = %d", code)
	}
	if code := b.do("PUT", "/api/band/page/name", map[string]any{"on": true, "photo": true}, nil); code != 204 {
		t.Fatalf("photo opt-in = %d", code)
	}
	_, html, _ = pubGet(t, pub, nil)
	if !strings.Contains(html, "/member/"+itoa(bid)+"/photo?v=") {
		t.Fatal("photo not on the public page after the tick")
	}
	if code, _, h := pubGet(t, photo, nil); code != 200 || !strings.HasPrefix(h.Get("Content-Type"), "image/") || strings.Contains(h.Get("Cache-Control"), "immutable") {
		t.Fatalf("photo = %d %v", code, h)
	}
	var doc map[string]any
	b.do("GET", "/api/band/page", nil, &doc)
	if doc["my_photo"] != true || doc["has_avatar"] != true {
		t.Fatalf("editor doc: %v %v", doc["my_photo"], doc["has_avatar"])
	}
	if code := b.do("PUT", "/api/band/page/name", map[string]any{"on": true}, nil); code != 204 { // photo left out: kept
		t.Fatal(code)
	}
	if code, _, _ := pubGet(t, photo, nil); code != 200 {
		t.Fatalf("photo dropped by a name-only PUT = %d", code)
	}
	if code := b.do("PUT", "/api/band/page/name", map[string]any{"on": true, "photo": false}, nil); code != 204 {
		t.Fatal(code)
	}
	if code, _, _ := pubGet(t, photo, nil); code != 404 {
		t.Fatalf("photo after unticking = %d", code)
	}
	b.do("PUT", "/api/band/page/name", map[string]any{"on": true, "photo": true}, nil)
	b.do("PUT", "/api/band/page/name", map[string]any{"on": false}, nil)
	if code, _, _ := pubGet(t, photo, nil); code != 404 {
		t.Fatalf("photo after the name went off = %d", code)
	}
	b.do("PUT", "/api/band/page/name", map[string]any{"on": true}, nil)
	if code, _, _ := pubGet(t, photo, nil); code != 404 {
		t.Fatalf("name back on brought the photo back = %d", code)
	}

	// "Vindbaar voor zoekmachines": no noindex.
	page["public"].(map[string]any)["indexable"] = true
	a.do("PUT", "/api/band/page", page, nil)
	_, html, h = pubGet(t, pub, nil)
	if strings.Contains(html, "noindex") || h.Get("X-Robots-Tag") != "" {
		t.Fatal("indexable page still says noindex")
	}

	// Shown parts follow the switches.
	page["public"].(map[string]any)["takes"] = false
	page["public"].(map[string]any)["bio"] = false
	a.do("PUT", "/api/band/page", page, nil)
	_, html, _ = pubGet(t, pub, nil)
	if strings.Contains(html, "<audio") || strings.Contains(html, "folk uit de polder") {
		t.Fatal("takes or bio still shown when switched off")
	}
	if code, _, _ := pubGet(t, ts.URL+u, nil); code != 404 {
		t.Fatalf("take with takes off = %d", code)
	}
	page["public"].(map[string]any)["takes"] = true
	a.do("PUT", "/api/band/page", page, nil)

	// Revoking the take: gone from the page and its URL at once.
	if code := a.do("PUT", tp, map[string]any{"public": false}, nil); code != 204 {
		t.Fatalf("revoke take = %d", code)
	}
	if code, _, _ := pubGet(t, ts.URL+u, nil); code != 404 {
		t.Fatalf("revoked take = %d", code)
	}
	if _, html, _ = pubGet(t, pub, nil); strings.Contains(html, "<audio") {
		t.Fatal("revoked take still on the page")
	}

	// The plan may disallow it.
	f.st.DB.Exec(`UPDATE plans SET may_public = 0`)
	if code, _, _ := pubGet(t, pub, nil); code != 404 {
		t.Fatalf("plan without public pages = %d", code)
	}
	if code := a.do("PUT", "/api/band/page", page, nil); code != 403 {
		t.Fatalf("switching on under such a plan = %d", code)
	}
	f.st.DB.Exec(`UPDATE plans SET may_public = 1`)

	// Switching the page off: 404 everywhere.
	page["public"].(map[string]any)["on"] = false
	a.do("PUT", "/api/band/page", page, nil)
	for _, p := range []string{"", "/agenda.ics", "/logo"} {
		if code, _, _ := pubGet(t, pub+p, nil); code != 404 {
			t.Errorf("GET /p/%s%s after off = %d", slug, p, code)
		}
	}

	// Signed in: the band page for another band (listed), with the pinned take.
	ctx := context.Background()
	ws2, _ := f.st.CreateWorkspace(ctx, "Two")
	x := joined(t, ts, f.st, ws2, "Xander")
	a.do("PUT", "/api/directory/profile", map[string]any{"listed": true, "city": "Utrecht"}, nil)
	var card map[string]any
	if code := x.do("GET", "/api/directory/1", nil, &card); code != 200 || card["region_name"] != "Utrecht e.o." || card["bio"] == nil {
		t.Fatalf("card = %d %v", code, card)
	}
	takes, _ := card["takes"].([]any)
	if len(takes) != 1 {
		t.Fatalf("pinned takes = %v", card["takes"])
	}
	audio := takes[0].(map[string]any)["audio"].(string)
	if code, _, _ := x.raw("GET", audio, nil, map[string]string{"Range": "bytes=0-3"}); code != 206 {
		t.Fatalf("pinned take for another band = %d", code)
	}
	if code, _, _ := x.raw("GET", audio+"?v=part:bass", nil, nil); code != 404 {
		t.Fatalf("directory accepted parts = %d", code)
	}
	if code, _, _ := x.raw("GET", "/api/directory/1/takes/"+itoa(f.src.ID)+"/audio", nil, nil); code != 404 {
		t.Fatalf("an unpinned recording = %d", code)
	}
	gigs, _ := card["gigs"].([]any)
	if len(gigs) != 1 {
		t.Fatalf("shared gigs = %v", card["gigs"])
	}
}

// -public-pages=false: every public page answers 404, and none can be switched on.
func TestPublicPagesFlagAndRateLimit(t *testing.T) {
	for _, on := range []bool{false, true} {
		ts, st := setupWith(t, WithRecordings(filepath.Join(t.TempDir(), "rec"), 1<<20), WithPublicPages(on))
		ctx := context.Background()
		ws, _ := st.CreateWorkspace(ctx, "Drie")
		a := joined(t, ts, st, ws, "Anna")
		m, _ := st.Members(ctx, ws)
		mem := m[0]
		mem.Workspace.ID, mem.Workspace.Slug = ws, slugOf(t, st, ws)
		p, err := st.SaveBandPage(ctx, mem, store.BandPage{Genres: []string{}, Public: store.PublicPage{On: true, Bio: true}})
		if err != nil || p.Public.Slug == "" {
			t.Fatal(err)
		}
		url := ts.URL + "/p/" + p.Public.Slug
		var doc map[string]any
		a.do("GET", "/api/band/page", nil, &doc)
		if !on {
			if code, _, _ := pubGet(t, url, nil); code != 404 {
				t.Fatalf("flag off: page = %d", code)
			}
			if code := a.do("PUT", "/api/band/page", map[string]any{"public": map[string]any{"on": true}}, nil); code != 403 {
				t.Fatalf("flag off: switch on = %d", code)
			}
			if doc["public_allowed"] != false || doc["public_refused"] != "server" {
				t.Fatalf("flag off: editor says %v", doc)
			}
			continue
		}
		if doc["public_url"] != "/p/"+p.Public.Slug {
			t.Fatalf("editor public_url = %v", doc["public_url"])
		}
		// The limiter counts every request: publicPerIP a minute, then 429.
		for i := 0; i < publicPerIP; i++ {
			if code, _, _ := pubGet(t, url, nil); code != 200 {
				t.Fatalf("request %d = %d", i, code)
			}
		}
		if code, _, h := pubGet(t, url, nil); code != 429 || h.Get("Retry-After") == "" {
			t.Fatalf("over the limit = %d", code)
		}
		// Other paths share the budget.
		if code, _, _ := pubGet(t, url+"/agenda.ics", nil); code != 429 {
			t.Fatalf("ics over the limit = %d", code)
		}
	}
}

// The Muzikantkaart: off by default, shown only when on, initials not a
// photo, other bands only when ticked.
func TestMuzikantkaart(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	w1, _ := st.CreateWorkspace(ctx, "De Wolven")
	w2, _ := st.CreateWorkspace(ctx, "Geheime Band")
	a := joined(t, ts, st, w1, "Anna")
	if code := joinWith(t, a, st, w2, "Anna"); code != 200 {
		t.Fatalf("second band = %d", code)
	}
	b := joined(t, ts, st, w1, "Bas")
	var cards []store.PublicCard
	if b.do("GET", "/api/muzikanten", nil, &cards); len(cards) != 0 {
		t.Fatalf("cards while all are off = %+v", cards)
	}
	var mine struct {
		Card  store.MusicianCard
		Bands []store.CardBand
	}
	a.do("GET", "/api/me/muzikantkaart", nil, &mine)
	if mine.Card.On || len(mine.Bands) != 2 {
		t.Fatalf("own card = %+v", mine)
	}
	if code := a.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "region": "atlantis"}, nil); code != 400 {
		t.Fatalf("unknown region = %d", code)
	}
	card := map[string]any{"on": true, "name": "Anna K", "instruments": []string{"bas", "zang"}, "region": "utrecht", "genres": []string{"folk"}, "availability": "di-avond en weekends", "bands": []int64{}}
	if code := a.do("PUT", "/api/me/muzikantkaart", card, nil); code != 200 {
		t.Fatalf("save = %d", code)
	}
	code, raw, _ := b.raw("GET", "/api/muzikanten", nil, nil)
	if code != 200 || !strings.Contains(string(raw), "Anna K") || !strings.Contains(string(raw), "Utrecht e.o.") || strings.Contains(string(raw), "Geheime Band") || strings.Contains(string(raw), "avatar") {
		t.Fatalf("cards = %d %s", code, raw)
	}
	// Ticking one band names that one only; a band the account is not in is dropped.
	card["bands"] = []int64{w2, 999}
	a.do("PUT", "/api/me/muzikantkaart", card, nil)
	b.do("GET", "/api/muzikanten", nil, &cards)
	if len(cards) != 1 || len(cards[0].Bands) != 1 || cards[0].Bands[0].Name != "Geheime Band" {
		t.Fatalf("ticked = %+v", cards)
	}
	card["on"] = false
	a.do("PUT", "/api/me/muzikantkaart", card, nil)
	if b.do("GET", "/api/muzikanten", nil, &cards); len(cards) != 0 {
		t.Fatalf("switched off, still listed: %+v", cards)
	}
}

// TestOneRegionList: one list in Go (regions.go), served at GET /api/regions
// (signed out too); the app keeps no copy; older values (pleinen stored a
// city name, scene events free text) map to its ids.
func TestOneRegionList(t *testing.T) {
	ts, _ := setup(t)
	var got []struct{ ID, Name string }
	c := &client{t: t, url: ts.URL, c: ts.Client()}
	if code := c.do("GET", "/api/regions", nil, &got); code != 200 || len(got) != len(regions) || len(got) < 30 || got[0].ID != regions[0][0] || got[0].Name != regions[0][1] {
		t.Fatalf("GET /api/regions = %d %+v", code, got)
	}
	for v, want := range map[string]string{
		"utrecht": "utrecht", "Utrecht": "utrecht", "Utrecht e.o.": "utrecht", " Den Haag ": "den-haag", "Den Bosch": "den-bosch",
		"'s-Hertogenbosch e.o.": "den-bosch", "Twente": "enschede", "Hilversum en 't Gooi": "gooi", "Atlantis": "", "": "",
	} {
		if k := regionKey(v); k != want {
			t.Errorf("regionKey(%q) = %q, want %q", v, k, want)
		}
	}
	// Every city name pleinen stored before the one list maps.
	for _, old := range []string{"Amsterdam", "Rotterdam", "Den Haag", "Utrecht", "Eindhoven", "Groningen", "Tilburg", "Almere", "Breda", "Nijmegen",
		"Arnhem", "Haarlem", "Enschede", "Amersfoort", "Apeldoorn", "Den Bosch", "Zwolle", "Leiden", "Maastricht", "Leeuwarden", "Deventer", "Delft", "Alkmaar", "Middelburg"} {
		if regionKey(old) == "" {
			t.Errorf("old plein region %q has no id", old)
		}
	}
	// The app keeps no copy of the list.
	for _, f := range []string{"../../web/src/app/regions.ts", "../../web/src/app/pleinregions.ts"} {
		if src, err := os.ReadFile(f); err == nil && strings.Contains(string(src), "Zaanstreek") {
			t.Errorf("%s still holds a region list", f)
		}
	}
}

// The band page editor's take picker searches only the band's own published
// takes (never another band's, never a private or unpublished recording), is
// lid only, and the editor lists only the takes on the page.
func TestPageTakeSearch(t *testing.T) {
	f := newTakeFixture(t)
	a, b := f.a, f.b
	f.publish(t)
	take := f.takes(t)[f.src.Chapters[0].ID].Take
	if take == 0 {
		t.Fatal("no take")
	}
	ctx := context.Background()
	// Another band with a copy of the take (published, same name).
	ws2, _ := f.st.CreateWorkspace(ctx, "Two")
	var other int64
	if err := f.st.DB.QueryRowContext(ctx, `SELECT max(id) + 1 FROM recordings`).Scan(&other); err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{`CREATE TEMP TABLE rx AS SELECT * FROM recordings WHERE id = ?`, `UPDATE rx SET id = ?, workspace_id = ?, batch_id = NULL, source_chapter = source_chapter + 1000`, `INSERT INTO recordings SELECT * FROM rx`} {
		var err error
		switch {
		case strings.HasPrefix(q, "CREATE"):
			_, err = f.st.DB.ExecContext(ctx, q, take)
		case strings.HasPrefix(q, "UPDATE"):
			_, err = f.st.DB.ExecContext(ctx, q, other, ws2)
		default:
			_, err = f.st.DB.ExecContext(ctx, q)
		}
		if err != nil {
			t.Fatal(q, err)
		}
	}

	type hit struct {
		ID     int64
		Name   string
		Pinned bool
	}
	search := func(q string) []hit {
		t.Helper()
		var out []hit
		if code := a.do("GET", "/api/band/page/takes?limit=50&q="+q, nil, &out); code != 200 {
			t.Fatalf("search %q = %d", q, code)
		}
		return out
	}
	all := search("")
	if len(all) != 1 || all[0].ID != take || all[0].Name != "Een" || all[0].Pinned {
		t.Fatalf("search = %+v, want only take %d", all, take)
	}
	for _, q := range []string{"een", "december", "12-12", "12+december+2026"} {
		if got := search(q); len(got) != 1 || got[0].ID != take {
			t.Errorf("search %q = %+v", q, got)
		}
	}
	for _, q := range []string{"repetitie", "geheim", "twee", "januari", "een+november"} {
		if got := search(q); len(got) != 0 {
			t.Errorf("search %q = %+v, want nothing (source, omitted chapters, wrong date)", q, got)
		}
	}

	// Lid only.
	if _, err := f.st.DB.ExecContext(ctx, `UPDATE members SET tier = 'invaller' WHERE display_name = 'Bas'`); err != nil {
		t.Fatal(err)
	}
	if code := b.do("GET", "/api/band/page/takes", nil, nil); code != 403 {
		t.Fatalf("an invaller searching = %d, want 403", code)
	}

	// The editor lists only what is on the page; picking pins it.
	var doc struct{ Takes []hit }
	a.do("GET", "/api/band/page", nil, &doc)
	if len(doc.Takes) != 0 {
		t.Fatalf("editor takes before = %+v", doc.Takes)
	}
	if code := a.do("PUT", "/api/band/page/takes/"+itoa(other), map[string]any{"pinned": true}, nil); code != 404 {
		t.Fatalf("pinning another band's take = %d, want 404", code)
	}
	if code := a.do("PUT", "/api/band/page/takes/"+itoa(take), map[string]any{"pinned": true}, nil); code != 204 {
		t.Fatalf("pin = %d", code)
	}
	a.do("GET", "/api/band/page", nil, &doc)
	if len(doc.Takes) != 1 || doc.Takes[0].ID != take || !doc.Takes[0].Pinned {
		t.Fatalf("editor takes after = %+v", doc.Takes)
	}
	if got := search(""); len(got) != 1 || !got[0].Pinned {
		t.Fatalf("search marks it = %+v", got)
	}
	var rec struct {
		BandPage string `json:"band_page"`
	}
	a.do("GET", "/api/recordings/"+itoa(take), nil, &rec)
	if rec.BandPage != "bands" {
		t.Fatalf("the take says band_page %q", rec.BandPage)
	}
}
