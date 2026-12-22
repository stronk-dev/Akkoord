package server

import (
	"context"
	"io/fs"
	"net/url"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// A date ask pushed to a device carries Kan and Kan niet; the service worker
// gives the answer with that device's own session (web/sw.js). A vote
// reminder carries none.
func TestAnswerFromPush(t *testing.T) {
	ts, st, _ := setupPush(t)
	ctx := context.Background()
	fp := newFakePush(t)
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	jo, pim := joined(t, ts, st, ws, "Jo"), joined(t, ts, st, ws, "Pim")
	setNoticeLanguage(t, pim, "en")
	want(t, fp.subscribe(pim, "/pim", "datum", "reminders"), 200)
	var slug string
	st.DB.QueryRow(`SELECT slug FROM workspaces WHERE id = ?`, ws).Scan(&slug)
	e := mkEvent(t, jo, dayAhead(3), "avond", "repetitie")
	want(t, jo.do("POST", "/api/reminders", store.Reminder{Event: e.ID, Day: e.Day, Part: e.Part}, nil), 200)
	a := fp.waitFor(t, "/pim", 1)[0]
	ans := a.Answer
	if ans == nil || ans.API != "/api/b/"+slug+"/planner/availability" || ans.Day != e.Day || ans.Part != "avond" {
		t.Fatalf("answer: %+v", a)
	}
	if len(ans.Actions) != 2 || ans.Actions[0] != (AlertAction{"kan", "I can"}) || ans.Actions[1] != (AlertAction{"niet", "I can’t"}) {
		t.Fatalf("actions in the person's language: %+v", ans.Actions)
	}
	if !strings.Contains(ans.Done["niet"], "can’t make it") || !strings.Contains(ans.Done["kan"], "(evening)") || ans.Other != "Change my answer" {
		t.Fatalf("lines: %+v", ans)
	}
	// The service worker's request: the device's session, the band in the path.
	want(t, pim.do("PUT", ans.API, map[string]string{"day": ans.Day, "part": ans.Part, "answer": "niet"}, nil), 204)
	var got string
	st.DB.QueryRow(`SELECT answer FROM availability WHERE member_id = ? AND day = ? AND part = ?`, meID(pim), e.Day, e.Part).Scan(&got)
	if got != "niet" {
		t.Fatalf("answer = %q", got)
	}
	// Answered: the ask is gone from the bell, and no one else can use the route without a session.
	var ns []alertNotice
	want(t, pim.do("GET", "/api/notices", nil, &ns), 200)
	for _, n := range ns {
		if n.Kind == "reminder" {
			t.Fatal("the ask stays after the answer")
		}
	}
	want(t, newClient(t, ts.URL).do("PUT", ans.API, map[string]string{"day": ans.Day, "part": ans.Part, "answer": "kan"}, nil), 401)
	// A vote reminder has no answer buttons.
	var prop struct{ ID int64 }
	jo.do("POST", "/api/convs", map[string]any{"kind": "add", "title": "Wolken"}, &prop)
	want(t, jo.do("POST", "/api/reminders", store.Reminder{Conv: prop.ID}, nil), 200)
	if v := fp.waitFor(t, "/pim", 2)[1]; v.Answer != nil {
		t.Fatalf("vote with answer: %+v", v)
	}
}

var askLinkRe = regexp.MustCompile(`https://akkoord\.example(/m/a/[A-Za-z0-9_-]+)`)

// The mailed ask: two single-use links bound to that member, day part and
// answer, a page before the answer (scanners), never a sign-in, expiring
// with the appointment.
func TestAnswerFromMail(t *testing.T) {
	e, anna, bas, _ := noticeEnv(t)
	ctx := context.Background()
	basID := meID(bas)
	ask := func(offset int) (store.Event, []string) {
		t.Helper()
		var ev store.Event
		want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(offset), "part": "avond", "kind": "repetitie", "start": "20:00",
			"place": "Zaal OLIFANT", "note": "Notitie GIRAF", "state": "voorstel"}, &ev), 201)
		want(t, anna.do("POST", "/api/reminders", store.Reminder{Event: ev.ID, Day: ev.Day, Part: ev.Part}, nil), 200)
		n := len(e.box.all())
		e.later(t, time.Now().Add(time.Duration(offset)*time.Minute))
		// Each ask of this test on its own: the earlier ones an hour back, out of a run (askbundle.go).
		e.st.DB.Exec(`UPDATE notices SET created_at = created_at - 3600000 WHERE event_id != ?`, ev.ID)
		e.m.round(ctx)
		m := e.box.wait(t, n+1)[n]
		var paths []string
		for _, x := range askLinkRe.FindAllStringSubmatch(m.msg.Body, -1) {
			paths = append(paths, x[1])
		}
		html := htmlOf(t, m)
		if len(paths) != 2 || !strings.Contains(m.msg.Body, "Kan: https://akkoord.example/m/a/") || !strings.Contains(m.msg.Body, "Kan niet: https://akkoord.example/m/a/") ||
			!strings.Contains(html, paths[0]) || !strings.Contains(html, paths[1]) || !strings.HasPrefix(m.msg.Unsubscribe, "https://akkoord.example/m/u/") {
			t.Fatalf("ask mail: %s", m.msg.Body)
		}
		for _, marker := range []string{"OLIFANT", "GIRAF"} {
			if strings.Contains(m.msg.Subject+m.msg.Body+html, marker) {
				t.Fatalf("%s in the mail", marker)
			}
		}
		return ev, paths
	}
	answer := func(ev store.Event) (string, int64) {
		var a string
		var by int64
		e.st.DB.QueryRow(`SELECT answer, coalesce(answered_by, 0) FROM availability WHERE member_id = ? AND day = ? AND part = ?`, basID, ev.Day, ev.Part).Scan(&a, &by)
		return a, by
	}
	ev, l := ask(4)
	kan, niet := l[0], l[1]

	// A scanner (or the person) opens the link: the question, nothing answered.
	anon := newClient(t, e.ts.URL)
	code, body := anon.page(kan)
	if code != 200 || !strings.Contains(body, `id="askGo"`) || !strings.Contains(body, "Kun je ") || !strings.Contains(body, "Repetitie om 20:00") || strings.Contains(body, "OLIFANT") {
		t.Fatalf("GET = %d %s", code, body)
	}
	if a, _ := answer(ev); a != "" {
		t.Fatal("GET answered")
	}
	// Another site cannot post it.
	if code, _ := anon.form(kan, map[string]string{"Sec-Fetch-Site": "cross-site"}, url.Values{"antwoord": {"kan"}}); code != 404 {
		t.Fatalf("cross-site = %d", code)
	}
	// Anna had filled in for Bas; his own answer from the mail replaces it.
	want(t, anna.do("PUT", "/api/planner/availability", map[string]any{"day": ev.Day, "part": ev.Part, "answer": "misschien", "for": basID}, nil), 204)
	code, body = anon.form(kan, nil, url.Values{"antwoord": {"kan"}})
	if code != 200 || !strings.Contains(body, `data-state="saved"`) || !strings.Contains(body, "Genoteerd: Kan") || !strings.Contains(body, `id="askFlip"`) {
		t.Fatalf("POST = %d %s", code, body)
	}
	if a, by := answer(ev); a != "kan" || by != 0 {
		t.Fatalf("after Kan: %q via %d", a, by)
	}
	// Never a sign-in.
	if u, _ := url.Parse(e.ts.URL); len(anon.c.Jar.Cookies(u)) != 0 {
		t.Fatal("the link set a cookie")
	}
	want(t, anon.do("GET", "/api/me", nil, nil), 401)
	// Once.
	if code, _ := anon.form(kan, nil, url.Values{"antwoord": {"kan"}}); code != 404 {
		t.Fatalf("reuse = %d", code)
	}
	if code, _ := anon.page(kan); code != 404 {
		t.Fatalf("reuse GET = %d", code)
	}
	// Toch anders: the page offers the other answer once more.
	flip := regexp.MustCompile(`action="(/m/a/[A-Za-z0-9_-]+)"`).FindStringSubmatch(body)
	if flip == nil {
		t.Fatal("no Toch anders")
	}
	if code, b := anon.form(flip[1], nil, url.Values{"antwoord": {"niet"}}); code != 200 || !strings.Contains(b, "Genoteerd: Kan niet") {
		t.Fatalf("Toch anders = %d", code)
	}
	if a, _ := answer(ev); a != "niet" {
		t.Fatalf("after Toch anders: %q", a)
	}
	// The mail's other link still works, once.
	if code, _ := anon.form(niet, nil, url.Values{"antwoord": {"niet"}}); code != 200 {
		t.Fatalf("niet = %d", code)
	}
	if code, _ := anon.form(niet, nil, nil); code != 404 {
		t.Fatalf("niet reuse = %d", code)
	}
	// A forged token is refused.
	if code, _ := anon.page("/m/a/AAAAAAAAAAAAAAAAAAAAAA"); code != 404 {
		t.Fatalf("forged = %d", code)
	}

	// Moved: the links of the old day stop.
	ev2, l2 := ask(6)
	var cur store.Event
	anna.do("GET", "/api/planner/events/"+itoa(ev2.ID), nil, &cur)
	want(t, anna.do("PUT", "/api/planner/events/"+itoa(ev2.ID), map[string]any{"day": dayAhead(7), "part": "avond", "kind": "repetitie", "start": "20:00", "rev": cur.Rev, "state": "voorstel"}, nil), 200)
	if code, _ := anon.form(l2[0], nil, nil); code != 404 {
		t.Fatalf("moved = %d", code)
	}
	// Expired at the appointment.
	ev3, l3 := ask(8)
	e.st.DB.Exec(`UPDATE answer_links SET expires_at = ? WHERE event_id = ?`, time.Now().Unix()-1, ev3.ID)
	if code, _ := anon.page(l3[0]); code != 404 {
		t.Fatalf("expired = %d", code)
	}
	// Removed from the band: nothing.
	ev4, l4 := ask(9)
	e.st.DB.Exec(`UPDATE members SET removed_at = 1 WHERE id = ?`, basID)
	if code, _ := anon.form(l4[1], nil, nil); code != 404 {
		t.Fatalf("removed = %d", code)
	}
	if a, _ := answer(ev4); a != "" {
		t.Fatal("a removed member answered")
	}
	// Only the hash is stored.
	var raw int
	e.st.DB.QueryRow(`SELECT count(*) FROM answer_links WHERE length(hash) <> 32`).Scan(&raw)
	if raw != 0 {
		t.Fatal("tokens stored in the clear")
	}
}

// forgetAsks drops the asks new dates sent, for tests about Herinner itself.
// Datumvragen standaard aan (band leader, 22 Dec 2026): a new date asks the
// members it waits for at once, by push and mail on the default kinds, with
// Kan and Kan niet; never the creator; a Herinner the same day adds nothing.
func TestDateAskOnCreate(t *testing.T) {
	ts, st, _ := setupPush(t)
	ctx := context.Background()
	fp := newFakePush(t)
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	jo, pim := joined(t, ts, st, ws, "Jo"), joined(t, ts, st, ws, "Pim")
	// The device default (notify.ts DEVICE_DEFAULT) now has datum; reminders (votes) stays off.
	want(t, fp.subscribe(pim, "/pim", "talk", "mededeling", "requests", "events", "datum", "wbw"), 200)
	want(t, fp.subscribe(jo, "/jo", "talk", "mededeling", "requests", "events", "datum", "wbw"), 200)
	e := mkEvent(t, jo, dayAhead(4), "avond", "repetitie")
	a := fp.waitFor(t, "/pim", 1)[0]
	if a.Kind != "datum" || a.Answer == nil || !strings.Contains(a.Path, "event="+itoa(e.ID)) {
		t.Fatalf("the new date's ask: %+v", a)
	}
	var out struct{ Already bool }
	want(t, jo.do("POST", "/api/reminders", store.Reminder{Event: e.ID, Day: e.Day, Part: e.Part}, &out), 200)
	if !out.Already {
		t.Fatal("a Herinner the same day sent the ask again")
	}
	time.Sleep(300 * time.Millisecond)
	if n := len(fp.messages("/pim")); n != 1 {
		t.Fatalf("pim got %d pushes", n)
	}
	if n := len(fp.messages("/jo")); n != 0 {
		t.Fatal("the creator was asked")
	}
	var asks int
	st.DB.QueryRow(`SELECT count(*) FROM notices WHERE kind = 'reminder' AND event_id = ?`, e.ID).Scan(&asks)
	if asks != 1 {
		t.Fatalf("%d notices", asks)
	}
	// A weekly series asks for its first date only.
	var series store.Event
	want(t, jo.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(5), "part": "avond", "kind": "repetitie", "repeat_until": dayAhead(40)}, &series), 201)
	// Right after the first date: one run of two (askbundle.go), replacing the first notification.
	fp.waitFor(t, "/pim", 2)
	time.Sleep(300 * time.Millisecond)
	if ms := fp.messages("/pim"); len(ms) != 2 || ms[1].Body != "2 nieuwe datums: kun je?" || ms[1].Tag != ms[0].Tag {
		t.Fatalf("series: %+v", ms)
	}
	var seriesAsks int
	st.DB.QueryRow(`SELECT count(*) FROM notices WHERE kind = 'reminder' AND event_id = ?`, series.ID).Scan(&seriesAsks)
	if seriesAsks != 1 {
		t.Fatalf("the series asked %d times", seriesAsks)
	}
	// Answered before it was asked: nothing.
	day := dayAhead(9)
	want(t, pim.do("PUT", "/api/planner/availability", map[string]string{"day": day, "part": "avond", "answer": "kan"}, nil), 204)
	mkEvent(t, jo, day, "avond", "repetitie")
	time.Sleep(300 * time.Millisecond)
	if n := len(fp.messages("/pim")); n != 2 {
		t.Fatalf("asked after answering: %d", n)
	}
}

// Who never changed their mail kinds gets date asks; an explicit choice stays.
func TestDateAskDefaultMigration(t *testing.T) {
	_, st := setup(t)
	ctx := context.Background()
	b, err := fs.ReadFile(os.DirFS("../db/migrations"), "0203_date_ask_default.sql")
	if err != nil {
		t.Fatal(err)
	}
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	_ = ws
	var accts []int64
	for i, kinds := range []string{"events,requests", "requests,events", "requests", "talk,requests,events"} {
		var id int64
		if err := st.DB.QueryRow(`INSERT INTO accounts(created_at) VALUES (1) RETURNING id`).Scan(&id); err != nil {
			t.Fatal(err)
		}
		if _, err := st.DB.Exec(`INSERT INTO mail_addresses(account_id, address, lookup, verified_at, added_at, kinds) VALUES (?,?,?,1,1,?)`, id, itoa(int64(i))+"@x.nl", []byte{byte(i)}, kinds); err != nil {
			t.Fatal(err)
		}
		accts = append(accts, id)
	}
	if _, err := st.DB.Exec(string(b)); err != nil {
		t.Fatal(err)
	}
	for i, want := range []string{"requests,events,datum", "requests,events,datum", "requests", "talk,requests,events"} {
		var got string
		st.DB.QueryRow(`SELECT kinds FROM mail_addresses WHERE account_id = ?`, accts[i]).Scan(&got)
		if got != want {
			t.Errorf("%d: %q", i, got)
		}
	}
}

// Several new dates in a row (band leader's journey: ten dates entered at
// once must not be ten buzzes or ten mails): the asks of one sender in one
// band within askBundleWindow of each other become one notice, "N nieuwe
// datums: kun je?", replacing the first on the device and opening the first
// date's Kom je? (Volgende › walks the rest). One date alone keeps its
// Kan and Kan niet.
func TestDateAskBundlePush(t *testing.T) {
	ts, st, _ := setupPush(t)
	ctx := context.Background()
	fp := newFakePush(t)
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	jo, pim := joined(t, ts, st, ws, "Jo"), joined(t, ts, st, ws, "Pim")
	want(t, fp.subscribe(pim, "/pim", "datum"), 200)
	first := mkEvent(t, jo, dayAhead(6), "avond", "repetitie")
	one := fp.waitFor(t, "/pim", 1)[0]
	if one.Answer == nil {
		t.Fatalf("a single date: %+v", one)
	}
	mkEvent(t, jo, dayAhead(3), "avond", "repetitie")
	mkEvent(t, jo, dayAhead(9), "middag", "repetitie")
	var last Alert
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		ms := fp.messages("/pim")
		if last = ms[len(ms)-1]; strings.Contains(last.Body, "3 nieuwe datums") {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	ms := fp.messages("/pim")
	if last.Body != "3 nieuwe datums: kun je?" || last.Answer != nil || last.Kind != "datum" || last.Tag != one.Tag || !strings.Contains(last.Path, "/planner/"+dayAhead(3)[:7]) || len(ms) > 3 {
		t.Fatalf("bundle: %+v (%d pushes, first tag %s)", last, len(ms), one.Tag)
	}
	for _, m := range ms[1:] {
		if m.Tag != one.Tag {
			t.Fatalf("a second notification: %+v", m)
		}
	}
	// The bell list carries the same bundle (the open tab shows it, notify.ts).
	var bell []struct {
		Kind  string
		Alert *Alert
	}
	want(t, pim.do("GET", "/api/notices", nil, &bell), 200)
	n := 0
	for _, b := range bell {
		if b.Kind == "reminder" {
			n++
			if b.Alert == nil || b.Alert.Body != "3 nieuwe datums: kun je?" || b.Alert.Tag != one.Tag {
				t.Fatalf("bell: %+v", b.Alert)
			}
		}
	}
	if n != 3 {
		t.Fatalf("%d asks in the bell", n)
	}
	// An answer takes a date out: the bundle counts what still asks.
	want(t, pim.do("PUT", "/api/planner/availability", map[string]string{"day": first.Day, "part": "avond", "answer": "kan"}, nil), 204)
	want(t, pim.do("GET", "/api/notices", nil, &bell), 200)
	for _, b := range bell {
		if b.Kind == "reminder" && b.Alert.Body != "2 nieuwe datums: kun je?" {
			t.Fatalf("after one answer: %+v", b.Alert)
		}
	}
	// Later (past the window), one new date is one ask with its buttons again.
	st.DB.Exec(`UPDATE notices SET created_at = created_at - ?`, (askBundleWindow + time.Minute).Milliseconds())
	mkEvent(t, jo, dayAhead(12), "avond", "repetitie")
	got := fp.waitFor(t, "/pim", len(ms)+1)
	if a := got[len(got)-1]; a.Answer == nil || a.Tag == one.Tag {
		t.Fatalf("after the window: %+v", a)
	}
}

// The mail waits for the run of dates to end and lists them in one mail,
// each date with its own Kan and Kan niet.
func TestDateAskBundleMail(t *testing.T) {
	e, anna, bas, _ := noticeEnv(t)
	ctx := context.Background()
	n := len(e.box.all())
	for _, d := range []int{5, 3, 8} {
		want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(d), "part": "avond", "kind": "repetitie", "start": "20:00"}, nil), 201)
	}
	e.later(t, time.Now().Add(time.Hour))
	e.m.round(ctx)
	m := e.box.wait(t, n+1)[n]
	time.Sleep(200 * time.Millisecond)
	if len(e.box.all()) != n+1 {
		t.Fatal("more than one mail")
	}
	links := askLinkRe.FindAllStringSubmatch(m.msg.Body, -1)
	h := htmlOf(t, m)
	if len(links) != 6 || !strings.Contains(m.msg.Body, "3 nieuwe datums: kun je?") || strings.Count(h, "/m/a/") != 6 {
		t.Fatalf("bundle mail: %s", m.msg.Body)
	}
	// The first date's own link answers that date only.
	code, _ := newClient(t, e.ts.URL).form(links[0][1], nil, url.Values{"antwoord": {"kan"}})
	if code != 200 {
		t.Fatalf("answer = %d", code)
	}
	var answered int
	e.st.DB.QueryRow(`SELECT count(*) FROM availability WHERE member_id = ?`, meID(bas)).Scan(&answered)
	if answered != 1 {
		t.Fatalf("%d answers", answered)
	}
}

func forgetAsks(t *testing.T, st *store.Store) {
	t.Helper()
	if _, err := st.DB.Exec(`DELETE FROM notices WHERE kind = 'reminder'; DELETE FROM reminder_days`); err != nil {
		t.Fatal(err)
	}
}
