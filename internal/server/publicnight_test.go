package server

import (
	"bytes"
	"context"
	"image/jpeg"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// One public page per night (publicnight.go, band leader's decision of 22
// Dec 2026, P0-40): the night's kind, host, day, town or region, text and
// open instruments, a 1200×630 preview card, never the address, venue,
// planner place or note, nor who comes; only while Openbaar; the visitor's
// language; Ik wil meespelen without an account leads to Erbij vragen with
// the night, and the account made from it signs up there (waiting for the
// host, who is told).

func TestPublicNightPage(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	koper, _ := st.CreateWorkspace(ctx, "Koperkapel")
	sw := slugOf(t, st, wolven)
	lars := joined(t, ts, st, wolven, "Lars")
	sanne := joined(t, ts, st, koper, "Sanne")
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)

	day := time.Now().AddDate(0, 0, 3).Format(time.DateOnly)
	var jam store.Event
	if code := lars.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "repetitie", "start": "20:30", "place": "Oefenhok Noord", "note": "Geheime notitie"}, &jam); code != 201 {
		t.Fatalf("event = %d", code)
	}
	if jam.State != "bevestigd" {
		setState(t, lars, sw, &jam, "bevestigd")
	}
	settings := map[string]any{"visibility": "hub", "kind": "jam", "region": "utrecht", "address": "Kerkstraat 12", "blurb": "Blues en funk, iedereen welkom",
		"rules": "Twee nummers per ronde", "instruments": map[string]int{"gitaar": 1, "drums": 0}}
	put := func(patch map[string]any) {
		t.Helper()
		body := map[string]any{}
		for k, v := range settings {
			body[k] = v
		}
		for k, v := range patch {
			body[k] = v
		}
		want(t, lars.do("PUT", "/api/scene/events/"+itoa(jam.ID), body, nil), 200)
	}
	put(nil)
	path := "/uitagenda/" + itoa(jam.ID)

	// Not Openbaar: no page, no card, no JSON; the page points to the agenda.
	if code, body, _ := pubGet(t, ts.URL+path, nil); code != 404 || !strings.Contains(body, `href="/uitagenda"`) || strings.Contains(body, "De Wolven") {
		t.Fatalf("before Openbaar: %d %s", code, body)
	}
	if code, _, _ := pubGet(t, ts.URL+path+"/og.jpg", nil); code != 404 {
		t.Fatalf("card before Openbaar = %d", code)
	}
	if code, _, _ := pubGet(t, ts.URL+"/api"+path, nil); code != 404 {
		t.Fatalf("json before Openbaar = %d", code)
	}

	put(map[string]any{"public": true})
	// Sanne takes the one guitar place: guitar is full, drums (no cap) still open.
	want(t, sanne.do("PUT", "/api/scene/events/"+itoa(jam.ID)+"/rsvp", map[string]any{"category": "meespelen", "instrument": "gitaar", "show_name": true, "rules": true}, nil), 200)

	code, body, hdr := pubGet(t, ts.URL+path, map[string]string{"Accept-Language": "nl-NL,nl;q=0.9"})
	if code != 200 {
		t.Fatalf("page = %d %s", code, body)
	}
	for _, want := range []string{"De Wolven", "Open jam", "20:30", "Regio Utrecht", "Blues en funk", `id="meespelen"`, "Gezocht: Drums", "Ik wil meespelen",
		`href="/aanvragen?muzikant=1&amp;avond=` + itoa(jam.ID) + `"`, `href="/scene/` + itoa(jam.ID) + `"`, `property="og:image" content="`, path + `/og.jpg`,
		`property="og:title" content="Open jam · De Wolven"`, `href="/uitagenda.ics?id=` + itoa(jam.ID) + `"`} {
		if !strings.Contains(body, want) {
			t.Fatalf("page lacks %q:\n%s", want, body)
		}
	}
	for _, private := range []string{"Kerkstraat", "Oefenhok", "Geheime notitie", "Sanne", "Koperkapel", "Gezocht: Gitaar", "Twee nummers", "ZgotmplZ"} {
		if strings.Contains(body, private) {
			t.Fatalf("page shows %q", private)
		}
	}
	if hdr.Get("Cache-Control") != "no-cache, no-transform" || !strings.Contains(hdr.Get("Content-Security-Policy"), "default-src 'none'") || !strings.Contains(hdr.Get("Vary"), "Accept-Language") {
		t.Fatalf("headers %v", hdr)
	}

	// The visitor's language.
	_, en, _ := pubGet(t, ts.URL+path, map[string]string{"Accept-Language": "en-GB,en;q=0.9"})
	if !strings.Contains(en, `lang="en"`) || !strings.Contains(en, "I want to play") || !strings.Contains(en, "Wanted: Drums") || strings.Contains(en, "Ik wil meespelen") {
		t.Fatalf("english page:\n%s", en)
	}

	// The place's name and Luisteren in the footer, in the visitor's language (P0-45); the header links the agenda.
	if err := st.SetPublicHouse(ctx, store.Actor{}, store.PublicHouse{Name: "Poppodium De Kelder"}); err != nil {
		t.Fatal(err)
	}
	if err := st.SetPublicDiscover(ctx, store.Actor{}, true); err != nil {
		t.Fatal(err)
	}
	_, nl, _ := pubGet(t, ts.URL+path, map[string]string{"Accept-Language": "nl"})
	_, en, _ = pubGet(t, ts.URL+path, map[string]string{"Accept-Language": "en"})
	if !strings.Contains(nl, `id="doorHouse">Poppodium De Kelder`) || !strings.Contains(nl, `href="/luisteren" id="doorListen">Luisteren`) ||
		!strings.Contains(en, `href="/luisteren" id="doorListen">Listen`) || strings.Contains(nl, `id="doorAgenda"`) {
		t.Fatalf("night page footer:\n%s", nl)
	}

	// The preview card: a 1200×630 JPEG.
	code, img, hdr := pubGet(t, ts.URL+path+"/og.jpg", nil)
	if code != 200 || hdr.Get("Content-Type") != "image/jpeg" {
		t.Fatalf("card = %d %v", code, hdr)
	}
	if cfg, err := jpeg.DecodeConfig(bytes.NewReader([]byte(img))); err != nil || cfg.Width != 1200 || cfg.Height != 630 {
		t.Fatalf("card %v %+v", err, cfg)
	}

	// The JSON for Erbij vragen: the same fields, the rules, never the address.
	code, js, _ := pubGet(t, ts.URL+"/api"+path, nil)
	if code != 200 || !strings.Contains(js, `"open":["drums"]`) || !strings.Contains(js, `"play":true`) || !strings.Contains(js, "Twee nummers") || !strings.Contains(js, `"region_id":"utrecht"`) {
		t.Fatalf("json %d %s", code, js)
	}
	for _, private := range []string{"Kerkstraat", "Oefenhok", "Geheime", "Sanne", "address"} {
		if strings.Contains(js, private) {
			t.Fatalf("json shows %q: %s", private, js)
		}
	}

	// The agenda card, the iCal URL and the RSS link point to the night's page.
	_, agenda, _ := pubGet(t, ts.URL+"/uitagenda", nil)
	if !strings.Contains(agenda, `href="`+path+`#meespelen"`) || !strings.Contains(agenda, `href="`+path+`"`) {
		t.Fatalf("agenda card:\n%s", agenda)
	}
	_, ics, _ := pubGet(t, ts.URL+"/uitagenda.ics", nil)
	_, rss, _ := pubGet(t, ts.URL+"/uitagenda.rss", nil)
	if !strings.Contains(strings.ReplaceAll(ics, "\r\n ", ""), path) || !strings.Contains(rss, path+"</link>") {
		t.Fatal("feeds do not link the night's page")
	}

	// Signed in, Ik wil meespelen opens the night in the app.
	_, in := sanne.page(path)
	if !strings.Contains(in, `id="play" href="/scene/`+itoa(jam.ID)+`"`) && !strings.Contains(in, `href="/scene/`+itoa(jam.ID)+`" id="play"`) {
		t.Fatalf("signed-in play link:\n%s", in)
	}

	// Cancelled: says so, no sign-up.
	setState(t, lars, sw, &jam, "geschrapt")
	_, off, _ := pubGet(t, ts.URL+path, nil)
	if !strings.Contains(off, "Afgelast") || strings.Contains(off, `id="meespelen"`) {
		t.Fatalf("cancelled page:\n%s", off)
	}
	setState(t, lars, sw, &jam, "bevestigd")

	// Off the agenda: the admin switch.
	st.SetPublicAgenda(ctx, store.CLI, false)
	if code, _, _ := pubGet(t, ts.URL+path, nil); code != 404 {
		t.Fatalf("agenda off = %d", code)
	}
	st.SetPublicAgenda(ctx, store.CLI, true)
}

func TestPublicNightPersonCity(t *testing.T) {
	ts, st := setup(t)
	ctx := t.Context()
	ws, _ := st.CreateWorkspace(ctx, "De Maan")
	host := joined(t, ts, st, ws, "Iris")
	want(t, host.do("PUT", "/api/me/muzikantkaart", map[string]any{"on": true, "name": "Iris", "instruments": []string{"bas"}, "region": "utrecht"}, nil), 200)
	endMembership(t, st, host)
	st.DB.Exec("UPDATE accounts SET probation_off=unixepoch()")
	day := time.Now().AddDate(0, 0, 3).Format(time.DateOnly)
	var e store.SceneEvent
	want(t, host.do("POST", "/api/scene/avonden", map[string]any{"visibility": "hub", "day": day, "part": "avond", "start": "20:00", "region": "utrecht", "venue": "Café De Hoek", "city": "Zeist",
		"address": "Kade 12", "kind": "open", "blurb": "Iedereen welkom", "public": true}, &e), 201)
	_, body, _ := pubGet(t, ts.URL+"/uitagenda/"+itoa(e.ID), nil)
	if !strings.Contains(body, "Iris") || !strings.Contains(body, "Zeist · Regio Utrecht") || !strings.Contains(body, "Open repetitie") || !strings.Contains(body, "Er zijn nog speelbeurten vrij.") {
		t.Fatalf("person night:\n%s", body)
	}
	for _, private := range []string{"Kade 12", "Café De Hoek"} {
		if strings.Contains(body, private) {
			t.Fatalf("person night shows %q", private)
		}
	}
}

func TestPublicNightRequest(t *testing.T) {
	opt, skip := skipClock()
	ts, st := setupWith(t, opt)
	ctx := context.Background()
	st.SetNumber(ctx, store.CLI, "pow_bits", 8)
	beheer, _ := st.CreateWorkspace(ctx, "Beheer")
	adm := joined(t, ts, st, beheer, "Admin")
	makeAdmin(t, st, adm)
	wolven, _ := st.CreateWorkspace(ctx, "De Wolven")
	sw := slugOf(t, st, wolven)
	lars := joined(t, ts, st, wolven, "Lars")
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)
	day := time.Now().AddDate(0, 0, 5).Format(time.DateOnly)
	var jam store.Event
	want(t, lars.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "repetitie", "start": "20:30"}, &jam), 201)
	if jam.State != "bevestigd" {
		setState(t, lars, sw, &jam, "bevestigd")
	}
	want(t, lars.do("PUT", "/api/scene/events/"+itoa(jam.ID), map[string]any{"visibility": "hub", "kind": "jam", "region": "utrecht", "public": true, "rules": "Twee nummers per ronde",
		"instruments": map[string]int{"gitaar": 2, "bas": 1}}, nil), 200)

	pub := newClient(t, ts.URL)
	const path = "/api/band-requests"
	send := func(extra map[string]any, status int) map[string]any {
		t.Helper()
		f := getForm(t, pub)
		skip(5 * time.Second)
		body := map[string]any{"challenge": f.Challenge, "nonce": solve(f.Challenge, f.Bits), "name": "Robin", "musician": true, "instruments": []string{"zang", "bas"}, "region": "utrecht",
			"note": "Ik speel bas en zing, en kom graag naar de jam van De Wolven.", "age16": true, "night": jam.ID}
		for k, v := range extra {
			body[k] = v
		}
		var reply map[string]any
		want(t, pub.do("POST", path, body, &reply), status)
		return reply
	}
	if r := send(map[string]any{"night_instrument": "bas"}, 400); r["rules"] != true {
		t.Fatalf("without the rules ticked: %v", r)
	}
	if r := send(map[string]any{"night_instrument": "trompet", "instruments": []string{"trompet"}, "night_rules": true}, 400); r["night_instrument"] != true {
		t.Fatalf("an instrument the host does not ask for: %v", r)
	}
	reply := send(map[string]any{"night_instrument": "bas", "night_rules": true}, 201)
	code, _ := reply["code"].(string)

	var q []store.QueuedRequest
	want(t, adm.do("GET", "/api/admin/requests", nil, &q), 200)
	if len(q) != 1 || q[0].Night == nil || q[0].Night.ID != jam.ID || q[0].Night.Kind != "jam" || q[0].Night.Host != "De Wolven" || q[0].Night.Instrument != "bas" {
		t.Fatalf("admin queue: %+v", q)
	}
	var status map[string]any
	want(t, pub.do("POST", path+"/status", map[string]string{"code": code}, &status), 200)
	if status["night"] != float64(jam.ID) {
		t.Fatalf("status: %v", status)
	}
	// Nobody is told before the account exists.
	var notices int
	st.DB.QueryRow(`SELECT count(*) FROM scene_notices WHERE kind='request'`).Scan(&notices)
	if notices != 0 {
		t.Fatal("host told before the account exists")
	}
	want(t, adm.do("POST", "/api/admin/requests/"+itoa(q[0].ID), map[string]any{"approve": true}, nil), 204)
	want(t, pub.do("POST", path+"/status", map[string]string{"code": code}, &status), 200)
	want(t, pub.do("POST", path+"/start", map[string]any{"code": status["start"], "musician": true, "name": "Robin", "instruments": []string{"zang", "bas"}, "region": "utrecht"}, nil), 200)

	var rsvp struct{ Status, Instrument, Category string }
	if err := st.DB.QueryRow(`SELECT r.status, r.instrument, r.category FROM event_rsvps r JOIN musician_cards c ON c.account_id = r.account_id WHERE r.event_id = ? AND c.name = 'Robin'`, jam.ID).
		Scan(&rsvp.Status, &rsvp.Instrument, &rsvp.Category); err != nil {
		t.Fatal(err)
	}
	if rsvp.Status != "pending" || rsvp.Instrument != "bas" || rsvp.Category != "meespelen" {
		t.Fatalf("sign-up %+v", rsvp)
	}
	st.DB.QueryRow(`SELECT count(*) FROM scene_notices WHERE kind='request' AND event_id=? AND account_id=?`, jam.ID, account(lars)).Scan(&notices)
	if notices != 1 {
		t.Fatalf("host notices = %d", notices)
	}

	// A cancelled night takes no request with it (a day later: three requests a day per client).
	skip(25 * time.Hour)
	pub = newClient(t, ts.URL) // the signed-in browser of the new account cannot ask again
	setState(t, lars, sw, &jam, "geschrapt")
	if r := send(map[string]any{"night_instrument": "bas", "night_rules": true}, 409); r["night"] != true {
		t.Fatalf("cancelled night: %v", r)
	}
}
