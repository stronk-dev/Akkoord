package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// waitingLine: Straks's Wie antwoordt nog data as the client reads it.
type waitingLine struct {
	Slug  string
	Event int64
	Day   string
	N     int
	Names []string
}

// straksWaiting: the Wie antwoordt nog line on Straks (S97 P1), or nil.
func straksWaiting(t *testing.T, c *client, slug string) *waitingLine {
	t.Helper()
	v, _ := startOf(t, c, slug)
	for _, w := range v.Widgets {
		if w.ID != "straks" {
			continue
		}
		var d struct {
			Waiting *waitingLine `json:"waiting"`
		}
		if err := json.Unmarshal(w.Data, &d); err != nil {
			t.Fatal(err)
		}
		return d.Waiting
	}
	return nil
}

// Wie antwoordt nog (S97 P1): Noor asks weekly who has not answered for the
// next gig. Straks names them, only for who may manage the date (a lid, or
// the invaller who planned it), only inside the asking window, and the
// band's route never gives the names to anyone else.
func TestStartWhoHasNotAnswered(t *testing.T) {
	ts, st := setup(t)
	een, _ := st.CreateWorkspace(context.Background(), "Een")
	anna := joined(t, ts, st, een, "Anna")
	kees, vera := newClient(t, ts.URL), newClient(t, ts.URL)
	inviteAs(t, anna, anna, kees, "lid", "Kees")
	inviteAs(t, anna, anna, vera, "invaller", "Vera")
	slug := bandSlug(t, kees, "Een")
	day := func(n int) string { return time.Now().AddDate(0, 0, n).Format("2006-01-02") }
	if w := straksWaiting(t, anna, slug); w != nil {
		t.Fatalf("no gig, yet a waiting line: %+v", w)
	}
	// A gig past the asking window (store.AskDays) asks nobody yet.
	want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": day(45), "part": "avond", "kind": "optreden", "state": "bevestigd"}, nil), 201)
	if w := straksWaiting(t, anna, slug); w != nil {
		t.Fatalf("a gig outside the asking window: %+v", w)
	}
	var gig struct{ ID int64 }
	want(t, anna.do("POST", "/api/planner/events", map[string]any{"day": day(5), "part": "avond", "kind": "optreden", "state": "bevestigd", "start": "20:30"}, &gig), 201)
	w := straksWaiting(t, anna, slug)
	if w == nil || w.Event != gig.ID || w.Slug != slug || w.N != 2 || strings.Join(w.Names, ",") != "Anna,Kees" || w.Day != day(5) {
		t.Fatalf("lid: waiting = %+v, want Anna and Kees for the gig", w)
	}
	want(t, anna.do("PUT", "/api/planner/availability", map[string]string{"day": day(5), "part": "avond", "answer": "kan"}, nil), 204)
	if w := straksWaiting(t, kees, slug); w == nil || w.N != 1 || strings.Join(w.Names, ",") != "Kees" {
		t.Fatalf("lid Kees: waiting = %+v, want only Kees", w)
	}
	// An invaller who did not plan the gig gets no line, and the band's route keeps the names from her.
	if w := straksWaiting(t, vera, slug); w != nil {
		t.Fatalf("invaller: waiting = %+v, want none", w)
	}
	var k struct {
		Ready *struct {
			Waiting []string `json:"waiting"`
		} `json:"ready"`
	}
	want(t, vera.do("GET", "/api/band/klaar?event="+itoa(gig.ID), nil, &k), 200)
	if k.Ready == nil || k.Ready.Waiting != nil {
		t.Fatalf("invaller: klaar = %+v, want no names", k.Ready)
	}
	// An invaller is waited for once the date asks her (its line-up), and her own date is hers to manage.
	want(t, kees.do("PUT", "/api/planner/availability", map[string]string{"day": day(5), "part": "avond", "answer": "niet"}, nil), 204)
	if w := straksWaiting(t, anna, slug); w != nil {
		t.Fatalf("everyone answered: waiting = %+v", w)
	}
	var own struct{ ID int64 }
	want(t, vera.do("POST", "/api/planner/events", map[string]any{"day": day(3), "part": "avond", "kind": "optreden", "state": "optie"}, &own), 201)
	if w := straksWaiting(t, vera, slug); w == nil || w.Event != own.ID || !strings.Contains(strings.Join(w.Names, ","), "Anna") {
		t.Fatalf("invaller's own gig: waiting = %+v", w)
	}
	// A cancelled gig asks nothing.
	var ev struct{ Rev int64 }
	want(t, anna.do("GET", "/api/planner/events/"+itoa(own.ID), nil, &ev), 200)
	want(t, anna.do("PUT", "/api/planner/events/"+itoa(own.ID)+"/state", map[string]any{"state": "geschrapt", "rev": ev.Rev}, nil), 200)
	if w := straksWaiting(t, anna, slug); w != nil {
		t.Fatalf("a cancelled gig: waiting = %+v", w)
	}
}

// The Lesbrief chip (S97 P4): the set's GET says a lesbrief link still
// works, only to who may make lesbrieven, and stops once it is revoked.
func TestSetlistLesbriefChip(t *testing.T) {
	ts, st := setup(t)
	ws, _ := st.CreateWorkspace(context.Background(), "Bandklas")
	a := joined(t, ts, st, ws, "Docent")
	v := newClient(t, ts.URL)
	inviteAs(t, a, a, v, "invaller", "Vera")
	var sl struct{ ID int64 }
	want(t, a.do("POST", "/api/setlists", map[string]any{"name": "Les", "items": []any{}}, &sl), 201)
	type chip struct {
		Lesbrief *struct{ N, Until int64 } `json:"lesbrief"`
	}
	get := func(c *client) chip {
		t.Helper()
		var x chip
		want(t, c.do("GET", "/api/setlists/"+itoa(sl.ID), nil, &x), 200)
		return x
	}
	if x := get(a); x.Lesbrief != nil {
		t.Fatalf("no link yet: %+v", x.Lesbrief)
	}
	var l struct{ Ref string }
	want(t, a.do("POST", "/api/setlists/"+itoa(sl.ID)+"/lesbrief", map[string]any{}, &l), 201)
	if x := get(a); x.Lesbrief == nil || x.Lesbrief.N != 1 || x.Lesbrief.Until <= time.Now().Unix() {
		t.Fatalf("a live link: %+v", x.Lesbrief)
	}
	if x := get(v); x.Lesbrief != nil {
		t.Fatalf("an invaller may not make lesbrieven, yet sees the chip: %+v", x.Lesbrief)
	}
	if _, err := st.DB.Exec(`UPDATE lesson_brief_links SET expires_at = ? WHERE ref = ?`, time.Now().Add(-time.Minute).Unix(), l.Ref); err != nil {
		t.Fatal(err)
	}
	if x := get(a); x.Lesbrief != nil {
		t.Fatalf("an expired link still shows: %+v", x.Lesbrief)
	}
	want(t, a.do("POST", "/api/setlists/"+itoa(sl.ID)+"/lesbrief", map[string]any{}, &l), 201)
	want(t, a.do("DELETE", "/api/setlists/"+itoa(sl.ID)+"/lesbrief/"+l.Ref, nil, nil), 204)
	if x := get(a); x.Lesbrief != nil {
		t.Fatalf("a revoked link still shows: %+v", x.Lesbrief)
	}
}
