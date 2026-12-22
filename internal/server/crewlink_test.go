package server

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// One gig link for crew and the room: /optreden/{token} serves a crew
// task's link and the stage plot links, old /podiumplan links redirect
// there, and a task is taken by name without an account. The page never
// carries song text, member contacts, fees or recordings, and it dies when
// the band frees the task, revokes or replaces the link, or after the gig.
func TestOneGigLink(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Home")
	host := joined(t, ts, st, ws, "Anna")
	other := joined(t, ts, st, ws, "Bert")
	var song struct{ ID int64 }
	want(t, host.do("POST", "/api/songs", map[string]string{"body": "Title: Licht\n\n[Couplet]\nG\nvlinderkoorts in de straat\n"}, &song), 201)
	var sl store.Setlist
	want(t, host.do("POST", "/api/setlists", map[string]any{"name": "Stage", "items": []map[string]any{{"song": song.ID, "note": "geheime cue"}}}, &sl), 201)
	var ev store.Event
	want(t, host.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(2), "part": "avond", "place": "De Kelder", "start": "20:30", "kind": "optreden", "setlist": sl.ID, "state": "bevestigd",
		"note": "geheimpje", "details": map[string]string{"doors": "19:30", "soundcheck": "17:45", "contact": "Andere persoon", "phone": "0599000000", "address": "Grote Markt 1", "notes": "intern briefje"}}, &ev), 201)
	if _, err := st.DB.Exec(`INSERT INTO event_invaller_fees(event_id,member_id,fee) VALUES(?,?,?)`, ev.ID, meID(other), 12345); err != nil {
		t.Fatal(err)
	}
	never := []string{"vlinderkoorts", "geheime cue", "geheimpje", "Andere persoon", "0599000000", "intern briefje", "123,45", "Bert", "<script", "<audio"}

	anon := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	get := func(path string) (int, string, http.Header) {
		t.Helper()
		res, err := anon.Get(ts.URL + path)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res.StatusCode, string(b), res.Header
	}
	post := func(path string, form url.Values, origin string) (int, string) {
		t.Helper()
		req, _ := http.NewRequest("POST", ts.URL+path, strings.NewReader(form.Encode()))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		res, err := anon.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode, res.Header.Get("Location")
	}
	clean := func(page string) {
		t.Helper()
		for _, w := range never {
			if strings.Contains(page, w) {
				t.Fatalf("the gig link shows %q:\n%s", w, page)
			}
		}
	}

	// The room: a stage plot link is made at /optreden/, and an old
	// /podiumplan/ link redirects there; revoked, it is gone.
	var plot struct{ Ref, Path, URL string }
	want(t, host.do("POST", "/api/stageplot/links", nil, &plot), 201)
	if !strings.HasPrefix(plot.Path, "/optreden/") {
		t.Fatalf("a stage plot link is the gig link, got %q", plot.Path)
	}
	tok := strings.TrimPrefix(plot.Path, "/optreden/")
	if code, _, h := get("/podiumplan/" + tok); code != http.StatusPermanentRedirect || h.Get("Location") != "/optreden/"+tok {
		t.Fatalf("old /podiumplan link = %d → %q", code, h.Get("Location"))
	}
	code, page, h := get(plot.Path)
	if code != 200 || !strings.Contains(page, "Podiumplan · Home") || h.Get("Cache-Control") != "no-store" || !strings.Contains(h.Get("Content-Security-Policy"), "default-src 'none'") {
		t.Fatalf("stage plot at the gig link = %d %v\n%s", code, h, page)
	}
	clean(page)
	want(t, host.do("DELETE", "/api/stageplot/links/"+plot.Ref, nil, nil), 204)
	if code, page, _ := get(plot.Path); code != 404 || !strings.Contains(page, "werkt niet meer") {
		t.Fatalf("revoked plot link = %d", code)
	}
	if code, _, h := get("/podiumplan/" + tok); code != http.StatusPermanentRedirect || h.Get("Location") != "/optreden/"+tok {
		t.Fatalf("revoked old link still redirects to the gone page, got %d", code)
	}

	// Crew: the task's invite link opens the gig, not a login.
	want(t, host.do("POST", "/api/crew", crewRequest{Event: ev.ID, Action: "create", Role: "sound", Rev: ev.Rev, Brief: "Meld je bij de zijingang.", Contact: "Daan bij de bar"}, nil), 200)
	board := "/api/crew?event=" + itoa(ev.ID)
	job := func() crewJob {
		t.Helper()
		var b crewBoard
		want(t, host.do("GET", board, nil, &b), 200)
		return b.Jobs[0]
	}
	j := job()
	invite := func() string {
		t.Helper()
		var res struct{ Token string }
		want(t, host.do("POST", "/api/crew", crewRequest{ID: j.ID, Action: "invite", Rev: j.Rev}, &res), 200)
		j = job()
		return "/optreden/" + res.Token
	}
	link := invite()
	code, page, h = get(link)
	if code != 200 || !strings.Contains(page, "Jouw taak: <b class=\"role\">Geluid</b>") || !strings.Contains(page, "De Kelder") || !strings.Contains(page, "19:30") ||
		!strings.Contains(page, "Grote Markt 1") || !strings.Contains(page, "Meld je bij de zijingang.") || !strings.Contains(page, `name="name"`) ||
		!strings.Contains(page, `property="og:title" content="Optreden · Home`) || !strings.Contains(page, `property="og:image" content="`+ts.URL+`/og/akkoord.jpg"`) ||
		!strings.Contains(page, `name="twitter:card" content="summary_large_image"`) || h.Get("Cache-Control") != "no-store" || h.Get("X-Robots-Tag") != "noindex" ||
		!strings.Contains(h.Get("Content-Security-Policy"), "form-action 'self'") {
		t.Fatalf("task link before the claim = %d %v\n%s", code, h, page)
	}
	if strings.Contains(page, "Daan bij de bar") || strings.Contains(page, "Licht") {
		t.Fatal("the handover (contact, set) waits for the claim")
	}
	clean(page)
	if code, cal, h := get(link + "/agenda.ics"); code != 200 || !strings.HasPrefix(h.Get("Content-Type"), "text/calendar") || !strings.Contains(cal, "BEGIN:VEVENT") {
		t.Fatalf("calendar entry from the task link = %d %s", code, cal)
	} else {
		clean(cal)
	}

	// A form from another site is refused; no name gets a hint.
	if code, _ := post(link, url.Values{"action": {"claim"}, "name": {"Sanne"}}, "https://elders.example"); code != 403 {
		t.Fatalf("cross-site claim = %d", code)
	}
	if code, loc := post(link, url.Values{"action": {"claim"}, "name": {"  "}}, ""); code != 303 || !strings.HasSuffix(loc, "?m=naam") {
		t.Fatalf("empty name = %d %q", code, loc)
	}
	// Claim by name: the task is filled, the band is told, the handover shows.
	before := len(notices(t, other, "crew"))
	if code, loc := post(link, url.Values{"action": {"claim"}, "name": {"Sanne"}}, ts.URL); code != 303 || !strings.HasSuffix(loc, "?m=ja") {
		t.Fatalf("claim = %d %q", code, loc)
	}
	if len(notices(t, other, "crew")) != before+1 {
		t.Fatal("the band's lids get a crew notice")
	}
	j = job()
	if !j.Filled || len(j.People) != 1 || !j.People[0].Guest || j.People[0].Name != "Sanne" || j.People[0].State != "confirmed" {
		t.Fatalf("host board after the claim %+v", j)
	}
	code, page, _ = get(link)
	if code != 200 || !strings.Contains(page, "Sanne") || !strings.Contains(page, "Daan bij de bar") || !strings.Contains(page, "<li>Licht</li>") || !strings.Contains(page, `value="withdraw"`) {
		t.Fatalf("task link after the claim = %d\n%s", code, page)
	}
	clean(page)
	if code, loc := post(link, url.Values{"action": {"claim"}, "name": {"Iemand"}}, ""); code != 303 || !strings.HasSuffix(loc, "?m=al") {
		t.Fatalf("second claim = %d %q", code, loc)
	}
	// Withdraw opens the task again on the same link.
	if code, loc := post(link, url.Values{"action": {"withdraw"}}, ""); code != 303 || !strings.HasSuffix(loc, "?m=af") {
		t.Fatalf("withdraw = %d %q", code, loc)
	}
	if j = job(); j.Filled || len(j.People) != 0 {
		t.Fatalf("after withdraw %+v", j)
	}
	// The band frees the task: the link ends with it.
	post(link, url.Values{"action": {"claim"}, "name": {"Sanne"}}, "")
	j = job()
	want(t, host.do("POST", "/api/crew", crewRequest{ID: j.ID, Action: "unguest", Rev: j.Rev}, nil), 200)
	if code, _, _ := get(link); code != 404 {
		t.Fatalf("freed task link = %d", code)
	}
	if j = job(); j.Filled || j.Invite {
		t.Fatalf("after unguest %+v", j)
	}
	// Revoke and replace end a link too.
	link = invite()
	want(t, host.do("POST", "/api/crew", crewRequest{ID: j.ID, Action: "revoke", Rev: j.Rev}, nil), 200)
	if code, _, _ := get(link); code != 404 {
		t.Fatalf("revoked task link = %d", code)
	}
	j = job()
	first := invite()
	second := invite()
	if code, _, _ := get(first); code != 404 {
		t.Fatal("a replaced link stops working")
	}
	// An account helper confirmed in the app: the link says taken, no handover.
	if _, err := st.DB.Exec(`INSERT INTO crew_helpers(job_id,member_id,account_id,state) SELECT ?,id,account_id,'confirmed' FROM members WHERE id=?`, j.ID, meID(other)); err != nil {
		t.Fatal(err)
	}
	code, page, _ = get(second)
	if code != 200 || !strings.Contains(page, "al vergeven") || strings.Contains(page, `name="name"`) || strings.Contains(page, "Daan bij de bar") {
		t.Fatalf("taken task link = %d\n%s", code, page)
	}
	if code, loc := post(second, url.Values{"action": {"claim"}, "name": {"Sanne"}}, ""); code != 303 || !strings.HasSuffix(loc, "?m=bezet") {
		t.Fatalf("claim on a taken task = %d %q", code, loc)
	}
	// After the gig the link is gone.
	if _, err := st.DB.Exec(`DELETE FROM crew_helpers WHERE job_id=?`, j.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec(`UPDATE events SET day=? WHERE id=?`, dayAhead(-3), ev.ID); err != nil {
		t.Fatal(err)
	}
	if code, _, _ := get(second); code != 404 {
		t.Fatalf("task link after the gig = %d", code)
	}
	if code, _ := post(second, url.Values{"action": {"claim"}, "name": {"Sanne"}}, ""); code != 404 {
		t.Fatalf("claim after the gig = %d", code)
	}
}
