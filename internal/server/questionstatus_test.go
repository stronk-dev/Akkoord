package server

import (
	"context"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Booking paths end somewhere (W34): a question asked on the public band
// page gets a private code and a status page; a lid answers it there and
// makes it a gig, whose agreement the asker confirms with the same code
// once the band shared it; the asker can remove the question. A band page
// that takes no bookings says how to reach the band.
func TestQuestionStatus(t *testing.T) {
	f := newPublicFixture(t)
	base, a := f.ts.URL, f.a
	ctx := context.Background()
	inv := newClient(t, base)
	inviteAs(t, a, a, inv, "invaller", "Rik")
	guest := newClient(t, base)
	secret := f.st.RequestSecret(ctx)
	form := url.Values{"t": {askFormToken(secret, time.Now().Add(-20*time.Second).Unix())}, "name": {"Mila Voorbeeld"}, "contact": {"mila@example.org"},
		"period": {"zaterdag 14 maart"}, "body": {"Spelen jullie op ons buurtfeest?"}}
	status, loc, _ := postAsk(t, base, f.slug, form)
	if status != 303 || !strings.HasPrefix(loc, "/avond/VRAAG-") || !strings.HasSuffix(loc, "#verstuurd") {
		t.Fatalf("sent = %d %q, want the status page with the code", status, loc)
	}
	code := strings.TrimSuffix(strings.TrimPrefix(loc, "/avond/"), "#verstuurd")
	look := func(c string, status int) store.QuestionStatus {
		t.Helper()
		var q store.QuestionStatus
		want(t, guest.do("POST", "/api/avond/vraag", map[string]any{"code": c}, &q), status)
		return q
	}
	q := look(strings.ToLower(code), 200)
	if q.Band == "" || q.Body != "Spelen jullie op ons buurtfeest?" || q.Answer != "" || q.GigDay != "" || q.Card != nil || q.Slug != f.slug {
		t.Fatalf("fresh status = %+v", q)
	}
	raw := medRaw(t, guest, "POST", "/api/avond/vraag", map[string]any{"code": code})
	for _, leak := range []string{"mila@example.org", "workspace", "Rik"} {
		if strings.Contains(raw, leak) {
			t.Fatalf("status leaks %q: %s", leak, raw)
		}
	}
	look("VRAAG-AAAA-BBBB-CCCC-DDDD", 404)
	look("DIRECT-AAAA-BBBB-CCCC-DDDD", 404)

	var qid int64
	f.st.DB.QueryRow(`SELECT id FROM band_questions`).Scan(&qid)
	path := "/api/band/vragen/" + itoa(qid)
	// Only a lid answers and makes the gig; an invaller reads the card.
	want(t, inv.do("POST", path+"/antwoord", map[string]any{"answer": "Ja"}, nil), 403)
	want(t, inv.do("POST", path+"/optreden", map[string]any{"day": "2030-03-14"}, nil), 403)
	want(t, guest.do("POST", path+"/antwoord", map[string]any{"answer": "Ja"}, nil), 401)
	want(t, a.do("POST", path+"/antwoord", map[string]any{"answer": strings.Repeat("a", 1001)}, nil), 400)
	want(t, a.do("POST", path+"/antwoord", map[string]any{"answer": "Leuk! We bellen je deze week."}, nil), 200)
	if q = look(code, 200); q.Answer != "Leuk! We bellen je deze week." || q.AnswerAt == 0 {
		t.Fatalf("answer = %+v", q)
	}
	day := time.Now().AddDate(0, 1, 0).Format(time.DateOnly)
	want(t, a.do("POST", path+"/optreden", map[string]any{"day": "morgen"}, nil), 400)
	var e store.Event
	want(t, a.do("POST", path+"/optreden", map[string]any{"day": day, "start": "21:00"}, &e), 200)
	if e.Kind != "optreden" || e.State != "voorstel" || e.Day != day || e.Start != "21:00" || e.Agreement != "direct" {
		t.Fatalf("gig = %+v", e)
	}
	var again store.Event
	want(t, a.do("POST", path+"/optreden", map[string]any{"day": day}, &again), 200)
	if again.ID != e.ID {
		t.Fatal("a second tap made a second gig")
	}
	if q = look(code, 200); q.GigDay != day || q.GigState != "voorstel" || q.Card != nil {
		t.Fatalf("gig on the status = %+v", q)
	}
	// The agreement starts with the asker as organiser; it shows only once shared.
	agree := "/api/planner/events/" + itoa(e.ID) + "/agreements"
	var dc store.DirectCard
	want(t, a.do("GET", agree, nil, &dc), 200)
	if dc.Card.Lines[0].Label != "Mila Voorbeeld" || dc.AskedBy != "Mila Voorbeeld" {
		t.Fatalf("agreement = %+v", dc)
	}
	terms := store.DirectTerms{Label: "Mila Voorbeeld", SetStart: "21:00", Fee: 30000, Included: "Eigen geluid"}
	want(t, a.do("POST", agree, store.DirectEdit{Action: "save", Rev: 0, EventRev: e.Rev, Terms: terms}, &dc), 200)
	if q = look(code, 200); q.Card != nil {
		t.Fatal("the card shows before the band shared it")
	}
	want(t, a.do("POST", agree, store.DirectEdit{Action: "share", Rev: dc.Card.Rev, EventRev: e.Rev}, &dc), 200)
	q = look(code, 200)
	if q.Card == nil || q.Card.Card.Lines[0].Fee != 30000 || q.Card.Code != "" || q.Card.AskedBy != "" {
		t.Fatalf("shared card = %+v", q.Card)
	}
	want(t, guest.do("POST", "/api/avond/vraag", map[string]any{"code": code, "confirm": true, "rev": q.Card.Card.Rev + 5}, nil), 409)
	want(t, guest.do("POST", "/api/avond/vraag", map[string]any{"code": code, "confirm": true, "rev": q.Card.Card.Rev}, &q), 200)
	if q.Card == nil || q.Card.Card.State != "rond" {
		t.Fatalf("confirmed = %+v", q.Card)
	}
	// The card in Algemeen carries the answer and the gig.
	card, err := f.st.BandQuestionOf(ctx, f.ws, qid)
	if err != nil || card.Answer == "" || card.Event != e.ID {
		t.Fatalf("question = %+v %v", card, err)
	}
	// Revoking the code takes the card off the status page again.
	want(t, a.do("POST", agree, store.DirectEdit{Action: "revoke", Rev: q.Card.Card.Rev, EventRev: e.Rev}, &dc), 200)
	if q = look(code, 200); q.Card != nil {
		t.Fatal("a revoked agreement still shows")
	}
	// The asker removes the question: gone for the band, the code is dead.
	want(t, guest.do("POST", "/api/avond/vraag", map[string]any{"code": code, "delete": true}, nil), 204)
	look(code, 404)
	if _, err := f.st.BandQuestionOf(ctx, f.ws, qid); err == nil {
		t.Fatal("the question survived its removal")
	}

	// The booking line: with Vraag on there is none; off (and no mediator)
	// the page says how to reach the band.
	if _, page, _ := pubGet(t, base+"/p/"+f.slug, nil); strings.Contains(page, `id="boeken"`) {
		t.Fatal("a booking line beside the question form")
	}
	var doc struct {
		Page store.BandPage `json:"page"`
	}
	want(t, a.do("GET", "/api/band/page", nil, &doc), 200)
	doc.Page.Public.Ask = false
	want(t, a.do("PUT", "/api/band/page", doc.Page, nil), 200)
	if _, page, _ := pubGet(t, base+"/p/"+f.slug, nil); !strings.Contains(page, `id="boeken"`) || !strings.Contains(page, `id="bookNone"`) || !strings.Contains(page, `href="/avond?via=`) {
		t.Fatal("no booking line on a page without Vraag")
	}
	doc.Page.Public.Links = true
	doc.Page.Links.Website = "https://example.org/band"
	want(t, a.do("PUT", "/api/band/page", doc.Page, nil), 200)
	if _, page, _ := pubGet(t, base+"/p/"+f.slug, nil); !strings.Contains(page, `id="bookLinks"`) {
		t.Fatal("the booking line does not point at the band's own links")
	}
}

// The mediated evening's status page (W34): Nieuwe aanvraag starts from the
// last request; a band puts its stage plot and an aanspreekpunt on the
// organiser's run sheet, never another band's and never without its tick.
func TestEveningForOrganiser(t *testing.T) {
	w := newMedWorld(t)
	st := w.st
	code, out := w.organiser(nil)
	want(t, code, 201)
	w.code = out["code"].(string)
	st.DB.QueryRow(`SELECT id FROM evening_requests`).Scan(&w.request)

	var pre map[string]any
	want(t, w.anon.do("POST", "/api/avond/prefill", map[string]any{"code": w.code}, &pre), 200)
	if pre["town"] != "Houten" || pre["name"] != "Olga Organisator" || pre["phone"] != "06 1234 5678" || pre["region"] != "utrecht" {
		t.Fatalf("prefill = %v", pre)
	}
	if _, ok := pre["day"]; ok {
		t.Fatal("prefill carries the date")
	}
	if _, ok := pre["wishes"]; ok {
		t.Fatal("prefill carries the wishes")
	}
	want(t, w.anon.do("POST", "/api/avond/prefill", map[string]any{"code": "AAAA-BBBB-CCCC-DDDD"}, nil), 404)

	// Make Marit the mediator, call, ask, and choose De Kraaien.
	makeAdmin(t, st, w.kees)
	var marit struct{ ID int64 }
	w.marit.do("GET", "/api/me", nil, &marit)
	var acct int64
	st.DB.QueryRow(`SELECT account_id FROM members WHERE id = ?`, marit.ID).Scan(&acct)
	want(t, w.kees.do("PUT", "/api/admin/accounts/"+itoa(acct)+"/mediator", map[string]bool{"on": true}, nil), 204)
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/gebeld", map[string]string{"note": "ok"}, nil), 200)
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/vragen", map[string]any{"bands": []int64{w.ws["De Kraaien"], w.ws["Bluesbus"]}}, nil), 200)
	want(t, w.kees.do("POST", "/api/band/bemiddeling/"+itoa(w.request), map[string]string{"answer": "interesse"}, nil), 200)
	want(t, w.bo.do("POST", "/api/band/bemiddeling/"+itoa(w.request), map[string]string{"answer": "interesse"}, nil), 200)
	prop := map[string]any{"bands": []map[string]any{
		{"band": w.ws["De Kraaien"], "set_start": "20:30", "set_end": "22:00", "fee": 40000},
		{"band": w.ws["Bluesbus"], "set_start": "22:30", "set_end": "00:00", "fee": 30000}}}
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/voorstel", prop, nil), 200)
	type orgView struct {
		Card *store.EveningCard `json:"card"`
	}
	org := func() store.EveningCard {
		var v orgView
		want(t, w.anon.do("POST", "/api/avond/status", map[string]any{"code": w.code}, &v), 200)
		return *v.Card
	}
	line := func(c store.EveningCard, band string) store.CardLine {
		for _, l := range c.Lines {
			if l.Label == band {
				return l
			}
		}
		t.Fatalf("no line %s", band)
		return store.CardLine{}
	}
	kraaien := line(org(), "De Kraaien")
	if kraaien.Contact != "" || kraaien.Plot {
		t.Fatalf("a contact or plot before the band put it there: %+v", kraaien)
	}
	plot := func(l int64, status int) string {
		var r struct{ HTML string }
		want(t, w.anon.do("POST", "/api/avond/plot", map[string]any{"code": w.code, "line": l}, &r), status)
		return r.HTML
	}
	plot(kraaien.ID, 404)
	want(t, w.kees.do("PUT", "/api/stageplot", map[string]any{"body": map[string]any{
		"items":  []map[string]any{{"k": "drums", "x": 50, "y": 20}},
		"inputs": []map[string]any{{"ch": 1, "src": "Kick", "mic": "Beta 52"}}}, "rev": 0}, nil), 200)
	orgPath := "/api/band/bemiddeling/" + itoa(w.request) + "/organisator"
	want(t, w.kees.do("POST", orgPath, map[string]any{"plot": true, "phone": "bel"}, nil), 400)
	want(t, w.mo.do("POST", orgPath, map[string]any{"plot": true}, nil), 404)
	var bandView struct {
		Card store.EveningCard `json:"card"`
	}
	want(t, w.kees.do("POST", orgPath, map[string]any{"plot": true, "phone": "06 5555 4444"}, &bandView), 200)
	if l := line(bandView.Card, "Bluesbus"); l.Contact != "" {
		t.Fatal("a band sees another band's aanspreekpunt")
	}
	kraaien = line(org(), "De Kraaien")
	if kraaien.Contact != "Kees · 06 5555 4444" || !kraaien.Plot {
		t.Fatalf("run sheet line = %+v", kraaien)
	}
	if html := plot(kraaien.ID, 200); !strings.Contains(html, "Beta 52") {
		t.Fatalf("plot = %q", html)
	}
	plot(line(org(), "Bluesbus").ID, 404)
	// Unticked again: the plot and the contact go.
	want(t, w.kees.do("POST", orgPath, map[string]any{"plot": false}, nil), 200)
	if kraaien = line(org(), "De Kraaien"); kraaien.Contact != "" || kraaien.Plot {
		t.Fatalf("after unticking = %+v", kraaien)
	}
	plot(kraaien.ID, 404)
}
