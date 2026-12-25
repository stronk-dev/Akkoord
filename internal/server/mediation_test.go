package server

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// The mediated evening (mediation.go, store/mediation.go): the Bemiddelaar
// role, the public form, who sees what (the organiser, the asked bands, the
// mediator), under-16 bands, fit and free, the limits, silence as no, the
// agreement card confirmed per party and the handoff to planner and pot.
// Fictional bands throughout.

type medWorld struct {
	t       *testing.T
	st      *store.Store
	ts      string
	srv     *httptest.Server
	marit   *client // the mediator (her own band is not Boekbaar)
	kees    *client // De Kraaien: fits
	bo      *client // Bluesbus: fits
	mo      *client // Mudlarks: fits, stays silent
	uil     *client // Uilen: an optie that evening
	vos     *client // Vossen: minimum fee above the budget
	raaf    *client // Raven: another region
	mus     *client // Mussen: a member jonger dan 16
	ws      map[string]int64
	anon    *client
	skip    func(time.Duration)
	day     string
	code    string
	request int64
}

func boek(kinds []string, region string, forFun bool, minFee int64) map[string]any {
	return map[string]any{"on": true, "kinds": kinds, "region": region, "for_fun": forFun, "min_fee": minFee, "own_pa": 150, "set_length": "2×45"}
}

func newMedWorld(t *testing.T) *medWorld {
	opt, skip := skipClock()
	ts, st := setupWith(t, opt)
	ctx := context.Background()
	w := &medWorld{t: t, st: st, ts: ts.URL, srv: ts, ws: map[string]int64{}, skip: skip, day: time.Now().AddDate(0, 0, 40).Format(time.DateOnly)}
	mk := func(n string) int64 { id, _ := st.CreateWorkspace(ctx, n); w.ws[n] = id; return id }
	w.marit = joined(t, ts, st, mk("Bemiddelband"), "Marit")
	w.kees = joined(t, ts, st, mk("De Kraaien"), "Kees")
	w.bo = joined(t, ts, st, mk("Bluesbus"), "Bo")
	w.mo = joined(t, ts, st, mk("Mudlarks"), "Mo")
	w.uil = joined(t, ts, st, mk("Uilen"), "Ulla")
	w.vos = joined(t, ts, st, mk("Vossen"), "Vera")
	w.raaf = joined(t, ts, st, mk("Raven"), "Rik")
	w.mus = joined(t, ts, st, mk("Mussen"), "Mia")
	w.anon = newClient(t, ts.URL)
	standingMediator(t, st) // someone takes the requests (E59); Marit gets the role herself below
	st.SetNumber(ctx, store.CLI, "pow_bits", 8)
	feest := []string{"feest", "cafe"}
	for _, x := range []struct {
		c    *client
		body map[string]any
	}{{w.kees, boek(feest, "utrecht", false, 10000)}, {w.bo, boek(feest, "utrecht", true, 0)}, {w.mo, boek(feest, "utrecht", false, 0)},
		{w.uil, boek(feest, "utrecht", false, 0)}, {w.vos, boek(feest, "utrecht", false, 90000)}, {w.raaf, boek(feest, "amsterdam", false, 0)}} {
		want(t, x.c.do("PUT", "/api/band/boekbaar", x.body, nil), 200)
	}
	// Mussen: an old "jonger dan 16" mark (before U12) no longer stops a
	// band from being Boekbaar. Switched off again to keep the world small.
	st.DB.Exec(`UPDATE members SET minor = 1 WHERE display_name = 'Mia'`)
	want(t, w.mus.do("PUT", "/api/band/boekbaar", boek(feest, "utrecht", false, 0), nil), 200)
	off := boek(feest, "utrecht", false, 0)
	off["on"] = false
	want(t, w.mus.do("PUT", "/api/band/boekbaar", off, nil), 200)
	// Uilen has an optie that evening.
	want(t, w.uil.do("POST", "/api/planner/events", map[string]any{"day": w.day, "part": "avond", "kind": "optreden", "state": "optie", "place": "Geheime zaal", "note": "Besloten feest"}, nil), 201)
	return w
}

// standingMediator gives the server a Bemiddelaar without a band (Mila), so
// /avond takes requests (E59). Idempotent.
func standingMediator(t *testing.T, st *store.Store) int64 {
	t.Helper()
	var id int64
	if st.DB.QueryRow(`SELECT id FROM accounts WHERE username = 'mila-bemiddelt'`).Scan(&id) == nil {
		return id
	}
	if err := st.DB.QueryRow(`INSERT INTO accounts(username, mediator_at) VALUES ('mila-bemiddelt', 1) RETURNING id`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func (w *medWorld) organiser(body map[string]any) (int, map[string]any) {
	w.t.Helper()
	var f struct {
		Bits      int
		Challenge string
	}
	want(w.t, w.anon.do("GET", "/api/avond/form", nil, &f), 200)
	w.skip(5 * time.Second)
	b := map[string]any{"challenge": f.Challenge, "nonce": solve(f.Challenge, f.Bits), "kind": "feest", "day": w.day, "start": "20:00", "end": "01:00",
		"has_place": true, "place": "Feestkeet De Hooiberg", "town": "Houten", "region": "utrecht", "indoor": true, "guests": 120, "present": []string{"stroom"},
		"style": "Rock", "bands": 2, "budget": 90000, "wishes": "Iets om op te dansen\nNiet te hard", "name": "Olga Organisator", "phone": "06 1234 5678", "adult": true}
	for k, v := range body {
		b[k] = v
	}
	var out map[string]any
	return w.anon.do("POST", "/api/avond", b, &out), out
}

func (w *medWorld) mediatorView(out any) int {
	w.t.Helper()
	return w.marit.do("GET", "/api/bemiddeling/"+itoa(w.request), nil, out)
}

func medRaw(t *testing.T, c *client, method, path string, body any) string {
	t.Helper()
	var m json.RawMessage
	c.do(method, path, body, &m)
	return string(m)
}

func TestMediatedEvening(t *testing.T) {
	w := newMedWorld(t)
	ctx := context.Background()
	st := w.st

	// 1. The form: no proof of work, refused; the honeypot looks fine and stores nothing.
	want(t, w.anon.do("POST", "/api/avond", map[string]any{"kind": "feest"}, nil), 400)
	code, out := w.organiser(map[string]any{"website": "http://spam.example"})
	want(t, code, 201)
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM evening_requests`).Scan(&n)
	if n != 0 || out["code"] == "" {
		t.Fatalf("honeypot stored %d, code %v", n, out["code"])
	}
	code, out = w.organiser(map[string]any{"adult": false})
	want(t, code, 400)
	code, out = w.organiser(nil)
	want(t, code, 201)
	w.code = out["code"].(string)
	st.DB.QueryRow(`SELECT id FROM evening_requests`).Scan(&w.request)
	var status map[string]any
	want(t, w.anon.do("POST", "/api/avond/status", map[string]string{"code": w.code}, &status), 200)
	if status["state"] != "nieuw" || status["mediator"] != nil {
		t.Fatalf("status: %v", status)
	}
	want(t, w.anon.do("POST", "/api/avond/status", map[string]string{"code": "AAAA-BBBB-CCCC-DDDD"}, nil), 404)

	// 2. The role: without it Bemiddeling does not exist; granted, it does.
	want(t, w.marit.do("GET", "/api/bemiddeling", nil, nil), 404)
	want(t, w.anon.do("GET", "/api/bemiddeling", nil, nil), 404)
	var me map[string]any
	w.marit.do("GET", "/api/me", nil, &me)
	if me["mediator"] != nil {
		t.Fatal("mediator before the grant")
	}
	acct := makeAdmin(t, st, w.kees) // an admin grants it to Marit
	_ = acct
	var marit struct{ ID int64 }
	w.marit.do("GET", "/api/me", nil, &marit)
	var maritAcct int64
	st.DB.QueryRow(`SELECT account_id FROM members WHERE id = ?`, marit.ID).Scan(&maritAcct)
	want(t, w.kees.do("PUT", "/api/admin/accounts/"+itoa(maritAcct)+"/mediator", map[string]bool{"on": true}, nil), 204)
	w.marit.do("GET", "/api/me", nil, &me)
	if me["mediator"] != true {
		t.Fatalf("me: %v", me)
	}
	var queue struct{ Requests []store.EveningRequest }
	want(t, w.marit.do("GET", "/api/bemiddeling", nil, &queue), 200)
	if len(queue.Requests) != 1 || queue.Requests[0].Phone != "06 1234 5678" || strings.Join(queue.Requests[0].Missing, ",") != "Band ×2,Geluid,Techniek,Podium" {
		t.Fatalf("queue: %+v", queue.Requests)
	}
	// A band member is no mediator.
	want(t, w.bo.do("GET", "/api/bemiddeling/"+itoa(w.request), nil, nil), 404)

	// 3. Only Boekbaar bands that fit and are free; the busy band leaves no trace.
	body := medRaw(t, w.marit, "GET", "/api/bemiddeling/"+itoa(w.request), nil)
	var v store.MediatorView
	json.Unmarshal([]byte(body), &v)
	var names []string
	for _, c := range v.Candidates {
		names = append(names, c.Name)
	}
	if strings.Join(names, ",") != "Bluesbus,De Kraaien,Mudlarks" {
		t.Fatalf("candidates: %v", names)
	}
	for _, leak := range []string{"Uilen", "Geheime zaal", "Besloten feest", "Vossen", "Raven", "Mussen"} {
		if strings.Contains(body, leak) {
			t.Fatalf("mediator view leaks %q: %s", leak, body)
		}
	}
	if c := v.Candidates[1]; c.FeeLow != 40500 || c.FeeHigh != 49500 || c.OwnPA != 150 {
		t.Fatalf("Kraaien fee range: %+v", c)
	}

	// 4. Vragen only after the phone check.
	var refusal map[string]any
	ask := map[string]any{"bands": []int64{w.ws["De Kraaien"], w.ws["Bluesbus"], w.ws["Mudlarks"]}}
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/vragen", ask, &refusal), 409)
	if refusal["code"] != "not_called" {
		t.Fatalf("before Gebeld: %v", refusal)
	}
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/gebeld", map[string]string{"note": "Gesproken, klinkt goed"}, nil), 200)
	want(t, w.anon.do("POST", "/api/avond/status", map[string]string{"code": w.code}, &status), 200)
	if status["mediator"] != "Marit" {
		t.Fatalf("In behandeling: %v", status)
	}
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/vragen", ask, nil), 200)
	// The band's card: fee range and town, no organiser, phone or budget.
	bandBody := medRaw(t, w.kees, "GET", "/api/band/bemiddeling", nil)
	for _, leak := range []string{"Olga", "1234", "90000", "Hooiberg", "Bluesbus", "Mudlarks"} {
		if strings.Contains(bandBody, leak) {
			t.Fatalf("band view leaks %q: %s", leak, bandBody)
		}
	}
	if !strings.Contains(bandBody, `"town":"Houten"`) || !strings.Contains(bandBody, `"fee_low":40500`) {
		t.Fatalf("band view: %s", bandBody)
	}
	// An invaller may read but not answer; aanhang gets nothing.

	// 5. Kraaien and Bluesbus: Interesse puts a voorstel in the planner at once.
	want(t, w.kees.do("POST", "/api/band/bemiddeling/"+itoa(w.request), map[string]string{"answer": "interesse", "note": "Graag!"}, nil), 200)
	want(t, w.bo.do("POST", "/api/band/bemiddeling/"+itoa(w.request), map[string]string{"answer": "interesse"}, nil), 200)
	var plan store.Planner
	want(t, w.kees.do("GET", "/api/planner?from="+w.day+"&to="+w.day, nil, &plan), 200)
	if len(plan.Events) != 1 || plan.Events[0].State != "voorstel" || plan.Events[0].Mediated != w.request {
		t.Fatalf("Kraaien planner: %+v", plan.Events)
	}
	want(t, w.kees.do("PUT", "/api/planner/availability", map[string]string{"day": w.day, "part": "avond", "answer": "kan"}, nil), 204)
	want(t, w.bo.do("PUT", "/api/planner/availability", map[string]string{"day": w.day, "part": "middag", "answer": "kan"}, nil), 204)
	var counts store.MediatorView
	want(t, w.mediatorView(&counts), 200)
	for _, a := range counts.Asks {
		if a.Answer != "interesse" {
			if a.Availability != nil {
				t.Fatal("unanswered band exposed availability")
			}
			continue
		}
		yes := 0
		if a.Band == w.ws["De Kraaien"] {
			yes = 1
		}
		if a.Availability == nil || a.Availability.Yes != yes || a.Availability.Total != 1 {
			t.Fatalf("availability %s: %+v", a.Name, a.Availability)
		}
	}
	if strings.Contains(medRaw(t, w.marit, "GET", "/api/bemiddeling/"+itoa(w.request), nil), "Kees") {
		t.Fatal("availability exposed a player")
	}
	kraaienEvent := plan.Events[0].ID
	// Mudlarks stays silent past the deadline: gone from the column, no state for it.
	w.skip(6 * 24 * time.Hour)
	body = medRaw(t, w.marit, "GET", "/api/bemiddeling/"+itoa(w.request), nil)
	if strings.Contains(body, "Mudlarks") || strings.Contains(strings.ToLower(body), "geen antwoord") {
		t.Fatalf("silence shows: %s", body)
	}
	var mud map[string]any
	w.mo.do("GET", "/api/band/bemiddeling", nil, &mud)
	if len(mud["asks"].([]any)) != 0 {
		t.Fatalf("Mudlarks still asked: %v", mud)
	}
	want(t, w.mo.do("POST", "/api/band/bemiddeling/"+itoa(w.request), map[string]string{"answer": "interesse"}, nil), 409)

	// 6. The proposal: Kraaien picked (optie), Bluesbus on the reservelijst.
	prop := map[string]any{"bands": []map[string]any{{"band": w.ws["De Kraaien"], "set_start": "20:30", "set_end": "22:00", "fee": 40000, "fee_note": "4 × €100", "included": "Geluid tot 150"}},
		"production": []map[string]any{{"label": "Geluidsman", "fee": 15000, "included": "18:00–01:30"}}}
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/voorstel", prop, &v), 200)
	if v.EveningCard == nil || len(v.EveningCard.Lines) != 4 || v.EveningCard.Lines[3].Party != "bemiddeling" || v.EveningCard.Lines[3].Fee != 0 || v.EveningCard.Lines[3].Confirmed == 0 {
		t.Fatalf("card: %+v", v.EveningCard)
	}
	ev, _ := st.Event(ctx, w.ws["De Kraaien"], kraaienEvent)
	if ev.State != "optie" {
		t.Fatalf("Kraaien gig = %s", ev.State)
	}
	if ev.Agreement != "kaart" || ev.Start != "20:30" || ev.Place != "Feestkeet De Hooiberg" || ev.Details == nil || ev.Details.SetStart != "20:30" || ev.Details.SetEnd != "22:00" {
		t.Fatalf("chosen gig missing agreement: %+v %+v", ev, ev.Details)
	}
	var reserve store.Planner
	want(t, w.bo.do("GET", "/api/planner?from="+w.day+"&to="+w.day, nil, &reserve), 200)
	if len(reserve.Events) != 1 || reserve.Events[0].Agreement != "reserve" || reserve.Events[0].Place != "Houten" || reserve.Events[0].Details != nil {
		t.Fatalf("reserve got booking details: %+v", reserve.Events)
	}
	var bus map[string]any
	w.bo.do("GET", "/api/band/bemiddeling", nil, &bus)
	if a := bus["asks"].([]any)[0].(map[string]any); a["state"] != "reserve" || a["card"] != false {
		t.Fatalf("Bluesbus: %v", a)
	}
	// Bluesbus cannot open the card.
	want(t, w.bo.do("GET", "/api/band/bemiddeling/"+itoa(w.request)+"/card", nil, nil), 404)

	// 7. The organiser sees the proposal by code: the band and its page, nothing else.
	orgBody := medRaw(t, w.anon, "POST", "/api/avond/status", map[string]string{"code": w.code})
	for _, leak := range []string{"Kees", "Bluesbus", "Mudlarks", "Graag", "Gesproken"} {
		if strings.Contains(orgBody, leak) {
			t.Fatalf("organiser view leaks %q: %s", leak, orgBody)
		}
	}
	if !strings.Contains(orgBody, "De Kraaien") {
		t.Fatalf("organiser view: %s", orgBody)
	}

	// 8. The card: each party confirms its own line; rond makes the gig bevestigd.
	var org struct{ Card store.EveningCard }
	json.Unmarshal([]byte(orgBody), &org)
	line := func(party string) store.CardLine {
		for _, l := range org.Card.Lines {
			if l.Party == party {
				return l
			}
		}
		t.Fatalf("no %s line", party)
		return store.CardLine{}
	}
	band, prod, orgl := line("band"), line("productie"), line("organisator")
	// Not someone else's line: the organiser cannot confirm the band's.
	want(t, w.anon.do("POST", "/api/avond/confirm", map[string]any{"code": w.code, "line": band.ID, "rev": org.Card.Rev}, nil), 403)
	want(t, w.anon.do("POST", "/api/avond/answer", map[string]any{"code": w.code, "answer": "goed"}, &org), 200)
	want(t, w.anon.do("POST", "/api/avond/confirm", map[string]any{"code": w.code, "line": orgl.ID, "rev": org.Card.Rev}, &org), 200)
	// A stale revision is refused.
	want(t, w.kees.do("POST", "/api/band/bemiddeling/"+itoa(w.request)+"/confirm", map[string]any{"line": band.ID, "rev": org.Card.Rev - 1}, nil), 409)
	var bc struct{ Card store.EveningCard }
	want(t, w.kees.do("POST", "/api/band/bemiddeling/"+itoa(w.request)+"/confirm", map[string]any{"line": band.ID, "rev": org.Card.Rev}, &bc), 200)
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/lines/"+itoa(prod.ID)+"/confirm", map[string]any{"rev": bc.Card.Rev}, &v), 200)
	if v.EveningCard.State != "rond" || v.EveningCard.Waiting != 0 {
		t.Fatalf("card not rond: %+v", v.EveningCard)
	}
	if ev, _ = st.Event(ctx, w.ws["De Kraaien"], kraaienEvent); ev.State != "bevestigd" {
		t.Fatalf("after rond: %s", ev.State)
	}
	// A changed slot follows the same gig and leaves the rest of the sheet intact.
	if _, err := st.DB.Exec(`UPDATE events SET details=json_set(details,'$.soundcheck','18:15','$.curfew','01:00','$.announcement',json('{"on":true}')) WHERE id=?`, kraaienEvent); err != nil {
		t.Fatal(err)
	}
	before := ev.Rev
	change := map[string]any{"rev": v.EveningCard.Rev, "set_start": "22:15", "set_end": "00:15"}
	want(t, w.marit.do("PUT", "/api/bemiddeling/"+itoa(w.request)+"/lines/"+itoa(band.ID), change, &v), 200)
	want(t, w.marit.do("PUT", "/api/bemiddeling/"+itoa(w.request)+"/lines/"+itoa(band.ID), change, nil), 409)
	ev, _ = st.Event(ctx, w.ws["De Kraaien"], kraaienEvent)
	if ev.Rev != before+1 || ev.State != "bevestigd" || ev.Start != "22:15" || ev.Details == nil || ev.Details.SetStart != "22:15" || ev.Details.SetEnd != "00:15" || ev.Details.Soundcheck != "18:15" || ev.Details.Curfew != "01:00" {
		t.Fatalf("revised gig: %+v %+v", ev, ev.Details)
	}
	var notices int
	if err := st.DB.QueryRow(`SELECT count(*) FROM notices n JOIN members m ON m.id=n.member_id
      JOIN events e ON e.id=n.event_id WHERE n.kind='event' AND n.what='changed:optreden' AND n.by_member IS NULL
      AND m.display_name='Kees' AND e.id=? AND json_extract(e.details,'$.announcement.on')=1`, kraaienEvent).Scan(&notices); err != nil || notices != 1 {
		t.Fatalf("notice count=%d, error=%v", notices, err)
	}
	feed := ics("De Kraaien", "example.org", []store.Event{ev}, nil)
	next, _ := time.Parse(time.DateOnly, w.day)
	if !strings.Contains(feed, "DTEND;TZID=Europe/Amsterdam:"+next.AddDate(0, 0, 1).Format("20060102")+"T001500") {
		t.Fatalf("wrong end time: %s", feed)
	}
	want(t, w.kees.do("POST", "/api/band/bemiddeling/"+itoa(w.request)+"/confirm", map[string]any{"line": band.ID, "rev": v.EveningCard.Rev}, &bc), 200)
	want(t, w.mediatorView(&v), 200)

	// Changing Kraaien's fee clears only its confirmation and shows old → new.
	want(t, w.marit.do("PUT", "/api/bemiddeling/"+itoa(w.request)+"/lines/"+itoa(band.ID), map[string]any{"rev": v.EveningCard.Rev - 1, "fee": 45000}, nil), 409)
	rev := v.EveningCard.Rev
	v = store.MediatorView{}
	want(t, w.marit.do("PUT", "/api/bemiddeling/"+itoa(w.request)+"/lines/"+itoa(band.ID), map[string]any{"rev": rev, "fee": 45000}, &v), 200)
	for _, l := range v.EveningCard.Lines {
		if (l.ID == band.ID) != (l.Confirmed == 0) {
			t.Fatalf("after the change: %+v", l)
		}
		if l.ID == band.ID && l.Changed != "Gage €400,00 → €450,00" {
			t.Fatalf("changed = %q", l.Changed)
		}
	}
	if v.EveningCard.State != "afspraken" || v.EveningCard.Rond == 0 {
		t.Fatalf("state = %s, rond_at = %d (a reopened card remembers it was rond)", v.EveningCard.State, v.EveningCard.Rond)
	}
	if ev, _ = st.Event(ctx, w.ws["De Kraaien"], kraaienEvent); ev.State != "bevestigd" {
		t.Fatalf("a changed rond card keeps the gig bevestigd, got %s", ev.State)
	}
	bc.Card = store.EveningCard{}
	want(t, w.kees.do("POST", "/api/band/bemiddeling/"+itoa(w.request)+"/confirm", map[string]any{"line": band.ID, "rev": v.EveningCard.Rev}, &bc), 200)
	if bc.Card.State != "rond" {
		t.Fatalf("again rond: %s", bc.Card.State)
	}

	// 9. The gage waits in Pot; a lid accepts it into the pot.
	var gp []store.GageProposal
	want(t, w.kees.do("GET", "/api/pot/gage", nil, &gp), 200)
	if len(gp) != 1 || gp[0].Amount != 45000 {
		t.Fatalf("gage proposals: %+v", gp)
	}
	var acc struct{ Entry store.PotEntry }
	// ROB-3: the decision fails after the entry was written: nothing is booked, the gage still waits.
	gageEntries := func() (n int) {
		w.st.DB.QueryRow(`SELECT count(*) FROM pot_entries WHERE category = 'gage' AND description LIKE 'Gage via bemiddeling%'`).Scan(&n)
		return
	}
	if _, err := w.st.DB.Exec(`CREATE TRIGGER rob3_gage BEFORE UPDATE OF fee_state ON evening_asks WHEN NEW.fee_state = 'geaccepteerd' BEGIN SELECT RAISE(ABORT, 'dropped'); END`); err != nil {
		t.Fatal(err)
	}
	want(t, w.kees.do("POST", "/api/pot/gage/"+itoa(w.request), map[string]bool{"accept": true}, nil), 500)
	want(t, w.kees.do("GET", "/api/pot/gage", nil, &gp), 200)
	if n := gageEntries(); n != 0 || len(gp) != 1 {
		t.Fatalf("half a gage decision: %d entries, proposals %+v", n, gp)
	}
	w.st.DB.Exec(`DROP TRIGGER rob3_gage`)
	want(t, w.kees.do("POST", "/api/pot/gage/"+itoa(w.request), map[string]bool{"accept": true}, &acc), 200)
	if acc.Entry.Category != "gage" || acc.Entry.Amount != 45000 || acc.Entry.Event != kraaienEvent {
		t.Fatalf("entry: %+v", acc.Entry)
	}
	// The same tap again: the same entry, never a second one. Declining now is too late.
	first := acc.Entry.ID
	acc.Entry = store.PotEntry{}
	want(t, w.kees.do("POST", "/api/pot/gage/"+itoa(w.request), map[string]bool{"accept": true}, &acc), 200)
	if acc.Entry.ID != first || gageEntries() != 1 {
		t.Fatalf("retry entry = %d (want %d), %d entries", acc.Entry.ID, first, gageEntries())
	}
	want(t, w.kees.do("POST", "/api/pot/gage/"+itoa(w.request), map[string]bool{"accept": false}, nil), 409)

	// 10. Kraaien cancels late: struck, Vervanging nodig, the reservelijst asked again.
	bc.Card = store.EveningCard{}
	want(t, w.kees.do("POST", "/api/band/bemiddeling/"+itoa(w.request)+"/afzeggen", map[string]string{"reason": "Drummer ziek"}, &bc), 200)
	if ev, _ = st.Event(ctx, w.ws["De Kraaien"], kraaienEvent); ev.State != "geschrapt" || !bc.Card.Replace || strings.Contains(medRaw(t, w.anon, "POST", "/api/avond/status", map[string]string{"code": w.code}), "Drummer ziek") {
		t.Fatalf("after Afzeggen: %s %+v", ev.State, bc.Card)
	}
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/reserve", nil, nil), 200)
	w.bo.do("GET", "/api/band/bemiddeling", nil, &bus)
	if a := bus["asks"].([]any)[0].(map[string]any); a["again"] != true {
		t.Fatalf("Bluesbus not asked again: %v", a)
	}

	// 11. The organiser cancels: every gig struck, the terms shown as text, no pot changes.
	want(t, w.bo.do("POST", "/api/band/bemiddeling/"+itoa(w.request), map[string]string{"answer": "interesse"}, nil), 200)
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(w.request)+"/bands", map[string]any{"band": w.ws["Bluesbus"], "set_start": "20:30", "fee": 0, "fee_note": "Voor de lol"}, nil), 200)
	// Each band sees only its own fee (band leader's decision, 20 Dec 2026):
	// the server sends no other band's or production line's money.
	ownFeeOnly(t, w, "Bluesbus", w.bo, []string{"45000", "4 × €100", "15000", "Gage €"}, "Voor de lol")
	ownFeeOnly(t, w, "De Kraaien", w.kees, []string{"Voor de lol", "15000"}, "4 × €100")
	var entries int
	st.DB.QueryRow(`SELECT count(*) FROM pot_entries`).Scan(&entries)
	org.Card = store.EveningCard{}
	want(t, w.anon.do("POST", "/api/avond/answer", map[string]any{"code": w.code, "answer": "niet"}, &org), 200)
	if org.Card.Cancelled == 0 || len(org.Card.CancelCost) == 0 {
		t.Fatalf("cancelled card: %+v", org.Card)
	}
	// The cancellation cost is per line too: a band reads only its own.
	var busCard struct{ Card store.EveningCard }
	want(t, w.bo.do("GET", "/api/band/bemiddeling/"+itoa(w.request)+"/card", nil, &busCard), 200)
	if len(busCard.Card.CancelCost) != 1 || !strings.HasPrefix(busCard.Card.CancelCost[0], "Bluesbus:") || len(org.Card.CancelCost) < 2 {
		t.Fatalf("Bluesbus cancel cost = %v (organiser: %v)", busCard.Card.CancelCost, org.Card.CancelCost)
	}
	var busEvent int64
	st.DB.QueryRow(`SELECT event_id FROM evening_asks WHERE workspace_id = ?`, w.ws["Bluesbus"]).Scan(&busEvent)
	if e, _ := st.Event(ctx, w.ws["Bluesbus"], busEvent); e.State != "geschrapt" {
		t.Fatalf("Bluesbus gig = %s", e.State)
	}
	var after int
	st.DB.QueryRow(`SELECT count(*) FROM pot_entries`).Scan(&after)
	if after != entries {
		t.Fatal("cancelling touched a pot")
	}
}

// ownFeeOnly: band name's members read the card with money only on their own
// line. The raw response holds none of the leaks; every other line says
// fee_hidden and carries no fee, VAT, statement, status or money change;
// the total is the band's own; the organiser and the mediator still see it all.
func ownFeeOnly(t *testing.T, w *medWorld, name string, c *client, leaks []string, own string) {
	t.Helper()
	path := "/api/band/bemiddeling/" + itoa(w.request) + "/card"
	raw := medRaw(t, c, "GET", path, nil)
	for _, leak := range leaks {
		if strings.Contains(raw, leak) {
			t.Fatalf("%s's card leaks %q: %s", name, leak, raw)
		}
	}
	if !strings.Contains(raw, own) {
		t.Fatalf("%s's card lacks its own %q: %s", name, own, raw)
	}
	var out struct{ Card store.EveningCard }
	json.Unmarshal([]byte(raw), &out)
	var total int64
	for _, l := range out.Card.Lines {
		mine := l.Party == "band" && l.Band == w.ws[name]
		if mine && l.Cancelled == 0 {
			total += l.Fee
		}
		if mine == l.FeeHidden || (!mine && (l.Fee != 0 || l.FeeNote != "" || l.VAT != "" || l.FeeForm != "" || l.PayStatus != "" || strings.Contains(l.Changed, "Gage"))) {
			t.Fatalf("%s's card, line %+v", name, l)
		}
	}
	if !out.Card.OwnOnly || out.Card.Total != total || out.Card.Changed == 0 {
		t.Fatalf("%s's card: own_only %v, total %d (own %d), changed_at %d", name, out.Card.OwnOnly, out.Card.Total, total, out.Card.Changed)
	}
	med := medRaw(t, w.marit, "GET", "/api/bemiddeling/"+itoa(w.request), nil)
	org := medRaw(t, w.anon, "POST", "/api/avond/status", map[string]string{"code": w.code})
	for _, full := range []string{med, org} {
		if !strings.Contains(full, `"fee":15000`) || strings.Contains(full, "fee_hidden") || strings.Contains(full, "own_only") {
			t.Fatalf("the organiser and the mediator see every amount: %s", full)
		}
	}
}

// The limits: 8 bands per request, 3 requests per band a week.
func TestMediationLimits(t *testing.T) {
	w := newMedWorld(t)
	ctx := context.Background()
	st := w.st
	var marit struct{ ID int64 }
	w.marit.do("GET", "/api/me", nil, &marit)
	var acct int64
	st.DB.QueryRow(`SELECT account_id FROM members WHERE id = ?`, marit.ID).Scan(&acct)
	if err := st.SetMediator(ctx, store.CLI, acct, true); err != nil {
		t.Fatal(err)
	}
	mkReq := func() int64 {
		_, err := st.AddEveningRequest(ctx, store.EveningRequest{Kind: "feest", Day: w.day, Start: "20:00", End: "23:00", Town: "Houten", Region: "utrecht", Bands: 1, Budget: 0, ForFun: true, Name: "Olga", Phone: "0612345678"})
		if err != nil {
			t.Fatal(err)
		}
		var id int64
		st.DB.QueryRow(`SELECT max(id) FROM evening_requests`).Scan(&id)
		want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(id)+"/gebeld", map[string]string{}, nil), 200)
		return id
	}
	// Nine for-fun bands that fit.
	var extra []int64
	for i := range 9 {
		id, _ := st.CreateWorkspace(ctx, "Extra "+itoa(int64(i)))
		if _, err := st.SetBoekbaar(ctx, store.Member{Workspace: store.Workspace{ID: id}}, store.Boekbaar{On: true, Kinds: []string{"feest"}, Region: "utrecht", ForFun: true}); err != nil {
			t.Fatal(err)
		}
		extra = append(extra, id)
	}
	r1 := mkReq()
	var out map[string]any
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(r1)+"/vragen", map[string]any{"bands": extra[:8]}, nil), 200)
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(r1)+"/vragen", map[string]any{"bands": extra[8:]}, &out), 429)
	if out["code"] != "ask_limit" {
		t.Fatalf("9th: %v", out)
	}
	for range 2 {
		want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(mkReq())+"/vragen", map[string]any{"bands": extra[:1]}, nil), 200)
	}
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(mkReq())+"/vragen", map[string]any{"bands": extra[:1]}, &out), 429)
	if out["code"] != "band_week" {
		t.Fatalf("4th in a week: %v", out)
	}
	// A busy band and a band with a member jonger dan 16 (switched on behind
	// the form's back) are never candidates.
	st.DB.Exec(`UPDATE boekbaar SET for_fun = 1 WHERE workspace_id = ?`, w.ws["Uilen"])
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(mkReq())+"/vragen", map[string]any{"bands": []int64{w.ws["Uilen"]}}, &out), 409)
	st.DB.Exec(`INSERT INTO boekbaar(workspace_id, active, kinds, region, for_fun, updated_at) VALUES (?, 1, '["feest"]', 'utrecht', 1, 0)`, w.ws["Mussen"])
	want(t, w.marit.do("POST", "/api/bemiddeling/"+itoa(mkReq())+"/vragen", map[string]any{"bands": []int64{w.ws["Mussen"]}}, &out), 409)
	// The CLI-granted role can be taken away again: Bemiddeling disappears.
	st.SetMediator(ctx, store.CLI, acct, false)
	want(t, w.marit.do("GET", "/api/bemiddeling", nil, nil), 404)
}
