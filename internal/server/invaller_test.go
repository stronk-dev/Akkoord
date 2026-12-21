package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// Invaller zoeken, the invallerlijst and the jam-oproep (invaller.go,
// store/invaller.go, DESIGN §10.11): the free/busy filter across bands,
// the limits, privacy (no "bezet", no band names, non-respondents
// invisible), blocks, an old under-16 mark ignored (U12), the 48-hour rule, picking closing the
// request, the jam-oproep becoming a sign-up, export and deletion.

type invalWorld struct {
	t     *testing.T
	st    *store.Store
	sw    string  // De Wolven's slug
	lars  *client // De Wolven, lid: asks
	piet  *client // De Wolven, bas: a bandmate on the list (never asked)
	kees  *client // Koperkapel, basgitaar, Utrecht: free
	sanne *client // Uilen and Kraaien, basgitaar: Kraaien has a gig that night
	eva   *client // Eksters, basgitaar + last-minute: said "kan niet" in her own planner on one date
	bram  *client // Vossen, basgitaar: blocked Lars
	joost *client // Raven, basgitaar, Amsterdam
	mia   *client // Mussen, not on the list; carries an old "jonger dan 16" mark
	accts map[string]int64
}

const invalDay = 10 // the gig is this many days ahead

func dayAhead(n int) string { return time.Now().AddDate(0, 0, n).Format(time.DateOnly) }

func newInvalWorld(t *testing.T) *invalWorld {
	ts, st := setup(t)
	ctx := context.Background()
	mk := func(n string) int64 { id, _ := st.CreateWorkspace(ctx, n); return id }
	wolven, koper, uilen, kraaien, eksters, vossen, raven, mussen := mk("De Wolven"), mk("Koperkapel"), mk("Uilen"), mk("Kraaien"), mk("Eksters"), mk("Vossen"), mk("Raven"), mk("Mussen")
	w := &invalWorld{t: t, st: st, sw: slugOf(t, st, wolven), accts: map[string]int64{}}
	w.lars = joined(t, ts, st, wolven, "Lars")
	w.piet = joined(t, ts, st, wolven, "Piet")
	w.kees = joined(t, ts, st, koper, "Kees")
	w.sanne = joined(t, ts, st, uilen, "Sanne")
	if code := joinWith(t, w.sanne, st, kraaien, "Sanne"); code != 200 {
		t.Fatalf("second band = %d", code)
	}
	w.eva = joined(t, ts, st, eksters, "Eva")
	w.bram = joined(t, ts, st, vossen, "Bram")
	w.joost = joined(t, ts, st, raven, "Joost")
	w.mia = joined(t, ts, st, mussen, "Mia")
	st.DB.Exec(`UPDATE accounts SET probation_off = unixepoch()`)
	aged(t, st, wolven)
	for n, c := range map[string]*client{"Lars": w.lars, "Piet": w.piet, "Kees": w.kees, "Sanne": w.sanne, "Eva": w.eva, "Bram": w.bram, "Joost": w.joost, "Mia": w.mia} {
		var me meRes
		c.do("GET", "/api/me", nil, &me)
		st.DB.QueryRow(`SELECT account_id FROM members WHERE id = ?`, me.ID).Scan(&me.Account)
		w.accts[n] = me.Account
	}
	for _, x := range []struct {
		c      *client
		region string
		last   bool
		inst   string
	}{{w.piet, "utrecht", true, "basgitaar"}, {w.kees, "utrecht", false, "basgitaar"}, {w.sanne, "utrecht", true, "basgitaar"}, {w.eva, "utrecht", true, "basgitaar"},
		{w.bram, "utrecht", true, "basgitaar"}, {w.joost, "amsterdam", true, "basgitaar"}} {
		want(t, x.c.do("PUT", "/api/me/invaller", map[string]any{"instruments": []string{x.inst}, "last_minute": x.last, "region": x.region}, nil), 200)
	}
	st.DB.Exec(`UPDATE members SET minor = 1 WHERE display_name = 'Mia'`)
	// Bram blocked Lars (Lars does not know).
	var lars meRes
	w.lars.do("GET", "/api/me", nil, &lars)
	w.block("Bram", lars.ID)
	// Sanne's other band plays that night: the planner's Bezet bij.
	var kg store.Event
	want(t, w.sanne.do("POST", "/api/b/"+slugOf(t, st, kraaien)+"/planner/events", map[string]any{"day": dayAhead(invalDay), "part": "avond", "kind": "optreden", "state": "bevestigd"}, &kg), 201)
	// Eva said "kan niet" in her own band's planner.
	want(t, w.eva.do("PUT", "/api/planner/availability", map[string]any{"day": dayAhead(invalDay), "part": "avond", "answer": "niet"}, nil), 204)
	return w
}

// gig plans a bevestigd optreden for De Wolven n days ahead.
func (w *invalWorld) gig(n int, start string) store.Event {
	var e store.Event
	want(w.t, w.lars.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(n), "part": "avond", "kind": "optreden", "start": start, "place": "De Vorst", "state": "bevestigd"}, &e), 201)
	return e
}

type invalPage struct {
	Requests []store.InvalRequest `json:"requests"`
	Limits   store.InvalLimits    `json:"limits"`
	Can      prikCan              `json:"can"`
	Region   string               `json:"region"`
}

func (w *invalWorld) page(c *client, ev int64) (invalPage, string) {
	var raw json.RawMessage
	want(w.t, c.do("GET", "/api/planner/events/"+itoa(ev)+"/invaller", nil, &raw), 200)
	var p invalPage
	json.Unmarshal(raw, &p)
	return p, string(raw)
}

func (w *invalWorld) asked(req int64) []string {
	rows, _ := w.st.DB.Query(`SELECT m.display_name FROM invaller_asks k JOIN members m ON m.account_id = k.account_id AND m.removed_at IS NULL WHERE k.request_id = ? GROUP BY k.account_id ORDER BY m.display_name`, req)
	defer rows.Close()
	var out []string
	for rows.Next() {
		var n string
		rows.Scan(&n)
		out = append(out, n)
	}
	return out
}

func questions(t *testing.T, c *client) []store.InvalQuestion {
	t.Helper()
	var qs []store.InvalQuestion
	want(t, c.do("GET", "/api/invaller/vragen", nil, &qs), 200)
	return qs
}

func invalNotices(t *testing.T, c *client) []store.BandNotice {
	t.Helper()
	var ns []store.BandNotice
	want(t, c.do("GET", "/api/notices", nil, &ns), 200)
	out := []store.BandNotice{}
	for _, n := range ns {
		if n.Kind == "scene-inval" {
			out = append(out, n)
		}
	}
	return out
}

func TestInvallerAskFreeBusyAndPrivacy(t *testing.T) {
	w := newInvalWorld(t)
	ev := w.gig(invalDay, "20:30")

	var res struct{ Requests []store.InvalRequest }
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht", "note": "Covers, twee sets"}, &res), 201)
	if len(res.Requests) != 1 {
		t.Fatalf("requests: %+v", res.Requests)
	}
	req := res.Requests[0]
	// Only Kees: Piet is a bandmate, Sanne is booked in Kraaien, Eva said
	// kan niet, Bram blocked Lars, Joost lives elsewhere, Mia is not on the list.
	if got := strings.Join(w.asked(req.ID), ","); got != "Kees" {
		t.Fatalf("asked: %s", got)
	}
	// The band sees nothing until someone taps Kan: no count, no names, no "bezet".
	p, raw := w.page(w.lars, ev.ID)
	if len(p.Requests) != 1 || len(p.Requests[0].Answers) != 0 {
		t.Fatalf("before any answer: %s", raw)
	}
	for _, bad := range []string{"bezet", "Kraaien", "Koperkapel", "Kees", "Sanne", `"asked":`, `"count":`} {
		if strings.Contains(raw, bad) {
			t.Fatalf("the band's page holds %q: %s", bad, raw)
		}
	}
	// Kees gets the question (bell and list); the others get nothing.
	qs := questions(t, w.kees)
	if len(qs) != 1 || qs[0].Band != "De Wolven" || qs[0].Instrument != "basgitaar" || qs[0].Day != ev.Day || qs[0].Place != "De Vorst" || qs[0].Note != "Covers, twee sets" || qs[0].Answer != "" {
		t.Fatalf("Kees's question: %+v", qs)
	}
	if ns := invalNotices(t, w.kees); len(ns) != 1 || ns[0].What != "ask" || ns[0].Instrument != "basgitaar" || ns[0].Band != "De Wolven" {
		t.Fatalf("Kees's bell: %+v", ns)
	}
	for _, c := range []*client{w.piet, w.sanne, w.eva, w.bram, w.joost, w.mia} {
		if len(questions(t, c)) != 0 || len(invalNotices(t, c)) != 0 {
			t.Fatal("someone not asked got a question")
		}
	}
	// The push line names the band, instrument and day; never the note.
	a := alertOf(invalNotices(t, w.kees)[0])
	if a == nil || a.Kind != "requests" || !strings.Contains(a.Body, "De Wolven zoekt een invaller (basgitaar)") || strings.Contains(a.Body, "Covers") || a.Path != "/scene?vraag="+itoa(invalNotices(t, w.kees)[0].Request) {
		t.Fatalf("alert: %+v", a)
	}

	// Kees taps Kan: the band sees "Kees · basgitaar", never his band.
	var ans map[string]any
	want(t, w.kees.do("POST", "/api/invaller/vragen/"+itoa(req.ID), map[string]any{"answer": "kan"}, &ans), 200)
	p, raw = w.page(w.lars, ev.ID)
	if len(p.Requests[0].Answers) != 1 || p.Requests[0].Answers[0].Name != "Kees" || p.Requests[0].Answers[0].Instrument != "basgitaar" || strings.Contains(raw, "Koperkapel") {
		t.Fatalf("after Kan: %s", raw)
	}
	if ns := invalNotices(t, w.lars); len(ns) != 1 || ns[0].What != "kan" || ns[0].Band != "Kees" || ns[0].HomeSlug != w.sw {
		t.Fatalf("Lars's bell: %+v", ns)
	}
	// Kees changes his mind: gone from the band's list again.
	want(t, w.kees.do("POST", "/api/invaller/vragen/"+itoa(req.ID), map[string]any{"answer": "niet"}, nil), 200)
	if p, _ = w.page(w.lars, ev.ID); len(p.Requests[0].Answers) != 0 {
		t.Fatal("a Kan niet still shows")
	}
	// Someone not asked cannot answer; nonsense is refused.
	want(t, w.sanne.do("POST", "/api/invaller/vragen/"+itoa(req.ID), map[string]any{"answer": "kan"}, nil), 404)
	want(t, w.kees.do("POST", "/api/invaller/vragen/"+itoa(req.ID), map[string]any{"answer": "misschien"}, nil), 400)

	// Another band never sees the request.
	want(t, w.kees.do("GET", "/api/planner/events/"+itoa(ev.ID)+"/invaller", nil, nil), 404)

	// When Sanne's other gig is cancelled, she is free: a new instrument's request asks her.
	w.st.DB.Exec(`UPDATE events SET state = 'geschrapt' WHERE workspace_id != (SELECT id FROM workspaces WHERE name = 'De Wolven')`)
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht"}, nil), 409) // open already
	want(t, w.sanne.do("PUT", "/api/me/invaller", map[string]any{"instruments": []string{"basgitaar", "contrabas"}, "last_minute": true, "region": "utrecht"}, nil), 200)
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/invaller", map[string]any{"instruments": []string{"contrabas"}, "region": "utrecht"}, &res), 201)
	if got := strings.Join(w.asked(res.Requests[0].ID), ","); got != "Sanne" {
		t.Fatalf("contrabas asked: %s", got)
	}
}

func TestInvallerTrust(t *testing.T) {
	w := newInvalWorld(t)
	// An old "jonger dan 16" mark (before U12) no longer stops anyone.
	want(t, w.mia.do("PUT", "/api/me/invaller", map[string]any{"instruments": []string{"drums"}, "region": "utrecht"}, nil), 200)
	var mine struct {
		Can prikCan
	}
	w.mia.do("GET", "/api/me/invaller", nil, &mine)
	if !mine.Can.OK {
		t.Fatalf("Mia's can: %+v", mine.Can)
	}
	// Switching off stays possible.
	want(t, w.mia.do("PUT", "/api/me/invaller", map[string]any{"instruments": []string{}, "region": "utrecht"}, nil), 200)
	// Only list instruments, a list region, and a region to switch on.
	want(t, w.kees.do("PUT", "/api/me/invaller", map[string]any{"instruments": []string{"kazoo"}, "region": "utrecht"}, nil), 400)
	want(t, w.kees.do("PUT", "/api/me/invaller", map[string]any{"instruments": []string{"drums"}, "region": "atlantis"}, nil), 400)
	want(t, w.kees.do("PUT", "/api/me/invaller", map[string]any{"instruments": []string{"drums"}, "region": ""}, nil), 400)
	// The region is the Muzikantkaart's.
	var card struct{ Card store.MusicianCard }
	w.kees.do("GET", "/api/me/muzikantkaart", nil, &card)
	if card.Card.Region != "utrecht" || card.Card.On {
		t.Fatalf("card: %+v", card.Card)
	}
	// Probation allows switching on the list, but not asking.
	w.st.DB.Exec(`UPDATE accounts SET probation_off = NULL, created_at = unixepoch() WHERE id = ?`, w.accts["Joost"])
	want(t, w.joost.do("PUT", "/api/me/invaller", map[string]any{"instruments": []string{"drums"}, "region": "utrecht"}, nil), 200)
	// A young band cannot ask yet.
	ev := w.gig(invalDay, "")
	w.st.DB.Exec(`UPDATE workspaces SET created_at = unixepoch() WHERE name = 'De Wolven'`)
	var refused map[string]any
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht"}, &refused), 403)
	if refused["code"] != "young" {
		t.Fatalf("young band: %+v", refused)
	}
	aged(t, w.st, w.wsOf("De Wolven"))
	// Only a bevestigd event, today or later.
	var opt store.Event
	want(t, w.lars.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(12), "part": "avond", "kind": "optreden", "state": "optie"}, &opt), 201)
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(opt.ID)+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht"}, &refused), 409)
	if refused["code"] != "event" {
		t.Fatalf("optie: %+v", refused)
	}
	// A block works both ways: Kees blocks Lars after Kan: Kees disappears.
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht"}, nil), 201)
	qs := questions(t, w.kees)
	want(t, w.kees.do("POST", "/api/invaller/vragen/"+itoa(qs[0].ID), map[string]any{"answer": "kan"}, nil), 200)
	if p, _ := w.page(w.lars, ev.ID); len(p.Requests[0].Answers) != 1 {
		t.Fatal("Kees's Kan is missing")
	}
	var lars meRes
	w.lars.do("GET", "/api/me", nil, &lars)
	w.block("Kees", lars.ID)
	if p, _ := w.page(w.lars, ev.ID); len(p.Requests[0].Answers) != 0 {
		t.Fatal("a blocked person still shows")
	}
	// An old "jonger dan 16" mark on someone who answered hides nothing.
	w.st.DB.Exec(`DELETE FROM person_blocks`)
	if p, _ := w.page(w.lars, ev.ID); len(p.Requests[0].Answers) != 1 {
		t.Fatal("unblocked: back")
	}
	w.st.DB.Exec(`UPDATE members SET minor = 1 WHERE display_name = 'Kees'`)
	if p, _ := w.page(w.lars, ev.ID); len(p.Requests[0].Answers) != 1 {
		t.Fatal("an old mark still hides an answer")
	}
	if len(questions(t, w.kees)) == 0 {
		t.Fatal("an old mark still hides questions")
	}
}

// block: who blocks member (as Blokkeren does, once they met somewhere).
func (w *invalWorld) block(who string, member int64) {
	var acct int64
	w.st.DB.QueryRow(`SELECT account_id FROM members WHERE id = ?`, member).Scan(&acct)
	if _, err := w.st.DB.Exec(`INSERT INTO person_blocks(account_id, blocked_member, blocked_account, created_at) VALUES (?, ?, ?, unixepoch())`, w.accts[who], member, acct); err != nil {
		w.t.Fatal(err)
	}
}

func (w *invalWorld) wsOf(name string) int64 {
	var id int64
	w.st.DB.QueryRow(`SELECT id FROM workspaces WHERE name = ?`, name).Scan(&id)
	return id
}

func TestInvallerLimits(t *testing.T) {
	w := newInvalWorld(t)
	ask := func(ev store.Event, inst string) (int, map[string]any) {
		var out map[string]any
		code := w.lars.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/invaller", map[string]any{"instruments": []string{inst}, "region": "utrecht"}, &out)
		return code, out
	}
	evs := []store.Event{w.gig(5, ""), w.gig(6, ""), w.gig(7, ""), w.gig(8, "")}
	for i := 0; i < 3; i++ {
		if code, out := ask(evs[i], "basgitaar"); code != 201 {
			t.Fatalf("date %d = %d %v", i, code, out)
		}
	}
	// A second instrument on a date already asked about: no new date.
	if code, _ := ask(evs[0], "drums"); code != 201 {
		t.Fatalf("same date = %d", code)
	}
	// The fourth distinct date in a week: refused.
	if code, out := ask(evs[3], "basgitaar"); code != 409 || out["code"] != "dates" {
		t.Fatalf("fourth date = %d %v", code, out)
	}
	p, _ := w.page(w.lars, evs[3].ID)
	if len(p.Limits.Dates) != 3 || p.Limits.DatesMax != store.InvalDatesPerWeek {
		t.Fatalf("limits: %+v", p.Limits)
	}
	// A week later it works again.
	w.st.DB.Exec(`UPDATE invaller_requests SET created_at = created_at - 8*86400000`)
	if code, _ := ask(evs[3], "basgitaar"); code != 201 {
		t.Fatalf("next week = %d", code)
	}
	// At most InvalAskMax people per request.
	for i := 0; i < store.InvalAskMax+4; i++ {
		ws, _ := w.st.CreateWorkspace(context.Background(), "Extra "+itoa(int64(i)))
		w.st.DB.Exec(`INSERT INTO accounts(created_at, probation_off) VALUES (unixepoch(), unixepoch())`)
		var acct int64
		w.st.DB.QueryRow(`SELECT max(id) FROM accounts`).Scan(&acct)
		w.st.DB.Exec(`INSERT INTO members(workspace_id, display_name, tier, account_id, created_at) VALUES (?, ?, 'lid', ?, unixepoch())`, ws, "Extra"+itoa(int64(i)), acct)
		w.st.DB.Exec(`INSERT INTO invaller_optin(account_id, last_minute, updated_at) VALUES (?, 0, 0)`, acct)
		w.st.DB.Exec(`INSERT INTO invaller_instruments(account_id, instrument) VALUES (?, 'toetsen')`, acct)
		w.st.DB.Exec(`INSERT INTO musician_cards(account_id, region, updated_at) VALUES (?, 'utrecht', 0)`, acct)
	}
	var res struct{ Requests []store.InvalRequest }
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(evs[3].ID)+"/invaller", map[string]any{"instruments": []string{"toetsen"}, "region": "utrecht"}, &res), 201)
	if n := len(w.asked(res.Requests[0].ID)); n != store.InvalAskMax {
		t.Fatalf("asked %d people, want %d", n, store.InvalAskMax)
	}
}

func TestInvallerLastMinute(t *testing.T) {
	w := newInvalWorld(t)
	// Tomorrow evening: within 48 hours, the Invallerlijn. Kees did not
	// tick last-minute; Eva did (and has no "kan niet" for that date).
	ev := w.gig(1, "20:00")
	p, raw := w.page(w.lars, ev.ID)
	if !strings.Contains(raw, `"last_minute":true`) || p.Can.OK != true {
		t.Fatalf("page: %s", raw)
	}
	var res struct{ Requests []store.InvalRequest }
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht"}, &res), 201)
	if !res.Requests[0].LastMinute {
		t.Fatal("not marked last-minute")
	}
	got := strings.Join(w.asked(res.Requests[0].ID), ",")
	if strings.Contains(got, "Kees") || !strings.Contains(got, "Eva") || !strings.Contains(got, "Sanne") {
		t.Fatalf("last-minute asked: %s", got)
	}
	if ns := invalNotices(t, w.eva); len(ns) != 1 || ns[0].What != "lastminute" {
		t.Fatalf("Eva's bell: %+v", ns)
	}
	// Once a week: another last-minute request is refused.
	ev2 := w.gig(1, "22:00")
	var out map[string]any
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(ev2.ID)+"/invaller", map[string]any{"instruments": []string{"drums"}, "region": "utrecht"}, &out), 409)
	if out["code"] != "last_minute" {
		t.Fatalf("second last-minute: %v", out)
	}
	// Ten days ahead is no last-minute: Kees is asked again.
	ev3 := w.gig(invalDay+1, "")
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(ev3.ID)+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht"}, &res), 201)
	if !strings.Contains(strings.Join(w.asked(res.Requests[0].ID), ","), "Kees") {
		t.Fatal("Kees not asked for a normal request")
	}
	// The rule itself.
	now := time.Date(2027, 3, 10, 12, 0, 0, 0, time.Local)
	for _, c := range []struct {
		day, part, start string
		lm               bool
	}{{"2027-03-12", "avond", "11:59", true}, {"2027-03-12", "avond", "12:01", false}, {"2027-03-11", "middag", "", true}, {"2027-03-13", "avond", "", false}} {
		if got := store.LastMinute(c.day, c.part, c.start, now); got != c.lm {
			t.Fatalf("LastMinute(%s %s %s) = %v", c.day, c.part, c.start, got)
		}
	}
}

func TestInvallerPickCloses(t *testing.T) {
	w := newInvalWorld(t)
	// Sanne is free on this date (her Kraaien gig is another day).
	ev := w.gig(invalDay+2, "")
	var res struct{ Requests []store.InvalRequest }
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht"}, &res), 201)
	req := res.Requests[0]
	if got := strings.Join(w.asked(req.ID), ","); got != "Eva,Kees,Sanne" {
		t.Fatalf("asked: %s", got)
	}
	for _, c := range []*client{w.kees, w.sanne} {
		want(t, c.do("POST", "/api/invaller/vragen/"+itoa(req.ID), map[string]any{"answer": "kan"}, nil), 200)
	}
	p, _ := w.page(w.lars, ev.ID)
	var kees store.InvalAnswer
	for _, a := range p.Requests[0].Answers {
		if a.Name == "Kees" {
			kees = a
		}
	}
	// Someone of another band cannot pick; a member of the band can.
	want(t, w.kees.do("POST", "/api/invaller/verzoeken/"+itoa(req.ID)+"/pick", map[string]any{"ask": kees.ID, "text": "Top!"}, nil), 404)
	var pr store.Pair
	want(t, w.lars.do("POST", "/api/invaller/verzoeken/"+itoa(req.ID)+"/pick", map[string]any{"ask": kees.ID, "text": "Top, je speelt mee op de 21e!"}, &pr), 200)
	if pr.Mode != store.PairOnly || pr.Conv == 0 {
		t.Fatalf("pair: %+v", pr)
	}
	var personal []store.MyEvent
	want(t, w.kees.do("GET", "/api/me/agenda?from="+req.Day+"&to="+req.Day, nil, &personal), 200)
	found := false
	for _, a := range personal {
		if a.Source == "invaller" && a.Request == req.ID && a.ID == 0 && a.Slug == "" {
			found = true
		}
	}
	if !found {
		t.Fatalf("missing private substitution: %+v", personal)
	}
	// Closed: no second pick; Sanne and Eva hear "er is al iemand gevonden".
	want(t, w.lars.do("POST", "/api/invaller/verzoeken/"+itoa(req.ID)+"/pick", map[string]any{"ask": kees.ID, "text": "nog eens"}, nil), 409)
	for _, c := range []*client{w.sanne, w.eva} {
		ns := invalNotices(t, c)
		if len(ns) == 0 || ns[0].What != "found" {
			t.Fatalf("found notice: %+v", ns)
		}
		if len(questions(t, c)) != 0 {
			t.Fatal("the question stayed open")
		}
	}
	if ns := invalNotices(t, w.kees); ns[0].What != "picked" {
		t.Fatalf("Kees's bell: %+v", ns)
	}
	qs := questions(t, w.kees)
	if len(qs) != 1 || !qs[0].Picked {
		t.Fatalf("Kees's question: %+v", qs)
	}
	// Only the picked ask is kept; the band sees Kees, picked by Lars.
	if got := strings.Join(w.asked(req.ID), ","); got != "Kees" {
		t.Fatalf("kept asks: %s", got)
	}
	p, _ = w.page(w.lars, ev.ID)
	if p.Requests[0].State != "found" || len(p.Requests[0].Answers) != 1 || !p.Requests[0].Answers[0].Picked || p.Requests[0].Answers[0].PickedBy != "Lars" || p.Requests[0].Answers[0].Conv != pr.Conv {
		t.Fatalf("after the pick: %+v", p.Requests)
	}
	// The 1-on-1 is between Lars and Kees, under their Gesprekken.
	var gs json.RawMessage
	w.kees.do("GET", "/api/gesprekken", nil, &gs)
	if !strings.Contains(string(gs), "Lars · De Wolven") {
		t.Fatalf("Kees's gesprekken: %s", gs)
	}
	// Kees is now busy on that date: another band's request does not ask him.
	// After the day, every ask is gone.
	w.st.DB.Exec(`UPDATE invaller_requests SET day = ? WHERE id = ?`, dayAhead(-1), req.ID)
	questions(t, w.kees) // sweeps
	var n int
	w.st.DB.QueryRow(`SELECT count(*) FROM invaller_asks`).Scan(&n)
	if n != 0 {
		t.Fatalf("%d asks after the day", n)
	}

	// Niet meer nodig: a second request closed by the band tells those asked.
	ev2 := w.gig(invalDay+3, "")
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(ev2.ID)+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht"}, &res), 201)
	want(t, w.lars.do("POST", "/api/invaller/verzoeken/"+itoa(res.Requests[0].ID)+"/close", nil, nil), 204)
	if ns := invalNotices(t, w.sanne); ns[0].What != "closed" {
		t.Fatalf("closed notice: %+v", ns)
	}
	// Cancelling the gig closes an open request quietly.
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(ev2.ID)+"/invaller", map[string]any{"instruments": []string{"drums", "basgitaar"}, "region": "utrecht"}, &res), 201)
	setState(t, w.lars, w.sw, &ev2, "geschrapt")
	if p, _ := w.page(w.lars, ev2.ID); len(p.Requests) != 0 || len(questions(t, w.sanne)) != 0 {
		t.Fatal("a cancelled gig's request stayed open")
	}
}

func TestJamOproep(t *testing.T) {
	w := newInvalWorld(t)
	day := invalDay + 4
	var ev store.Event
	want(t, w.lars.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(day), "part": "avond", "kind": "optreden", "state": "bevestigd"}, &ev), 201)
	want(t, w.lars.do("PUT", "/api/scene/events/"+itoa(ev.ID), map[string]any{"visibility": "hub", "kind": "jam", "region": "utrecht",
		"rules": "Eén nummer per keer.", "approval": true, "instruments": map[string]int{"bas": 1, "gitaar": 0}}, nil), 200)
	// Sanne signed up already: not called.
	want(t, w.sanne.do("PUT", "/api/scene/events/"+itoa(ev.ID)+"/rsvp", map[string]any{"category": "publiek"}, nil), 200)
	var res map[string]any
	want(t, w.lars.do("POST", "/api/scene/events/"+itoa(ev.ID)+"/oproep", map[string]any{"instrument": "bas"}, &res), 201)
	var reqID int64
	w.st.DB.QueryRow(`SELECT id FROM invaller_requests WHERE kind = 'jam'`).Scan(&reqID)
	if got := strings.Join(w.asked(reqID), ","); got != "Eva,Kees" {
		t.Fatalf("jam asked: %s", got)
	}
	// One call per instrument; a non-jam instrument is refused.
	want(t, w.lars.do("POST", "/api/scene/events/"+itoa(ev.ID)+"/oproep", map[string]any{"instrument": "bas"}, nil), 409)
	want(t, w.lars.do("POST", "/api/scene/events/"+itoa(ev.ID)+"/oproep", map[string]any{"instrument": "kazoo"}, nil), 400)
	// Only the acting host.
	want(t, w.kees.do("POST", "/api/scene/events/"+itoa(ev.ID)+"/oproep", map[string]any{"instrument": "gitaar"}, nil), 403)
	// The host sees which instruments were called, never who.
	var page map[string]json.RawMessage
	w.lars.do("GET", "/api/scene/events/"+itoa(ev.ID), nil, &page)
	if !strings.Contains(string(page["calls"]), `"bas"`) || strings.Contains(string(page["calls"]), "Kees") {
		t.Fatalf("calls: %s", page["calls"])
	}
	qs := questions(t, w.kees)
	if len(qs) != 1 || qs[0].Kind != "jam" || qs[0].Event != ev.ID || qs[0].Rules != "Eén nummer per keer." || qs[0].Place != "" {
		t.Fatalf("Kees's jam question: %+v", qs)
	}
	// Kees: Kan is a sign-up as meespelen, bas; no approval step (the host called).
	var a struct{ Status string }
	want(t, w.kees.do("POST", "/api/invaller/vragen/"+itoa(reqID), map[string]any{"answer": "kan"}, &a), 200)
	if a.Status != "going" {
		t.Fatalf("Kees's sign-up: %+v", a)
	}
	var mine struct{ Mine store.RSVP }
	w.kees.do("GET", "/api/scene/events/"+itoa(ev.ID), nil, &mine)
	if mine.Mine.Category != store.CatPlay || mine.Mine.Instrument != "bas" || mine.Mine.Status != "going" {
		t.Fatalf("Kees's RSVP: %+v", mine.Mine)
	}
	// Eva: the place is taken, so the waitlist.
	want(t, w.eva.do("POST", "/api/invaller/vragen/"+itoa(reqID), map[string]any{"answer": "kan"}, &a), 200)
	if a.Status != "waitlist" {
		t.Fatalf("Eva's sign-up: %+v", a)
	}
	// Kees takes it back: Eva moves up.
	want(t, w.kees.do("POST", "/api/invaller/vragen/"+itoa(reqID), map[string]any{"answer": "niet"}, nil), 200)
	w.eva.do("GET", "/api/scene/events/"+itoa(ev.ID), nil, &mine)
	if mine.Mine.Status != "going" {
		t.Fatalf("Eva after Kees left: %+v", mine.Mine)
	}
	// The jam call counted as a date of De Wolven.
	if l := w.st.InvalLimitsOf(context.Background(), w.wsOf("De Wolven")); len(l.Dates) != 1 || l.Dates[0] != dayAhead(day) {
		t.Fatalf("limits: %+v", l)
	}
}

func TestInvallerExportAndDeletion(t *testing.T) {
	w := newInvalWorld(t)
	ev := w.gig(invalDay+2, "")
	var res struct{ Requests []store.InvalRequest }
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht"}, &res), 201)
	want(t, w.kees.do("POST", "/api/invaller/vragen/"+itoa(res.Requests[0].ID), map[string]any{"answer": "kan"}, nil), 200)
	_, body, _ := w.kees.raw("GET", "/api/account/export", nil, nil)
	f := string(unzip(t, body)["invallen.json"])
	if !strings.Contains(f, "basgitaar") || !strings.Contains(f, `"kan"`) || !strings.Contains(f, "De Wolven") || strings.Contains(f, "Sanne") || strings.Contains(f, "Eva") {
		t.Fatalf("Kees's export: %s", f)
	}
	want(t, w.kees.do("POST", "/api/account/delete", map[string]any{"confirm": "verwijderen", "orphan_ok": true}, nil), 200)
	acct := w.accts["Kees"]
	for _, q := range []string{`SELECT count(*) FROM invaller_optin WHERE account_id = ?`, `SELECT count(*) FROM invaller_instruments WHERE account_id = ?`,
		`SELECT count(*) FROM invaller_asks WHERE account_id = ?`, `SELECT count(*) FROM scene_notices WHERE kind = 'inval' AND (account_id = ?1 OR about_account = ?1)`} {
		var n int
		w.st.DB.QueryRow(q, acct).Scan(&n)
		if n != 0 {
			t.Fatalf("%s = %d after deleting Kees", q, n)
		}
	}
	if p, _ := w.page(w.lars, ev.ID); len(p.Requests[0].Answers) != 0 {
		t.Fatal("a deleted account still shows")
	}
}

// FreeOn follows the planner: a rehearsal (misschien) or a gig (kan niet)
// in any band of theirs makes someone busy; aanhang bands and voorstellen
// do not; nor do other day parts.
func TestFreeOnAcrossBands(t *testing.T) {
	w := newInvalWorld(t)
	ctx := context.Background()
	sanne, d := w.accts["Sanne"], dayAhead(invalDay)
	if w.st.FreeOn(ctx, sanne, d, "avond") {
		t.Fatal("Sanne is booked in Kraaien")
	}
	if !w.st.FreeOn(ctx, sanne, d, "middag") {
		t.Fatal("the afternoon is free")
	}
	w.st.DB.Exec(`UPDATE events SET state = 'voorstel' WHERE day = ?`, d)
	if !w.st.FreeOn(ctx, sanne, d, "avond") {
		t.Fatal("a voorstel claims nothing")
	}
	w.st.DB.Exec(`UPDATE events SET state = 'optie', kind = 'repetitie' WHERE day = ?`, d)
	if w.st.FreeOn(ctx, sanne, d, "avond") {
		t.Fatal("a rehearsal optie is misschien: not free")
	}
	w.st.DB.Exec(`UPDATE members SET tier = 'aanhang' WHERE display_name = 'Sanne' AND workspace_id = ?`, w.wsOf("Kraaien"))
	if !w.st.FreeOn(ctx, sanne, d, "avond") {
		t.Fatal("an aanhang band claims nothing")
	}
	if w.st.FreeOn(ctx, w.accts["Eva"], d, "avond") {
		t.Fatal("a hand answer kan niet")
	}
}

func TestInvallerGigOffer(t *testing.T) {
	w := newInvalWorld(t)
	song, _ := mkSong(t, w.lars, "Title: Lampenlicht\n\n[Intro]\nG C\n")
	var sl store.Setlist
	want(t, w.lars.do("POST", "/api/setlists", map[string]any{"name": "Strandmuziek", "items": []SetItem{{Song: song}}}, &sl), 201)
	var ev store.Event
	want(t, w.lars.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(invalDay), "part": "avond", "kind": "optreden", "state": "bevestigd", "start": "20:30", "place": "West", "setlist": sl.ID,
		"details": map[string]string{"load_in": "17:30", "soundcheck": "18:00", "set_start": "20:30", "curfew": "23:30", "contact": "Trommelaar", "notes": "Privéroute"}}, &ev), 201)
	path := "/api/planner/events/" + itoa(ev.ID) + "/invaller"
	var asked struct{ Requests []store.InvalRequest }
	ask := map[string]any{"instruments": []string{"basgitaar"}, "region": "utrecht", "note": "Koffers mee"}
	for _, bad := range []int{-10, 10000001} {
		ask["fee"] = bad
		want(t, w.lars.do("POST", path, ask, nil), 400)
	}
	ask["fee"] = 12550
	want(t, w.lars.do("POST", path, ask, &asked), 201)
	req := asked.Requests[0]
	qs := questions(t, w.kees)
	if req.Fee != 12550 || len(qs) != 1 || qs[0].Fee != 12550 || qs[0].Songs != 1 || qs[0].LoadIn != "17:30" || qs[0].SetStart != "20:30" || qs[0].Soundcheck != "18:00" || qs[0].Curfew != "23:30" {
		t.Fatalf("offer: %+v, %+v", req, qs)
	}
	_, r := raw(t, w.kees, "/api/invaller/vragen")
	for _, secret := range []string{"Lampenlicht", "Strandmuziek", "Trommelaar", "Privéroute"} {
		if strings.Contains(r, secret) {
			t.Fatalf("private detail in offer: %s", secret)
		}
	}
	if len(questions(t, w.sanne)) != 0 {
		t.Fatal("busy player received the offer")
	}
	want(t, w.kees.do("POST", "/api/invaller/vragen/"+itoa(req.ID), map[string]any{"answer": "kan"}, nil), 200)
	page, _ := w.page(w.lars, ev.ID)
	want(t, w.lars.do("POST", "/api/invaller/verzoeken/"+itoa(req.ID)+"/prikbord", nil, nil), 409)
	want(t, w.lars.do("POST", "/api/invaller/verzoeken/"+itoa(req.ID)+"/pick", map[string]any{"ask": page.Requests[0].Answers[0].ID, "text": "Welkom"}, nil), 200)
	potPath := "/api/pot?year=" + ev.Day[:4]
	var before store.Pot
	want(t, w.lars.do("GET", potPath, nil, &before), 200)
	if len(before.InvallerFees) != 0 || len(before.Entries) != 0 {
		t.Fatal("picking is not an approved membership or a payment")
	}
	// The chosen account is already signed in with another band.
	var link struct{ Token, Until, After string }
	want(t, w.lars.do("POST", "/api/invites", map[string]any{"tier": "invaller", "event": ev.ID, "role": req.Instrument, "after": "oud-lid"}, &link), 200)
	if link.Until != dayAhead(invalDay+1) || link.After != "oud-lid" {
		t.Fatalf("end %s %s", link.Until, link.After)
	}
	var pending store.Pending
	want(t, w.kees.do("POST", "/api/join", map[string]any{"token": link.Token, "name": "Kees", "age16": true}, &pending), 202)
	var list []store.Request
	want(t, w.lars.do("GET", "/api/requests", nil, &list), 200)
	if len(list) != 1 || list[0].Check != pending.Check {
		t.Fatal("missing number check")
	}
	want(t, w.lars.do("POST", "/api/requests/"+itoa(list[0].ID), map[string]bool{"approve": true}, nil), 204)
	want(t, w.kees.do("POST", "/api/claim", pending, nil), 200)
	var approvals []store.TierRequest
	want(t, w.piet.do("GET", "/api/approvals", nil, &approvals), 200)
	for _, a := range approvals {
		want(t, w.piet.do("POST", "/api/approvals/"+itoa(a.ID), map[string]bool{"approve": true}, nil), 200)
	}
	var p store.Pot
	want(t, w.lars.do("GET", potPath, nil, &p), 200)
	if len(p.Entries) != 0 || len(p.InvallerFees) != 1 || p.InvallerFees[0].Fee != 12550 || p.InvallerFees[0].Event != ev.ID || p.Names[p.InvallerFees[0].Member] != "Kees" {
		t.Fatalf("pot draft %+v", p)
	}
	guest := p.InvallerFees[0].Member
	var limited store.Pot
	want(t, w.kees.do("GET", "/api/b/"+w.sw+"/pot?year="+ev.Day[:4], nil, &limited), 200)
	if !limited.Limited || len(limited.InvallerFees) > 0 {
		t.Fatal("draft fees leaked to an invaller")
	}
	if _, err := w.st.DB.Exec("DELETE FROM invaller_requests WHERE id=?", req.ID); err != nil {
		t.Fatal(err)
	}
	var kept store.Pot
	want(t, w.lars.do("GET", potPath, nil, &kept), 200)
	if len(kept.InvallerFees) != 1 {
		t.Fatal("expiring the request lost the offered fee")
	}
	var entry store.PotEntry
	want(t, w.lars.do("POST", "/api/pot/entries", map[string]any{"event": ev.ID, "day": ev.Day, "kind": "inkomst", "category": "gage", "amount": 30000, "split": "fixed", "description": "Strandconcert", "shares": []map[string]int64{{"member": guest, "fee": 12550}, {"member": 0}}}, &entry), 201)
	var booked store.Pot
	want(t, w.lars.do("GET", potPath, nil, &booked), 200)
	if len(booked.Entries) != 1 || len(booked.Entries[0].Shares) != 2 || booked.Entries[0].Shares[1].Amount != 12550 {
		t.Fatalf("fee distribution: %+v", booked.Entries)
	}
}

func TestInvallerBoardFallback(t *testing.T) {
	w := newInvalWorld(t)
	ev := w.gig(invalDay, "21:15")
	var first struct{ Requests []store.InvalRequest }
	want(t, w.lars.do("POST", "/api/planner/events/"+itoa(ev.ID)+"/invaller", map[string]any{"instruments": []string{"basgitaar"}, "fee": 12550, "region": "utrecht", "note": "Koffers mee"}, &first), 201)
	url := "/api/invaller/verzoeken/" + itoa(first.Requests[0].ID) + "/prikbord"
	want(t, w.kees.do("POST", url, nil, nil), 403) // young band
	if _, err := w.st.DB.Exec(`UPDATE workspaces SET created_at=created_at-15*86400 WHERE name='Koperkapel'`); err != nil {
		t.Fatal(err)
	}
	want(t, w.kees.do("POST", url, nil, nil), 404) // eligible but not this band's request
	var post struct{ ID int64 }
	want(t, w.lars.do("POST", url, nil, &post), 201)
	want(t, w.lars.do("POST", url, nil, nil), 404)
	page, _ := w.page(w.lars, ev.ID)
	if post.ID == 0 || page.Requests[0].BoardPost != post.ID {
		t.Fatal("missing link to the existing Gezocht")
	}
	status, body := raw(t, w.kees, "/api/prikbord/"+itoa(post.ID))
	if status != 200 || !strings.Contains(body, `"genres":[]`) || !strings.Contains(body, "basgitaar") || !strings.Contains(body, "invaller") || !strings.Contains(body, "utrecht") {
		t.Fatalf("public posting: %d %s", status, body)
	}
	for _, bad := range []string{"Koffers mee", "12550", "De Vorst", "21:15"} {
		if strings.Contains(body, bad) {
			t.Fatalf("board contains private detail %q", bad)
		}
	}
}
