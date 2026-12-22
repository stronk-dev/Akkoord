package server

import (
	"context"
	"net/url"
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
	want(t, fp.subscribe(pim, "/pim", "reminders"), 200)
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
	want(t, bas.do("PUT", "/api/mail/prefs", map[string]any{"kinds": []string{"events", "requests", "reminders"}}, nil), 200)
	basID := meID(bas)
	ask := func(offset int) (store.Event, []string) {
		t.Helper()
		var ev store.Event
		want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(offset), "part": "avond", "kind": "repetitie", "start": "20:00",
			"place": "Zaal OLIFANT", "note": "Notitie GIRAF", "state": "voorstel"}, &ev), 201)
		want(t, anna.do("POST", "/api/reminders", store.Reminder{Event: ev.ID, Day: ev.Day, Part: ev.Part}, nil), 200)
		n := len(e.box.all())
		e.later(t, time.Now().Add(time.Duration(offset)*time.Minute))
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
