package server

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"

	"github.com/stronk-dev/akkoord/internal/store"
)

// prikForm posts a tap on the group link the way the page's form does
// (no script: a redirect back).
func prikForm(t *testing.T, c *client, path string, form url.Values, script bool) (int, string, string) {
	t.Helper()
	req, _ := http.NewRequest("POST", c.url+path, strings.NewReader(form.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Origin", c.url)
	if script {
		req.Header.Set("X-Prik", "1")
	}
	hc := *c.c
	hc.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	res, err := hc.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, res.Header.Get("Location"), string(b)
}

func prikGet(t *testing.T, c *client, path string) (int, http.Header, string) {
	t.Helper()
	res, err := c.c.Get(c.url + path)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return res.StatusCode, res.Header, string(b)
}

type roundJSON struct {
	store.RoundGrid
	Link string `json:"link"`
}

// The whole round: a lid shares a subset of dates; the link opens the grid
// without sign-in and shows only first names and those dates; a tap answers
// at once (no name question in front of the passive member, S43), marked
// door … only when a signed-in lid fills in someone else's row and via de
// groepslink otherwise; an own answer asks first; GET writes nothing; the
// deadline closes it; Kiezen ends the link; there is no Nieuwe link; another
// band's round is not found.
func TestDateRoundGroupLink(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven OEHOE")
	jo := joined(t, ts, st, ws, "Jo Lakens")
	pim := joined(t, ts, st, ws, "Pim de Vries")
	noor := joined(t, ts, st, ws, "Noor")
	joID, pimID, noorID := meID(jo), meID(pim), meID(noor)
	// Band content that must never reach the link: an appointment outside
	// the round with a note and a place, and a song with lyrics.
	want(t, jo.do("POST", "/api/planner/events", map[string]any{"day": dayAhead(40), "part": "avond", "kind": "repetitie", "place": "Zaal OLIFANT", "note": "Notitie GIRAF"}, nil), 201)
	mkSong(t, jo, "Titel: Liedje KAMEEL\n\n[Couplet]\nC\nZinnetje ZEBRA\n")

	a, b := dayAhead(5), dayAhead(9)
	var r roundJSON
	want(t, jo.do("POST", "/api/planner/rounds", map[string]any{"kind": "repetitie", "title": "Repetitie januari", "start": "19:30", "place": "Oefenhok Noord",
		"deadline": dayAhead(3), "options": []map[string]string{{"day": b, "part": "avond"}, {"day": a, "part": "middag"}}}, &r), 201)
	if len(r.Options) != 2 || r.Options[0].Day != a || r.Options[0].Letter != "A" || r.Options[1].Letter != "B" || !strings.HasPrefix(r.Link, "/prik/") {
		t.Fatalf("round: %+v", r)
	}
	// Validation: no dates, a past date, a past deadline.
	want(t, jo.do("POST", "/api/planner/rounds", map[string]any{"deadline": dayAhead(3), "options": []any{}}, nil), 400)
	want(t, jo.do("POST", "/api/planner/rounds", map[string]any{"deadline": dayAhead(3), "options": []map[string]string{{"day": dayAhead(-1), "part": "avond"}}}, nil), 400)
	want(t, jo.do("POST", "/api/planner/rounds", map[string]any{"deadline": dayAhead(-1), "options": []map[string]string{{"day": a, "part": "avond"}}}, nil), 400)
	optA, optB := strconv.FormatInt(r.Options[0].ID, 10), strconv.FormatInt(r.Options[1].ID, 10)
	pimS, noorS, joS := strconv.FormatInt(pimID, 10), strconv.FormatInt(noorID, 10), strconv.FormatInt(joID, 10)

	count := func() (n int) {
		var x, y, z int
		st.DB.QueryRow(`SELECT count(*), coalesce(sum(answer = 'kan'), 0) FROM availability`).Scan(&x, &y)
		st.DB.QueryRow(`SELECT count(*) FROM planner_changes`).Scan(&z)
		return x*1000000 + y*1000 + z
	}

	// Signed out: the grid, generic card, no band content.
	anon := newClient(t, ts.URL)
	before := count()
	code, h, page := prikGet(t, anon, r.Link)
	want(t, code, 200)
	for _, bad := range []string{"OEHOE", "OLIFANT", "GIRAF", "KAMEEL", "ZEBRA", "Lakens", "de Vries", dayAhead(40)} {
		if strings.Contains(page, bad) {
			t.Fatalf("the link page shows %q", bad)
		}
	}
	if strings.Contains(page, "Wie vult er in?") || strings.Contains(page, `name="wie"`) {
		t.Fatal("the link page still asks who fills in")
	}
	for _, good := range []string{"Repetitie januari", ">Jo<", ">Pim<", ">Noor<", "0 van 3 ingevuld", "Geen antwoord telt niet mee.", `og:title" content="Datum prikken · Akkoord"`} {
		if !strings.Contains(page, good) {
			t.Fatalf("the link page lacks %q", good)
		}
	}
	if h.Get("Referrer-Policy") != "no-referrer" || !strings.Contains(h.Get("Cache-Control"), "no-store") {
		t.Fatalf("headers: %v", h)
	}
	// GET never writes, whatever the query.
	prikGet(t, anon, r.Link+"?wie="+pimS+":"+optA+":kan")
	prikGet(t, anon, r.Link+"?bevestig="+pimS+":"+optA+":kan&force=1")
	if count() != before {
		t.Fatal("a GET of the group link wrote")
	}

	// A signed-out tap answers at once for that row's person: via de groepslink.
	code, loc, _ := prikForm(t, anon, r.Link, url.Values{"cel": {joS + ":" + optB + ":niet"}}, false)
	if code != 303 || loc != r.Link {
		t.Fatalf("tap: %d %q", code, loc)
	}
	var ans string
	var by int64
	st.DB.QueryRow(`SELECT answer, coalesce(answered_by, 0) FROM availability WHERE member_id = ? AND day = ? AND part = 'avond'`, joID, b).Scan(&ans, &by)
	if ans != "niet" || by != -1 {
		t.Fatalf("Jo B = %q by %d", ans, by)
	}
	_, _, page = prikGet(t, anon, r.Link)
	if !strings.Contains(page, "via de groepslink") {
		t.Fatal("the grid lacks via de groepslink")
	}
	// Noor, signed in, fills in Pim's A: kan, door Noor (known to be someone else).
	code, loc, _ = prikForm(t, noor, r.Link, url.Values{"cel": {pimS + ":" + optA + ":kan"}}, false)
	if code != 303 || loc != r.Link {
		t.Fatalf("tap: %d %q", code, loc)
	}
	st.DB.QueryRow(`SELECT answer, coalesce(answered_by, 0) FROM availability WHERE member_id = ? AND day = ? AND part = 'middag'`, pimID, a).Scan(&ans, &by)
	if ans != "kan" || by != noorID {
		t.Fatalf("Pim A = %q by %d", ans, by)
	}
	// The planner's own cycle: the next tap value on that cell is misschien.
	_, _, page = prikGet(t, anon, r.Link)
	if !strings.Contains(page, `value="`+pimS+":"+optA+`:misschien"`) || !strings.Contains(page, "door Noor") {
		t.Fatal("the grid lacks the cycle or the mark")
	}
	// Noor's own B, from her signed-in phone: her own.
	prikForm(t, noor, r.Link, url.Values{"cel": {noorS + ":" + optB + ":niet"}}, false)
	st.DB.QueryRow(`SELECT answer, coalesce(answered_by, 0) FROM availability WHERE member_id = ? AND day = ? AND part = 'avond'`, noorID, b).Scan(&ans, &by)
	if ans != "niet" || by != 0 {
		t.Fatalf("Noor B = %q by %d (own)", ans, by)
	}
	// The planner shows the via answer, marked; the bell tells Pim.
	var plan store.Planner
	want(t, pim.do("GET", "/api/planner?from="+a+"&to="+b, nil, &plan), 200)
	found := false
	for _, x := range plan.Availability {
		if x.Member == pimID && x.Day == a && x.Part == "middag" {
			found = x.Answer == "kan" && x.By == noorID && x.ByName == "Noor"
		}
	}
	if !found {
		t.Fatalf("the planner lacks the via answer: %+v", plan.Availability)
	}
	// Pim signed in: his row first, he fills in as himself (no question).
	_, _, page = prikGet(t, pim, r.Link)
	if !strings.Contains(page, `id="prikMe"`) || strings.Index(page, `data-member="`+pimS+`"`) > strings.Index(page, `data-member="`+joS+`"`) {
		t.Fatal("Pim's row is not first")
	}
	code, _, _ = prikForm(t, pim, r.Link, url.Values{"cel": {pimS + ":" + optB + ":kan"}}, false)
	want(t, code, 303)
	st.DB.QueryRow(`SELECT answer, coalesce(answered_by, 0) FROM availability WHERE member_id = ? AND day = ? AND part = 'avond'`, pimID, b).Scan(&ans, &by)
	if ans != "kan" || by != 0 {
		t.Fatalf("Pim B = %q by %d (own)", ans, by)
	}
	// Overwriting Pim's own answer asks once; Toch wijzigen writes it, via de groepslink.
	before = count()
	code, loc, _ = prikForm(t, anon, r.Link, url.Values{"cel": {pimS + ":" + optB + ":misschien"}}, false)
	if code != 303 || !strings.Contains(loc, "?bevestig=") || count() != before {
		t.Fatalf("own answer overwritten without asking: %d %q", code, loc)
	}
	_, _, page = prikGet(t, anon, loc)
	if !strings.Contains(page, "Pim vulde dit zelf in. Toch wijzigen?") {
		t.Fatal("no confirm line")
	}
	code, _, body := prikForm(t, anon, r.Link, url.Values{"cel": {pimS + ":" + optB + ":misschien"}, "force": {"1"}}, true)
	if code != 200 || !strings.Contains(body, "Opgeslagen") {
		t.Fatalf("script tap: %d", code)
	}
	st.DB.QueryRow(`SELECT answer, coalesce(answered_by, 0) FROM availability WHERE member_id = ? AND day = ? AND part = 'avond'`, pimID, b).Scan(&ans, &by)
	if ans != "misschien" || by != -1 {
		t.Fatalf("Pim B = %q by %d", ans, by)
	}
	// In the app: the same grid; silence is no cell (never counted).
	var rs []roundJSON
	want(t, pim.do("GET", "/api/planner/rounds", nil, &rs), 200)
	if len(rs) != 1 || rs[0].Link != r.Link || len(rs[0].Cells) != 4 {
		t.Fatalf("rounds: %+v", rs)
	}
	// Pim corrects Noor's mark on his A in the app with one tap: his own again.
	want(t, pim.do("PUT", "/api/planner/rounds/"+strconv.FormatInt(r.ID, 10)+"/cells", map[string]any{"member": pimID, "option": r.Options[0].ID, "answer": "niet"}, nil), 204)
	st.DB.QueryRow(`SELECT answer, coalesce(answered_by, 0) FROM availability WHERE member_id = ? AND day = ? AND part = 'middag'`, pimID, a).Scan(&ans, &by)
	if ans != "niet" || by != 0 {
		t.Fatalf("Pim A = %q by %d", ans, by)
	}
	// Jo's Alles kan on Noor's row skips her own B and says so.
	want(t, jo.do("PUT", "/api/planner/rounds/"+strconv.FormatInt(r.ID, 10)+"/cells", map[string]any{"member": noorID, "all": true}, nil), 409)
	st.DB.QueryRow(`SELECT answer FROM availability WHERE member_id = ? AND day = ? AND part = 'middag'`, noorID, a).Scan(&ans)
	if ans != "kan" {
		t.Fatalf("Noor A = %q", ans)
	}

	// Another band: not its round, not its link.
	ws2, _ := st.CreateWorkspace(ctx, "Uilen")
	uil := joined(t, ts, st, ws2, "Uil")
	want(t, uil.do("PUT", "/api/planner/rounds/"+strconv.FormatInt(r.ID, 10)+"/cells", map[string]any{"member": pimID, "option": r.Options[0].ID, "answer": "kan"}, nil), 404)
	want(t, uil.do("POST", "/api/planner/rounds/"+strconv.FormatInt(r.ID, 10)+"/stop", nil, nil), 404)
	var urs []roundJSON
	want(t, uil.do("GET", "/api/planner/rounds", nil, &urs), 200)
	if len(urs) != 0 {
		t.Fatal("another band sees the round")
	}
	// Uil signed in on the link is a stranger there: no own row.
	_, _, page = prikGet(t, uil, r.Link)
	if strings.Contains(page, `id="prikMe"`) {
		t.Fatal("a member of another band gets a row")
	}

	// No Nieuwe link (S43: a trust control nobody needs); the link stays.
	if res := jo.do("POST", "/api/planner/rounds/"+strconv.FormatInt(r.ID, 10)+"/link", nil, nil); res == 200 {
		t.Fatal("Nieuwe link still answers")
	}
	nl := struct{ Link string }{r.Link}
	if code, _, _ := prikGet(t, anon, nl.Link); code != 200 {
		t.Fatalf("link = %d", code)
	}

	// The deadline passed: read-only, a tap changes nothing.
	st.DB.Exec(`UPDATE date_rounds SET deadline = ? WHERE id = ?`, dayAhead(-1), r.ID)
	code, _, page = prikGet(t, anon, nl.Link)
	if code != 200 || !strings.Contains(page, "De keuze volgt") || strings.Contains(page, "data-cel=") {
		t.Fatal("a closed round still takes taps")
	}
	before = count()
	prikForm(t, anon, nl.Link, url.Values{"cel": {joS + ":" + optA + ":kan"}}, false)
	if count() != before {
		t.Fatal("a closed round wrote")
	}
	want(t, jo.do("PUT", "/api/planner/rounds/"+strconv.FormatInt(r.ID, 10)+"/cells", map[string]any{"member": joID, "option": r.Options[0].ID, "answer": "kan"}, nil), 410)
	// Verlengen opens it again.
	want(t, jo.do("POST", "/api/planner/rounds/"+strconv.FormatInt(r.ID, 10)+"/extend", map[string]string{"deadline": dayAhead(2)}, nil), 204)
	if _, _, page = prikGet(t, anon, nl.Link); !strings.Contains(page, "data-cel=") {
		t.Fatal("Verlengen did not reopen")
	}

	// Kiezen: the planner's own create on a date of the round, then the round ends.
	e := mkEvent(t, jo, a, "middag", "repetitie")
	other2 := mkEvent(t, jo, dayAhead(12), "avond", "repetitie")
	want(t, jo.do("POST", "/api/planner/rounds/"+strconv.FormatInt(r.ID, 10)+"/choose", map[string]int64{"event": other2.ID}, nil), 400)
	want(t, jo.do("POST", "/api/planner/rounds/"+strconv.FormatInt(r.ID, 10)+"/choose", map[string]int64{"event": e.ID}, nil), 204)
	if code, _, _ := prikGet(t, anon, nl.Link); code != 404 {
		t.Fatalf("link after Kiezen = %d", code)
	}
	want(t, jo.do("GET", "/api/planner/rounds", nil, &rs), 200)
	if len(rs) != 0 {
		t.Fatal("a chosen round still has a card")
	}
}

// A cross-site form cannot answer for the band.
func TestDateRoundCrossSite(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Band")
	jo := joined(t, ts, st, ws, "Jo")
	var r roundJSON
	want(t, jo.do("POST", "/api/planner/rounds", map[string]any{"deadline": dayAhead(3), "options": []map[string]string{{"day": dayAhead(5), "part": "avond"}}}, &r), 201)
	req, _ := http.NewRequest("POST", ts.URL+r.Link, strings.NewReader(url.Values{"cel": {strconv.FormatInt(meID(jo), 10) + ":" + strconv.FormatInt(r.Options[0].ID, 10) + ":kan"}}.Encode()))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	http.DefaultClient.Do(req)
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM availability`).Scan(&n)
	if n != 0 {
		t.Fatal("a cross-site post answered")
	}
}

// A personal link: the same round on one member's row, without sign-in;
// what is filled in there is that member's own answer; other rows cannot be
// touched through it; Stoppen ends it with the group link.
func TestDateRoundPersonalLink(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Wolven")
	jo := joined(t, ts, st, ws, "Jo")
	noor := joined(t, ts, st, ws, "Noor")
	noorID, joID := meID(noor), meID(jo)
	var r roundJSON
	want(t, jo.do("POST", "/api/planner/rounds", map[string]any{"deadline": dayAhead(3), "options": []map[string]string{{"day": dayAhead(5), "part": "avond"}, {"day": dayAhead(6), "part": "avond"}}}, &r), 201)
	id := strconv.FormatInt(r.ID, 10)
	var pl struct{ Link string }
	want(t, jo.do("POST", "/api/planner/rounds/"+id+"/personal", map[string]int64{"member": noorID}, &pl), 200)
	var again struct{ Link string }
	want(t, jo.do("POST", "/api/planner/rounds/"+id+"/personal", map[string]int64{"member": noorID}, &again), 200)
	if pl.Link == r.Link || again.Link != pl.Link {
		t.Fatalf("personal link %q, again %q, group %q", pl.Link, again.Link, r.Link)
	}
	want(t, jo.do("POST", "/api/planner/rounds/"+id+"/personal", map[string]int64{"member": 999999}, nil), 404)
	anon := newClient(t, ts.URL)
	code, _, page := prikGet(t, anon, pl.Link)
	if code != 200 || !strings.Contains(page, ">Noor<") || strings.Contains(page, ">Jo<") || strings.Contains(page, "Wie vult er in?") || !strings.Contains(page, "Tik op een vakje: kan, misschien, kan niet, leeg.<") {
		t.Fatalf("personal page: %d", code)
	}
	opt := strconv.FormatInt(r.Options[0].ID, 10)
	// Her own answer, no question asked.
	code, loc, _ := prikForm(t, anon, pl.Link, url.Values{"cel": {strconv.FormatInt(noorID, 10) + ":" + opt + ":kan"}}, false)
	if code != 303 || loc != pl.Link {
		t.Fatalf("tap: %d %q", code, loc)
	}
	var ans string
	var by int64
	st.DB.QueryRow(`SELECT answer, coalesce(answered_by, 0) FROM availability WHERE member_id = ?`, noorID).Scan(&ans, &by)
	if ans != "kan" || by != 0 {
		t.Fatalf("Noor = %q by %d", ans, by)
	}
	// Jo's row is not reachable through Noor's link.
	prikForm(t, anon, pl.Link, url.Values{"cel": {strconv.FormatInt(joID, 10) + ":" + opt + ":kan"}}, false)
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM availability WHERE member_id = ?`, joID).Scan(&n)
	if n != 0 {
		t.Fatal("a personal link answered for someone else")
	}
	// Stoppen ends personal links too.
	want(t, jo.do("POST", "/api/planner/rounds/"+id+"/stop", nil, nil), 204)
	if code, _, _ := prikGet(t, anon, pl.Link); code != 404 {
		t.Fatalf("personal link after Stoppen = %d", code)
	}
}

// A round without a deadline (S43: the deadline is optional, default none):
// no vóór line, it stays open while its dates are ahead, and once its last
// date passed it closes by itself and its link ends 14 days later.
func TestDateRoundNoDeadline(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Wolven")
	jo := joined(t, ts, st, ws, "Jo")
	var r roundJSON
	want(t, jo.do("POST", "/api/planner/rounds", map[string]any{"title": "Repetitie januari", "options": []map[string]string{{"day": dayAhead(5), "part": "avond"}}}, &r), 201)
	if r.Deadline != "" || r.Closed {
		t.Fatalf("round: %+v", r)
	}
	anon := newClient(t, ts.URL)
	code, _, page := prikGet(t, anon, r.Link)
	if code != 200 || strings.Contains(page, "vóór") || !strings.Contains(page, "data-cel=") {
		t.Fatalf("page without deadline: %d", code)
	}
	// The last date passed: closed, read-only; the link still opens for 14 days.
	st.DB.Exec(`UPDATE date_round_options SET day = ? WHERE round_id = ?`, dayAhead(-2), r.ID)
	code, _, page = prikGet(t, anon, r.Link)
	if code != 200 || !strings.Contains(page, "De keuze volgt") || strings.Contains(page, "data-cel=") {
		t.Fatalf("a round whose dates passed still takes taps: %d", code)
	}
	st.DB.Exec(`UPDATE date_round_options SET day = ? WHERE round_id = ?`, dayAhead(-15), r.ID)
	if code, _, _ := prikGet(t, anon, r.Link); code != 404 {
		t.Fatalf("link 15 days after the last date = %d", code)
	}
}

// S46: on a read-only band the group link and a personal link read (the
// count, the marks) but take no answer: the page offers no answer buttons
// and says why, and a tap (with or without script) is refused with that
// reason and writes nothing. A band fenced for a move (V10) says it is
// moving: a write there would be lost on the old server.
func TestDateRoundLinkReadOnly(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Pauzeband")
	jo := joined(t, ts, st, ws, "Jo")
	noor := joined(t, ts, st, ws, "Noor")
	joID, noorID := meID(jo), meID(noor)
	a := dayAhead(6)
	var r roundJSON
	want(t, jo.do("POST", "/api/planner/rounds", map[string]any{"title": "Repetitie", "options": []map[string]string{{"day": a, "part": "avond"}}}, &r), 201)
	want(t, jo.do("PUT", "/api/planner/availability", map[string]string{"day": a, "part": "avond", "answer": "kan"}, nil), 204)
	id := strconv.FormatInt(r.ID, 10)
	var pl struct{ Link string }
	want(t, jo.do("POST", "/api/planner/rounds/"+id+"/personal", map[string]int64{"member": noorID}, &pl), 200)
	optA := strconv.FormatInt(r.Options[0].ID, 10)
	joS, noorS := strconv.FormatInt(joID, 10), strconv.FormatInt(noorID, 10)
	answers := func() int {
		var n int
		st.DB.QueryRow(`SELECT COUNT(*) FROM availability WHERE day = ?`, a).Scan(&n)
		return n
	}
	anon := newClient(t, ts.URL)

	for _, c := range []struct {
		name, why string
		set       func()
	}{
		{"admin", "De band is alleen-lezen", func() {
			if err := st.SetBandStatus(ctx, store.CLI, ws, store.BandStatus{State: store.BandReadonly, Reason: store.ReasonAdmin, Note: "Notitie PAUW"}); err != nil {
				t.Fatal(err)
			}
		}},
		{"plan", "De band is alleen-lezen", func() {
			if err := st.SetBandStatus(ctx, store.CLI, ws, store.BandStatus{State: store.BandReadonly, Reason: store.ReasonPlan}); err != nil {
				t.Fatal(err)
			}
		}},
		{"move", "De band verhuist", func() {
			st.DB.Exec(`UPDATE workspaces SET status = 'readonly', status_reason = 'move' WHERE id = ?`, ws)
			if _, err := st.DB.Exec(`INSERT INTO band_moves(move, role, workspace_id, state, peer_origin) VALUES (?, 'source', ?, 'fenced', 'https://nieuw.example')`, strings.Repeat("b", 32), ws); err != nil {
				t.Fatal(err)
			}
		}},
	} {
		c.set()
		for _, link := range []string{r.Link, pl.Link} {
			code, _, page := prikGet(t, anon, link)
			want(t, code, 200)
			if !strings.Contains(page, `id="prikPaused"`) || !strings.Contains(page, c.why) || !strings.Contains(page, "Invullen kan nu even niet") {
				t.Fatalf("%s %s: the page does not say answering is paused (%q)", c.name, link, c.why)
			}
			if strings.Contains(page, `name="cel"`) || strings.Contains(page, "Tik op een vakje") {
				t.Fatalf("%s %s: the page still offers answers", c.name, link)
			}
			if strings.Contains(page, "PAUW") {
				t.Fatalf("%s: the admin's note reached the link page", c.name)
			}
			if !strings.Contains(page, "1 van 2 ingevuld") && !strings.Contains(page, "1 van 1 ingevuld") && !strings.Contains(page, "0 van 1 ingevuld") {
				t.Fatalf("%s %s: the count is gone", c.name, link)
			}
		}
		before := answers()
		// Four taps per reason: a refused tap counts against the link's
		// attempt limit (15 a minute, links.go) like any failed link request.
		for _, tap := range []struct {
			link, cel string
			script    bool
		}{{r.Link, joS + ":" + optA + ":misschien", false}, {pl.Link, noorS + ":" + optA + ":niet", false}, {r.Link, noorS + ":alles", true}, {pl.Link, noorS + ":" + optA + ":kan", true}} {
			code, loc, page := prikForm(t, anon, tap.link, url.Values{"cel": {tap.cel}}, tap.script)
			if code != http.StatusForbidden || loc != "" || !strings.Contains(page, c.why) || !strings.Contains(page, "Je antwoord is niet opgeslagen.") || strings.Contains(page, "Opgeslagen</p>") {
				t.Fatalf("%s script=%v %s: tap answered %d %q", c.name, tap.script, tap.cel, code, loc)
			}
		}
		if n := answers(); n != before {
			t.Fatalf("%s: a tap wrote availability (%d → %d)", c.name, before, n)
		}
		var ans string
		st.DB.QueryRow(`SELECT answer FROM availability WHERE member_id = ? AND day = ?`, joID, a).Scan(&ans)
		if ans != "kan" {
			t.Fatalf("%s: Jo's answer changed to %q", c.name, ans)
		}
		// Back to active for the next reason.
		st.DB.Exec(`DELETE FROM band_moves`)
		if err := st.SetBandStatus(ctx, store.CLI, ws, store.BandStatus{State: store.BandActive}); err != nil {
			t.Fatal(err)
		}
	}
	// Active again: the link takes a tap.
	code, _, page := prikGet(t, anon, r.Link)
	want(t, code, 200)
	if strings.Contains(page, `id="prikPaused"`) || !strings.Contains(page, `name="cel"`) {
		t.Fatal("active again: the link page should offer answers")
	}
	code, _, _ = prikForm(t, anon, r.Link, url.Values{"cel": {noorS + ":" + optA + ":kan"}}, false)
	want(t, code, http.StatusSeeOther)
}

// Opnieuw delen (G19): the organiser re-shares only the dates that still
// pass their filter. The others leave the round: the link page, the grid,
// a tap and Kiezen no longer know them; the letters stay with their dates
// (the chat already says "A en C"); the answers on a date that left stay in
// the planner. Nobody but a lid of the band narrows, never to nothing, never
// a closed round.
func TestDateRoundNarrow(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "Wolven")
	jo := joined(t, ts, st, ws, "Jo")
	pim := joined(t, ts, st, ws, "Pim")
	pimID := meID(pim)
	a, b, c := dayAhead(5), dayAhead(6), dayAhead(7)
	var r roundJSON
	// Posted out of order: the letters still follow the dates.
	want(t, jo.do("POST", "/api/planner/rounds", map[string]any{"title": "Repetitie", "deadline": dayAhead(3),
		"options": []map[string]string{{"day": c, "part": "avond"}, {"day": a, "part": "avond"}, {"day": b, "part": "avond"}}}, &r), 201)
	if len(r.Options) != 3 || r.Options[0].Day != a || r.Options[0].Letter != "A" || r.Options[2].Letter != "C" {
		t.Fatalf("round: %+v", r.Options)
	}
	optA, optB, optC := r.Options[0].ID, r.Options[1].ID, r.Options[2].ID
	// Pim answered B through the link before it left.
	want(t, pim.do("PUT", "/api/planner/availability", map[string]any{"day": b, "part": "avond", "answer": "kan"}, nil), 204)

	// Validation: never to nothing, never a date of another round.
	want(t, jo.do("POST", "/api/planner/rounds/"+strconv.FormatInt(r.ID, 10)+"/narrow", map[string]any{"keep": []int64{}}, nil), 400)
	want(t, jo.do("POST", "/api/planner/rounds/"+strconv.FormatInt(r.ID, 10)+"/narrow", map[string]any{"keep": []int64{optA, 999999}}, nil), 400)
	// Another band does not find it.
	ws2, _ := st.CreateWorkspace(ctx, "Anderen")
	other := joined(t, ts, st, ws2, "Eva")
	want(t, other.do("POST", "/api/planner/rounds/"+strconv.FormatInt(r.ID, 10)+"/narrow", map[string]any{"keep": []int64{optA}}, nil), 404)

	var g roundJSON
	want(t, jo.do("POST", "/api/planner/rounds/"+strconv.FormatInt(r.ID, 10)+"/narrow", map[string]any{"keep": []int64{optA, optC}}, &g), 200)
	if len(g.Options) != 2 || g.Options[0].Letter != "A" || g.Options[1].Letter != "C" || g.Options[1].ID != optC || g.Link != r.Link {
		t.Fatalf("narrowed: %+v link %q", g.Options, g.Link)
	}
	for _, cell := range g.Cells {
		if cell.Option == optB {
			t.Fatal("the grid still has a cell on the date that left")
		}
	}
	// The answer on B stays in the planner.
	var ans string
	st.DB.QueryRow(`SELECT answer FROM availability WHERE member_id = ? AND day = ? AND part = 'avond'`, pimID, b).Scan(&ans)
	if ans != "kan" {
		t.Fatalf("Pim's answer on the date that left = %q", ans)
	}
	// The link page shows A and C, not B.
	anon := newClient(t, ts.URL)
	code, _, page := prikGet(t, anon, r.Link)
	if code != 200 || strings.Count(page, `<th scope="col"`) != 2 || !strings.Contains(page, `<span class="l">C</span>`) || strings.Contains(page, `<span class="l">B</span>`) {
		t.Fatalf("link page after narrowing: %d", code)
	}
	// A tap on B through the link no longer counts.
	pimS := strconv.FormatInt(pimID, 10)
	prikForm(t, anon, r.Link, url.Values{"cel": {pimS + ":" + strconv.FormatInt(optB, 10) + ":niet"}}, true)
	st.DB.QueryRow(`SELECT answer FROM availability WHERE member_id = ? AND day = ? AND part = 'avond'`, pimID, b).Scan(&ans)
	if ans != "kan" {
		t.Fatalf("a tap through the link changed a date that left: %q", ans)
	}
	// A date that left is never chosen.
	var ev struct {
		ID int64 `json:"id"`
	}
	want(t, jo.do("POST", "/api/planner/events", map[string]any{"day": b, "part": "avond", "kind": "repetitie"}, &ev), 201)
	want(t, jo.do("POST", "/api/planner/rounds/"+strconv.FormatInt(r.ID, 10)+"/choose", map[string]any{"event": ev.ID}, nil), 400)
	// A closed round is not narrowed.
	want(t, jo.do("POST", "/api/planner/rounds/"+strconv.FormatInt(r.ID, 10)+"/stop", nil, nil), 204)
	want(t, jo.do("POST", "/api/planner/rounds/"+strconv.FormatInt(r.ID, 10)+"/narrow", map[string]any{"keep": []int64{optA}}, nil), 410)
}
