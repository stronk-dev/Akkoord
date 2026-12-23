package server

import (
	"context"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// G22: a date's Delen carries a group link to a one-date page. Anyone
// holding it answers for anyone with the planner's statuses, signed out, no
// name question; the answers are the date's availability, marked like the
// round's; an own answer asks first; silence stays no answer. The page shows
// the date and first names, never the band, a note, songs or other dates.
// The link ends with the date (past or geschrapt) and on a read-only band
// it reads without answering.
func TestGroupLinkDate(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven OEHOE")
	jo := joined(t, ts, st, ws, "Jo Lakens")
	pim := joined(t, ts, st, ws, "Pim de Vries")
	noor := joined(t, ts, st, ws, "Noor")
	pimID, noorID := meID(pim), meID(noor)
	mkSong(t, jo, "Titel: Liedje KAMEEL\n\n[Couplet]\nC\nZinnetje ZEBRA\n")
	day := dayAhead(6)
	var ev store.Event
	want(t, jo.do("POST", "/api/planner/events", map[string]any{"day": day, "part": "avond", "kind": "repetitie", "start": "19:30", "place": "Oefenhok Noord", "note": "Notitie GIRAF"}, &ev), 201)
	want(t, jo.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(30), "part": "avond", "kind": "optreden", "place": "Zaal OLIFANT"}, nil), 201)

	var l struct{ Link string }
	want(t, pim.do("GET", "/api/planner/events/"+itoa(ev.ID)+"/link", nil, &l), 200)
	if !strings.HasPrefix(l.Link, "/prik/") {
		t.Fatalf("date link = %q", l.Link)
	}
	var l2 struct{ Link string }
	want(t, jo.do("GET", "/api/planner/events/"+itoa(ev.ID)+"/link", nil, &l2), 200)
	if l2.Link != l.Link {
		t.Fatalf("every lid shares the same link: %q vs %q", l.Link, l2.Link)
	}

	anon := newClient(t, ts.URL)
	code, h, page := prikGet(t, anon, l.Link)
	want(t, code, 200)
	for _, bad := range []string{"OEHOE", "OLIFANT", "GIRAF", "KAMEEL", "ZEBRA", "Lakens", "de Vries", "Alles kan", dayAhead(30)} {
		if strings.Contains(page, bad) {
			t.Fatalf("the date link shows %q", bad)
		}
	}
	for _, good := range []string{"Repetitie", "Kom je?", "19:30", "Oefenhok Noord", "Alleen deze datum en voornamen", ">Jo<", ">Pim<", ">Noor<", "0 van 3 ingevuld", "Geen antwoord telt niet mee.", `og:title" content="Een afspraak van je band · Akkoord"`} {
		if !strings.Contains(page, good) {
			t.Fatalf("the date link lacks %q", good)
		}
	}
	if h.Get("Referrer-Policy") != "no-referrer" {
		t.Fatalf("headers: %v", h)
	}
	// Three answers per row, one tap each: kan, misschien, kan niet.
	noorS := strconv.FormatInt(noorID, 10)
	for _, a := range []string{"kan", "misschien", "niet"} {
		if !strings.Contains(page, `value="`+noorS+`:`) || !strings.Contains(page, ":"+a+`"`) {
			t.Fatalf("no one-tap %s for Noor", a)
		}
	}
	answer := func(m int64) (a string, by int64) {
		st.DB.QueryRow(`SELECT answer, coalesce(answered_by, 0) FROM availability WHERE member_id = ? AND day = ? AND part = 'avond'`, m, day).Scan(&a, &by)
		return
	}
	cel := func(page string, m int64, a string) string {
		i := strings.Index(page, `value="`+strconv.FormatInt(m, 10)+":")
		if i < 0 {
			t.Fatalf("no cell for %d", m)
		}
		v := page[i+7:]
		v = v[:strings.IndexByte(v, '"')]
		parts := strings.Split(v, ":")
		return parts[0] + ":" + parts[1] + ":" + a
	}
	// GET never writes.
	prikGet(t, anon, l.Link+"?bevestig="+cel(page, noorID, "kan"))
	if a, _ := answer(noorID); a != "" {
		t.Fatal("a GET wrote")
	}
	// Signed out: one tap, no question, via de groepslink.
	c, loc, _ := prikForm(t, anon, l.Link, url.Values{"cel": {cel(page, noorID, "kan")}}, false)
	if c != http.StatusSeeOther || loc != l.Link {
		t.Fatalf("tap: %d %q", c, loc)
	}
	if a, by := answer(noorID); a != "kan" || by != -1 {
		t.Fatalf("Noor's answer = %q by %d", a, by)
	}
	_, _, page = prikGet(t, anon, l.Link)
	if !strings.Contains(page, "via de groepslink") || !strings.Contains(page, "1 van 3 ingevuld") {
		t.Fatal("the page does not mark the answer via de groepslink")
	}
	// The planner sees it as the date's answer (Kom je? and Wie komt er?).
	var pl store.Planner
	want(t, jo.do("GET", "/api/planner?from="+day+"&to="+day, nil, &pl), 200)
	av := pl.Availability
	found := false
	for _, x := range av {
		found = found || (x.Member == noorID && x.Answer == "kan" && x.Day == day)
	}
	if !found {
		t.Fatalf("the planner lacks Noor's answer: %+v", av)
	}
	// Pim signed in: his own row first; his tap on Noor's row is door Pim.
	_, _, pp := prikGet(t, pim, l.Link)
	if i, j := strings.Index(pp, `id="prikMe"`), strings.Index(pp, `>Jo<`); i < 0 || j < i {
		t.Fatal("Pim's own row is not first")
	}
	prikForm(t, pim, l.Link, url.Values{"cel": {cel(pp, noorID, "niet")}}, true)
	if a, by := answer(noorID); a != "niet" || by != pimID {
		t.Fatalf("door Pim: %q by %d", a, by)
	}
	// Noor's own answer wins unless the tapper confirms.
	want(t, noor.do("PUT", "/api/planner/availability", map[string]string{"day": day, "part": "avond", "answer": "kan"}, nil), 204)
	_, loc, _ = prikForm(t, anon, l.Link, url.Values{"cel": {cel(page, noorID, "niet")}}, false)
	if !strings.Contains(loc, "bevestig=") {
		t.Fatalf("an own answer was overwritten without asking: %q", loc)
	}
	if a, by := answer(noorID); a != "kan" || by != 0 {
		t.Fatalf("Noor's own answer changed: %q by %d", a, by)
	}
	// The lit answer again clears it (Pim's own row).
	prikForm(t, pim, l.Link, url.Values{"cel": {cel(pp, pimID, "kan")}}, true)
	prikForm(t, pim, l.Link, url.Values{"cel": {cel(pp, pimID, "")}}, true)
	if a, _ := answer(pimID); a != "" {
		t.Fatalf("clearing left %q", a)
	}

	// A gig offer: an optie asks Kun je? and says it is not confirmed.
	var gig store.Event
	want(t, jo.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(12), "part": "avond", "kind": "optreden", "state": "optie", "start": "20:30", "place": "De Kroeg"}, &gig), 201)
	var gl struct{ Link string }
	want(t, jo.do("GET", "/api/planner/events/"+itoa(gig.ID)+"/link", nil, &gl), 200)
	_, _, gp := prikGet(t, anon, gl.Link)
	for _, good := range []string{"Optreden", "Kun je?", "Optie: nog niet bevestigd", "De Kroeg"} {
		if !strings.Contains(gp, good) {
			t.Fatalf("the gig offer's page lacks %q", good)
		}
	}
	// Bevestigen in the app: the same link now asks Kom je?.
	st.DB.Exec(`UPDATE events SET state = 'bevestigd' WHERE id = ?`, gig.ID)
	_, _, gp = prikGet(t, anon, gl.Link)
	if !strings.Contains(gp, "Kom je?") || strings.Contains(gp, "Optie:") {
		t.Fatal("a confirmed gig still reads as an offer")
	}
	// Schrappen ends the link, with the reason.
	st.DB.Exec(`UPDATE events SET state = 'geschrapt' WHERE id = ?`, gig.ID)
	code, _, gp = prikGet(t, anon, gl.Link)
	if code != http.StatusNotFound || !strings.Contains(gp, "Deze link werkt niet meer") || !strings.Contains(gp, "gaat niet door") {
		t.Fatalf("a cancelled date's link: %d", code)
	}
	if c, _, _ := prikForm(t, anon, gl.Link, url.Values{"cel": {noorS + ":1:kan"}}, false); c == http.StatusSeeOther {
		t.Fatal("a cancelled date took an answer")
	}
	want(t, jo.do("GET", "/api/planner/events/"+itoa(gig.ID)+"/link", nil, nil), 404)
	// A past date: the link ends.
	st.DB.Exec(`UPDATE events SET day = ? WHERE id = ?`, dayAhead(-2), ev.ID)
	code, _, page = prikGet(t, anon, l.Link)
	if code != http.StatusNotFound || !strings.Contains(page, "voorbij") {
		t.Fatalf("a past date's link: %d", code)
	}
	st.DB.Exec(`UPDATE events SET day = ? WHERE id = ?`, day, ev.ID)

	// A forged or another band's link finds nothing.
	for _, bad := range []string{"/prik/a" + itoa(ev.ID) + "-AAAAAAAAAAAAAAAAAAAAAAAA", "/prik/a999999-" + strings.Repeat("x", 24)} {
		if code, _, _ := prikGet(t, anon, bad); code != http.StatusNotFound {
			t.Fatalf("forged link %s answered %d", bad, code)
		}
	}
	other, _ := st.CreateWorkspace(ctx, "Andere band")
	vreemd := joined(t, ts, st, other, "Vreemd")
	want(t, vreemd.do("GET", "/api/planner/events/"+itoa(ev.ID)+"/link", nil, nil), 404)

	// Read-only band: the page reads, takes no answer, says why (S46).
	if err := st.SetBandStatus(ctx, store.CLI, ws, store.BandStatus{State: store.BandReadonly, Reason: store.ReasonAdmin}); err != nil {
		t.Fatal(err)
	}
	_, _, page = prikGet(t, anon, l.Link)
	if !strings.Contains(page, `id="prikPaused"`) || strings.Contains(page, `name="cel"`) {
		t.Fatal("a read-only band's date link still offers answers")
	}
	if c, _, p := prikForm(t, anon, l.Link, url.Values{"cel": {cel(pp, pimID, "kan")}}, true); c != http.StatusForbidden || !strings.Contains(p, "Je antwoord is niet opgeslagen.") {
		t.Fatalf("a read-only band's date took a tap: %d", c)
	}
}

// G22: Delen on an open song proposal carries a vote link. One row per lid
// with the app's own choices (ja, nee, maakt niet uit), anyone for anyone,
// marked door … or via de groepslink; an own vote asks first; the app's
// vote list shows the mark and the member's own vote replaces it. The page
// shows the proposal's title and artist, never the band, its link, its
// messages or songs. A closed proposal ends the link.
func TestGroupLinkVote(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven OEHOE")
	jo := joined(t, ts, st, ws, "Jo Lakens")
	pim := joined(t, ts, st, ws, "Pim de Vries")
	noor := joined(t, ts, st, ws, "Noor")
	pimID, noorID := meID(pim), meID(noor)
	p := mkThread(t, jo, map[string]any{"kind": "add", "title": "Kadelicht", "artist": "De Golven", "link": "https://example.org/GEHEIM", "text": "Bericht WALVIS"})
	topic := mkThread(t, jo, map[string]any{"kind": "topic", "title": "Gewoon praten"})

	var l struct{ Link string }
	want(t, pim.do("GET", "/api/threads/"+itoa(p.ID)+"/link", nil, &l), 200)
	if !strings.HasPrefix(l.Link, "/stemmen/") {
		t.Fatalf("vote link = %q", l.Link)
	}
	want(t, pim.do("GET", "/api/threads/"+itoa(topic.ID)+"/link", nil, nil), 404)

	anon := newClient(t, ts.URL)
	code, _, page := prikGet(t, anon, l.Link)
	want(t, code, 200)
	for _, bad := range []string{"OEHOE", "GEHEIM", "WALVIS", "Lakens", "de Vries"} {
		if strings.Contains(page, bad) {
			t.Fatalf("the vote link shows %q", bad)
		}
	}
	for _, good := range []string{"Kadelicht", "De Golven", "erbij?", ">Jo<", ">Pim<", ">Noor<", ">Ja<", ">Nee<", ">Maakt niet uit<", "Open", "Geen antwoord telt niet mee.", `og:title" content="Een stemming van je band · Akkoord"`} {
		if !strings.Contains(page, good) {
			t.Fatalf("the vote link lacks %q", good)
		}
	}
	vote := func(m int64) (c string, by int64) {
		st.DB.QueryRow(`SELECT choice, coalesce(voted_by, 0) FROM conversation_votes WHERE conversation_id = ? AND member_id = ?`, p.ID, m).Scan(&c, &by)
		return
	}
	noorS, pimS := strconv.FormatInt(noorID, 10), strconv.FormatInt(pimID, 10)
	// GET never writes.
	prikGet(t, anon, l.Link+"?bevestig="+noorS+":0:ja")
	if c, _ := vote(noorID); c != "" {
		t.Fatal("a GET voted")
	}
	c, loc, _ := prikForm(t, anon, l.Link, url.Values{"cel": {noorS + ":0:ja"}}, false)
	if c != http.StatusSeeOther || loc != l.Link {
		t.Fatalf("vote tap: %d %q", c, loc)
	}
	if c, by := vote(noorID); c != "ja" || by != -1 {
		t.Fatalf("Noor's vote = %q by %d", c, by)
	}
	// Silence counts nothing (band leader, 23 Dec 2026): one ja of three is
	// the standing, and the link stays open for the others.
	if _, _, page = prikGet(t, anon, l.Link); !strings.Contains(page, "Aangenomen · 1 ja · 0 nee") || !strings.Contains(page, "1 van 3 gestemd") || !strings.Contains(page, `name="cel"`) {
		t.Fatalf("after one ja the page reads %q", page)
	}
	// Pim signed in, for Noor: door Pim; the app shows the mark.
	prikForm(t, pim, l.Link, url.Values{"cel": {noorS + ":0:nee"}}, true)
	if c, by := vote(noorID); c != "nee" || by != pimID {
		t.Fatalf("door Pim: %q by %d", c, by)
	}
	var th struct{ Thread store.Thread }
	want(t, jo.do("GET", "/api/threads/"+itoa(p.ID), nil, &th), 200)
	marked := false
	for _, v := range th.Thread.Votes {
		marked = marked || (v.Member == noorID && v.By == pimID && v.ByName == "Pim")
	}
	if !marked {
		t.Fatalf("the app's vote list lacks door Pim: %+v", th.Thread.Votes)
	}
	// Her own vote in the app replaces the mark, and a link tap then asks.
	want(t, noor.do("POST", "/api/threads/"+itoa(p.ID)+"/vote", map[string]string{"choice": "ja"}, nil), 200)
	if c, by := vote(noorID); c != "ja" || by != 0 {
		t.Fatalf("Noor's own vote: %q by %d", c, by)
	}
	_, loc, _ = prikForm(t, anon, l.Link, url.Values{"cel": {noorS + ":0:nee"}}, false)
	if !strings.Contains(loc, "bevestig=") {
		t.Fatalf("an own vote was overwritten without asking: %q", loc)
	}
	_, _, page = prikGet(t, anon, loc)
	if !strings.Contains(page, "Noor stemde zelf. Toch wijzigen?") {
		t.Fatal("no Toch wijzigen for an own vote")
	}
	prikForm(t, anon, l.Link, url.Values{"cel": {noorS + ":0:nee"}, "force": {"1"}}, false)
	if c, by := vote(noorID); c != "nee" || by != -1 {
		t.Fatalf("forced: %q by %d", c, by)
	}
	// Pim's own vote through the link, signed in, is his own.
	prikForm(t, pim, l.Link, url.Values{"cel": {pimS + ":0:neutraal"}}, true)
	if c, by := vote(pimID); c != "neutraal" || by != 0 {
		t.Fatalf("Pim's own: %q by %d", c, by)
	}
	// Bad choices are refused.
	prikForm(t, anon, l.Link, url.Values{"cel": {pimS + ":0:misschien"}}, false)
	if c, _ := vote(pimID); c != "neutraal" {
		t.Fatalf("a bad choice changed the vote to %q", c)
	}
	// Read-only band: no votes.
	st.SetBandStatus(ctx, store.CLI, ws, store.BandStatus{State: store.BandReadonly, Reason: store.ReasonAdmin})
	if c, _, _ := prikForm(t, anon, l.Link, url.Values{"cel": {pimS + ":0:ja"}}, true); c != http.StatusForbidden {
		t.Fatalf("a read-only band took a vote: %d", c)
	}
	st.SetBandStatus(ctx, store.CLI, ws, store.BandStatus{State: store.BandActive})
	// Closing the proposal ends the link.
	want(t, jo.do("POST", "/api/threads/"+itoa(p.ID)+"/close", nil, nil), 200)
	if code, _, _ := prikGet(t, anon, l.Link); code != http.StatusNotFound {
		t.Fatalf("a closed proposal's link: %d", code)
	}
	if code, _, _ := prikGet(t, anon, "/stemmen/"+itoa(p.ID)+"-AAAAAAAAAAAAAAAAAAAAAAAA"); code != http.StatusNotFound {
		t.Fatal("a forged vote link opened")
	}
}

// S89: both group link pages link to /privacy (a forwarded link reaches
// people outside the band), also once the link stopped working. A vote given
// through the link reads "via de groepslink" in the app, and until the
// proposal closes the member, or any other lid, takes it back with one tap;
// a vote of their own or one given by a named lid is not theirs to undo.
func TestGroupLinkPrivacyAndUndo(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven OEHOE")
	jo := joined(t, ts, st, ws, "Jo Lakens")
	pim := joined(t, ts, st, ws, "Pim de Vries")
	noor := joined(t, ts, st, ws, "Noor")
	other, _ := st.CreateWorkspace(ctx, "Kometen")
	stranger := joined(t, ts, st, other, "Piet")
	pimID, noorID := meID(pim), meID(noor)
	anon := newClient(t, ts.URL)

	var ev store.Event
	want(t, jo.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(6), "part": "avond", "kind": "repetitie"}, &ev), 201)
	var dl struct{ Link string }
	want(t, jo.do("GET", "/api/planner/events/"+itoa(ev.ID)+"/link", nil, &dl), 200)
	p := mkThread(t, jo, map[string]any{"kind": "add", "title": "Kadelicht"})
	var vl struct{ Link string }
	want(t, jo.do("GET", "/api/threads/"+itoa(p.ID)+"/link", nil, &vl), 200)
	for _, path := range []string{dl.Link, vl.Link, "/stemmen/" + itoa(p.ID) + "-AAAAAAAAAAAAAAAAAAAAAAAA", "/prik/a" + itoa(ev.ID) + "-AAAAAAAAAAAAAAAAAAAAAAAA"} {
		if _, _, page := prikGet(t, anon, path); !strings.Contains(page, `href="/privacy"`) {
			t.Fatalf("%s has no privacy link", path)
		}
	}

	noorS, pimS := strconv.FormatInt(noorID, 10), strconv.FormatInt(pimID, 10)
	prikForm(t, anon, vl.Link, url.Values{"cel": {noorS + ":0:ja"}}, false)
	prikForm(t, jo, vl.Link, url.Values{"cel": {pimS + ":0:nee"}}, false)
	undo := func(c *client, m int64) int {
		return c.do("DELETE", "/api/threads/"+itoa(p.ID)+"/vote/"+itoa(m), nil, nil)
	}
	count := func() (n int) {
		st.DB.QueryRow(`SELECT count(*) FROM conversation_votes WHERE conversation_id = ?`, p.ID).Scan(&n)
		return
	}
	// Someone outside the band, or signed out, cannot.
	want(t, undo(stranger, noorID), 404)
	want(t, undo(anon, noorID), 401)
	// Only a vote given via the link: Pim's came from Jo by name.
	want(t, undo(noor, pimID), 404)
	// The member takes back the vote given for her.
	var th store.Thread
	want(t, noor.do("DELETE", "/api/threads/"+itoa(p.ID)+"/vote/"+itoa(noorID), nil, &th), 200)
	for _, v := range th.Votes {
		if v.Member == noorID {
			t.Fatalf("Noor's link vote stays: %+v", th.Votes)
		}
	}
	if count() != 1 {
		t.Fatalf("votes after undo: %d", count())
	}
	// Any lid may take a link vote back; an own vote is not undone this way.
	prikForm(t, anon, vl.Link, url.Values{"cel": {noorS + ":0:nee"}}, false)
	want(t, undo(pim, noorID), 200)
	want(t, noor.do("POST", "/api/threads/"+itoa(p.ID)+"/vote", map[string]string{"choice": "ja"}, nil), 200)
	want(t, undo(pim, noorID), 404)
	// Until the proposal closes.
	prikForm(t, anon, vl.Link, url.Values{"cel": {pimS + ":0:ja"}, "force": {"1"}}, false)
	want(t, jo.do("POST", "/api/threads/"+itoa(p.ID)+"/close", nil, nil), 200)
	want(t, undo(pim, pimID), 409)
}
