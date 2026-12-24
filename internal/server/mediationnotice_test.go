package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Mediation tells people (S85, A1 proposal 1D): the asked band's lids get a
// notice, the mediator gets one on a new request and on a cancellation, a
// chosen band gets Bevestig jullie regel on Vandaag, the ask card carries
// its gig, and the mediator sees the band's Boekbaar contact phone. Each
// notice shows only what its reader may see and leaves once it is done.

func sceneBemiddeling(t *testing.T, st *store.Store, acct int64) []store.BandNotice {
	t.Helper()
	ns, err := st.AccountNotices(context.Background(), acct)
	if err != nil {
		t.Fatal(err)
	}
	var out []store.BandNotice
	for _, n := range ns {
		if n.Kind == "scene-bemiddeling" {
			out = append(out, n)
		}
	}
	return out
}

func bandBemiddeling(t *testing.T, c *client) []alertNotice {
	t.Helper()
	var ns []alertNotice
	want(t, c.do("GET", "/api/notices", nil, &ns), 200)
	var out []alertNotice
	for _, n := range ns {
		if n.Kind == "bemiddeling" {
			out = append(out, n)
		}
	}
	return out
}

func TestMediationTellsPeople(t *testing.T) {
	w := newMedWorld(t)
	st := w.st
	mila := standingMediator(t, st)

	// The Kraaien name a Boekbaar contact with a phone for the mediator.
	var kees struct{ ID int64 }
	w.kees.do("GET", "/api/me", nil, &kees)
	body := boek([]string{"feest", "cafe"}, "utrecht", false, 10000)
	body["contact"], body["contact_phone"] = kees.ID, "06 5555 0101"
	want(t, w.kees.do("PUT", "/api/band/boekbaar", body, nil), 200)
	// An invaller of the Kraaien: reads asks, never asked to answer them.
	inv := joined(t, w.srv, st, w.ws["De Kraaien"], "Iris")
	st.DB.Exec(`UPDATE members SET tier = 'invaller' WHERE display_name = 'Iris'`)
	// A coach of the Kraaien: never asked (S93), so the asks are nothing for them to do.
	coach := joined(t, w.srv, st, w.ws["De Kraaien"], "Dirk")
	st.DB.Exec(`UPDATE members SET tier = 'invaller', coach = 1 WHERE display_name = 'Dirk'`)

	// 1. A new request reaches every mediator's bell, without the organiser's name or phone.
	code, out := w.organiser(nil)
	want(t, code, 201)
	w.code = out["code"].(string)
	st.DB.QueryRow(`SELECT id FROM evening_requests`).Scan(&w.request)
	got := sceneBemiddeling(t, st, mila)
	if len(got) != 1 || got[0].What != "nieuw" || got[0].Request != w.request {
		t.Fatalf("mediator's new request notice: %+v", got)
	}
	a := alertOf(got[0])
	if a == nil || a.Kind != "requests" || a.Path != "/bemiddeling?aanvraag="+itoa(w.request) {
		t.Fatalf("new request alert: %+v", a)
	}
	if raw, _ := json.Marshal(a); strings.Contains(string(raw), "Olga") || strings.Contains(string(raw), "1234") || strings.Contains(string(raw), "Houten") {
		t.Fatalf("alert leaks the organiser: %s", raw)
	}

	// Marit takes the role; she calls and asks the Kraaien and Bluesbus.
	acct := makeAdmin(t, st, w.kees)
	_ = acct
	var marit struct{ ID int64 }
	w.marit.do("GET", "/api/me", nil, &marit)
	var maritAcct int64
	st.DB.QueryRow(`SELECT account_id FROM members WHERE id = ?`, marit.ID).Scan(&maritAcct)
	want(t, w.kees.do("PUT", "/api/admin/accounts/"+itoa(maritAcct)+"/mediator", map[string]bool{"on": true}, nil), 204)
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/gebeld", map[string]string{"note": "Gesproken"}, nil), 200)
	// Called: the request is no longer new, so its notice leaves the bells.
	if got := sceneBemiddeling(t, st, mila); len(got) != 0 {
		t.Fatalf("handled request still news: %+v", got)
	}
	ask := map[string]any{"bands": []int64{w.ws["De Kraaien"], w.ws["Bluesbus"]}}
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/vragen", ask, nil), 200)

	// 2. The asked band's lid gets a notice that opens Vandaag; the invaller and other bands get none.
	kn := bandBemiddeling(t, w.kees)
	if len(kn) != 1 || kn[0].Request != w.request || kn[0].Alert == nil || kn[0].Alert.Kind != "requests" {
		t.Fatalf("Kees's ask notice: %+v", kn)
	}
	if p := kn[0].Alert.Path; !strings.HasSuffix(p, "/vandaag") || !strings.HasPrefix(p, "/b/") {
		t.Fatalf("ask notice path: %s", p)
	}
	if raw, _ := json.Marshal(kn); strings.Contains(string(raw), "Olga") || strings.Contains(string(raw), "Houten") || strings.Contains(string(raw), "Bluesbus") {
		t.Fatalf("ask notice leaks: %s", raw)
	}
	if n := bandBemiddeling(t, inv); len(n) != 0 {
		t.Fatalf("invaller got an ask notice: %+v", n)
	}
	if n := bandBemiddeling(t, w.uil); len(n) != 0 {
		t.Fatalf("an unasked band got a notice: %+v", n)
	}

	// Vandaag: the invaller reads the ask under Te doen; the coach sees no row.
	asks := func(c *client) int {
		var s startOut
		want(t, c.do("GET", "/api/me/start", nil, &s), 200)
		n := 0
		for _, td := range s.Todo {
			if td.Kind == "ask" {
				n++
			}
		}
		return n
	}
	if n := asks(inv); n != 1 {
		t.Fatalf("invaller's Vandaag asks: %d, want 1", n)
	}
	if n := asks(coach); n != 0 {
		t.Fatalf("coach's Vandaag lists %d mediation asks, want none", n)
	}

	// 3. The mediator's ask row carries the Boekbaar contact and phone; the band's view does not.
	var v store.MediatorView
	want(t, w.mediatorView(&v), 200)
	var kr *store.Ask
	for i := range v.Asks {
		if v.Asks[i].Band == w.ws["De Kraaien"] {
			kr = &v.Asks[i]
		}
	}
	if kr == nil || kr.ContactPhone != "06 5555 0101" || kr.ContactName != "Kees" {
		t.Fatalf("mediator's ask row: %+v", kr)
	}
	if strings.Contains(medRaw(t, w.bo, "GET", "/api/band/bemiddeling", nil), "5555") {
		t.Fatal("another band sees the Kraaien's phone")
	}

	// Answered: the notice leaves the bell.
	want(t, w.kees.do("POST", "/api/band/bemiddeling/"+itoa(w.request), map[string]string{"answer": "interesse"}, nil), 200)
	if n := bandBemiddeling(t, w.kees); len(n) != 0 {
		t.Fatalf("answered ask still in the bell: %+v", n)
	}
	want(t, w.bo.do("POST", "/api/band/bemiddeling/"+itoa(w.request), map[string]string{"answer": "interesse"}, nil), 200)

	// 4. Chosen: the ask carries its gig, and Vandaag asks the lid to confirm the line on that gig's page.
	prop := map[string]any{"bands": []map[string]any{{"band": w.ws["De Kraaien"], "set_start": "20:30", "set_end": "22:00", "fee": 40000}}}
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/voorstel", prop, &v), 200)
	var mine struct {
		Asks []store.BandAsk `json:"asks"`
	}
	want(t, w.kees.do("GET", "/api/band/bemiddeling", nil, &mine), 200)
	if len(mine.Asks) != 1 || mine.Asks[0].Event == 0 || !mine.Asks[0].Confirm {
		t.Fatalf("chosen ask: %+v", mine.Asks)
	}
	gig := mine.Asks[0].Event
	todo := func(c *client) *startTodo {
		var s startOut
		want(t, c.do("GET", "/api/me/start", nil, &s), 200)
		for i := range s.Todo {
			if s.Todo[i].Kind == "regel" {
				return &s.Todo[i]
			}
		}
		return nil
	}
	tt := todo(w.kees)
	if tt == nil || tt.Title != "Bevestig jullie regel" || tt.Href != "/afspraak/"+itoa(gig) || tt.Details == nil || tt.Details.Day != w.day {
		t.Fatalf("Bevestig jullie regel: %+v", tt)
	}
	if todo(inv) != nil {
		t.Fatal("the invaller is asked to confirm")
	}
	if todo(w.bo) != nil {
		t.Fatal("the reserve band is asked to confirm")
	}
	var bc struct{ Card store.EveningCard }
	want(t, w.kees.do("GET", "/api/band/bemiddeling/"+itoa(w.request)+"/card", nil, &bc), 200)
	var line int64
	for _, l := range bc.Card.Lines {
		if l.Party == "band" && l.Band == w.ws["De Kraaien"] {
			line = l.ID
		}
	}
	want(t, w.kees.do("POST", "/api/band/bemiddeling/"+itoa(w.request)+"/confirm", map[string]any{"line": line, "rev": bc.Card.Rev}, &bc), 200)
	if todo(w.kees) != nil {
		t.Fatal("a confirmed line still asks")
	}

	// 5. The band cancels: the request's mediator is told who, not Mila; the reason stays out of the alert.
	want(t, w.kees.do("POST", "/api/band/bemiddeling/"+itoa(w.request)+"/afzeggen", map[string]string{"reason": "Drummer ziek"}, nil), 200)
	mn := sceneBemiddeling(t, st, maritAcct)
	if len(mn) != 1 || mn[0].What != "afgezegd" || mn[0].Band != "De Kraaien" || mn[0].Request != w.request {
		t.Fatalf("Marit's cancellation notice: %+v", mn)
	}
	if a := alertOf(mn[0]); a == nil || a.Kind != "requests" || strings.Contains(a.Body, "Drummer") || !strings.Contains(a.Body, "De Kraaien") {
		t.Fatalf("cancellation alert: %+v", a)
	}
	if got := sceneBemiddeling(t, st, mila); len(got) != 0 {
		t.Fatalf("another mediator told of Marit's request: %+v", got)
	}

	// 6. The organiser calls the evening off: the mediator is told.
	want(t, w.anon.do("POST", "/api/avond/answer", map[string]any{"code": w.code, "answer": "niet"}, nil), 200)
	mn = sceneBemiddeling(t, st, maritAcct)
	if len(mn) != 2 || mn[0].What != "ingetrokken" {
		t.Fatalf("Marit after the organiser's cancel: %+v", mn)
	}
	// Without the role, the notices are gone.
	want(t, w.kees.do("PUT", "/api/admin/accounts/"+itoa(maritAcct)+"/mediator", map[string]bool{"on": false}, nil), 204)
	if mn := sceneBemiddeling(t, st, maritAcct); len(mn) != 0 {
		t.Fatalf("former mediator still told: %+v", mn)
	}
}
