package server

import (
	"context"
	"encoding/json"
	"net/url"
	"slices"
	"testing"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

type tourRes struct {
	Chapters []struct {
		Chapter string `json:"chapter"`
		Step    *int   `json:"step"`
		DoneAt  int64  `json:"done_at"`
	} `json:"chapters"`
	Resume *struct {
		Chapter string `json:"chapter"`
		Step    int    `json:"step"`
		Shown   int    `json:"shown"`
	} `json:"resume"`
	Help   []string `json:"help_seen"`
	ForYou []string `json:"for_you"`
}

func (r tourRes) done(ch string) bool {
	for _, c := range r.Chapters {
		if c.Chapter == ch {
			return c.DoneAt > 0
		}
	}
	return false
}

// secondDevice signs in as the same account on another device: a new
// client with the same session cookie.
func secondDevice(t *testing.T, a *client) *client {
	u, _ := url.Parse(a.url)
	b := newClient(t, a.url)
	b.c.Jar.SetCookies(u, a.c.Jar.Cookies(u))
	return b
}

// TestTourProgress (I20 F10, design §2.5–2.6): the tour's progress lives in
// the account. Later verder on one device and Verder on another land on the
// same step; a finished chapter keeps its tick; one place opened its
// explanation once; only keys and times, never example content.
func TestTourProgress(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Voorbeeldband")
	a := joined(t, ts, st, ws, "Noor")
	other := joined(t, ts, st, ws, "Sanne")

	var r tourRes
	want(t, a.do("GET", "/api/me/tour", nil, &r), 200)
	if r.Resume != nil || len(r.Chapters) != 0 || len(r.Help) != 0 {
		t.Fatalf("a new account has no progress: %+v", r)
	}
	// The founder of an empty band starts with Zo werkt Akkoord (§4.11).
	if want := []string{"akkoord", "liedjes", "band", "plannen", "set", "opnemen"}; !slices.Equal(r.ForYou[:6], want) {
		t.Fatalf("for you = %v, want %v first", r.ForYou, want)
	}

	// Later verder on device A at step 2 of Plannen.
	// A step before it had no control, so the card said "2 van 4".
	want(t, a.do("PUT", "/api/me/tour", map[string]any{"chapter": "plannen", "step": 2, "shown": 2}, &r), 200)
	if r.Resume == nil || r.Resume.Chapter != "plannen" || r.Resume.Step != 2 || r.Resume.Shown != 2 {
		t.Fatalf("pause = %+v", r.Resume)
	}
	b := secondDevice(t, a)
	var rb tourRes
	want(t, b.do("GET", "/api/me/tour", nil, &rb), 200)
	if rb.Resume == nil || rb.Resume.Chapter != "plannen" || rb.Resume.Step != 2 || rb.Resume.Shown != 2 {
		t.Fatalf("device B resumes at %+v", rb.Resume)
	}
	// Another person does not see it.
	var ro tourRes
	want(t, other.do("GET", "/api/me/tour", nil, &ro), 200)
	if ro.Resume != nil || len(ro.Chapters) != 0 {
		t.Fatalf("progress leaked to a bandmate: %+v", ro)
	}
	// One resume point: pausing another chapter replaces it.
	want(t, b.do("PUT", "/api/me/tour", map[string]any{"chapter": "akkoord", "step": 1}, &rb), 200)
	if rb.Resume == nil || rb.Resume.Chapter != "akkoord" || rb.Resume.Step != 1 {
		t.Fatalf("second pause = %+v", rb.Resume)
	}
	// Klaar: the chapter is done and the resume point goes.
	want(t, a.do("PUT", "/api/me/tour", map[string]any{"chapter": "akkoord", "done": true}, &r), 200)
	if r.Resume != nil || !r.done("akkoord") {
		t.Fatalf("done = %+v", r)
	}
	// Doing it again keeps the tick while paused.
	want(t, a.do("PUT", "/api/me/tour", map[string]any{"chapter": "akkoord", "step": 0}, &r), 200)
	if !r.done("akkoord") || r.Resume == nil {
		t.Fatalf("redo = %+v", r)
	}
	// The explanation of a place, once per person.
	want(t, a.do("PUT", "/api/me/tour", map[string]any{"help": "liedjes"}, &r), 200)
	want(t, b.do("PUT", "/api/me/tour", map[string]any{"help": "liedjes"}, &rb), 200)
	if !slices.Equal(rb.Help, []string{"liedjes"}) {
		t.Fatalf("help seen = %v", rb.Help)
	}

	// Only keys: anything else is refused.
	for _, bad := range []map[string]any{
		{"chapter": "Voorbeeld: Nachtbus", "step": 1},
		{"chapter": "akkoord", "step": -1},
		{"chapter": "akkoord", "step": 99},
		{"chapter": "akkoord", "step": 1, "shown": 3},
		{"chapter": "akkoord"},
		{"help": "<b>"},
		{},
	} {
		if code := a.do("PUT", "/api/me/tour", bad, nil); code != 400 {
			t.Fatalf("PUT %v = %d, want 400", bad, code)
		}
	}
	// A stuck client cannot fill the table.
	for i := range 200 {
		a.do("PUT", "/api/me/tour", map[string]any{"help": "plek-" + itoa(int64(i))}, nil)
	}
	var n int
	st.DB.QueryRow(`SELECT count(*) FROM help_seen`).Scan(&n)
	if n > store.TourMax {
		t.Fatalf("help_seen rows = %d", n)
	}

	// In the export of my data, as keys and dates.
	_, exp, _ := a.raw("GET", "/api/account/export", nil, nil)
	files := unzip(t, exp)
	raw, ok := files["rondleiding.json"]
	if !ok {
		t.Fatalf("no rondleiding.json in %s", zipNames(files))
	}
	var doc struct {
		Hoofdstukken []map[string]any `json:"hoofdstukken"`
		Uitleg       []map[string]any `json:"uitleg_gezien"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil || len(doc.Hoofdstukken) != 2 || len(doc.Uitleg) == 0 {
		t.Fatalf("export = %s (%v)", raw, err)
	}

	// Signed out: nothing.
	if code := newClient(t, ts.URL).do("GET", "/api/me/tour", nil, nil); code != 401 {
		t.Fatalf("anon = %d", code)
	}
}

// TestTourOrder: Voor jou per role and state (design §4.11).
func TestTourOrder(t *testing.T) {
	for _, c := range []struct {
		name string
		f    tourFacts
		want []string
	}{
		{"founder, empty band", tourFacts{Tier: "lid", Founder: true, Songs: 0, SecondWay: true}, []string{"akkoord", "liedjes", "band", "plannen", "set", "opnemen"}},
		{"founder, full band", tourFacts{Tier: "lid", Founder: true, Songs: 12, SecondWay: true}, []string{"band", "plannen", "set", "opnemen", "liedblad", "overleg"}},
		{"member, nearly empty", tourFacts{Tier: "lid", Songs: 3, SecondWay: true}, []string{"akkoord", "kiezen", "liedjes", "plannen", "liedblad"}},
		{"member, full band", tourFacts{Tier: "lid", Songs: 40, SecondWay: true}, []string{"plannen", "set", "opnemen", "liedblad", "oefenen", "overleg"}},
		{"member without a second way", tourFacts{Tier: "lid", Songs: 40}, []string{"plannen", "set", "opnemen", "liedblad", "oefenen", "overleg", "account"}},
		{"stand-in", tourFacts{Tier: "invaller"}, []string{"invallen"}},
		{"aanhang", tourFacts{Tier: "aanhang"}, []string{"aanhang"}},
		{"no band", tourFacts{Tier: "geen"}, []string{"zonder-band", "account"}},
		{"admin without a band", tourFacts{Tier: "geen", Admin: true}, []string{"server", "account"}},
		{"only the essentials", tourFacts{Tier: "lid", Songs: 40, Essentials: true}, []string{"hoognodige"}},
		// F15: a host (an evening of their own) or someone without a band who opens Scene.
		{"host without a band", tourFacts{Tier: "geen", Host: true}, []string{"avond", "zonder-band"}},
		{"no band, the list opened in Scene", tourFacts{Tier: "geen", Scene: true}, []string{"avond", "zonder-band"}},
		{"admin without a band who hosts", tourFacts{Tier: "geen", Admin: true, Host: true}, []string{"avond", "server", "account"}},
		{"member who hosts", tourFacts{Tier: "lid", Songs: 40, SecondWay: true, Host: true}, []string{"avond", "plannen", "set", "opnemen", "liedblad", "oefenen", "overleg"}},
		{"stand-in who hosts", tourFacts{Tier: "invaller", Host: true}, []string{"avond", "invallen"}},
		{"essentials win over hosting", tourFacts{Tier: "lid", Essentials: true, Host: true}, []string{"hoognodige"}},
	} {
		if got := tourOrder(c.f); !slices.Equal(got, c.want) {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
		}
	}
}

// TestTourRoles (I20 F15, design §4.11): the facts behind Voor jou come from
// the account's state, never from a question. A personal evening makes a
// host (and the response names it, so chapter 18 shows the real evening);
// a list opened in Scene puts the evening first for someone without a band;
// starting only Het hoognodige keeps Voor jou at that one chapter until
// another chapter is begun.
func TestTourRoles(t *testing.T) {
	ts, st := setup(t)
	ctx := context.Background()
	ws, _ := st.CreateWorkspace(ctx, "De Voorbeeldband")
	a := joined(t, ts, st, ws, "Noor")
	var r struct {
		tourRes
		HostEvent int64 `json:"host_event"`
	}
	want(t, a.do("GET", "/api/me/tour", nil, &r), 200)
	if slices.Contains(r.ForYou, "avond") || r.HostEvent != 0 {
		t.Fatalf("not a host yet: %+v", r)
	}
	// Het hoognodige alone: Voor jou is that chapter.
	want(t, a.do("PUT", "/api/me/tour", map[string]any{"chapter": "hoognodige", "step": 1}, nil), 200)
	want(t, a.do("GET", "/api/me/tour", nil, &r), 200)
	if !slices.Equal(r.ForYou, []string{"hoognodige"}) {
		t.Fatalf("essentials: for you = %v", r.ForYou)
	}
	// Another chapter begun: the full list again.
	want(t, a.do("PUT", "/api/me/tour", map[string]any{"chapter": "plannen", "done": true}, nil), 200)
	want(t, a.do("GET", "/api/me/tour", nil, &r), 200)
	if slices.Equal(r.ForYou, []string{"hoognodige"}) {
		t.Fatalf("after another chapter: for you = %v", r.ForYou)
	}

	// A personal evening (no band, an organiser): host.
	acct := accountOf(t, a)
	day := time.Now().AddDate(0, 0, 9).Format("2006-01-02")
	res, err := st.DB.Exec(`INSERT INTO events(owner_account,host_name,venue,city,day,part,kind,state_at) VALUES (?,?,?,?,?,'avond','repetitie',?)`, acct, "Noor", "Zaal", "Stad", day, time.Now().UnixMilli())
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	want(t, a.do("GET", "/api/me/tour", nil, &r), 200)
	if r.ForYou[0] != "avond" || r.HostEvent != id {
		t.Fatalf("host: for you = %v, host_event = %d (want %d)", r.ForYou, r.HostEvent, id)
	}
	// A cancelled or past evening makes no host.
	st.DB.Exec(`UPDATE events SET state = 'geschrapt' WHERE id = ?`, id)
	r.HostEvent = 0
	want(t, a.do("GET", "/api/me/tour", nil, &r), 200)
	if r.HostEvent != 0 || slices.Contains(r.ForYou, "avond") {
		t.Fatalf("cancelled: %+v", r)
	}

	// A stand-in and aanhang read their own chapter (the route is open to every tier).
	for _, tier := range []string{"invaller", "aanhang"} {
		c := joined(t, ts, st, ws, "Vera "+tier)
		st.DB.Exec(`UPDATE members SET tier = ? WHERE account_id = ? AND workspace_id = ?`, tier, accountOf(t, c), ws)
		want(t, c.do("GET", "/api/me/tour", nil, &r), 200)
		if w := map[string]string{"invaller": "invallen", "aanhang": "aanhang"}[tier]; !slices.Equal(r.ForYou, []string{w}) {
			t.Fatalf("%s: for you = %v", tier, r.ForYou)
		}
		want(t, c.do("PUT", "/api/me/tour", map[string]any{"chapter": r.ForYou[0], "step": 1}, nil), 200)
	}

	// Without a band, the list opened in Scene: the evening first.
	trusted(t, st, a)
	b := signUpMusician(t, ts.URL, makeMusicianInvite(t, a, "Lina").Token, "Lina")
	want(t, b.do("GET", "/api/me/tour", nil, &r), 200)
	if !slices.Equal(r.ForYou, []string{"zonder-band", "account"}) {
		t.Fatalf("no band: %v", r.ForYou)
	}
	want(t, b.do("GET", "/api/me/tour?place=scene", nil, &r), 200)
	if !slices.Equal(r.ForYou, []string{"avond", "zonder-band"}) {
		t.Fatalf("no band in Scene: %v", r.ForYou)
	}
	want(t, b.do("PUT", "/api/me/tour", map[string]any{"chapter": "zonder-band", "done": true}, &r), 200)
	if !r.done("zonder-band") {
		t.Fatalf("no band: done = %+v", r.Chapters)
	}
}
